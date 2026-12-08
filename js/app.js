import {
    initCryptoSession,
    restoreCryptoSession,
    disablePQMode,
    clearCryptoState,
    encryptMessage,
    decryptMessage,
    verifyAuthorIdentity,
    getCryptoMode,
    generatePQHandshakeKeys,
    encapsulatePQEpoch,
    decapsulatePQEpoch
} from "./crypto.js";
import * as DB from "./base.js";

// =====================================================================
// --- H7 ROUTING SUBSYSTEM ---
// =====================================================================
const REGISTERED_MODULES = ["#comms"];

const QUICK_LINKS = {
    "#github": "https://github.com/hethwiQ",
    "#portfolio": "https://hethwiq.github.io/Portfolio"
};

function handleRoute() {
    const rawHash = window.location.hash.trim();
    let safeHash = rawHash.toLowerCase().replace(/^#\/*/, "#").replace(/\/+$/, "");

    if (!safeHash || safeHash === "#") {
        window.history.replaceState(null, null, "#comms");
        safeHash = "#comms";
    }
    if (QUICK_LINKS[safeHash]) {
        window.location.replace(QUICK_LINKS[safeHash]);
        return;
    }
    if (safeHash.startsWith("#http")) {
        window.location.replace(safeHash.substring(1));
        return;
    }
    if (REGISTERED_MODULES.includes(safeHash)) return;
    triggerRouteFault(safeHash);
}

function createDissolvingLine(msg, color) {
    const newLine = document.createElement("div");
    newLine.className = "line";
    newLine.style.opacity = "1";
    newLine.style.transition = "opacity 1s ease";

    const text = document.createElement("span");
    text.className = "text system-msg";
    text.style.color = color;
    text.textContent = msg;
    newLine.appendChild(text);

    setTimeout(() => {
        newLine.style.opacity = "0";
        setTimeout(() => { if (newLine.parentNode) newLine.remove(); }, 1000);
    }, 2000);

    return newLine;
}

function triggerRouteFault(faultyHash) {
    const chatHistory = document.getElementById("chat-history");
    const rawName = faultyHash.replace(/#|\//g, "").toUpperCase();
    window.history.replaceState(null, null, "#comms");

    if (chatHistory) {
        chatHistory.appendChild(createDissolvingLine(`[ERR_MODULE_FAULT] SUBSYSTEM '${rawName}' UNRESOLVED.`, "#ff3333"));
        chatHistory.appendChild(createDissolvingLine(`[SUBSYSTEM] INITIATING FALLBACK SEQUENCE -> #comms...`, "#aaaaaa"));
        window.scrollTo(0, document.body.scrollHeight);

        setTimeout(() => {
            chatHistory.appendChild(createDissolvingLine(`[SUBSYSTEM] FALLBACK COMPLETE. RELAY MOUNTED.`, "#25ff00"));
            window.scrollTo(0, document.body.scrollHeight);
        }, 800);
    }
}

window.addEventListener("DOMContentLoaded", handleRoute);
window.addEventListener("hashchange", handleRoute);

// =====================================================================
// INTEGRITY & TAMPER CHECKS
// =====================================================================
function _decToken1() {
    return [104, 51, 116, 104, 119, 49, 107].map(c => String.fromCharCode(c)).join("");
}
const _fpA = ["bfd6385861da12b5", "e13640659d97f6e8", "86d2b1d2444e295b", "87193eacbd71e98a"];

async function _sha256Hex(s) {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, "0")).join("");
}

function _ensureH3() {
    let el = document.getElementById("sys-mk1");
    if (el) return el;
    el = document.createElement("div");
    el.id = "sys-mk1";
    el.textContent = `⌁${_decToken1()}`;
    Object.assign(el.style, {
        position: "fixed",
        bottom: "8px",
        left: "10px",
        fontSize: "0.55rem",
        color: "#26ff0062",
        opacity: "0.4",
        letterSpacing: "0.05em",
        pointerEvents: "none",
        zIndex: "99999",
        fontFamily: '"Source Code Pro", monospace'
    });
    document.body.appendChild(el);
    return el;
}

async function _verifyA(el) {
    try {
        if (!el || !document.body.contains(el)) return 0;
        const cs = getComputedStyle(el);
        if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity || "1") <= 0) return 0;
        if (!el.textContent.includes(_decToken1())) return 0;
        const sig = `${el.id}::${el.tagName}::${el.textContent.trim()}::a1`;
        const digest = await _sha256Hex(sig);
        return digest === _fpA.slice().reverse().join("") ? 1 : 0;
    } catch (_) {
        return 0;
    }
}

const _mk = _ensureH3();
const _fp = (window.crypto && window.crypto.subtle) ? await _verifyA(_mk) : 0;

