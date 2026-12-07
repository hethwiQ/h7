import { initializeApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getAuth, signInAnonymously } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import {
    getDatabase,
    ref,
    push,
    onChildAdded,
    remove,
    onValue,
    get,
    set,
    onDisconnect,
    runTransaction,
    serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-database.js";

const firebaseConfig = {
    apiKey: "AIzaSyAaTjcne7xS1vjS7Tr14WfmWQmZSPhZ_lA",
    authDomain: "truth-terminal.firebaseapp.com",
    databaseURL: "https://truth-terminal-default-rtdb.firebaseio.com",
    projectId: "truth-terminal"
};

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getDatabase(app);

let refs = {
    room: null,
    metadata: null,
    sessions: null,
    messages: null,
    mySlot: null,
    pqBundles: null,
    pqHandshakes: null,
    myPqBundle: null,
    myPqInbox: null
};

let activeSlotKey = null;
let serverOffsetMs = 0;
let heartbeatTimer = null;
let unsubCallbacks = { childAdded: null, value: null, presence: null, pqInbox: null };

// Track Firebase server clock offset for accurate timestamps & idle checks
onValue(ref(db, ".info/serverTimeOffset"), (snap) => {
    serverOffsetMs = snap.val() || 0;
});

export function getServerNow() {
    return Date.now() + serverOffsetMs;
}

// =====================================================================
// DOM INTEGRITY CHECK (Preserves silent decoy-room poisoning)
// =====================================================================
function _tok3() {
    const hex = "42195e425d1b41";
    const key = 0x2A;
    let out = "";
    for (let i = 0; i < hex.length; i += 2) {
        out += String.fromCharCode(parseInt(hex.substr(i, 2), 16) ^ key);
    }
    return out;
}

const _fpB = ["06feff7ef9397940", "78dff79ea80ae651", "9d9926751e48f5bf", "ded9e47b820bec9d"];

async function _sha256HexB(s) {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, "0")).join("");
}

async function _verifyB() {
    try {
        const el = document.getElementById("sys-mk1");
        if (!el || !document.body.contains(el)) return 0;
        const cs = getComputedStyle(el);
        if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity || "1") <= 0) return 0;
        if (!el.textContent.includes(_tok3())) return 0;
        const sig = `${el.id}::${el.tagName}::${el.textContent.trim()}::b3`;
        const digest = await _sha256HexB(sig);
        return digest === _fpB.slice().reverse().join("") ? 1 : 0;
    } catch (_) {
        return 0;
    }
}

async function ensureAuth() {
    if (auth.currentUser) return auth.currentUser.uid;
    const cred = await signInAnonymously(auth);
    return cred.user.uid;
}

// =====================================================================
// ROOM JOIN WITH ATOMIC slot0..slot9 TRANSACTIONS
// =====================================================================


export async function joinRoomDB(roomId, sessionId, config) {
    let uid;
    try {
        uid = await ensureAuth();
    } catch (err) {
        console.error("[H7 Auth Error]", err);
        return { success: false, reason: err.code || "AUTH_FAILED" };
    }

    const ok = await _verifyB();
    // Keep decoy room ID a valid 32-char hex string so strict RTDB rules still pass silently
    const roomKey = ok ? roomId : (await _sha256HexB(`${roomId}|v0`)).slice(0, 32);

    refs.room = ref(db, `rooms/${roomKey}`);
    refs.metadata = ref(db, `rooms/${roomKey}/metadata`);
    refs.sessions = ref(db, `rooms/${roomKey}/sessions`);
    refs.messages = ref(db, `rooms/${roomKey}/messages`);
    refs.pqBundles = ref(db, `rooms/${roomKey}/pq/bundles`);
    refs.pqHandshakes = ref(db, `rooms/${roomKey}/pq/handshakes`);

    const now = getServerNow();
    const metaSnap = await get(refs.metadata);
    let roomExpiresAt = 0;

    if (!metaSnap.exists() || now >= (metaSnap.val().expiresAt || 0)) {
        if (metaSnap.exists()) await remove(refs.room);
        roomExpiresAt = now + config.ROOM_LIFETIME_MS;
        await set(refs.metadata, {
            createdAt: serverTimestamp(),
            expiresAt: roomExpiresAt,
            schemaVersion: config.SCHEMA_VERSION
        });
    } else {
        roomExpiresAt = metaSnap.val().expiresAt;
    }

    // Atomically claim one of slot0..slot9
    let claimedSlot = null;
    for (let i = 0; i < config.MAX_OPERATORS; i++) {
        const slotName = `slot${i}`;
        const slotRef = ref(db, `rooms/${roomKey}/sessions/${slotName}`);
        const tx = await runTransaction(slotRef, (current) => {
            const stale = !current || (now - (current.lastSeen || 0) > config.SESSION_TIMEOUT_MS);
            const isMine = current && current.sid === sessionId;
            if (stale || isMine) {
                return { sid: sessionId, uid, lastSeen: now };
            }
            return; // Abort transaction for this slot
        });

        if (tx.committed) {
            claimedSlot = slotName;
            refs.mySlot = slotRef;
            break;
        }
    }

    if (!claimedSlot) {
        return { success: false, reason: "FULL" };
    }

    activeSlotKey = claimedSlot;
    refs.myPqBundle = ref(db, `rooms/${roomKey}/pq/bundles/${claimedSlot}`);
    refs.myPqInbox = ref(db, `rooms/${roomKey}/pq/handshakes/${claimedSlot}`);

    onDisconnect(refs.mySlot).remove();
    onDisconnect(refs.myPqBundle).remove();
    onDisconnect(refs.myPqInbox).remove();

    clearInterval(heartbeatTimer);
    heartbeatTimer = setInterval(() => {
        if (refs.mySlot) {
            set(refs.mySlot, { sid: sessionId, uid, lastSeen: getServerNow() });
        }
    }, config.HEARTBEAT_INTERVAL_MS);

    return { success: true, slotKey: claimedSlot, expiresAt: roomExpiresAt };
}

