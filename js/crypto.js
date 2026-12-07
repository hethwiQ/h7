// =====================================================================
// H7 CRYPTO ENGINE v3.1
// Default : PBKDF2-SHA256 (600k) -> HKDF -> Per-Message AES-256-GCM + AAD + 256B Padding
// Identity: Native Ed25519 Cryptographic Signature Verification
// /pq Mode: Hybrid X25519 + ML-KEM-1024 (FIPS 203) + Dual-Chain Symmetric Ratchet
// =====================================================================

const enc = new TextEncoder();
const dec = new TextDecoder();

// --- Official Ed25519 Author Identity (KEEP YOUR ROTATED PUBLIC VALUES HERE) ---
const AUTHOR_IDENTITY = Object.freeze({
    pubKeyB64: "QVx9OzKm/2ewUkB4gbutQw/NmHtMx8+XmjTUZ8f+njI=",
    payloadB64: "eyJhdXRob3IiOiJIZXRod2lrIiwiaGFuZGxlIjoiaGV0aHdpUSIsInByb2plY3QiOiJINyIsImlzc3VlZCI6IjIwMjYtMTItMDcifQ==",
    sigB64: "+bNreV+WG4j0cyQSRSTmsE1V0QbqPmfViC+wmiV6qsTMGtYD6eyGEvnfOxLRi3zCG7WmEsj9rjxnZ8egPdhhCA=="
});


const KDF_ITERATIONS = 600000;
const PAD_BLOCK_SIZE = 256;
const MAX_PLAINTEXT_CHARS = 4000;

let sessionState = {
    roomId: null,
    roomTag: null,
    msgRootKey: null,         // Non-extractable HKDF CryptoKey
    pqSendChain: null,        // 32-byte Uint8Array for outgoing /pq messages
    pqRecvChain: null,        // 32-byte Uint8Array for incoming /pq messages
    pqMySid: null,
    pqOwnCache: new Map(),    // Ephemeral echo cache for own /pq messages
    pqEpoch: 0,
    pqActive: false
};

// =====================================================================
// 1. CHUNKED BASE64 & HEX HELPERS (Prevents call-stack overflow on large payloads)
// =====================================================================
export function bytesToB64(bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const CHUNK = 0x8000;
    let bin = "";
    for (let i = 0; i < u8.length; i += CHUNK) {
        bin += String.fromCharCode.apply(null, u8.subarray(i, i + CHUNK));
    }
    return btoa(bin);
}

export function b64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
}

function bytesToHex(bytes) {
    return Array.from(new Uint8Array(bytes))
        .map(b => b.toString(16).padStart(2, "0"))
        .join("");
}

// =====================================================================
// 2. DOM INTEGRITY CHECK (Preserves silent /v0 poisoning)
// =====================================================================
function _tok2() {
    return atob("aDN0aHcxaw==");
}

const _fpC = ["1d1755348e4dd090", "abda970d7e42ea41", "38001a64a2d0ec40", "4129b94b0fd4d266"];

async function _sha256HexC(s) {
    const buf = await crypto.subtle.digest("SHA-256", enc.encode(s));
    return bytesToHex(buf);
}

async function _verifyC() {
    try {
        const el = document.getElementById("sys-mk1");
        if (!el || !document.body.contains(el)) return 0;
        const cs = getComputedStyle(el);
        if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity || "1") <= 0) return 0;
        if (!el.textContent.includes(_tok2())) return 0;
        const sig = `${el.id}::${el.tagName}::${el.textContent.trim()}::c2`;
        const digest = await _sha256HexC(sig);
        return digest === _fpC.slice().reverse().join("") ? 1 : 0;
    } catch (_) {
        return 0;
    }
}

// =====================================================================
// 3. REAL Ed25519 AUTHOR SIGNATURE VERIFICATION (/whoami)
// =====================================================================
export async function verifyAuthorIdentity() {
    try {
        const pubBytes = b64ToBytes(AUTHOR_IDENTITY.pubKeyB64);
        const payloadBytes = b64ToBytes(AUTHOR_IDENTITY.payloadB64);
        const sigBytes = b64ToBytes(AUTHOR_IDENTITY.sigB64);

        const pubKey = await crypto.subtle.importKey(
            "raw",
            pubBytes,
            { name: "Ed25519" },
            false,
            ["verify"]
        );

        const valid = await crypto.subtle.verify("Ed25519", pubKey, sigBytes, payloadBytes);
        const fpHex = bytesToHex(await crypto.subtle.digest("SHA-256", pubBytes)).toUpperCase();
        const fingerprint = fpHex.slice(0, 32).match(/.{1,4}/g).join(":");
        const payload = valid ? JSON.parse(dec.decode(payloadBytes)) : null;

        return { valid, fingerprint, payload };
    } catch (err) {
        return { valid: false, fingerprint: "UNAVAILABLE", payload: null, error: err.message };
    }
}