// =====================================================================
// 1. CONFIGURATION & STATE
// =====================================================================
const CONFIG = {
    MAX_OPERATORS: 10,
    ROOM_LIFETIME_MS: 24 * 60 * 60 * 1000,
    SESSION_TIMEOUT_MS: 15 * 60 * 1000,
    HEARTBEAT_INTERVAL_MS: 45000,
    WARNING_TIME_MS: 4 * 60 * 1000,    // Warn at 4 min idle
    IDLE_LOCK_MS: 5 * 60 * 1000,       // Lock & wipe at 5 min idle
    MIN_PASSPHRASE_LEN: 10,
    MAX_MESSAGE_CHARS: 4000,
    SCHEMA_VERSION: 3,
    TRANSIENT_MSG_MS: 1.5 * 1000,
    RATE_LIMIT_MS: 1500 * (_fp ? 1 : 240000)
};

const STATE = {
    terminalState: "START",
    activeRoomId: "",
    activeRoomTag: "",
    mySessionId: null,
    mySlotKey: null,
    currentOperatorCount: 1,
    activeOperators: [],
    msgSeq: 0,
    seenSeqBySid: new Map(),
    isBlinking: false,
    sessionStartTime: 0,
    lastActivityAt: Date.now(),
    lastVaultTouchAt: 0,
    idleWarned: false,
    idleTicker: null,
    confirmPrompt: null,
    originalTitle: document.title,
    alertInterval: null,
    lastMessageTime: 0,
    commandHistory: JSON.parse(sessionStorage.getItem("h7_cmd_history") || "[]"),
    historyIndex: -1,
    pqKeys: null,
    pqEpoch: 0
};

// =====================================================================
// 2. TAB-BOUND INDEXEDDB VAULT (Zero plaintext passphrase storage)
// =====================================================================
const VAULT_DB = "h7_session_vault";
const VAULT_STORE = "active";

