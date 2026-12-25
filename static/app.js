const limits = JSON.parse(document.getElementById("diagnosis-limits").textContent);
const historyWindow = 60000;
const statusLabels = {
    normal: "良好",
    warning: "注意",
    unknown: "判定不能"
};
const measurements = {
    pc: {
        history: [],
        lastSuccess: null,
        diagnosis: null,
        error: "PC情報を取得できませんでした。"
    },
    network: {
        history: [],
        lastSuccess: null,
        failed: false,
        diagnosis: null,
        error: "通信情報を取得できませんでした。"
    }
};

function toggleSidebar() {
    const sidebar = document.getElementById("sidebar");
    const button = document.getElementById("menu-button");

    sidebar.hidden = !sidebar.hidden;
    button.setAttribute("aria-expanded", String(!sidebar.hidden));
}

function switchPage(page) {
    for (const name of ["overview", "details"]) {
        const selected = name === page;
        const button = document.getElementById("tab-" + name);

        document.getElementById("page-" + name).hidden = !selected;
        button.classList.toggle("active", selected);
        button.setAttribute("aria-pressed", selected);
    }

    if (page === "details") {
        renderNetworkHistory();
    }
}

function setText(id, value) {
    document.getElementById(id).textContent = value;
}

function setStatus(id, level, text) {
    const element = document.getElementById(id);
    element.className = level;
    element.textContent = text;
}

function setNode(name, level, text) {
    document.getElementById("route-" + name).className = "route-node " + level;
    setText("route-" + name + "-text", text);
}

function updateSummary() {
    const pc = measurements.pc.diagnosis;
    const network = measurements.network.diagnosis;
    const pcWarning = pc?.level === "warning";
    const networkWarning = network?.level === "warning";
    const unavailable = pc?.level === "unknown" || network?.level === "unknown";
    const pending = !pc || !network;

    if (pcWarning && networkWarning) {
        setStatus("overall-status", "warning", "PCと通信の両方に注意が必要です");
    } else if (pcWarning) {
        setStatus("overall-status", "warning", "PCの状態を確認してください");
    } else if (networkWarning) {
        setStatus("overall-status", "warning", "通信状態に注意が必要です");
    } else if (pending) {
        setStatus("overall-status", "unknown", "診断中...");
    } else if (unavailable) {
        setStatus("overall-status", "unknown", "一部の情報を取得できません");
    } else {
        setStatus("overall-status", "normal", "現在、目立った異常はありません");
    }

    const issues = [...(pc?.issues ?? []), ...(network?.issues ?? [])];
    const problem = document.getElementById("problem-parts");
    problem.hidden = issues.length === 0;
    problem.textContent = issues.length
        ? "注意が必要な項目：" + issues.map(issue => issue.part).join("・")
        : "";

    let advice = issues[0]?.advice;
    if (!advice) {
        if (unavailable) {
            advice = "一部の測定結果を取得できません。接続状況を確認してください。";
        } else if (pending) {
            advice = "PCと通信の状態を確認しています。";
        } else {
            advice = pc.advice ??
                "動作が重い場合は、利用中のサービスの障害情報も確認してみましょう。";
        }
    }
    setText("advice", advice);
}

function clock(time) {
    return new Date(time).toLocaleTimeString("ja-JP");
}

