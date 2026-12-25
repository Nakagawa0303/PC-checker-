import unittest

import app
import gpu


class GpuTests(unittest.TestCase):
    def test_busiest_3d_engine_and_matching_memory(self):
        a, b = "luid_0x0_0x1_phys_0", "luid_0x0_0x2_phys_0"
        engines = {
            f"pid_1_{a}_eng_0_engtype_3d": 35,
            f"pid_2_{a}_eng_0_engtype_3d": 50,
            f"pid_3_{a}_eng_1_engtype_3d": 40,
            f"pid_4_{b}_eng_0_engtype_3d": 80,
            f"pid_5_{b}_eng_1_engtype_copy": 95,
        }
        self.assertEqual(gpu.gpu_metrics(engines, {a: 2**21, b: 2**20}, {}), {
            "gpu_percent": 85, "gpu_dedicated_mib": 2, "gpu_shared_mib": None,
        })

    def test_unavailable_and_high_gpu(self):
        pc = dict(cpu_percent=15, memory_percent=50, disk_percent=10)
        pc.update(gpu.gpu_metrics({}, {}, {}))
        self.assertIsNone(pc["gpu_percent"])
        self.assertEqual(app.diagnose_pc(pc)["level"], "normal")
        pc["gpu_percent"] = 95
        self.assertEqual(app.diagnose_pc(pc)["issues"][0]["part"], "GPU（3D）")