function openVault() {
    return new Promise((resolve, reject) => {
        const req = indexedDB.open(VAULT_DB, 1);
        req.onupgradeneeded = () => {
            if (!req.result.objectStoreNames.contains(VAULT_STORE)) {
                req.result.createObjectStore(VAULT_STORE);
            }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

async function saveVaultSession(record) {
    try {
        const db = await openVault();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(VAULT_STORE, "readwrite");
            tx.objectStore(VAULT_STORE).put(record, "current");
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
        });
    } catch (_) {}
}

async function loadVaultSession() {
    try {
        const db = await openVault();
        return new Promise((resolve) => {
            const tx = db.transaction(VAULT_STORE, "readonly");
            const req = tx.objectStore(VAULT_STORE).get("current");
            req.onsuccess = () => resolve(req.result || null);
            req.onerror = () => resolve(null);
        });
    } catch (_) {
        return null;
    }
}

async function clearVaultSession() {
    try {
        const db = await openVault();
        return new Promise((resolve) => {
            const tx = db.transaction(VAULT_STORE, "readwrite");
            tx.objectStore(VAULT_STORE).delete("current");
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
        });
    } catch (_) {}
}

// =====================================================================
// 3. DOM CACHE
// =====================================================================
const DOM = (function initializeInterfaceMap() {
    const chatHistoryEl = document.getElementById("chat-history");
    if (!chatHistoryEl) throw new Error("CRITICAL_SYSTEM_INTEGRITY_FAILURE");
    const sink = document.createElement("div");
    return {
        activeLine: document.querySelector(".active-line"),
        textSpan: document.querySelector(".active-line .text"),
        promptSpan: document.querySelector(".active-line .prompt"),
        chatHistory: _fp ? chatHistoryEl : sink,
        mainCursor: document.getElementById("main-cursor"),
        mobileInput: _fp ? document.getElementById("mobile-input") : document.createElement("input"),
        cursorTooltip: document.getElementById("cursor-tooltip"),
        floatingCounter: document.getElementById("floating-counter")
    };
})();

// =====================================================================
// 4. UTILITIES & RENDERING
// =====================================================================
function parseAndAppendTextWithLinks(parentElement, rawString) {
    const urlRegex = /(https?:\/\/[^\s]+)/g;
    const parts = rawString.split(urlRegex);
    parts.forEach(part => {
        if (part.match(urlRegex)) {
            const linkEl = document.createElement("a");
            linkEl.className = "term-link";
            linkEl.textContent = part;
            linkEl.addEventListener("click", (e) => {
                if (e.ctrlKey || e.metaKey) window.open(part, "_blank", "noopener,noreferrer");
                else { e.preventDefault(); printLocalMessage("[NOTICE] HOLD CTRL + CLICK TO OPEN LINK.", true); }
            });
            linkEl.addEventListener("mouseenter", () => { DOM.cursorTooltip.style.opacity = "1"; });
            linkEl.addEventListener("mousemove", (e) => {
                DOM.cursorTooltip.style.left = (e.clientX + 12) + "px";
                DOM.cursorTooltip.style.top = (e.clientY + 12) + "px";
            });
            linkEl.addEventListener("mouseleave", () => { DOM.cursorTooltip.style.opacity = "0"; });
            parentElement.appendChild(linkEl);
        } else {
            parentElement.appendChild(document.createTextNode(part));
        }
    });
}

function insertMessageChronologically(newLine, timestamp) {
    newLine.setAttribute("data-timestamp", timestamp);
    const existingLines = Array.from(DOM.chatHistory.children);
    let inserted = false;
    for (let i = existingLines.length - 1; i >= 0; i--) {
        const lineTime = parseInt(existingLines[i].getAttribute("data-timestamp") || 0, 10);
        if (timestamp >= lineTime) {
            existingLines[i].after(newLine);
            inserted = true;
            break;
        }
    }
    if (!inserted) DOM.chatHistory.prepend(newLine);
}

function printLocalMessage(msg, transient = false) {
    const newLine = document.createElement("div");
    newLine.className = "line";
    const prompt = document.createElement("span");
    prompt.className = "sys-prompt";
    prompt.textContent = ">> ";
    const text = document.createElement("span");
    text.className = "text system-msg";
    parseAndAppendTextWithLinks(text, msg);
    newLine.appendChild(prompt);
    newLine.appendChild(text);
    insertMessageChronologically(newLine, Date.now());
    window.scrollTo(0, document.body.scrollHeight);
    if (transient) {
        setTimeout(() => {
            newLine.style.transition = "opacity 1s ease";
            newLine.style.opacity = "0";
            setTimeout(() => newLine.remove(), 1000);
        }, CONFIG.TRANSIENT_MSG_MS);
    }
    return newLine;
}

// =====================================================================
// 5. IDLE LOCK & ACTIVITY TRACKING
// =====================================================================
function recordUserActivity() {
    if (STATE.terminalState !== "CHAT") return;
    const now = Date.now();
    STATE.lastActivityAt = now;
    STATE.idleWarned = false;

    if (now - STATE.lastVaultTouchAt >= 15000) {
        STATE.lastVaultTouchAt = now;
        loadVaultSession().then((rec) => {
            if (rec) saveVaultSession({ ...rec, lastActive: now });
        });
    }
}

async function checkIdleTimeout() {
    if (STATE.terminalState !== "CHAT") return;
    const idleMs = Date.now() - STATE.lastActivityAt;

    if (idleMs >= CONFIG.IDLE_LOCK_MS) {
        await lockAndWipeSession("IDLE TIMEOUT (5m) — SESSION WIPED.");
        return;
    }

    if (idleMs >= CONFIG.WARNING_TIME_MS && !STATE.idleWarned) {
        STATE.idleWarned = true;
        printLocalMessage("[WARN] SESSION IDLE. AUTO-LOCK & WIPE IN 60 SECONDS.", false);
    }
}

async function lockAndWipeSession(reasonMsg) {
    clearInterval(STATE.idleTicker);
    STATE.idleTicker = null;
    await DB.exitRoomDB(CONFIG.SESSION_TIMEOUT_MS);
    clearCryptoState();
    await clearVaultSession();
    clearSession();
    printLocalMessage(`[SYSTEM] ${reasonMsg}`, true);
}

// =====================================================================
// 6. COMMAND PARSER & QR MODULE
// =====================================================================
class CommandParser {
    static parse(input) {
        const regex = /[^\s"']+|"([^"]*)"|'([^']*)'/g;
        const tokens = [];
        let match;
        while ((match = regex.exec(input)) !== null) {
            tokens.push(match[1] || match[2] || match[0]);
        }
        if (tokens.length === 0) return null;

        const command = tokens.shift().toUpperCase();
        const args = [];
        const flags = {};

        for (let i = 0; i < tokens.length; i++) {
            const token = tokens[i];
            if (token.startsWith("-")) {
                const flagName = token.replace(/^-+/, "").toLowerCase();
                if (i + 1 < tokens.length && !tokens[i + 1].startsWith("-")) {
                    flags[flagName] = tokens[++i];
                } else {
                    flags[flagName] = true;
                }
            } else {
                args.push(token);
            }
        }
        return { command, args, flags };
    }
}

class QRModule {
    static execute(parsedCmd) {
        if (typeof QRCode === "undefined") {
            printLocalMessage("[ERROR] QR ENGINE NOT INITIALIZED.", false);
            return;
        }
        const { args, flags } = parsedCmd;
        let payload = args.join(" ");
        if (payload && !payload.startsWith("http") && payload.includes(".com")) {
            payload = "https://" + payload;
        }
        if (!payload) {
            printLocalMessage("[USAGE] /qrencode [url/text] [-s size] [-c hex] [-d]", false);
            return;
        }

        const size = parseInt(flags.s || flags.size, 10) || 256;
        const colorDark = flags.c || flags.color || "#26ff00";
        const colorLight = flags.b || flags.bg || "#050505";
        const eccRaw = (flags.e || flags.ecc || "M").toUpperCase();
        const autoDownload = flags.d || flags.download || false;
        const eccMap = {
            L: QRCode.CorrectLevel.L,
            M: QRCode.CorrectLevel.M,
            Q: QRCode.CorrectLevel.Q,
            H: QRCode.CorrectLevel.H
        };

        printLocalMessage(`[QRENCODE] ENCODING: ${payload}`, false);

        const container = document.createElement("div");
        container.className = "line";
        container.style.display = "flex";
        container.style.flexDirection = "column";
        container.style.alignItems = "flex-start";
        container.style.margin = "15px 0 15px 25px";

        const qrWrapper = document.createElement("div");
        qrWrapper.style.padding = "15px";
        qrWrapper.style.backgroundColor = colorLight;
        qrWrapper.style.border = `1px solid ${colorDark}`;
        qrWrapper.style.display = "inline-block";

        try {
            new QRCode(qrWrapper, {
                text: payload,
                width: size,
                height: size,
                colorDark,
                colorLight,
                correctLevel: eccMap[eccRaw] || QRCode.CorrectLevel.M
            });
            container.appendChild(qrWrapper);

            const actionBar = document.createElement("div");
            actionBar.style.marginTop = "10px";

            const downloadBtn = document.createElement("button");
            downloadBtn.textContent = "[ ⬇ DOWNLOAD ]";
            Object.assign(downloadBtn.style, {
                background: "transparent",
                color: colorDark,
                border: `1px solid ${colorDark}`,
                padding: "5px 10px",
                cursor: "pointer",
                fontFamily: '"Source Code Pro", monospace',
                fontSize: "0.85rem"
            });
            downloadBtn.onmouseover = () => { downloadBtn.style.background = colorDark; downloadBtn.style.color = colorLight; };
            downloadBtn.onmouseout = () => { downloadBtn.style.background = "transparent"; downloadBtn.style.color = colorDark; };
            downloadBtn.onclick = () => {
                const canvas = qrWrapper.querySelector("canvas");
                const img = qrWrapper.querySelector("img");
                const src = canvas ? canvas.toDataURL("image/png") : (img ? img.src : null);
                if (src) {
                    const link = document.createElement("a");
                    link.href = src;
                    link.download = "h7-qr.png";
                    document.body.appendChild(link);
                    link.click();
                    document.body.removeChild(link);
                }
            };

            actionBar.appendChild(downloadBtn);
            container.appendChild(actionBar);
            insertMessageChronologically(container, Date.now());
            window.scrollTo(0, document.body.scrollHeight);
            if (autoDownload) setTimeout(() => downloadBtn.click(), 200);
        } catch (err) {
            printLocalMessage(`[ERROR] QRENCODE FAILED: ${err.message}`, false);
        }
    }
}

// =====================================================================
// 7. LINUX-INSPIRED COMMAND SHELL
// =====================================================================
function wakeTerminal() {
    if (STATE.terminalState === "START") {
        STATE.terminalState = "LOGIN";
        DOM.promptSpan.textContent = "> ENTER ACCESS PHRASE (10+ CHARS): ";
        DOM.mainCursor.classList.remove("cursor-start");
        DOM.mobileInput.focus();
    }
}

async function initiatePQUpgrade() {
    printLocalMessage("[PQ] INITIALIZING HYBRID X25519 + ML-KEM-1024 HANDSHAKE...", false);
    try {
        if (!STATE.pqKeys) {
            STATE.pqKeys = await generatePQHandshakeKeys();
            await DB.publishPQBundleDB(STATE.mySessionId, STATE.pqKeys.publicBundle);
        }

        const bundles = await DB.getPQBundlesDB();
        const peers = Object.values(bundles).filter(b => b && b.slot !== STATE.mySlotKey);

        if (peers.length === 0) {
            printLocalMessage("[PQ] PUBLIC KEY PUBLISHED. WAITING FOR ONLINE PEER TO RUN /pq...", false);
            return;
        }

        const peer = peers[0];
        const nextEpoch = STATE.pqEpoch + 1;
        const { pqCiphertext, epoch } = await encapsulatePQEpoch(
            peer,
            STATE.pqKeys.xPrivateKey,
            nextEpoch,
            STATE.mySessionId
        );
        STATE.pqEpoch = epoch;

        await DB.sendPQHandshakeDB(peer.slot, {
            fromSid: STATE.mySessionId,
            fromXPub: STATE.pqKeys.publicBundle.xPub,
            pqCiphertext,
            epoch
        });

        printLocalMessage(`[PQ] HYBRID TUNNEL ACTIVE WITH ${peer.slot.toUpperCase()} (EPOCH ${epoch}).`, false);
        printLocalMessage("[PQ] FORWARD SECRECY ARMED. RUN /pq off TO RETURN TO STANDARD MODE.", false);
    } catch (err) {
        printLocalMessage(`[PQ] HANDSHAKE FAILED: ${err.message}`, false);
    }
}

async function handleCommand(cmd) {
    const parsed = CommandParser.parse(cmd);
    if (!parsed) return false;
    const command = parsed.command;

    if (command === "/MAN" || command === "/HELP" || command === "/H" || command === "/?") {
        printLocalMessage("H7(1)                H7 ENCRYPTED SHELL MANUAL                H7(1)", false);
        printLocalMessage("/man      (/help)     : Display this manual", false);
        printLocalMessage("/stat     (/uptime)   : Show room diagnostics, cipher suite & TTL", false);
        printLocalMessage("/who      (/w)        : List active operator slots in room", false);
        printLocalMessage("/whoami   (/gpg /id)  : Verify Ed25519 cryptographic author signature", false);
        printLocalMessage("/pq [off] (/blackout) : Toggle live X25519 + ML-KEM-1024 mode", false);
        printLocalMessage("/shred    (/purge)    : Permanently wipe room message history", false);
        printLocalMessage("/clear    (/cls)      : Clear local terminal display", false);
        printLocalMessage("/qrencode (/qr)       : Encode QR [-s size] [-c hex] [-d]", false);
        printLocalMessage("/exit     (/logout)   : Wipe keys, clear vault & disconnect", false);
        return true;
    }

    if (command === "/QRENCODE" || command === "/QR" || command === "/QRGEN") {
        QRModule.execute(parsed);
        return true;
    }

    if (command === "/CLEAR" || command === "/CLS") {
        DOM.chatHistory.innerHTML = "";
        return true;
    }

    if (command === "/WHOAMI" || command === "/GPG" || command === "/ID" || command === "/ADMIN") {
        const res = await verifyAuthorIdentity();
        if (res.valid && res.payload) {
            printLocalMessage(`gpg: Signature verified via WebCrypto Ed25519`, false);
            printLocalMessage(`gpg: Key fingerprint: ${res.fingerprint}`, false);
            printLocalMessage(`gpg: GOOD SIGNATURE from "${res.payload.author} <${res.payload.handle}>" [VERIFIED]`, false);
            printLocalMessage(`gpg: Project: ${res.payload.project} // Issued: ${res.payload.issued}`, false);
        } else {
            printLocalMessage("gpg: BAD SIGNATURE — PAYLOAD TAMPERING DETECTED!", false);
        }
        return true;
    }

    if (command === "/WHO" || command === "/W") {
        const ops = await DB.getActiveOperatorsDB(CONFIG.SESSION_TIMEOUT_MS);
        printLocalMessage(`ACTIVE OPERATORS (${ops.length}/${CONFIG.MAX_OPERATORS}):`, false);
        ops.forEach((op) => {
            const tag = op.slot === STATE.mySlotKey ? " (YOU)" : "";
            printLocalMessage(`  ${op.slot.padEnd(6)}  sid:${op.sid.slice(0, 8)}${tag}`, false);
        });
        return true;
    }

    if (command === "/PQ" || command === "/BLACKOUT") {
        const sub = (parsed.args[0] || "").toLowerCase();
        if (sub === "off" || sub === "exit" || sub === "stop") {
            disablePQMode();
            STATE.pqKeys = null;
            printLocalMessage("[PQ] HYBRID TUNNEL CLOSED. RETURNED TO STANDARD AES-256-GCM MODE.", false);
            return true;
        }
        await initiatePQUpgrade();
        return true;
    }

    if (command === "/SHRED" || command === "/PURGE" || command === "/RM") {
        STATE.confirmPrompt = printLocalMessage("[SHRED] PERMANENTLY WIPE ROOM MESSAGES? [Y/N]", false);
        STATE.terminalState = "CONFIRM_PURGE";
        return true;
    }

    if (command === "/STAT" || command === "/STATUS" || command === "/UPTIME") {
        const meta = await DB.getRoomStatusDB();
        if (meta) {
            const now = DB.getServerNow();
            const ageMs = Math.max(0, now - (meta.createdAt || now));
            const ageH = Math.floor(ageMs / 3600000).toString().padStart(2, "0");
            const ageM = Math.floor((ageMs % 3600000) / 60000).toString().padStart(2, "0");
            const remMs = Math.max(0, (meta.expiresAt || now) - now);
            const remH = Math.floor(remMs / 3600000).toString().padStart(2, "0");
            const remM = Math.floor((remMs % 3600000) / 60000).toString().padStart(2, "0");

            printLocalMessage(`ROOM           ${STATE.activeRoomTag} (${STATE.mySlotKey || "slot?"})`, false);
            printLocalMessage(`CIPHER         ${getCryptoMode()}`, false);
            printLocalMessage(`OPERATORS      ${STATE.currentOperatorCount}/${CONFIG.MAX_OPERATORS}`, false);
            printLocalMessage(`UPTIME         ${ageH}h ${ageM}m`, false);
            printLocalMessage(`TTL REMAINING  ${remH}h ${remM}m`, false);
        }
        return true;
    }

    if (command === "/EXIT" || command === "/LOGOUT" || command === "/BYE") {
        STATE.confirmPrompt = printLocalMessage("[LOGOUT] WIPE KEYS & TERMINATE SESSION? [Y/N]", false);
        STATE.terminalState = "CONFIRM_EXIT";
        return true;
    }

    return false;
}

function clearSession() {
    sessionStorage.removeItem("h7_tab_token");
    sessionStorage.removeItem("h7_cmd_history");
    localStorage.removeItem("tt_command_history");
    STATE.mySessionId = null;
    STATE.mySlotKey = null;
    STATE.terminalState = "START";
    STATE.activeRoomId = "";
    STATE.activeRoomTag = "";
    STATE.msgSeq = 0;
    STATE.seenSeqBySid.clear();
    STATE.commandHistory = [];
    STATE.historyIndex = -1;
    STATE.pqKeys = null;
    STATE.pqEpoch = 0;
    DOM.floatingCounter.style.display = "none";
    DOM.chatHistory.innerHTML = "";
    DOM.promptSpan.textContent = "";
    DOM.mobileInput.value = "";
    DOM.textSpan.textContent = "";
    DOM.mainCursor.classList.add("cursor-start");
}

// =====================================================================
// 8. EVENT LISTENERS & SESSION LIFECYCLE
// =====================================================================
document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
        clearInterval(STATE.alertInterval);
        document.title = STATE.originalTitle;
        STATE.isBlinking = false;
        checkIdleTimeout();
    }
});

