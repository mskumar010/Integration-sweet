<div align="center">
  <img src="IntegrationHelper/public/icons/icon-128.png" alt="Integration Sweet Logo" width="84" height="84" />
  <h1>Integration Sweet</h1>
  <p>A Manifest V3 browser extension for <strong>SAP Integration Suite (Cloud Integration / CPI)</strong> — inline BPMN tracing, message & payload inspection, dark mode, DataStore/Keystore monitors, Deep Search, and developer utilities.</p>

  <p>
    <a href="releases/IntegrationSweet-chrome-edge.zip">
      <img src="https://img.shields.io/badge/Download%20ZIP-Chrome%20%2F%20Edge%20(MV3)-0070f2?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Download Integration Sweet for Chrome and Edge" />
    </a>
    <a href="releases/IntegrationSweet-firefox.zip">
      <img src="https://img.shields.io/badge/Download%20ZIP-Firefox%20128%2B%20(MV3)-ff7139?style=for-the-badge&logo=firefoxbrowser&logoColor=white" alt="Download Integration Sweet for Firefox" />
    </a>
  </p>

  <p>
    <strong>Direct Downloads (No Web Store Required):</strong>
    <a href="releases/IntegrationSweet-chrome-edge.zip"><code>IntegrationSweet-chrome-edge.zip</code></a> &middot;
    <a href="releases/IntegrationSweet-firefox.zip"><code>IntegrationSweet-firefox.zip</code></a>
  </p>
</div>

---

## Install Without a Web Store (Sideload via Developer Mode)

### Google Chrome & Microsoft Edge

1. Click **[Download IntegrationSweet-chrome-edge.zip](releases/IntegrationSweet-chrome-edge.zip)** above (or click the file in GitHub and choose **Download raw file**).
2. **Extract** the `.zip` into a permanent local folder (for example, `Documents/IntegrationSweet`) so `manifest.json` sits directly inside that folder.
   > **Note:** Do not delete this folder after loading — the browser reads extension files from it while installed in Developer mode.
3. Open your browser's extensions page:
   - **Chrome:** navigate to `chrome://extensions`
   - **Edge:** navigate to `edge://extensions`
4. Enable **Developer mode** (top-right toggle in Chrome; left sidebar toggle in Edge).
5. Click **Load unpacked** and select the extracted folder containing `manifest.json`.
6. Open your SAP Integration Suite / Cloud Integration tenant (for example `https://<tenant>.integrationsuite*.hana.ondemand.com/...` or `/itspaces/...`). If a tenant tab was already open, refresh it once so the right-side rail appears.

### Updating Later Without a Web Store
1. Download the updated `IntegrationSweet-chrome-edge.zip` and extract it over the same folder (replacing existing files).
2. Open `chrome://extensions` or `edge://extensions` and click the **Reload** icon on the **Integration Sweet** card, then refresh your SAP tab.

### Mozilla Firefox (128+ Temporary Add-on)
1. Download **[IntegrationSweet-firefox.zip](releases/IntegrationSweet-firefox.zip)**.
2. Open `about:debugging#/runtime/this-firefox`.
3. Click **Load Temporary Add-on...** and select the downloaded `.zip` archive (or extract it and select `manifest.json`).

---

## Key Features

### Right-Side Shadow DOM Drawer & Compact Launcher Popup
- **Minimal Toolbar Popup:** Displays active host, environment tier (`DEV` / `QA` / `PRD`), current artifact, and one-click drawer toggle without tab clutter.
- **Docked / Overlay Layout Mode:** Right-edge 44px rail expands to 380px (`Dock` mode shrinks viewport width cleanly via CSS so SAP right-edge toolbar buttons remain uncovered).
- **Direct TRACE On / Off Toggle:** One-click TRACE toggle button on both the collapsed rail and the expanded flow bar (plus `Enable TRACE` and `Perf` duration heatmap inside `Messages`), with automatic 10-minute keep-alive.

### Inline BPMN Trace & Message Inspection
- **Sequence Flow Envelope Badges:** Attaches clickable envelope badges onto executed BPMN sequence/message flows using longest straight segment geometry and label collision avoidance, plus an inline iteration scrubber (`Trace 1/N`) for splitters/loops.
- **Wire Step Inspector (`TraceModal`):** Inspect step `Properties`, `Headers`, `Body` (lossless Pretty/Raw XML & JSON formatter), `Response`, `Changes` diff view, `Log`, `Info`, and `Error`, with Run Picker support.
- **Two-Pane Message Logs Explorer (`MessageLogsModal`):** Filter messages by flow, status, and timestamps; view Overview, Custom Headers, Attachments (`RunLogs`), and Persist Store payloads.

