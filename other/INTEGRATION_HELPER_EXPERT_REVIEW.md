# IntegrationHelper: Technical Architecture, Hardened Specifications & Phased Roadmap
**Document Purpose:** Implementation Blueprint Incorporating Senior CPI Expert Review  
**Project Workspace:** `IntegrationHelper`  
**License Baseline:** GNU GPL v3.0 (Inherited from CPI-Helper and Dark-CPI)

---

## 1. Executive Summary & Review Revisions

The initial architectural proposal has been overhauled based on expert review. We have eliminated speculative API endpoints, narrowed the scope to an executable **v1 Release**, and corrected runtime assumptions regarding SAP UI5 DOM geometry, Camel trace lifecycles, and page-world execution.

### Summary of Corrections Adopted

| Component | Initial Proposal (Flawed) | Hardened Architecture (Corrected) |
| :--- | :--- | :--- |
| **CSS & Encapsulation** | Considered Tailwind / Global CSS | **Skip Tailwind. Plain CSS inside Shadow DOM.** All drawer UI is isolated inside a `ShadowRoot` so SAP styles cannot leak in and extension styles cannot leak out. Canvas badges use strictly prefixed `.ih-` SVG styles. |
| **Tech Stack (Milestone 1)** | Heavy runtime libraries (Preact, WXT, CodeMirror) | **Zero Runtime Dependencies for M1:** TypeScript (strict), Vite (multi-entry build), Vitest (pure logic testing), plain CSS inside Shadow DOM, vanilla DOM code. Add a UI library, bundle parser, editor or storage wrapper only when subsequent milestones require it, and ask first. |
| **JMS Message Peek** | `/api/v1/MessageQueues(...)/Messages(...)/$value` (Invalid endpoint) | **Version-Aware Routing:** Support both older Cloud Integration and newer API (`MessagingQueues` / `MessagingMessages(jmsMessageId=..., queueName=...)/$value` for CI $\ge$ 7.52 / EIC $\ge$ 8.41). Handle server-side decompression and 503 backoff. |
| **Keystore Monitor** | `/api/v1/CertificateResources` (Upload resource only) | Corrected to `/api/v1/KeystoreEntries?$format=json` reading `Alias` and `ValidNotAfter`. |
| **Where-Used Index** | Queried `/Configurations` (only catches externalized variables) | **Merged with Deep Search:** Parse raw `.iflw` XML from artifact bundles. Index hardcoded endpoints, channel configs, and flag dynamic `${...}` variables as "Unresolvable". |
| **Async Fault Boundary** | Synchronous `try { fn() }` | **Async Sandboxing:** `async function safeRun(name, fn) { try { await fn(); } catch (e) { ... } }` + scoped `unhandledrejection` handlers. |
| **Page Execution Context** | Assumed `sap.ui.getCore()` is accessible in content scripts | Declared `world: "MAIN"` injection script for UI5 theme bridge. Prototype `sap_horizon_dark` availability before committing theme logic. |
| **Trace-on-Arrow Geometry** | Fixed 14px midpoint offset (collides with route labels and elbows) | **Longest-Segment Placement:** Identify the longest straight sub-segment of the SVG path. Center badge on line with collision margins. Re-inject on zoom/pan via `MutationObserver`. |
| **Trace Graph Traversal** | Naive `$top=1` child-count pairing | **BPMN Flow-Graph Model:** Map `RunSteps` to BPMN XML `ModelStepId`. Handle splitters, loops, and parallel branches explicitly. |
| **Bundle Indexing** | Concurrency of 5 with 8h TTL | **Version-Delta Sync:** List `$select=Id,Version`, compare against `IndexedDB` versions, download only modified bundles at concurrency 2–3 with `Retry-After` backoff. |
| **V1 Scope** | 9 simultaneous modules + BYOK AI | **Phased V1 Scope:** Ship Trace-on-Arrow + Drawer $\rightarrow$ Keystore Monitor $\rightarrow$ Merged Where-Used/Deep Search $\rightarrow$ Queue Inspector. Defer AI, heavy MPL analytics, and rule linters. |

---

## 2. Hardened Core Architecture & Stack

