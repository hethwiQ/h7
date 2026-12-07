(function () {
    "use strict";

    // =====================================================================
    // 1. LIVE MID-SESSION OFFLINE DETECTOR
    // =====================================================================
    var offlineOverlay = document.getElementById("h7-offline-overlay");
    var offlineMsg = document.getElementById("h7-offline-msg");

    function showOffline() {
        if (!offlineOverlay) return;
        if (offlineMsg) {
            offlineMsg.textContent = "Network uplink dropped mid-session. Your keys remain safe in RAM — waiting for signal to return...";
        }
        offlineOverlay.classList.add("visible");
    }

    function showOnline() {
        if (!offlineOverlay || !offlineOverlay.classList.contains("visible")) return;
        if (offlineMsg) {
            offlineMsg.textContent = ">> CARRIER RESTORED. RESYNCING ENCRYPTED RELAY...";
        }
        setTimeout(function () {
            offlineOverlay.classList.remove("visible");
        }, 700);
    }

    window.addEventListener("offline", showOffline);
    window.addEventListener("online", showOnline);
    if (!navigator.onLine) showOffline();

    // =====================================================================
    // 2. SNAPPY H7 BOOT SEQUENCE
    // =====================================================================
    var overlay = document.getElementById("h7-boot-overlay");
    var logEl = document.getElementById("h7-boot-log");
    if (!overlay || !logEl) return;

    try {
        if (sessionStorage.getItem("h7_tab_token")) {
            overlay.remove();
            return;
        }
    } catch (e) {}

    var finished = false;
    var cursor = document.createElement("span");
    cursor.className = "boot-cursor";

    function finishBoot() {
        if (finished) return;
        finished = true;
        window.removeEventListener("keydown", skipHandler, true);
        overlay.classList.add("boot-hidden");
        setTimeout(function () {
            if (overlay.parentNode) overlay.remove();
        }, 360);
    }

    function skipHandler(e) {
        if (finished) return;
        if (e.key === "Enter" || e.key === " " || e.key === "Escape") {
            e.stopImmediatePropagation();
            e.preventDefault();
            finishBoot();
        }
    }

    window.addEventListener("keydown", skipHandler, true);
    overlay.addEventListener("click", finishBoot, { once: true });

    var sequence = [
        { text: "systemctl start h7-commsd", typed: true, prompt: true, delay: 130 },
        { text: "● h7-commsd.service - H7 Ephemeral Encrypted Relay", cls: "", delay: 90 },
        { text: "  Cipher : AES-256-GCM // HKDF-SHA256 // /pq ML-KEM-1024", cls: "boot-dim", delay: 85 },
        { text: "  Guard  : H7-ATP v2.0 <!-?> [ARMED] // Ed25519 Signed", cls: "boot-dim", delay: 90 },
        { text: "  Route  : ghost-node-07 -> #comms (TTL: 24H, /dev/null)", cls: "boot-dim", delay: 100 },
        { text: "mount --ephemeral /mnt/rendezvous", typed: true, prompt: true, delay: 130 },
        { buffer: true }
    ];

    var idx = 0;

    function runBufferAnimation() {
        if (finished) return;
        var line = document.createElement("div");
        line.className = "boot-line";
        logEl.appendChild(line);

        var frames = [
            "CONNECTION BUFFERING [##--------] 20%",
            "CONNECTION BUFFERING [#####-----] 52%",
            "CONNECTION BUFFERING [########--] 84%",
            "CONNECTION BUFFERING [##########] 100%"
        ];
        var f = 0;
        line.textContent = frames[0];
        line.appendChild(cursor);

        var timer = setInterval(function () {
            if (finished) { clearInterval(timer); return; }
            f++;
            if (f < frames.length) {
                line.textContent = frames[f];
                line.appendChild(cursor);
            } else {
                clearInterval(timer);
                setTimeout(function () {
                    if (finished) return;
                    var okLine = document.createElement("div");
                    okLine.className = "boot-line boot-ok";
                    okLine.textContent = ">> CONNECTION SUCCESSFUL. TERMINAL READY <?>";
                    okLine.appendChild(cursor);
                    logEl.appendChild(okLine);
                    setTimeout(finishBoot, 450);
                }, 150);
            }
        }, 160);
    }

    function nextStep() {
        if (finished) return;
        if (idx >= sequence.length) { finishBoot(); return; }

        var step = sequence[idx++];
        if (step.buffer) { runBufferAnimation(); return; }

        var line = document.createElement("div");
        line.className = "boot-line" + (step.cls ? " " + step.cls : "");
        logEl.appendChild(line);

        if (step.typed) {
            if (step.prompt) {
                var p = document.createElement("span");
                p.className = "sys-prompt";
                p.textContent = ">";
                line.appendChild(p);
            }
            line.appendChild(cursor);
            var c = 0;
            var typer = setInterval(function () {
                if (finished) { clearInterval(typer); return; }
                if (c < step.text.length) {
                    cursor.insertAdjacentText("beforebegin", step.text.charAt(c++));
                } else {
                    clearInterval(typer);
                    setTimeout(nextStep, step.delay);
                }
            }, 18);
        } else {
            line.textContent = step.text;
            line.appendChild(cursor);
            setTimeout(nextStep, step.delay);
        }
    }

    nextStep();
})();