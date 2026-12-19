const pcHistory = [];
function toggleSidebar() {
    const sidebar = document.getElementById("sidebar");
    const button = document.getElementById("menu-button");

    sidebar.hidden = !sidebar.hidden;

    button.setAttribute(
        "aria-expanded",
        String(!sidebar.hidden)
    );
}
let latestPC = null;
let latestNetwork = null;
function switchPage(page) {
    const pages = ["overview", "details"];

    for (const name of pages) {
        const selected = name === page;

        document.getElementById(
            "page-" + name
        ).hidden = !selected;

        const button = document.getElementById(
            "tab-" + name
        );

        button.classList.toggle("active", selected);

        button.setAttribute("aria-pressed", selected);
    }
}

const diagnosisState = {
    pc: null,
    network: null
};

function updateOverallStatus() {
    const overall = document.getElementById("overall-status");

    const pc = diagnosisState.pc;
    const network = diagnosisState.network;

    if (pc === null || network === null) {
        overall.textContent = "診断中...";
        overall.className = "unknown";
        return;
    }

    if (pc === "warning" && network === "warning") {
        overall.textContent = "PCと通信の両方に注意が必要です";
        overall.className = "warning";

    } else if (pc === "warning") {
        overall.textContent = "PCの状態を確認してください";
        overall.className = "warning";

    } else if (network === "warning") {
        overall.textContent = "通信状態に注意が必要です";
        overall.className = "warning";

    } else if (pc === "unknown" || network === "unknown") {
        overall.textContent = "一部の情報を取得できません";
        overall.className = "unknown";

    } else {
        overall.textContent = "現在、目立った異常はありません";
        overall.className = "normal";
    }
}

function setText(id, value) {
    document.getElementById(id).textContent = value;
}

function showDiagnosis(prefix, diagnosis) {
    const status = document.getElementById(
        prefix + "-status"
    );

    const labels = {
        normal: "良好",
        warning: "注意",
        unknown: "判定不能"
    };

    status.textContent = labels[diagnosis.level];
    status.className = diagnosis.level;

    setText(prefix + "-message", diagnosis.message);

    if (prefix === "pc") {
        setNode("pc", diagnosis.level, labels[diagnosis.level]);
    }

    diagnosisState[prefix] = diagnosis.level;

    updateOverallStatus();
    updateAdvice();
}

function showMetric(name, value) {
    setText(name + "-value", value + "%");
    document.getElementById(name + "-bar").value = value;
}

async function updatePC() {
    try {
        const response = await fetch("/api/pc");
        const data = await response.json();
        latestPC = data;
        pcHistory.push({
    time: Date.now(),
    cpu: data.cpu_percent,
    memory: data.memory_percent
});

while (
    pcHistory.length > 0 &&
    Date.now() - pcHistory[0].time > 60000
) {
    pcHistory.shift();
}
        setText(
    "last-update",
    "PC最終更新 " + new Date().toLocaleTimeString("ja-JP")
);

        showMetric("cpu", data.cpu_percent);
        showMetric("memory", data.memory_percent);
        showMetric("disk", data.disk_percent);

        setText(
            "memory-detail",
            "利用可能: " + data.memory_available +
            " / " + data.memory_total + " GB"
        );

        setText(
            "disk-detail",
            "空き容量: " + data.disk_free +
            " / " + data.disk_total + " GB"
        );

        showDiagnosis("pc", data.diagnosis);

    } catch {
        showDiagnosis("pc", {
            level: "unknown",
            message: "PC情報を取得できませんでした。"
        });
    }

    setTimeout(updatePC, 1000);
}

function formatPing(value) {
    return value === null ? "応答なし" : value + " ms";
}

let pingHistory = [];

function setNode(name, level, text) {
    document.getElementById("route-" + name).className =
        "route-node " + level;

    setText("route-" + name + "-text", text);
}

function pingLevel(value, limit) {
    if (value === null) return "unknown";
    return value >= limit ? "warning" : "normal";
}