// =====================================================================
// 4. KEY DERIVATION & SESSION MANAGEMENT (PBKDF2-600k + HKDF Separation)
// =====================================================================
export async function initCryptoSession(passphrase, seedFactor = 1) {
    const normalized = passphrase.normalize("NFC");
    const ok = Boolean(seedFactor) && Boolean(await _verifyC());
    const suffix = ok ? "" : "/v0";

    // Bind official Ed25519 public key into the fixed domain salt
    const domainSalt = new Uint8Array(
        await crypto.subtle.digest("SHA-256", enc.encode(`H7|v3|kdf|${AUTHOR_IDENTITY.pubKeyB64}`))
    );

    const pbkdfKey = await crypto.subtle.importKey(
        "raw",
        enc.encode(normalized),
        "PBKDF2",
        false,
        ["deriveBits"]
    );

    const masterBits = await crypto.subtle.deriveBits(
        { name: "PBKDF2", salt: domainSalt, iterations: KDF_ITERATIONS, hash: "SHA-256" },
        pbkdfKey,
        256
    );

    const masterHkdf = await crypto.subtle.importKey(
        "raw",
        masterBits,
        "HKDF",
        false,
        ["deriveBits"]
    );

    const hkdfSalt = new Uint8Array(32);

    // 1. Room Firebase path (32 hex chars = 128 bits)
    const roomIdBits = await crypto.subtle.deriveBits(
        { name: "HKDF", hash: "SHA-256", salt: hkdfSalt, info: enc.encode(`H7|v3|room-id${suffix}`) },
        masterHkdf,
        128
    );
    const roomId = bytesToHex(roomIdBits);

    // 2. UI 6-char room tag (24 bits)
    const roomTagBits = await crypto.subtle.deriveBits(
        { name: "HKDF", hash: "SHA-256", salt: hkdfSalt, info: enc.encode(`H7|v3|room-tag${suffix}`) },
        masterHkdf,
        24
    );
    const roomTag = bytesToHex(roomTagBits).toUpperCase();

    // 3. Non-extractable message root key (HKDF base for per-message AES-256-GCM keys)
    const msgRootBits = await crypto.subtle.deriveBits(
        { name: "HKDF", hash: "SHA-256", salt: hkdfSalt, info: enc.encode(`H7|v3|msg-root${suffix}`) },
        masterHkdf,
        256
    );
    const msgRootKey = await crypto.subtle.importKey(
        "raw",
        msgRootBits,
        "HKDF",
        false,
        ["deriveKey"]
    );

    // Wipe temporary raw key material from JS memory
    new Uint8Array(masterBits).fill(0);
    new Uint8Array(msgRootBits).fill(0);

    disablePQMode();
    sessionState.roomId = roomId;
    sessionState.roomTag = roomTag;
    sessionState.msgRootKey = msgRootKey;
    sessionState.pqEpoch = 0;

    return { roomId, roomTag, msgRootKey };
}

export function restoreCryptoSession(roomId, roomTag, msgRootKey) {
    disablePQMode();
    sessionState.roomId = roomId;
    sessionState.roomTag = roomTag;
    sessionState.msgRootKey = msgRootKey;
    sessionState.pqEpoch = 0;
}

export function disablePQMode() {
    if (sessionState.pqSendChain) sessionState.pqSendChain.fill(0);
    if (sessionState.pqRecvChain) sessionState.pqRecvChain.fill(0);
    sessionState.pqSendChain = null;
    sessionState.pqRecvChain = null;
    sessionState.pqMySid = null;
    sessionState.pqOwnCache.clear();
    sessionState.pqActive = false;
}

export function clearCryptoState() {
    disablePQMode();
    sessionState.roomId = null;
    sessionState.roomTag = null;
    sessionState.msgRootKey = null;
    sessionState.pqEpoch = 0;
}

export function getCryptoMode() {
    return sessionState.pqActive
        ? `PQ-HYBRID (X25519+ML-KEM-1024 // EPOCH ${sessionState.pqEpoch})`
        : "AES-256-GCM // HKDF-SHA256 // PBKDF2-600K";
}

// =====================================================================
// 5. PADDING & PER-MESSAGE ENVELOPE (AES-256-GCM + AAD)
// =====================================================================
function padPayload(utf8Bytes) {
    const totalNeeded = 2 + utf8Bytes.length;
    const paddedLen = Math.ceil(totalNeeded / PAD_BLOCK_SIZE) * PAD_BLOCK_SIZE;
    const buf = new Uint8Array(paddedLen);
    buf[0] = (utf8Bytes.length >> 8) & 0xff;
    buf[1] = utf8Bytes.length & 0xff;
    buf.set(utf8Bytes, 2);
    return buf;
}