### 2.1 The Technology Stack (Lean Discipline)

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                   Milestone 1 Stack: Zero Runtime Dependencies              │
├───────────────────┬───────────────────┬──────────────────┬──────────────────┤
│ Build & Bundler   │ Language & Typing │ UI Engine (M1)   │ Unit Testing     │
│ Vite (Hand-rolled │ TypeScript (v5+)  │ Vanilla DOM      │ Vitest           │
│ Multi-Entry MV3)  │ Strict Mode       │ inside ShadowDOM │ (Pure Logic / XML│
├───────────────────┴───────────────────┴──────────────────┴──────────────────┤
│ Progressive Additions (Ask First When Milestone Starts):                    │
│ • Milestone 3 (Where-Used/Deep Search): 'fflate' or JSZip, raw IndexedDB    │
│ • Milestone 4 (Payload Viewer): CodeMirror 6 (verify size & Shadow DOM fit) │
│ • Deferred: WXT (skip for Chrome/Edge; evaluate at Firefox phase), Preact   │
└─────────────────────────────────────────────────────────────────────────────┘
```

### 2.2 CSS Encapsulation Strategy: Shadow DOM vs. Canvas SVG

1. **The Slide-Out Drawer & Dialogs (Shadow DOM):**
   * Mounted via WXT's `createShadowRootUi`.
   * Completely immune to SAP UI5's stylesheet overrides.
   * Styled with custom CSS variables (`--ih-bg: #1e1e1e;`, `--ih-text: #ffffff;`). Dark mode is a single class switch on the shadow host.
   * Zero CSS bleed into the SAP page.

2. **The Canvas Sequence Flow Badges (Targeted SVG CSS):**
   * Badges reside inside SAP's SVG canvas (`<svg>`), where Shadow DOM cannot be used.
   * Styled using a lightweight stylesheet with strict `.ih-` class prefixing:
     ```css
     .ih-trace-badge {
       cursor: pointer;
       transition: transform 0.15s ease;
       pointer-events: auto;
     }
     .ih-trace-badge:hover {
       transform: scale(1.15);
     }
     .ih-trace-badge--success { fill: #107e3e; }
     .ih-trace-badge--failed { fill: #bb0000; }
     ```
   * Strictly zero tag-level selectors (`path`, `rect`, `g`) to guarantee zero interference with SAP's canvas renderer.

---

### 2.3 Trace-on-Arrow: Graph Traversal & Geometry

#### A. The Camel Trace Graph Traversal Engine
In SAP CPI, trace logs follow the hierarchy:
$$\text{MessageProcessingLog} \longrightarrow \text{Runs} \longrightarrow \text{RunSteps} \longrightarrow \text{TraceMessages}$$
Because steps like splitters produce $N$ traces for a single model step, and multicast branches execute concurrently, child counts cannot be paired sequentially.

**The Resolution:**
1. Parse the flow's `.iflw` BPMN XML to build an in-memory adjacency list:
   $$\text{Nodes}(\text{ModelStepId}) \longleftrightarrow \text{Edges}(\text{SequenceFlowId})$$
2. For each `RunStep`, match its `ModelStepId` against the BPMN graph.
3. For a sequence flow $A \xrightarrow{e} B$:
   * **Inbound Step ($A$):** Has exited.
   * **Outbound Step ($B$):** About to enter. Its `TraceMessage` represents the exact wire exchange along edge $e$.
4. **Splitters & Loops:** If step $A$ executed multiple iterations, render a cycle selector pill `[Trace 1/N ↗]` allowing the developer to scrub through loop iterations.
5. **Terminal Steps:** The edge terminating at an `EndEvent` displays the final output payload of the processing pipeline.

```
       Step A (ModelStepId: "Call_1")
         │
         ▼ SequenceFlow: "Flow_9"
   ┌───────────┐
   │ [ ✉ 42ms ]│  ◄── Badge placed on longest straight segment of "Flow_9"
   └───────────┘
         │
         ▼
       Step B (ModelStepId: "Script_2")
```

#### B. SVG Path Geometry & Collision Avoidance
Arrows in the UI5 BPMN modeler are rendered as `<path class="sequenceFlow" d="M... L... Z">`.
* **Midpoint Danger:** The path midpoint often falls exactly on an orthogonal corner/elbow or collides with route condition text (e.g. `${header.status} == 'OK'`).
* **Placement Algorithm:**
  1. Parse the `d` attribute into discrete linear segments: $[(x_1, y_1) \rightarrow (x_2, y_2)]$.
  2. Locate the **longest straight segment** with length $L \ge 40\text{px}$.
  3. Place the badge at $L/2$ along that segment.
  4. Query existing `.sequenceFlowLabel` bounding boxes; if an overlap occurs, displace the badge 16px along the segment normal.
  5. Hook the SVG parent container with a `MutationObserver` to re-calculate positions when UI5 destroys and redraws SVG paths on canvas zoom or element drag.

---

### 2.4 Layout: Slide-Out Drawer (Collapsible Overlay)

* **Behavior:** Fixed overlay drawer anchored to the right viewport edge.
* **Dimensions:** Defaults to **collapsed (38px utility rail)**. Expands to **380px** on click.
* **Canvas Protection:** Uses `position: fixed; right: 0; top: 48px; bottom: 0;` with zero flex modifications to SAP's `#shell` container, preserving native UI5 canvas coordinate math.
* **Esc Key Behavior:** Closes only the drawer if open. Does not intercept global `Esc` to avoid breaking SAP UI5 modal dialog cancellation.

---

### 2.5 Page Context & Main-World Bridge

Chrome extension content scripts execute in an **Isolated World** and cannot access `window.sap` directly.
* To invoke UI5 theme methods or inspect UI5 core models, the extension injects `scripts/pageBridge.ts` into the `MAIN` world via WXT's `world: "MAIN"` configuration.
* **Theme Fallback:** If `sap.ui.getCore().applyTheme("sap_horizon_dark")` fails or is blocked on specific tenant versions, the extension gracefully defaults to its own scoped `--ih-*` variable styles and logs a diagnostic warning without interrupting core tools.

---

## 3. Revised Implementation Modules (V1 Scope)

### Module 1: In-Browser Data Store & JMS Payload Inspector
* **File:** `entrypoints/content/modules/inBrowserQueueInspector.ts`
* **Data Store Endpoint:** `/api/v1/DataStoreEntries(DataStoreName='...',Id='...')/$value` (Client-side decompression with bundled `fflate`).
* **JMS Version Detection:**
  1. Detect tenant runtime version via `/api/v1/` metadata.
  2. If version $\ge 7.52$, query `MessagingMessages(jmsMessageId='...',queueName='...')/$value`.
  3. Server returns the decompressed payload directly. Wrap calls in a queue limiter to prevent HTTP 503 errors.
  4. Render headers, exchange properties, and body in the slide-out drawer with CodeMirror 6.

### Module 2: Keystore Expiry Monitor (Fixed Endpoint)
* **File:** `entrypoints/content/modules/keystoreMonitor.ts`
* **Target Endpoint:** `/api/v1/KeystoreEntries?$format=json&$select=Alias,ValidNotAfter,ValidNotBefore,KeyType`
* **Logic:**
  1. Calculate `days = (new Date(ValidNotAfter) - Date.now()) / 86400000`.
  2. If any entry is $\le 30$ days, surface an alert pill on the utility rail.
  3. Drawer tab lists aliases, expiry dates, and type with sorting.

### Module 3: Merged Where-Used & Deep-Search Engine
* **File:** `entrypoints/content/modules/deepSearchAndWhereUsed.ts`
* **Bundle Acquisition:**
  1. Query `/api/v1/IntegrationDesigntimeArtifacts?$format=json&$select=Id,Version`.
  2. Compare against stored `Version` keys in `IndexedDB`.
  3. Concurrency-throttled queue (max 2 concurrent requests) fetches only modified bundles via `/$value`.
  4. Honor HTTP 429/503 responses using exponential backoff and `Retry-After`.
* **XML Extraction:**
  1. Parse `.iflw` XML to extract:
     * `ProcessDirect` channels: `address` attribute (mark `${...}` as dynamic/unresolvable).
     * `JMS` channels: `QueueName` attribute.
     * Content Modifier headers and exchange properties.
  2. Extract `src/main/resources/script/*.groovy` and `*.js` for full-text search.
* **Dual Interface:**
  * **Where-Used View:** Reverse index showing which flows consume or produce to a selected endpoint.
  * **Deep Search View (`Ctrl+Shift+F`):** Tenant-wide regex/text search across all extracted files.

---

## 4. Deferral Log (V2 Roadmap)

The following modules are officially removed from the V1 critical path to prevent scope bloat:

1. **BYOK AI Assistant:** Deferred. (Requires strict enterprise redaction, per-send authorization, dynamic model configuration, and CORS proxy header handling).
2. **Runtime Resource Analytics:** Deferred. (Client-side multi-day MPL pagination is too expensive on large tenants).
3. **Tenant Health Badge:** Deferred. (Requires centralized service-worker polling architecture to avoid multi-tab request multiplication).
4. **Advanced MPL Filtering:** Deferred. (Filter capabilities on `CustomHeaderProperties` must be verified against SAP OData v2 limitations first).
5. **Design Guidelines Linter:** Deferred. (Rule logic requires refinement, e.g. timer run-overlap protection vs retry checks).

---

## 5. Execution Plan

1. **Sprint 1: The Foundation & Visual Core**
   * Initialize WXT + Vite + TypeScript project structure.
   * Build `scripts/sandbox.ts` with `async safeRun()` and unhandled rejection trapping.
   * Implement the right-docked slide-out drawer inside `ShadowRoot` using Preact.
   * Prototype `pageBridge.ts` to verify UI5 theme switching behavior.
   * Add scoped SVG dark mode CSS (`css/bpmn-dark.css`).

2. **Sprint 2: Trace-on-Arrow Traversal Engine**
   * Implement BPMN `.iflw` graph adjacency parser with Vitest unit tests.
   * Implement sequence flow longest-segment geometry calculator.
   * Bind `MutationObserver` to re-anchor badges on canvas redraw.
   * Mount CodeMirror 6 with `root: shadowRoot` to display the wire payload in the drawer.

3. **Sprint 3: High-Value Utilities**
   * Implement `keystoreMonitor.ts` using `/api/v1/KeystoreEntries`.
   * Implement `deepSearchAndWhereUsed.ts` with version-delta cache (`idb` in Worker) and concurrency throttling.
   * Implement `inBrowserQueueInspector.ts` with runtime version splitting.