function drawGraph() {
    const canvas = document.getElementById("ping-chart");
    const ctx = canvas.getContext("2d");

    const w = canvas.width;
    const h = canvas.height;
    const now = Date.now();

    ctx.clearRect(0, 0, w, h);

    const values = pingHistory
        .flatMap(p => [p.cloudflare, p.google])
        .filter(v => v !== null);

    const max = Math.max(100, ...values);

    // 背景の目盛り
    ctx.font = "11px sans-serif";
    ctx.fillStyle = "#777";

    for (let i = 0; i <= 4; i++) {
        const y = 10 + i * (h - 30) / 4;

        ctx.strokeStyle = "#eeeeee";
        ctx.beginPath();
        ctx.moveTo(40, y);
        ctx.lineTo(w - 10, y);
        ctx.stroke();

        ctx.fillText(
            Math.round(max * (4 - i) / 4),
            0, y + 4
        );
    }

    // 通信先ごとの折れ線
    function drawLine(key, color) {
        ctx.strokeStyle = color;
        ctx.fillStyle = color;
        ctx.lineWidth = 2;

        let previous = null;

        for (const point of pingHistory) {
            const value = point[key];

            if (value === null) {
                previous = null;
                continue;
            }

            const x = 40 +
                (point.time - (now - 60000)) / 60000 *
                (w - 50);

            const y = h - 20 -
                value / max * (h - 30);

            if (previous) {
                ctx.beginPath();
                ctx.moveTo(previous.x, previous.y);
                ctx.lineTo(x, y);
                ctx.stroke();
            }

            ctx.beginPath();
            ctx.arc(x, y, 2, 0, Math.PI * 2);
            ctx.fill();

            previous = {x, y};
        }
    }

    drawLine("google", "#a0a8b0");
    drawLine("cloudflare", "#306da8");
}

function updateStatistics() {
    const values = pingHistory.map(p => p.cloudflare);
    const successful = values.filter(v => v !== null);

    if (values.length < 3) {
        setText("latency", "計測中");
        setText("jitter", "計測中");
        setText("packet-loss", "計測中");
        return;
    }

    const loss = Math.round(
        (values.length - successful.length) /
        values.length * 100
    );

    const average = successful.length
        ? Math.round(successful.reduce((a, b) => a + b, 0) /
          successful.length)
        : null;

    let differences = [];

    for (let i = 1; i < values.length; i++) {
        if (values[i] !== null && values[i - 1] !== null) {
            differences.push(Math.abs(values[i] - values[i - 1]));
        }
    }

    const jitter = differences.length
        ? Math.round(differences.reduce((a, b) => a + b, 0) /
          differences.length)
        : null;

    setText("latency", average === null
        ? "判定不能"
        : (average < 100 ? "良好 " : "注意 ") + average + " ms");

    setText("jitter", jitter === null
        ? "判定不能"
        : (jitter < 20 ? "良好 " : "注意 ") + jitter + " ms");

    setText("packet-loss", (loss === 0 ? "良好 " : "注意 ") + loss + "%");
}

async function updateNetwork() {
    try {
        const response = await fetch("/api/network");
        const data = await response.json();
        latestNetwork = data;

        setText("cloudflare-ping", formatPing(data.cloudflare_ping));
        setText("google-ping", formatPing(data.google_ping));

        showDiagnosis("network", data.diagnosis);

        setNode(
            "gateway",
            pingLevel(data.gateway_ping, 30),
            formatPing(data.gateway_ping)
        );

        setNode(
            "internet",
            data.diagnosis.level,
            data.diagnosis.level === "normal" ? "良好" : "要確認"
        );

        pingHistory.push({
    time: Date.now(),
    gateway: data.gateway_ping,
    cloudflare: data.cloudflare_ping,
    google: data.google_ping
});

        pingHistory = pingHistory.filter(
            p => Date.now() - p.time <= 60000
        );

        drawGraph();
        updateStatistics();

    } catch {
        showDiagnosis("network", {
            level: "unknown",
            message: "通信情報を取得できませんでした。"
        });

        setNode("gateway", "unknown", "取得失敗");
        setNode("internet", "unknown", "取得失敗");
    }

    setTimeout(updateNetwork, 5000);
}

updatePC();
updateNetwork();

