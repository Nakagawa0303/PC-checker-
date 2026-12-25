import http.client
import re
import subprocess
import time
import webbrowser
from concurrent.futures import ThreadPoolExecutor

import psutil
from flask import Flask, jsonify, render_template
from werkzeug.serving import make_server

from gpu import sample_gpu

app = Flask(__name__)

PC_RULES = {
    "cpu_percent": {
        "limit": 90,
        "part": "CPU",
        "message": "CPUの負荷が高くなっています。",
        "advice": "使用していないアプリを閉じてみましょう。",
    },
    "gpu_percent": {
        "limit": 95,
        "part": "GPU（3D）",
        "message": "GPUの描画負荷が高くなっています。",
        "advice": "映像がカクつく場合は、ゲームの画質やFPS上限を下げてみましょう。",
    },
    "memory_percent": {
        "limit": 90,
        "part": "メモリ",
        "message": "メモリ不足の可能性があります。",
        "advice": "不要なブラウザのタブを閉じてみましょう。",
    },
    "disk_percent": {
        "limit": 95,
        "part": "ストレージ",
        "message": "ストレージの空き容量が不足しています。",
        "advice": "不要なファイルを整理し、空き容量を確保しましょう。",
    },
}

EXTERNAL_PING_HOSTS = {
    "cloudflare_ping": "1.1.1.1",
    "google_ping": "8.8.8.8",
}
PING_LIMITS = {"gateway_ping": 30, **dict.fromkeys(EXTERNAL_PING_HOSTS, 100)}

SERVICES = {
    "youtube": {"label": "YouTube", "host": "www.youtube.com"},
    "google": {"label": "Google", "host": "www.google.com"},
    "github": {"label": "GitHub", "host": "github.com"},
    "discord": {"label": "Discord", "host": "discord.com"},
    "steam": {"label": "Steam", "host": "store.steampowered.com"},
    "x": {"label": "X", "host": "x.com"},
}


def get_pc_info():
    with sample_gpu() as gpu:
        cpu = psutil.cpu_percent(interval=1)
    memory = psutil.virtual_memory()
    disk = psutil.disk_usage("C:/")

    return {
        **gpu,
        "cpu_percent": cpu,
        "cpu_count": psutil.cpu_count(),
        "memory_percent": memory.percent,
        "memory_total": round(memory.total / 1000**3, 1),
        "memory_available": round(memory.available / 1000**3, 1),
        "disk_percent": disk.percent,
        "disk_total": round(disk.total / 1000**3, 1),
        "disk_free": round(disk.free / 1000**3, 1)
    }


def measure_ping(host):
    try:
        result = subprocess.run(
            ["ping", "-n", "1", "-w", "1000", host],
            capture_output=True,
            text=True,
            errors="replace",
            timeout=3,
            creationflags=subprocess.CREATE_NO_WINDOW
        )

        match = re.search(
            r"[=<]\s*(\d+)\s*ms[^\r\n]*TTL=",
            result.stdout,
            re.IGNORECASE
        )

        if match:
            return int(match.group(1))

    except (subprocess.TimeoutExpired, OSError):
        pass

    return None


def get_gateway():
    try:
        result = subprocess.run(
            ["route", "print", "-4"],
            capture_output=True,
            text=True,
            errors="replace",
            timeout=3,
            creationflags=subprocess.CREATE_NO_WINDOW
        )

        routes = []

        for line in result.stdout.splitlines():
            parts = line.split()
            if len(parts) != 5 or parts[:2] != ["0.0.0.0", "0.0.0.0"]:
                continue
            if re.fullmatch(r"\d+\.\d+\.\d+\.\d+", parts[2]) and parts[4].isdigit():
                routes.append((int(parts[4]), parts[2]))

        if routes:
            return min(routes)[1]

    except (subprocess.TimeoutExpired, OSError):
        pass

    return None


def get_network_info():
    gateway = get_gateway()
    hosts = EXTERNAL_PING_HOSTS.copy()
    if gateway:
        hosts["gateway_ping"] = gateway

    with ThreadPoolExecutor(max_workers=len(hosts)) as executor:
        pending = {key: executor.submit(measure_ping, host) for key, host in hosts.items()}
        results = dict.fromkeys(PING_LIMITS)
        results.update({key: future.result() for key, future in pending.items()})
    return results