window.addEventListener("focus", checkIdleTimeout);
window.addEventListener("scroll", recordUserActivity, { passive: true });
DOM.mainCursor.addEventListener("click", wakeTerminal);
document.addEventListener("click", () => {
    recordUserActivity();
    if (STATE.terminalState !== "START") DOM.mobileInput.focus();
});

DOM.mobileInput.addEventListener("input", () => {
    recordUserActivity();
    if (STATE.terminalState === "START") {
        DOM.mobileInput.value = "";
        DOM.textSpan.textContent = "";
        return;
    }
    DOM.textSpan.textContent = DOM.mobileInput.value;
});

document.addEventListener("keydown", async function (e) {
    recordUserActivity();
    if (STATE.terminalState !== "START") DOM.mobileInput.focus();
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    if (STATE.terminalState === "CHAT" && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
        e.preventDefault();
        if (STATE.commandHistory.length === 0) return;

        if (e.key === "ArrowUp") {
            STATE.historyIndex = STATE.historyIndex === -1 ? STATE.commandHistory.length - 1 : Math.max(0, STATE.historyIndex - 1);
        } else {
            if (STATE.historyIndex !== -1 && STATE.historyIndex < STATE.commandHistory.length - 1) {
                STATE.historyIndex++;
            } else {
                STATE.historyIndex = -1;
                DOM.mobileInput.value = "";
                DOM.textSpan.textContent = "";
                return;
            }
        }
        DOM.mobileInput.value = STATE.commandHistory[STATE.historyIndex];
        DOM.textSpan.textContent = DOM.mobileInput.value;
        return;
    }

    if (STATE.terminalState === "START") {
        if (e.key === "Enter") { e.preventDefault(); wakeTerminal(); }
        else e.preventDefault();
        DOM.mobileInput.value = "";
        DOM.textSpan.textContent = "";
        return;
    }

    if (e.key === "Enter") {
        e.preventDefault();
        const currentText = DOM.mobileInput.value.trim();

        if (STATE.terminalState === "CONFIRM_PURGE") {
            if (STATE.confirmPrompt) { STATE.confirmPrompt.remove(); STATE.confirmPrompt = null; }
            if (currentText.toUpperCase() === "Y") {
                await DB.purgeMessagesDB();
                printLocalMessage("[SHRED] ROOM HISTORY WIPED.", true);
            } else {
                printLocalMessage("[SHRED] CANCELLED.", true);
            }
            STATE.terminalState = "CHAT";
            DOM.mobileInput.value = "";
            DOM.textSpan.textContent = "";
            return;
        }

        if (STATE.terminalState === "CONFIRM_EXIT") {
            if (STATE.confirmPrompt) { STATE.confirmPrompt.remove(); STATE.confirmPrompt = null; }
            if (currentText.toUpperCase() === "Y") {
                await lockAndWipeSession("OPERATOR DISCONNECTED.");
            } else {
                printLocalMessage("[LOGOUT] CANCELLED.", true);
                STATE.terminalState = "CHAT";
            }
            DOM.mobileInput.value = "";
            DOM.textSpan.textContent = "";
            return;
        }

        if (STATE.terminalState === "LOGIN") {
            if (currentText.length < CONFIG.MIN_PASSPHRASE_LEN) {
                printLocalMessage(`[ERROR] PASSPHRASE TOO SHORT. USE ${CONFIG.MIN_PASSPHRASE_LEN}+ CHARS (4+ RANDOM WORDS RECOMMENDED).`, true);
                DOM.mobileInput.value = "";
                DOM.textSpan.textContent = "";
                return;
            }

            DOM.mobileInput.value = "";
            DOM.textSpan.textContent = "";
            printLocalMessage("[KDF] DERIVING KEYS (PBKDF2-SHA256 600K)...", true);

            const { roomId, roomTag, msgRootKey } = await initCryptoSession(currentText, _fp);
            STATE.activeRoomId = roomId;
            STATE.activeRoomTag = roomTag;
            STATE.mySessionId = crypto.randomUUID();

            const joinResult = await DB.joinRoomDB(roomId, STATE.mySessionId, CONFIG);
            if (joinResult.success) {
                STATE.mySlotKey = joinResult.slotKey;

                const tabToken = crypto.randomUUID();
                sessionStorage.setItem("h7_tab_token", tabToken);
                await saveVaultSession({
                    token: tabToken,
                    roomId,
                    roomTag,
                    msgRootKey,
                    sid: STATE.mySessionId,
                    lastActive: Date.now()
                });

                printLocalMessage(`[SYSTEM] MOUNTED ROOM [${roomTag}] AS ${joinResult.slotKey.toUpperCase()}. TYPE /man FOR COMMANDS.`, true);
                setupRoomEnvironment();
            } else {
                clearCryptoState();
                printLocalMessage(`[ERROR] ACCESS DENIED (${joinResult.reason || "ROOM FULL"}).`, false);
                DOM.promptSpan.textContent = "> ENTER ACCESS PHRASE (10+ CHARS): ";
                STATE.terminalState = "LOGIN";
            }
            return;
        }

        if (STATE.terminalState === "CHAT" && currentText.length > 0) {
            if (currentText.startsWith("/")) {
                const isCommand = await handleCommand(currentText);
                if (isCommand) {
                    if (STATE.commandHistory[STATE.commandHistory.length - 1] !== currentText) {
                        STATE.commandHistory.push(currentText);
                        sessionStorage.setItem("h7_cmd_history", JSON.stringify(STATE.commandHistory.slice(-50)));
                    }
                    STATE.historyIndex = -1;
                    DOM.mobileInput.value = "";
                    DOM.textSpan.textContent = "";
                    return;
                }
            }

            if (currentText.length > CONFIG.MAX_MESSAGE_CHARS) {
                printLocalMessage(`[ERROR] MESSAGE EXCEEDS ${CONFIG.MAX_MESSAGE_CHARS} CHAR LIMIT.`, true);
                return;
            }

            const now = Date.now();
            if (now - STATE.lastMessageTime < CONFIG.RATE_LIMIT_MS) {
                printLocalMessage("[SYSTEM] RATE LIMIT ACTIVE. SLOW DOWN.", true);
                DOM.mobileInput.value = "";
                DOM.textSpan.textContent = "";
                return;
            }

            STATE.lastMessageTime = now;
            STATE.msgSeq += 1;

            const nowDate = new Date(now);
            const localTime = `${String(nowDate.getHours()).padStart(2, "0")}:${String(nowDate.getMinutes()).padStart(2, "0")}:${String(nowDate.getSeconds()).padStart(2, "0")}`;

            const envelope = await encryptMessage(currentText, {
                localTime,
                sid: STATE.mySessionId,
                seq: STATE.msgSeq
            });

            await DB.sendMessageDB(envelope);
            DOM.mobileInput.value = "";
            DOM.textSpan.textContent = "";
        }
    }
});

