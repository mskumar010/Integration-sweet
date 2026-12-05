# Change Log: 2026-12-05 - Architectural Refactor (Phase 0 & Phase 1+)

## Assumptions
- Approved architectural plan: [implementation_plan.md](file:///home/kumarsan/.gemini/antigravity/brain/ceb35954-4cd2-4687-b5d5-161ec3f57f16/implementation_plan.md).
- Keep right-side Shadow DOM drawer (`position: fixed; right: 0; top: 48px; bottom: 0;`) without `!important` layout overrides on `body` / `.sapUiArea`.
- Maintain strict TypeScript, zero runtime UI frameworks, zero telemetry, and full compliance with `.agents/rules/integration-helper-standards.md`.
- Implement only the 4 MVP plugins (`environment-traffic-light`, `undeploy`, `unlock`, `xmlToXsd`) on top of a native CPI Helper plugin compatibility adapter; defer remaining plugins until post-MVP.
- Preserve `DarkCpi.woff` / `SAPBPMNRegular.woff` for the Dark-CPI phase while removing unused Fomantic UI icon fonts and production localhost shortcuts.

## Planned Architecture & Steps
1. **Phase 0:** Resolve worktree `node_modules` / tooling (`typecheck`, `lint`, `test`, `build`, gzip budget check), clean unused Fomantic fonts and `popup.ts` localhost shortcuts, update `docs/PERMISSIONS.md`.
2. **Phase 1 (Goal 0):** Build `src/platform/` boundary, harden SAP CPI APIs (`api.ts`, `tenant.ts`, `messages.ts`, `traceManager.ts`), rebuild inline trace topology + `geometry.ts` longest-segment + `MutationObserver`, and upgrade `TraceModal` with `formatter.ts`, `Response`, `Changes` diff, and Run Picker.
3. **Phase 2 (Goal 1):** Safe DOM builders (zero raw `innerHTML`), SPA `pushState` router + `AbortController` teardown, decompose `drawer.ts` into CPI-Helper-inspired `Messages` + `MessageLogsModal` + `Info` + `Runtime` + `Keystore` + `Go To` + `Recent` + `TenantSettings` + `Popup`.
4. **Phase 3:** Build `src/plugins/` native CPI Helper compatibility layer and implement the 4 MVP plugins (`environment-traffic-light`, `undeploy`, `unlock`, `xmlToXsd`).
5. **Phase 4 & 5:** Dark-CPI integration (from main workspace) and full verification against `architectural_audit_report.md`.
