# MateOne Browser Bridge (Chrome / Edge MV3 Extension)

Connect your everyday Chrome or Edge browser (with your existing logged-in sessions) to MateOne via a single authenticated local WebSocket channel — zero extra native binaries, zero registry edits, and no `chrome.debugger` permission required.

## Install (30 seconds)
1. Open `chrome://extensions` (or `edge://extensions`).
2. Enable **Developer mode** (top-right toggle).
3. Click **Load unpacked** and select this `apps/chrome-extension` folder (or unzip `mateone-chrome-extension.zip` downloaded from **MateOne Settings → 自动操作**).
4. Click the MateOne Browser Bridge toolbar icon, confirm the local runtime URL (`http://127.0.0.1:8082`), and enter the 6-digit pairing code shown in **MateOne Settings → 自动操作**.

## Security Model
- **Strict origin validation**: Only `chrome-extension://<32 lowercase a-p>` origins are accepted, and only on `/api/local/browser-ext/pair` and `/api/local/browser-ext/ws`.
- **Hashed session tokens**: MateOne stores only the SHA-256 hash of each paired client's token (`0o600` on Unix).
- **Tab ownership isolation**: Agent-opened pages live in a dedicated background window (`owner: "mateone"`). Mutating actions (`click`, `type`, `navigate`, `close`) refuse to target user-owned tabs.
- **Instant pause switch**: Toggle **暂停 Agent 控制** in the popup to block all mutating actions immediately (`AGENT_PAUSED`).
- **Least privilege**: No `debugger` permission; URL schemes limited to `http://` and `https://` without embedded credentials.