### SAP Integration Suite Developer Tools
- **Dark Mode & UI Fixes:** Three-way SAP UI5 theme switching (`sap_horizon`, `sap_horizon_dark`, `sap_fiori_3`) via nonced MAIN-world `pageBridge.ts`, Dark-CPI BPMN diagram styling, auto-collapse SAP left navigation, and bottom iFlow Properties sheet restore (`Fixes` tab).
- **In-Page Split Converter Modal:** Side-by-side `Input | Output` overlay (`XML -> JSON`, `JSON -> XML`) plus a live `UTC / Unix Time` clock and timestamp converter.
- **Deep Search & Where-Used Explorer:** Indexes package `.iflw` models and scripts with IndexedDB version-delta caching (`<= 2` concurrent fetches), redacted credential output, and reverse endpoint lookup (`ProcessDirect` / `JMS`).
- **Data Stores, Keystore, Credentials, Snippets & Command Palette:** In-browser GZIP/ZIP DataStore entry decompression, Keystore certificate expiry alerts, Security Material lookup, `Cmd/Ctrl + K` artifact Command Palette, XML-to-XSD generator, iFlow Snippets, and host branding (title tokens, safety stripe, colored SVG tab favicons).
- **CPI-Helper Compatible Plugin Registry:** Modular TypeScript plugin registry preserving `${pluginId}---${scope}---${key}` storage compatibility (`environment-traffic-light`, `unlock`, `undeploy`, `xmlToXsd`).

---

## Privacy & Security

- **Zero External Telemetry:** Integration Sweet sends zero analytics, tracking, or data to third-party servers.
- **Session-Only Tenant Requests:** All API calls go strictly to the SAP Integration Suite tenant open in your browser (`storage` is the only Chrome extension permission requested). See [docs/PERMISSIONS.md](docs/PERMISSIONS.md).
- **Secret Redaction:** Deep Search redacts credentials in URLs and sensitive property values before indexing or display.

---

## Build & Test From Source

Requires **Node.js 20+**.

```bash
cd IntegrationHelper
npm ci            # or npm install
npm run typecheck # TypeScript strict check
npm run lint      # Static security & MV3 hygiene checks
npm run package   # Builds dist/, dist-firefox/, and updates releases/*.zip
npm test          # Runs full Vitest suite (Happy-DOM + Node)
```

Build outputs:
- Unpacked Chrome / Edge extension: `IntegrationHelper/dist/`
- Unpacked Firefox extension: `IntegrationHelper/dist-firefox/`
- Timestamped archives: `IntegrationHelper/IntegrationSweet-YYMMDDHHmm.zip` and `IntegrationHelper/dist-firefox/IntegrationSweet-firefox-YYMMDDHHmm.zip`
- Direct-download archives: `releases/IntegrationSweet-chrome-edge.zip` and `releases/IntegrationSweet-firefox.zip`

---

## Credits & Acknowledgments

Integration Sweet builds upon the ideas, SAP CPI API knowledge, and open-source work of two community projects:

- **[CPI Helper](https://github.com/dbeck121/CPI-Helper-Chrome-Extension)** by **Dominic Beckbauer & Kangoolutions** (GNU GPL v3.0) — Original inspiration and reference for SAP Cloud Integration OData/Operations endpoints, message sidebar workflows, inline trace inspection concepts, XML-to-XSD conversion, jump targets, and plugin hook contracts.
- **[Dark CPI](https://github.com/incpi/Dark-CPI-Web-Extension)** by **Omkar Patel** — Reference for SAP UI5 Horizon Dark (`sap_horizon_dark`) theming, `--DarkCpi*` BPMN canvas styles and fonts (`DarkCpi.woff`, `SAPBPMNRegular.woff`), SAP layout/scroll CSS fixes, left navigation auto-collapse behavior, and the UTC/Unix timestamp utility workflow.

---

## License

Licensed under the **GNU General Public License v3.0 (GPL-3.0)**, inherited from CPI Helper and Dark CPI.
