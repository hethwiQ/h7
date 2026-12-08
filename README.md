# H7 (`<?>`)

An anonymous, ephemeral, client-side encrypted multi-operator terminal chat running on static hosting and Firebase Realtime Database (up to 10 operators per room, 24-hour room lifetime).

## Overview

H7 (`<?>`) is a minimalist, serverless encrypted communication environment operating under the H7 utility umbrella. It allows up to 10 operators per room to connect via a shared passphrase into a cryptographically isolated room. There are no user accounts, profiles, logs, or server-side databases storing plaintext data. Everything is designed to be disposable, ephemeral, and secure by design.

## Features

- **Passphrase & Access Architecture**: Entering a passphrase automatically joins an existing room or creates a new one instantly. Supports **10+ characters** (4+ random words recommended) with any characters allowed—including **spaces, numbers, and symbols**—NFC-normalized before key derivation so the same passphrase entered across devices derives consistent room paths and keys.
- **Key Derivation & Domain Separation**: Passphrases are stretched via `PBKDF2-SHA256` (600,000 iterations) and split through `HKDF-SHA256` into separate `room-id` (32-char hex Firebase path), `room-tag` (6-char UI identifier), and non-extractable `msg-root` keys.
- **Client-Side & Per-Message Encryption**: Messages are encrypted locally in the browser before ever touching Firebase. Each message derives a fresh one-time `AES-256-GCM` key via `HKDF-SHA256` with a random 16-byte salt, random 96-bit IV, 256-byte block padding, and room-bound AAD (`H7v3|<roomId>`). Firebase only stores encrypted cipher payloads.
- **Author Verification**: `/whoami` verifies an `Ed25519` digital signature natively via Web Crypto.
- **Post-Quantum Mode (`/pq`)**: Live online operators can upgrade to a hybrid `X25519` + `ML-KEM-1024` (FIPS 203) handshake with dual-chain symmetric ratcheting (`◉> ` prompt).
- **Strict Ephemerality & Presence**: Rooms have a fixed **24-hour lifetime** and self-destruct once expired or empty. Uses Firebase Anonymous Auth with atomic `slot0`–`slot9` presence slots, a real-time floating operator counter with color-coded capacity feedback, and RTDB security rules enforcing 32-hex room IDs, 24-hour expiration, and payload size limits.
- **Session Restoration & Idle Lock**: Session state is bound to a tab token in `sessionStorage` and a non-extractable `CryptoKey` in IndexedDB, with an idle warning at **4 minutes** and automatic wipe/lock at **5 minutes**, while seamlessly reconnecting active sessions on browser refresh without creating duplicate operator instances.
- **Anti-Tamper & Offline Handling**: Includes `H7-ATP` (`<!-?>`), mid-session offline detection, and `offline.html` fallback via `sw.js`.

## Quick Start Guide

1. Open the web interface in your browser or launch the Desktop `.exe`.
2. Click the terminal prompt (`<?>`) or `Enter` to wake the system.
3. Enter a secure **Passphrase** (**10+ characters**; spaces, numbers, and symbols are supported; 4+ random words recommended).
4. Begin communicating instantly with other operators sharing the exact same passphrase.

## Command Manual

Operators can execute Linux-style shell commands directly within the terminal interface by prefixing inputs with a forward slash (`/`). Use `Up` / `Down` arrow keys in chat to cycle through your recent commands.

| Command | Aliases | Description |
| :--- | :--- | :--- |
| `/man` | `/help`, `/h`, `/?` | Display the command manual |
| `/stat` | `/status`, `/uptime` | Show room tag, slot, active cipher mode, operator count, uptime, and remaining TTL |
| `/who` | `/w` | List active operator slots (`slot0`–`slot9`) in the current room |
| `/whoami` | `/gpg`, `/id`, `/admin` | Verify and display the `Ed25519` creator signature and key fingerprint |
| `/pq` | `/blackout` | Initiate or accept a live hybrid `X25519` + `ML-KEM-1024` session (`/pq off` to return to standard `AES-256-GCM`) |
| `/shred` | `/purge`, `/rm` | Permanently wipe room messages after `[Y/N]` confirmation |
| `/clear` | `/cls` | Clear local terminal output |
| `/qrencode` | `/qr`, `/qrgen` | Generate a QR code (`-s` size, `-c` dark color, `-b` light color, `-e` ECC level, `-d` auto-download) |
| `/exit` | `/logout`, `/bye` | Wipe session keys, clear IndexedDB/session storage, and leave the room after `[Y/N]` confirmation |

## Security & Privacy Constraints

- **No Plaintext Storage**: The server never sees your passphrase, your encryption keys, or your unencrypted text. Your passphrase is never saved to `sessionStorage` or `localStorage`.
- **Automatic Purging & RTDB Rules**: Rooms expire after 24 hours and empty rooms are automatically deleted, backed by RTDB security rules enforcing 32-hex room IDs, 24-hour room expiration, and payload size limits.
- **Anti-Tamper & Offline Survival**: Protected with `H7-ATP` (`<!-?>`), mid-session offline detection, and `offline.html` fallback via `sw.js`.

## Desktop Edition (Portable Windows App)

The terminal is also available as a standalone, portable Windows executable (`.exe`). It utilizes an Electron wrapper featuring native Windows 11 Acrylic blur, stripped developer menus for strict tamper-resistance, and active network polling for offline survival.

**How to use:**
1. Navigate to the [Releases page](https://github.com/hethwiQ/h7/releases) on this repository.
2. Download the latest release (e.g., **`H7-Comms 2.6.0.exe`**).
3. No installation required. Drop the single file on your desktop or a pen drive and double-click to execute instantly.