def diagnose_pc(pc):
    triggered = [rule for key, rule in PC_RULES.items()
                 if pc.get(key) is not None and pc[key] >= rule["limit"]]
    advice = None
    if not triggered and pc["memory_percent"] >= 75:
        advice = (
            f"メモリの残りは{pc['memory_available']}GBです。"
            "動作が重い場合は不要なタブを閉じてみましょう。"
        )
    return {
        "level": "warning" if triggered else "normal",
        "message": " ".join(rule["message"] for rule in triggered)
        or "計測したPC項目に目立った異常はありません。",
        "issues": [{"part": rule["part"], "advice": rule["advice"]} for rule in triggered],
        "advice": advice,
    }


def ping_level(value, limit):
    if value is None:
        return "unknown"
    return "warning" if value >= limit else "normal"


def diagnose_network(network):
    gateway_level = ping_level(network["gateway_ping"], PING_LIMITS["gateway_ping"])
    external_levels = {ping_level(network[key], PING_LIMITS[key]) for key in EXTERNAL_PING_HOSTS}
    issues = []

    if external_levels == {"unknown"}:
        external_level = "unknown"
        message = "外部への応答を確認できません。"
    elif "normal" not in external_levels:
        external_level = "warning"
        message = "外部への通信経路に問題がある可能性があります。"
    elif external_levels != {"normal"}:
        external_level = "warning"
        message = "一部の外部通信先への応答に注意が必要です。"
    else:
        external_level = "normal"
        message = "計測した外部通信先への応答は良好です。"

    if gateway_level == "warning":
        message = "ルーターへの応答が遅くなっています。 " + message
        issues.append({
            "part": "ルーターへの通信",
            "advice": "Wi-Fiの接続状況やルーターとの距離を確認しましょう。",
        })
    elif gateway_level == "unknown" and external_level == "unknown":
        message = "ルーター・外部通信ともに応答を確認できません。"

    if external_level == "warning":
        issues.append({
            "part": "外部への通信",
            "advice": "他の端末でも同じ通信不調が起きているか確認しましょう。",
        })

    return {
        "level": "warning" if issues else external_level,
        "message": message,
        "issues": issues,
        "gateway_level": gateway_level,
        "external_level": external_level,
    }


@app.route("/")
def index():
    return render_template(
        "index.html",
        services=SERVICES,
        limits={
            "pc": {key: rule["limit"] for key, rule in PC_RULES.items()},
            "network": PING_LIMITS,
        },
    )


@app.route("/api/pc")
def pc_api():
    pc = get_pc_info()
    pc["diagnosis"] = diagnose_pc(pc)
    return jsonify(pc)


@app.route("/api/network")
def network_api():
    network = get_network_info()
    network["diagnosis"] = diagnose_network(network)
    return jsonify(network)


@app.route("/api/service/<name>")
def check_service(name):
    service = SERVICES.get(name)
    if service is None:
        return jsonify({"error": "未対応のサービス"}), 400

    connection = http.client.HTTPSConnection(service["host"], timeout=4)

    try:
        start = time.perf_counter()

        connection.request("GET", "/")
        response = connection.getresponse()

        elapsed = round((time.perf_counter() - start) * 1000)

        if 200 <= response.status < 400:
            level = "normal"
            message = "応答あり"

        elif response.status >= 500:
            level = "warning"
            message = "サーバーエラー"

        else:
            level = "unknown"
            message = "判定不能"

        return jsonify({
            "level": level,
            "message": message,
            "time": elapsed,
            "status": response.status
        })

    except (OSError, http.client.HTTPException):

        return jsonify({
            "level": "unknown",
            "message": "接続確認不可",
            "time": None,
            "status": None
        })

    finally:
        connection.close()

if __name__ == "__main__":
    server = make_server(
        "127.0.0.1",
        5000,
        app,
        threaded=True
    )

    print("かんたんPC診断を起動しました。")
    print("終了する場合はこのウィンドウを閉じてください。")

    webbrowser.open("http://127.0.0.1:5000")

    server.serve_forever()

