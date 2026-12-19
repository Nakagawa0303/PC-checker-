import psutil
import subprocess
import re
import webbrowser
import http.client
import time

from werkzeug.serving import make_server

from flask import Flask, render_template, jsonify

app = Flask(__name__)

def get_pc_info():
    cpu = psutil.cpu_percent(interval=1)
    memory = psutil.virtual_memory()
    disk = psutil.disk_usage("C:/")

    return {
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

            if len(parts) == 5:
                if parts[:2] == ["0.0.0.0", "0.0.0.0"]:
                    if re.fullmatch(r"\d+\.\d+\.\d+\.\d+", parts[2]):
                        if parts[4].isdigit():
                            routes.append((int(parts[4]), parts[2]))

        if routes:
            return min(routes)[1]

    except (subprocess.TimeoutExpired, OSError):
        pass

    return None


def get_network_info():
    gateway = get_gateway()

    return {
        "gateway_ping": measure_ping(gateway) if gateway else None,
        "cloudflare_ping": measure_ping("1.1.1.1"),
        "google_ping": measure_ping("8.8.8.8")
    }

def diagnose_pc(pc):
    issues = []

    if pc["cpu_percent"] >= 90:
        issues.append("CPUの負荷が高くなっています。")

    if pc["memory_percent"] >= 90:
        issues.append("メモリ不足の可能性があります。")

    if pc["disk_percent"] >= 95:
        issues.append("ストレージの空き容量が不足しています。")

    if issues:
        return {
            "level": "warning",
            "message": " ".join(issues)
        }

    return {
        "level": "normal",
        "message": "計測したPC項目に目立った異常はありません。"
    }


def diagnose_network(network):
    gateway = network["gateway_ping"]

    values = [
        network["cloudflare_ping"],
        network["google_ping"]
    ]

    if all(v is None for v in values):
        if gateway is None:
            message = "ルーター・外部通信ともに応答を確認できません。"
        else:
            message = "ルーターには応答がありますが、外部への応答を確認できません。"

        return {
            "level": "unknown",
            "message": message
        }

    if all(v is None or v >= 100 for v in values):
        if gateway is not None and gateway >= 30:
            message = "ローカルネットワークを含む通信遅延の可能性があります。"
        else:
            message = "外部への通信経路に問題がある可能性があります。"

        return {
            "level": "warning",
            "message": message
        }

    if any(v is None or v >= 100 for v in values):
        return {
            "level": "warning",
            "message": "一部の外部通信先への応答に注意が必要です。"
        }

    return {
        "level": "normal",
        "message": "計測した外部通信先への応答は良好です。"
    }


@app.route("/")
def index():
    return render_template("index.html")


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

services = {
    "youtube": "www.youtube.com",
    "google": "www.google.com",
    "github": "github.com",
    "discord": "discord.com",
    "steam": "store.steampowered.com",
    "x": "x.com"
}


@app.route("/api/service/<name>")
def check_service(name):

    if name not in services:
        return jsonify({"error": "未対応のサービス"}), 400

    host = services[name]
    connection = http.client.HTTPSConnection(host, timeout=4)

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