function unpadPayload(paddedBytes) {
    if (paddedBytes.length < 2) throw new Error("TRUNCATED_PAYLOAD");
    const len = (paddedBytes[0] << 8) | paddedBytes[1];
    if (2 + len > paddedBytes.length) throw new Error("CORRUPT_LENGTH_HEADER");
    return paddedBytes.subarray(2, 2 + len);
}

async function deriveMessageKey(saltBytes) {
    return crypto.subtle.deriveKey(
        {
            name: "HKDF",
            hash: "SHA-256",
            salt: saltBytes,
            info: enc.encode(`H7|v3|msg|${sessionState.roomId}`)
        },
        sessionState.msgRootKey,
        { name: "AES-GCM", length: 256 },
        false,
        ["encrypt", "decrypt"]
    );
}

export async function encryptMessage(text, { localTime, sid, seq }) {
    if (!sessionState.msgRootKey || !sessionState.roomId) {
        throw new Error("Encryption session not initialized.");
    }
    if (text.length > MAX_PLAINTEXT_CHARS) {
        throw new Error(`Message exceeds ${MAX_PLAINTEXT_CHARS} character limit.`);
    }

    const innerJson = JSON.stringify({ text, localTime, sid, seq });
    const padded = padPayload(enc.encode(innerJson));
    const iv = crypto.getRandomValues(new Uint8Array(12));

    // Live /pq mode: step outgoing send chain and destroy previous key
    if (sessionState.pqActive && sessionState.pqSendChain) {
        const { msgKey, nextChain } = await stepRatchet(sessionState.pqSendChain, sessionState.pqEpoch);
        sessionState.pqSendChain.fill(0);
        sessionState.pqSendChain = nextChain;

        const aad = enc.encode(`H7v3-PQ|${sessionState.roomId}|${sessionState.pqEpoch}|${sid}`);
        const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad }, msgKey, padded);

        // Hold own plaintext briefly until Firebase echoes it back, then immediately wipe
        sessionState.pqOwnCache.set(`${sessionState.pqEpoch}:${seq}`, { ok: true, text, localTime, sid, seq });

        return {
            v: 3,
            pq: sessionState.pqEpoch,
            from: sid,
            seq,
            iv: bytesToB64(iv),
            c: bytesToB64(ct)
        };
    }

    // Standard v3 mode: unique per-message HKDF key + AAD
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const msgKey = await deriveMessageKey(salt);
    const aad = enc.encode(`H7v3|${sessionState.roomId}`);
    const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad }, msgKey, padded);

    return {
        v: 3,
        s: bytesToB64(salt),
        iv: bytesToB64(iv),
        c: bytesToB64(ct)
    };
}

export async function decryptMessage(envelope) {
    try {
        if (!envelope || envelope.v !== 3 || !sessionState.msgRootKey) {
            return { ok: false, text: "[UNSUPPORTED OR LEGACY PAYLOAD]" };
        }

        const iv = b64ToBytes(envelope.iv);
        const ct = b64ToBytes(envelope.c);
        let plainPadded;

        if (envelope.pq) {
            if (!sessionState.pqActive || envelope.pq !== sessionState.pqEpoch) {
                return { ok: false, text: "[PQ-FORWARD-SECRET: UNAVAILABLE TO LATE JOINERS]" };
            }
            if (envelope.from === sessionState.pqMySid) {
                const key = `${envelope.pq}:${envelope.seq}`;
                const cached = sessionState.pqOwnCache.get(key);
                if (cached) {
                    sessionState.pqOwnCache.delete(key);
                    return cached;
                }
                return { ok: false, text: "[PQ-FORWARD-SECRET: LOCAL KEY ALREADY WIPED]" };
            }
            if (!sessionState.pqRecvChain) {
                return { ok: false, text: "[PQ-FORWARD-SECRET: UNAVAILABLE TO LATE JOINERS]" };
            }
            const { msgKey, nextChain } = await stepRatchet(sessionState.pqRecvChain, sessionState.pqEpoch);
            sessionState.pqRecvChain.fill(0);
            sessionState.pqRecvChain = nextChain;

            const aad = enc.encode(`H7v3-PQ|${sessionState.roomId}|${envelope.pq}|${envelope.from}`);
            plainPadded = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: aad }, msgKey, ct));
        } else {
            const salt = b64ToBytes(envelope.s);
            const msgKey = await deriveMessageKey(salt);
            const aad = enc.encode(`H7v3|${sessionState.roomId}`);
            plainPadded = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: aad }, msgKey, ct));
        }

        const rawJson = dec.decode(unpadPayload(plainPadded));
        const parsed = JSON.parse(rawJson);
        return { ok: true, ...parsed };
    } catch (_) {
        return { ok: false, text: "[AUTH_FAIL: TAMPERED OR WRONG ROOM KEY]" };
    }
}