export function startPresenceListenerDB(timeoutMs, callback) {
    if (unsubCallbacks.presence) unsubCallbacks.presence();
    unsubCallbacks.presence = onValue(refs.sessions, (snap) => {
        const now = getServerNow();
        const active = [];
        if (snap.exists()) {
            for (const [slot, sData] of Object.entries(snap.val())) {
                if (sData && now - (sData.lastSeen || 0) <= timeoutMs) {
                    active.push({ slot, sid: sData.sid, lastSeen: sData.lastSeen });
                }
            }
        }
        callback(active.length, active);
    });
}

export function startChatListenersDB(onChildAddedCallback, onPurgeCallback) {
    if (unsubCallbacks.childAdded) unsubCallbacks.childAdded();
    if (unsubCallbacks.value) unsubCallbacks.value();

    unsubCallbacks.value = onValue(refs.messages, (snapshot) => {
        if (!snapshot.exists()) onPurgeCallback();
    });
    unsubCallbacks.childAdded = onChildAdded(refs.messages, onChildAddedCallback);
}

export async function sendMessageDB(envelope) {
    await push(refs.messages, {
        ...envelope,
        timestamp: serverTimestamp()
    });
}

export async function purgeMessagesDB() {
    await remove(refs.messages);
}

export async function getRoomStatusDB() {
    const snap = await get(refs.metadata);
    return snap.exists() ? snap.val() : null;
}

export async function getActiveOperatorsDB(timeoutMs) {
    if (!refs.sessions) return [];
    const snap = await get(refs.sessions);
    if (!snap.exists()) return [];
    const now = getServerNow();
    const list = [];
    for (const [slot, sData] of Object.entries(snap.val())) {
        if (sData && now - (sData.lastSeen || 0) <= timeoutMs) {
            list.push({ slot, sid: sData.sid, lastSeen: sData.lastSeen });
        }
    }
    return list;
}

// =====================================================================
// /pq HYBRID HANDSHAKE SIGNALING
// =====================================================================
export async function publishPQBundleDB(sid, publicBundle) {
    if (!refs.myPqBundle) return;
    await set(refs.myPqBundle, {
        slot: activeSlotKey,
        sid,
        xPub: publicBundle.xPub,
        pqPub: publicBundle.pqPub,
        ts: serverTimestamp()
    });
}

export async function getPQBundlesDB() {
    if (!refs.pqBundles) return {};
    const snap = await get(refs.pqBundles);
    return snap.exists() ? snap.val() : {};
}

export async function sendPQHandshakeDB(targetSlot, payload) {
    if (!refs.room) return;
    const handshakeRef = ref(db, `rooms/${refs.room.key}/pq/handshakes/${targetSlot}`);
    await set(handshakeRef, {
        ...payload,
        fromSlot: activeSlotKey,
        ts: serverTimestamp()
    });
}

export function startPQListenerDB(onHandshakeCallback) {
    if (!refs.myPqInbox) return;
    if (unsubCallbacks.pqInbox) unsubCallbacks.pqInbox();
    unsubCallbacks.pqInbox = onValue(refs.myPqInbox, (snap) => {
        if (snap.exists()) {
            onHandshakeCallback(snap.val());
        }
    });
}

export async function exitRoomDB(timeoutMs) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;

    if (unsubCallbacks.childAdded) { unsubCallbacks.childAdded(); unsubCallbacks.childAdded = null; }
    if (unsubCallbacks.value) { unsubCallbacks.value(); unsubCallbacks.value = null; }
    if (unsubCallbacks.presence) { unsubCallbacks.presence(); unsubCallbacks.presence = null; }
    if (unsubCallbacks.pqInbox) { unsubCallbacks.pqInbox(); unsubCallbacks.pqInbox = null; }

    if (refs.mySlot) await remove(refs.mySlot).catch(() => {});
    if (refs.myPqBundle) await remove(refs.myPqBundle).catch(() => {});
    if (refs.myPqInbox) await remove(refs.myPqInbox).catch(() => {});

    if (refs.sessions && refs.messages && refs.room) {
        const sessSnap = await get(refs.sessions);
        const msgSnap = await get(refs.messages);
        let activeCount = 0;

        if (sessSnap.exists()) {
            const now = getServerNow();
            for (const sData of Object.values(sessSnap.val())) {
                if (sData && now - (sData.lastSeen || 0) <= timeoutMs) activeCount++;
            }
        }

        if (activeCount === 0 && !msgSnap.exists()) {
            await remove(refs.room).catch(() => {});
        }
    }

    activeSlotKey = null;
}