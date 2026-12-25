"""Windows の GPU パフォーマンスカウンターを CPU と同じ区間で計測する。"""

import ctypes as ct
import math
import re
import sys
from collections import defaultdict
from contextlib import contextmanager

COUNTER_PATHS = (
    r"\GPU Engine(*)\Utilization Percentage",
    r"\GPU Adapter Memory(*)\Dedicated Usage",
    r"\GPU Adapter Memory(*)\Shared Usage",
)


class CounterValue(ct.Structure):
    _fields_ = [("status", ct.c_uint32), ("value", ct.c_double)]


class CounterItem(ct.Structure):
    _fields_ = [("name", ct.c_wchar_p), ("data", CounterValue)]


def read_counter(pdh, counter):
    # PDH_FMT_DOUBLE | PDH_FMT_NOCAP100（メモリはバイト単位）
    flags = 0x200 | 0x8000
    size, count = ct.c_uint32(), ct.c_uint32()
    read = pdh.PdhGetFormattedCounterArrayW
    read(counter, flags, ct.byref(size), ct.byref(count), None)
    if not size.value:
        return {}
    buffer = ct.create_string_buffer(size.value)
    if read(counter, flags, ct.byref(size), ct.byref(count), buffer):
        return {}
    items = (CounterItem * count.value).from_buffer(buffer)
    return {
        item.name.lower(): item.data.value for item in items
        if item.name and item.data.status in (0, 1)
        and math.isfinite(item.data.value) and item.data.value >= 0
    }


def gpu_metrics(engines, dedicated, shared):
    # 同じ物理エンジンを使うプロセスを合算。別のGPUやエンジン間では足さない。
    loads = defaultdict(float)
    for name, percent in engines.items():
        match = re.search(r"(luid_.+?_phys_\d+)_eng_(\d+)_engtype_3d(?:#\d+)?$", name)
        if match:
            loads[match.groups()] += percent

    busiest = max(loads, key=loads.get, default=None)
    adapter = busiest[0] if busiest else None

    def mib(values):
        return round(values[adapter] / 1024**2) if adapter in values else None

    return {
        "gpu_percent": round(min(100, loads[busiest]), 1) if busiest else None,
        "gpu_dedicated_mib": mib(dedicated),
        "gpu_shared_mib": mib(shared),
    }


def start_counters(pdh, query):
    if pdh.PdhOpenQueryW(None, 0, ct.byref(query)):
        return []
    counters = []
    for path in COUNTER_PATHS:
        handle = ct.c_void_p()
        status = pdh.PdhAddEnglishCounterW(query, path, 0, ct.byref(handle))
        counters.append(handle if not status else None)
    return [] if pdh.PdhCollectQueryData(query) else counters


@contextmanager
def sample_gpu():
    """CPU計測の前後にサンプリング。非対応環境でもCPUの計測は続ける。"""
    result = gpu_metrics({}, {}, {})
    if sys.platform != "win32":
        yield result
        return

    query = ct.c_void_p()
    try:
        try:
            pdh = ct.WinDLL("pdh")
            counters = start_counters(pdh, query)
        except (AttributeError, OSError):
            counters = []

        yield result

        try:
            if counters and not pdh.PdhCollectQueryData(query):
                values = [read_counter(pdh, c) if c else {} for c in counters]
                result.update(gpu_metrics(*values))
        except (AttributeError, OSError, ValueError):
            pass
    finally:
        if query.value:
            pdh.PdhCloseQuery(query)