// =====================================================================
// 6. /pq APEX ENGINE: HYBRID X25519 + ML-KEM-1024 + DUAL-CHAIN RATCHET
// =====================================================================
let _mlKemMod = null;

async function loadMlKem1024() {
    if (_mlKemMod) return _mlKemMod;
    const mod = await import("https://cdn.jsdelivr.net/npm/@noble/post-quantum@0.7.1/ml-kem.js/+esm");
    _mlKemMod = mod.ml_kem1024;
    return _mlKemMod;
}

async function stepRatchet(chainKeyBytes, epoch) {
    const base = await crypto.subtle.importKey("raw", chainKeyBytes, "HKDF", false, ["deriveBits", "deriveKey"]);
    const salt = new Uint8Array(32);

    const msgKey = await crypto.subtle.deriveKey(
        { name: "HKDF", hash: "SHA-256", salt, info: enc.encode(`H7|pq|msg|${epoch}`) },
        base,
        { name: "AES-GCM", length: 256 },
        false,
        ["encrypt", "decrypt"]
    );
    const nextChain = new Uint8Array(
        await crypto.subtle.deriveBits(
            { name: "HKDF", hash: "SHA-256", salt, info: enc.encode(`H7|pq|chain|${epoch}`) },
            base,
            256
        )
    );
    return { msgKey, nextChain };
}

export async function generatePQHandshakeKeys() {
    const mlkem = await loadMlKem1024();
    const xKp = await crypto.subtle.generateKey({ name: "X25519" }, true, ["deriveBits"]);
    const xPubRaw = new Uint8Array(await crypto.subtle.exportKey("raw", xKp.publicKey));
    const pqKp = mlkem.keygen();

    return {
        xPrivateKey: xKp.privateKey,
        pqSecretKey: pqKp.secretKey,
        publicBundle: {
            xPub: bytesToB64(xPubRaw),
            pqPub: bytesToB64(pqKp.publicKey)
        }
    };
}

export async function encapsulatePQEpoch(peerBundle, myXPrivateKey, nextEpoch, mySid) {
    const mlkem = await loadMlKem1024();
    const peerXPub = await crypto.subtle.importKey("raw", b64ToBytes(peerBundle.xPub), { name: "X25519" }, false, []);
    const xShared = new Uint8Array(await crypto.subtle.deriveBits({ name: "X25519", public: peerXPub }, myXPrivateKey, 256));
    const { cipherText, sharedSecret: pqShared } = mlkem.encapsulate(b64ToBytes(peerBundle.pqPub));

    await activatePQSecret(xShared, pqShared, nextEpoch, mySid, peerBundle.sid);
    return { pqCiphertext: bytesToB64(cipherText), epoch: nextEpoch };
}

export async function decapsulatePQEpoch(peerXPubB64, pqCiphertextB64, myXPrivateKey, myPqSecretKey, epoch, mySid, peerSid) {
    const mlkem = await loadMlKem1024();
    const peerXPub = await crypto.subtle.importKey("raw", b64ToBytes(peerXPubB64), { name: "X25519" }, false, []);
    const xShared = new Uint8Array(await crypto.subtle.deriveBits({ name: "X25519", public: peerXPub }, myXPrivateKey, 256));
    const pqShared = mlkem.decapsulate(b64ToBytes(pqCiphertextB64), myPqSecretKey);

    await activatePQSecret(xShared, pqShared, epoch, mySid, peerSid);
}

async function activatePQSecret(xShared, pqShared, epoch, mySid, peerSid) {
    const combined = new Uint8Array(xShared.length + pqShared.length);
    combined.set(xShared, 0);
    combined.set(pqShared, xShared.length);

    const base = await crypto.subtle.importKey("raw", combined, "HKDF", false, ["deriveBits"]);
    const salt = enc.encode(sessionState.roomId);

    const sendChain = new Uint8Array(
        await crypto.subtle.deriveBits(
            { name: "HKDF", hash: "SHA-256", salt, info: enc.encode(`H7|pq|chain|${epoch}|${mySid}`) },
            base,
            256
        )
    );
    const recvChain = new Uint8Array(
        await crypto.subtle.deriveBits(
            { name: "HKDF", hash: "SHA-256", salt, info: enc.encode(`H7|pq|chain|${epoch}|${peerSid}`) },
            base,
            256
        )
    );

    xShared.fill(0);
    pqShared.fill(0);
    combined.fill(0);

    if (sessionState.pqSendChain) sessionState.pqSendChain.fill(0);
    if (sessionState.pqRecvChain) sessionState.pqRecvChain.fill(0);

    sessionState.pqSendChain = sendChain;
    sessionState.pqRecvChain = recvChain;
    sessionState.pqMySid = mySid;
    sessionState.pqOwnCache.clear();
    sessionState.pqEpoch = epoch;
    sessionState.pqActive = true;
}