function setupRoomEnvironment() {
    DOM.floatingCounter.style.display = "block";
    DOM.mobileInput.value = "";
    DOM.textSpan.textContent = "";
    DOM.promptSpan.textContent = "> ";
    STATE.terminalState = "CHAT";
    STATE.lastActivityAt = Date.now();
    STATE.idleWarned = false;
    STATE.sessionStartTime = DB.getServerNow();

    clearInterval(STATE.idleTicker);
    STATE.idleTicker = setInterval(checkIdleTimeout, 15000);

    DB.startPresenceListenerDB(CONFIG.SESSION_TIMEOUT_MS, (count, activeList) => {
        STATE.currentOperatorCount = count;
        STATE.activeOperators = activeList;
        DOM.floatingCounter.textContent = `${count}/${CONFIG.MAX_OPERATORS}`;
        if (count <= 4) DOM.floatingCounter.style.color = "#25ff00";
        else if (count <= 7) DOM.floatingCounter.style.color = "#ffff00";
        else DOM.floatingCounter.style.color = "#ff0000";
    });

    // Listen for incoming /pq hybrid handshakes
    DB.startPQListenerDB(async (hs) => {
        if (!hs || !hs.pqCiphertext || !STATE.pqKeys || hs.epoch <= STATE.pqEpoch) return;
        try {
            await decapsulatePQEpoch(
                hs.fromXPub,
                hs.pqCiphertext,
                STATE.pqKeys.xPrivateKey,
                STATE.pqKeys.pqSecretKey,
                hs.epoch,
                STATE.mySessionId,
                hs.fromSid
            );
            STATE.pqEpoch = hs.epoch;
            printLocalMessage(`[PQ] ACCEPTED HYBRID X25519 + ML-KEM-1024 TUNNEL FROM ${(hs.fromSlot || "PEER").toUpperCase()} (EPOCH ${hs.epoch}).`, false);
        } catch (err) {
            printLocalMessage(`[PQ] INCOMING HANDSHAKE FAILED: ${err.message}`, false);
        }
    });

    DB.startChatListenersDB(
        async (snapshot) => {
            const data = snapshot.val();
            const isNearBottom = (document.body.scrollHeight - window.scrollY - window.innerHeight) < 150;
            const res = await decryptMessage(data);

            // Drop duplicate/replayed messages from the same session
            if (res.ok && res.sid && typeof res.seq === "number") {
                if (!STATE.seenSeqBySid.has(res.sid)) STATE.seenSeqBySid.set(res.sid, new Set());
                const seen = STATE.seenSeqBySid.get(res.sid);
                if (seen.has(res.seq)) return;
                seen.add(res.seq);
            }

            const newLine = document.createElement("div");
            newLine.className = "line remote-msg";

            const promptEl = document.createElement("span");
            promptEl.className = "prompt";
            promptEl.textContent = data.pq ? "◉> " : "> ";
            newLine.appendChild(promptEl);

            if (res.ok && res.localTime) {
                const timeEl = document.createElement("span");
                timeEl.className = "time";
                timeEl.textContent = `{${res.localTime}} `;
                newLine.appendChild(timeEl);
            }

            const textEl = document.createElement("span");
            textEl.className = "text";
            parseAndAppendTextWithLinks(textEl, res.text);
            newLine.appendChild(textEl);

            insertMessageChronologically(newLine, data.timestamp || DB.getServerNow());
            if (isNearBottom) window.scrollTo(0, document.body.scrollHeight);

            if (data.timestamp && data.timestamp > STATE.sessionStartTime && document.hidden && !STATE.isBlinking) {
                STATE.isBlinking = true;
                let showNew = true;
                STATE.alertInterval = setInterval(() => {
                    document.title = showNew ? "[* New Message *]" : STATE.originalTitle;
                    showNew = !showNew;
                }, 1000);
            }
        },
        () => {
            DOM.chatHistory.querySelectorAll(".remote-msg").forEach(line => line.remove());
        }
    );
}

