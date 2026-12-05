# Brave Tor JavaScript Auto-Toggle

Brave does not currently provide a native setting to disable JavaScript **only** in Private Windows with Tor while keeping JavaScript enabled in regular windows (see upstream issue `brave/brave-browser#25464`).

This repository provides two ways to work around that gap without modifying your normal Brave browsing profile:

1. **`extension/` — Manifest V3 Auto-Toggle Extension**
   Automatically blocks JavaScript in Private and Tor sessions using `chrome.contentSettings.javascript` (`incognito_session_only` scope) whenever a Private/Tor window opens, leaving regular windows untouched.
2. **`launcher/` — Isolated Windows Tor Launcher & Toggle**
   Runs Brave Tor in an isolated `--user-data-dir` (`%LOCALAPPDATA%\BraveSoftware\Brave-Tor-Profile`) with JavaScript disabled by default, keeping both normal windows **and** standard Private windows untouched and avoiding extensions inside Tor windows.

---

## Option 1: Browser Extension (`extension/`)

### Features
- **Auto-block on open:** Automatically sets `<all_urls>` JavaScript to `block` in `incognito_session_only` scope whenever a Private or Tor window opens.
- **Session toggle:** Quickly toggle JavaScript ON/OFF for the current Private/Tor session from the toolbar popup.
- **Per-site toggle:** Allow or block JavaScript for the current origin only within the Private/Tor session.
- **Zero persistence on close:** Session rules automatically clear when the last Private/Tor window closes.
- **Badge indicator:** Shows `OFF` / `ON` on Private/Tor tabs and stays blank on regular tabs.

### Installation
1. Open `brave://extensions` in Brave.
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select the `extension/` folder.
4. Click **Details** on **Private & Tor JS Auto-Toggle** and enable **Allow in Private** (required so the extension can manage Private and Tor sessions).

### Known Extension Limitations
- Chromium's extension API does not distinguish a standard Private window from a **Private Window with Tor** (`window.incognito` is `true` for both), so the extension applies to both Private and Tor windows.
- Running extensions inside Tor windows can alter browser fingerprinting. For strict anonymity, prefer the **Isolated Tor Launcher** below or the official **Tor Browser** set to **Safest**.

---

## Option 2: Isolated Tor Launcher (`launcher/`, Windows)

### Features
- **Strict Tor-only isolation:** Uses a separate `%LOCALAPPDATA%\BraveSoftware\Brave-Tor-Profile` directory so regular windows and standard Private windows in your main Brave profile are never modified.
- **No extensions inside Tor:** Enforces Brave's native `profile.default_content_setting_values.javascript` setting directly in the isolated profile.
- **Simple toggle:** Double-click `toggle-tor-js.cmd` (or run the PowerShell script) to flip JavaScript between `BLOCKED (2)` and `ALLOWED (1)` for the Tor profile.

### Usage
- **Launch Brave Tor (defaults to JS off on first run):**
  - Double-click `launcher\launch-tor.cmd`, or run:
    ```powershell
    powershell -ExecutionPolicy Bypass -File .\launcher\brave-tor-js.ps1 -Mode launch
    ```
- **Toggle JS for the isolated Tor profile:**
  - Double-click `launcher\toggle-tor-js.cmd`, or run:
    ```powershell
    powershell -ExecutionPolicy Bypass -File .\launcher\brave-tor-js.ps1 -Mode toggle
    ```
- **Check current status / force off / force on:**
  ```powershell
  .\launcher\brave-tor-js.ps1 -Mode status
  .\launcher\brave-tor-js.ps1 -Mode off
  .\launcher\brave-tor-js.ps1 -Mode on
  .\launcher\brave-tor-js.ps1 -Mode launch -ForceOff
  ```

### Known Launcher Caveats
- Close any window running in the isolated `Brave-Tor-Profile` before toggling JS (`brave-tor-js.ps1` enforces this check so Brave does not overwrite `Preferences` on exit).
- Because `--tor` is an internal Brave flag, Brave may open a standard window alongside the Tor window on startup, and the isolated profile will download/initialize its Tor component on first launch.
- For high-assurance anonymity over Tor, the standalone Tor Project **Tor Browser** (with Security Level set to **Safest**) remains the recommended tool.

---

## Resource & Compute Footprint

- **Extension (`extension/`):** Event-driven Manifest V3 service worker with no content scripts, no background polling timers, and no network requests (`host_permissions` is empty; only `contentSettings`, `storage`, and `activeTab` are requested). Sleeps when idle.
- **Launcher (`launcher/`):** One-shot PowerShell script (~80–150 ms per toggle, zero background daemons). However, launching a second Brave instance with a separate `--user-data-dir` runs an independent browser + Tor process tree and initializes a separate profile directory under `%LOCALAPPDATA%\BraveSoftware\Brave-Tor-Profile`.

---

## License

MIT — see [LICENSE](LICENSE).