async function fetchJSON(url) {
    const response = await fetch(url, {
        cache: "no-store",
        signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) {
        throw new Error("取得失敗");
    }
    return response.json();
}

function recentHistory(group, now) {
    const measurement = measurements[group];
    measurement.history = measurement.history.filter(
        point => point.time >= now - historyWindow
    );
    return measurement.history;
}

async function pollMeasurement(group, interval, render) {
    const measurement = measurements[group];
    try {
        let data = null;
        try {
            data = await fetchJSON("/api/" + group);
        } catch {
            // APIの取得失敗は計測値の「応答なし」と区別する。
        }

        const now = Date.now();
        if (data) {
            const point = {time: now};
            for (const key of Object.keys(limits[group])) {
                point[key] = data[key];
            }
            measurement.history.push(point);
            measurement.lastSuccess = now;
        }

        measurement.failed = !data;
        measurement.diagnosis = data?.diagnosis ?? {
            level: "unknown",
            message: measurement.error,
            issues: []
        };

        const {level, message} = measurement.diagnosis;
        setStatus(group + "-status", level, statusLabels[level]);
        setText(group + "-message", message);

        const lastSuccess = measurement.lastSuccess;
        const updateText = data
            ? "最終更新 " + clock(lastSuccess)
            : "更新失敗" + (lastSuccess === null ? "" : "（最終取得 " + clock(lastSuccess) + "）");
        setText(group + "-measurement-time", updateText);
        if (group === "pc") {
            setText("last-update", "PC " + updateText);
        }

        render(data, recentHistory(group, now), now);
        updateSummary();
    } finally {
        setTimeout(() => pollMeasurement(group, interval, render), interval);
    }
}

function showMetric(name, value) {
    setText(name + "-value", value == null ? "--" : value + "%");
    const bar = document.getElementById(name + "-bar");
    bar.hidden = value == null;
    if (value != null) {
        bar.value = value;
    }
}

function renderPC(data) {
    showMetric("cpu", data?.cpu_percent);
    showMetric("gpu", data?.gpu_percent);
    const gpu = data?.gpu_percent == null ? "取得不可" : data.gpu_percent + "%";
    setText("pc-load", data ? "CPU " + data.cpu_percent + "%　GPU（3D）" + gpu : "");
    const memory = [];
    if (data?.gpu_dedicated_mib != null) memory.push("専用 " + data.gpu_dedicated_mib + " MiB");
    if (data?.gpu_shared_mib != null) memory.push("共有 " + data.gpu_shared_mib + " MiB");
    setText("gpu-detail", data && data.gpu_percent == null
        ? "この環境ではGPUの3D使用率を取得できません。"
        : memory.length ? "GPUメモリ使用量　" + memory.join(" / ") : "");
    showMetric("memory", data?.memory_percent);
    showMetric("disk", data?.disk_percent);

    setText("memory-detail", data
        ? "利用可能: " + data.memory_available + " / " + data.memory_total + " GB"
        : "");
    setText("disk-detail", data
        ? "空き容量: " + data.disk_free + " / " + data.disk_total + " GB"
        : "");

    const level = measurements.pc.diagnosis.level;
    setNode("pc", level, statusLabels[level]);
}

function formatPing(value) {
    return value === null ? "応答なし" : value + " ms";
}

function renderNetwork(data, history, now) {
    setText("cloudflare-ping", data ? formatPing(data.cloudflare_ping) : "取得失敗");
    setText("google-ping", data ? formatPing(data.google_ping) : "取得失敗");

    if (data) {
        const {gateway_level: gateway, external_level: external} = data.diagnosis;
        setNode("gateway", gateway, formatPing(data.gateway_ping));
        setNode("internet", external, statusLabels[external]);
    } else {
        setNode("gateway", "unknown", "取得失敗");
        setNode("internet", "unknown", "取得失敗");
    }

    renderNetworkHistory(history, now);
}

function renderNetworkHistory(history, now = Date.now()) {
    history ??= recentHistory("network", now);
    drawGraph(history, now);
    updateStatistics(history);
}

function drawGraph(history, now) {
    const canvas = document.getElementById("ping-chart");
    const ctx = canvas.getContext("2d");
    const w = canvas.width;
    const h = canvas.height;

    ctx.clearRect(0, 0, w, h);
    const values = history
        .flatMap(point => [point.cloudflare_ping, point.google_ping])
        .filter(Number.isFinite);
    const max = Math.max(limits.network.cloudflare_ping, ...values);

    ctx.font = "11px sans-serif";
    ctx.fillStyle = "#777";
    ctx.lineWidth = 1;

    for (let i = 0; i <= 4; i++) {
        const y = 10 + i * (h - 30) / 4;
        ctx.strokeStyle = "#eeeeee";
        ctx.beginPath();
        ctx.moveTo(40, y);
        ctx.lineTo(w - 10, y);
        ctx.stroke();
        ctx.fillText(Math.round(max * (4 - i) / 4), 0, y + 4);
    }

    function drawLine(key, color) {
        ctx.strokeStyle = color;
        ctx.fillStyle = color;
        ctx.lineWidth = 2;

        let previous = null;
        for (const point of history) {
            const value = point[key];
            if (value === null) {
                previous = null;
                continue;
            }

            const x = 40 + (1 - (now - point.time) / historyWindow) * (w - 50);
            const y = h - 20 - value / max * (h - 30);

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

    drawLine("google_ping", "#a0a8b0");
    drawLine("cloudflare_ping", "#306da8");
}

function roundedAverage(values) {
    return values.length
        ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length)
        : null;
}

function formatStatistic(value, limit) {
    if (value === null) return "判定不能";
    return (value < limit ? "良好 " : "注意 ") + value + " ms";
}

function updateStatistics(history) {
    if (history.length < 3) {
        const status = measurements.network.failed ? "判定不能" : "計測中";
        for (const id of ["latency", "jitter", "packet-loss"]) {
            setText(id, status);
        }
        return;
    }

    const values = history.map(point => point.cloudflare_ping);
    const successful = values.filter(Number.isFinite);
    const loss = Math.round((values.length - successful.length) / values.length * 100);
    const differences = [];
    for (let i = 1; i < values.length; i++) {
        if (values[i] !== null && values[i - 1] !== null) {
            differences.push(Math.abs(values[i] - values[i - 1]));
        }
    }

    setText("latency", formatStatistic(roundedAverage(successful), limits.network.cloudflare_ping));
    setText("jitter", formatStatistic(roundedAverage(differences), 20));
    setText("packet-loss", (loss === 0 ? "良好 " : "注意 ") + loss + "%");
}

function resetService() {
    setNode("service", "unknown", "未測定");
    setText("route-service-name", "利用先サービス");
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
    setText("route-service-name", name);
    setNode("service", "unknown", "確認中");
    setText("service-result", "");

    try {
        const data = await fetchJSON("/api/service/" + service);
        setNode("service", data.level, data.message);

        let message = name + "の状態を判定できませんでした。";
        if (data.level === "normal") {
            message = name + "のWebサイトから応答がありました（" + data.time + " ms）";
        } else if (data.level === "warning") {
            message = name + "側でエラーが発生している可能性があります。";
        }
        setText("service-result", message);
    } catch {
        setNode("service", "unknown", "取得失敗");
        setText("service-result", "診断結果を取得できませんでした。");
    } finally {
        button.disabled = false;
        select.disabled = false;
        button.textContent = "接続を確認";
    }
}

const reportMetrics = {
    pc: {
        cpu_percent: "CPU使用率",
        gpu_percent: "GPU（3D）使用率",
        memory_percent: "メモリ使用率",
        disk_percent: "ストレージ使用率"
    },
    network: {
        gateway_ping: "ルーター応答",
        cloudflare_ping: "Cloudflare応答",
        google_ping: "Google応答"
    }
};

function reportPeaks(group, history, unit) {
    const results = [];
    for (const [key, name] of Object.entries(reportMetrics[group])) {
        let peak = null;
        for (const point of history) {
            const value = point[key];
            if (Number.isFinite(value) && value >= limits[group][key] &&
                (!peak || value >= peak[key])) {
                peak = point;
            }
        }
        if (peak) {
            results.push(clock(peak.time) + "　" + name + " 最大" + peak[key] + unit);
        }
    }
    return results;
}

function buildReport(pc, net) {
    if (!pc.length && !net.length) {
        return "直近60秒に記録がありません。計測中か確認してください。";
    }

    const results = [...reportPeaks("pc", pc, "%"), ...reportPeaks("network", net, " ms")];
    const missed = net.filter(
        point => point.cloudflare_ping === null || point.google_ping === null
    ).length;
    if (missed) {
        results.push("外部の測定先で応答を確認できなかった回数　" + missed + " / " + net.length + "回");
    }
    if (!results.length) {
        results.push("取得できた範囲では、目立つ高負荷や遅延はありません。");
    }
    if (!pc.length) {
        results.push("PCの計測記録がありません。");
    }
    if (!net.length) {
        results.push("通信の計測記録がありません。");
    }

    return "直近60秒　PC " + pc.length + "回・通信 " + net.length + "回\n\n"
        + results.join("\n");
}

function investigate() {
    const now = Date.now();
    setText("investigation-result", buildReport(recentHistory("pc", now), recentHistory("network", now)));
    document.getElementById("investigation").showModal();
}

pollMeasurement("pc", 1000, renderPC);
pollMeasurement("network", 5000, renderNetwork);