// =====================================================================
// 9. BOOT & VAULT RESTORE
// =====================================================================
(async function init() {
    DOM.mobileInput.focus();

    if ("serviceWorker" in navigator) {
        navigator.serviceWorker.register("./sw.js").catch(err => console.error("SW Failed", err));
    }

    const tabToken = sessionStorage.getItem("h7_tab_token");
    if (!tabToken) {
        await clearVaultSession();
        return;
    }

    const saved = await loadVaultSession();
    const fresh = saved && saved.token === tabToken && (Date.now() - saved.lastActive < CONFIG.IDLE_LOCK_MS);

    if (!fresh) {
        await clearVaultSession();
        sessionStorage.removeItem("h7_tab_token");
        return;
    }

    DOM.mainCursor.classList.remove("cursor-start");
    restoreCryptoSession(saved.roomId, saved.roomTag, saved.msgRootKey);
    STATE.activeRoomId = saved.roomId;
    STATE.activeRoomTag = saved.roomTag;
    STATE.mySessionId = saved.sid;

    printLocalMessage(`[SYSTEM] RESTORING SESSION FOR ROOM [${saved.roomTag}]...`, true);
    const joinResult = await DB.joinRoomDB(saved.roomId, saved.sid, CONFIG);
    if (joinResult.success) {
        STATE.mySlotKey = joinResult.slotKey;
        printLocalMessage(`[SYSTEM] OPERATOR RECONNECTED (${joinResult.slotKey.toUpperCase()}).`, true);
        setupRoomEnvironment();
    } else {
        await clearVaultSession();
        clearCryptoState();
        clearSession();
    }
})();