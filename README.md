<div align="center">
  <img src="assets/icon.png" alt="TorScript Guard Icon" width="96" height="96" />
  <h1>TorScript Guard</h1>
  <p><strong>Auto-disable JavaScript in Brave Tor &amp; Private windows without breaking normal browsing.</strong></p>
  <p><em>Brave Browser Tor NoJS • Manifest V3 Auto-Toggle Extension • Isolated Windows Tor Launcher</em></p>
</div>

---

Brave does not currently have a native setting or policy to disable JavaScript **only** in **Private Windows with Tor** while keeping JavaScript enabled in regular windows (tracked upstream in `brave/brave-browser#25464`).

**TorScript Guard** solves this with two zero-telemetry, zero-PII workarounds so your everyday Brave profile stays untouched:

| Approach | Scope | Requires Extensions in Tor? | Best For |
| :--- | :--- | :--- | :--- |
| **[`extension/`](extension/)** (Manifest V3) | Brave **Private & Tor** windows | Yes (`Allow in Private`) | Seamless auto-blocking inside your main Brave browser + quick per-site toggle |
| **[`launcher/`](launcher/)** (Windows PowerShell) | **Strict Tor-only** isolated profile | No | Keeping standard Private windows on JS-enabled while running Tor with JS off |

> **High-Assurance Anonymity Note:** If your threat model requires strict anti-fingerprinting over Tor, use the official **Tor Browser** with Security Level set to **Safest**.

---

## Option 1: Browser Extension (`extension/`)

A lightweight **Manifest V3** extension that automatically disables JavaScript in Brave **Private** and **Private with Tor** sessions using `chrome.contentSettings.javascript` (`incognito_session_only` scope).

### Features
- **Auto-block on window open:** Automatically sets `<all_urls>` JavaScript to `block` when a fresh Private or Tor session starts, leaving normal windows untouched.
- **One-click session toggle:** Flip JavaScript **OFF / ON** for the active Private/Tor session from the toolbar popup.
- **Per-site allowlist/blocklist:** Toggle JavaScript for the current site origin only within the Private/Tor session, with a **Reload Tab** button.
- **Ephemeral rules:** `incognito_session_only` rules vanish automatically when the last Private/Tor window closes.
- **Live tab badge:** Displays `OFF` / `ON` on Private/Tor tabs and stays blank on regular tabs.

### Installation (Brave / Chromium)
1. Open `brave://extensions` in Brave.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and select the [`extension/`](extension/) folder.
4. Open **Details** for **TorScript Guard** and enable **Allow in Private**.

### Extension Limitations
- Chromium's extension API does not distinguish a standard Private window from a **Private Window with Tor** (`window.incognito` is `true` for both), so the extension applies to both.
- Running extensions inside Tor windows can alter browser fingerprinting.

---

## Option 2: Isolated Tor Launcher (`launcher/`, Windows)

A standalone Windows launcher and toggle script that runs Brave Tor in an isolated `--user-data-dir` (`%LOCALAPPDATA%\BraveSoftware\Brave-Tor-Profile`).

### Features
- **Strict Tor-only isolation:** Regular windows **and** standard Private windows in your main Brave profile stay completely untouched.
- **No extensions inside Tor:** Applies Brave's native `profile.default_content_setting_values.javascript` (`2` = block, `1` = allow) directly in the isolated profile.
- **Safety guard:** Refuses to modify `Preferences` while the isolated Tor profile is running so Brave does not overwrite your toggle on exit.

### Usage
- **Launch Brave Tor (defaults to JS blocked on first run):**
  - Double-click [`launcher/launch-tor.cmd`](launcher/launch-tor.cmd), or run:
    ```powershell
    powershell -ExecutionPolicy Bypass -File .\launcher\brave-tor-js.ps1 -Mode launch
    ```
- **Toggle JS for the isolated Tor profile:**
  - Double-click [`launcher/toggle-tor-js.cmd`](launcher/toggle-tor-js.cmd), or run:
    ```powershell
    powershell -ExecutionPolicy Bypass -File .\launcher\brave-tor-js.ps1 -Mode toggle
    ```
- **CLI options:**
  ```powershell
  .\launcher\brave-tor-js.ps1 -Mode status
  .\launcher\brave-tor-js.ps1 -Mode off
  .\launcher\brave-tor-js.ps1 -Mode on
  .\launcher\brave-tor-js.ps1 -Mode launch -ForceOff
  ```

### Launcher Caveats
- Close any window running in `Brave-Tor-Profile` before toggling JS.
- Because `--tor` is an internal Brave flag, Brave may open a standard window alongside the Tor window on startup and download the Tor component on first launch of the isolated profile.

---

## Resource & Compute Footprint

- **Extension (`extension/`):** Event-driven Manifest V3 service worker with no content scripts, no background polling timers, and no network requests (`host_permissions` is empty; only `contentSettings`, `storage`, and `activeTab` are requested). Sleeps when idle.
- **Launcher (`launcher/`):** One-shot PowerShell script (~80–150 ms per toggle, zero background daemons). Launching a second `--user-data-dir` runs a separate Brave + Tor process tree and initializes a separate profile directory under `%LOCALAPPDATA%\BraveSoftware\Brave-Tor-Profile`.

---

## GitHub Metadata (Suggested Topics)

`brave-browser` · `tor` · `disable-javascript` · `nojs` · `privacy` · `browser-extension` · `manifest-v3` · `chromium` · `powershell` · `windows`

---

## License

MIT — see [LICENSE](LICENSE).