function updateAdvice() {
    const parts = [];
    const advice = [];

    const pc = latestPC;
    const network = latestNetwork;

    const problem = document.getElementById("problem-parts");

    if (pc && diagnosisState.pc !== "unknown") {

        if (pc.cpu_percent >= 90) {
            parts.push("CPU");
            advice.push(
                "使用していないアプリを閉じてみましょう。"
            );
        }

        if (pc.memory_percent >= 90) {
            parts.push("メモリ");
            advice.push(
                "不要なブラウザのタブを閉じてみましょう。"
            );
        }

        if (pc.disk_percent >= 95) {
            parts.push("ストレージ");
            advice.push(
                "不要なファイルを整理し、空き容量を確保しましょう。"
            );
        }
    }

    if (network && diagnosisState.network !== "unknown") {

        if (network.gateway_ping !== null &&
            network.gateway_ping >= 30) {

            parts.push("ルーターへの通信");

            advice.push(
                "Wi-Fiの接続状況やルーターとの距離を確認しましょう。"
            );
        }

        if (diagnosisState.network === "warning") {

            parts.push("外部への通信");

            advice.push(
                "他の端末でも同じ通信不調が起きているか確認しましょう。"
            );
        }
    }

    if (parts.length > 0) {
        problem.hidden = false;
        problem.textContent =
            "注意が必要な項目：" + parts.join("・");

        setText("advice", advice[0]);

    } else {
        problem.hidden = true;

        if (diagnosisState.pc === "unknown" ||
            diagnosisState.network === "unknown") {

            setText(
                "advice",
                "一部の測定結果を取得できません。接続状況を確認してください。"
            );

        } else if (!pc || !network) {

            setText(
                "advice",
                "PCと通信の状態を確認しています。"
            );

        } else if (pc.memory_percent >= 75) {

            setText(
                "advice",
                "メモリの残りは" + pc.memory_available +
                "GBです。動作が重い場合は不要なタブを閉じてみましょう。"
            );

        } else {

            setText(
                "advice",
                "動作が重い場合は、利用中のサービスの障害情報も確認してみましょう。"
            );
        }
    }
}

function resetService() {
    setNode("service", "unknown", "未測定");

    document.querySelector(
        "#route-service strong"
    ).textContent = "利用先サービス";

    setText("service-result", "");
}


async function checkService() {

    const select = document.getElementById("service-select");
    const button = document.getElementById("service-button");

    const service = select.value;
    const name = select.options[select.selectedIndex].text;

    button.disabled = true;
    select.disabled = true;
    button.textContent = "確認中...";

    document.querySelector(
        "#route-service strong"
    ).textContent = name;

    setNode("service", "unknown", "確認中");
    setText("service-result", "");

    try {

        const response = await fetch(
            "/api/service/" + service,
            {cache: "no-store"}
        );

        if (!response.ok) {
            throw new Error("取得失敗");
        }

        const data = await response.json();

        setNode("service", data.level, data.message);

        if (data.level === "normal") {

            setText(
                "service-result",
                name + "のWebサイトから応答がありました（" +
                data.time + " ms）"
            );

        } else if (data.level === "warning") {

            setText(
                "service-result",
                name + "側でエラーが発生している可能性があります。"
            );

        } else {

            setText(
                "service-result",
                name + "の状態を判定できませんでした。"
            );
        }

    } catch {

        setNode("service", "unknown", "取得失敗");

        setText(
            "service-result",
            "診断結果を取得できませんでした。"
        );

    } finally {

        button.disabled = false;
        select.disabled = false;
        button.textContent = "接続を確認";
    }
}
function buildReport(pc, net) {

    if (!pc.length && !net.length) {
        return "直近60秒に記録がありません。計測中か確認してください。";
    }

    const results = [];

    const clock = t => new Date(t).toLocaleTimeString("ja-JP");

    function check(rows, key, name, limit, unit) {

        const valid = rows.filter(
            p => Number.isFinite(p[key])
        );

        if (!valid.length) return;

        const peak = valid.reduce(
            (a, b) => a[key] > b[key] ? a : b
        );

        if (peak[key] >= limit) {
            results.push(
                `${clock(peak.time)}　${name} 最大${peak[key]}${unit}`
            );
        }
    }

    check(pc, "cpu", "CPU使用率", 90, "%");

    check(pc, "memory", "メモリ使用率", 90, "%");

    check(net, "gateway", "ルーター応答", 30, " ms");

    check(net, "cloudflare", "Cloudflare応答", 100, " ms");

    check(net, "google", "Google応答", 100, " ms");

    const missed = net.filter(
        p => p.cloudflare === null || p.google === null
    );

    if (missed.length) {
        results.push(
            `外部の測定先で応答を確認できなかった回数　${missed.length} / ${net.length}回`
        );
    }

    if (!results.length) {
        results.push(
            "取得できた範囲では、目立つ高負荷や遅延はありません。"
        );
    }

    if (!pc.length) {
        results.push("PCの計測記録がありません。");
    }

    if (!net.length) {
        results.push("通信の計測記録がありません。");
    }

    return `直近60秒　PC ${pc.length}回・通信 ${net.length}回\n\n`
        + results.join("\n");
}


function investigate() {

    const cutoff = Date.now() - 60000;

    const pc = pcHistory.filter(
        p => p.time >= cutoff
    );

    const net = pingHistory.filter(
        p => p.time >= cutoff
    );

    setText(
        "investigation-result",
        buildReport(pc, net)
    );

    document.getElementById("investigation").showModal();
}