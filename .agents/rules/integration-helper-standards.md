# IntegrationHelper Engineering Standards

1. **No Stub UIs or Orphaned Services:** Never leave hardcoded mock payloads (e.g., fake order IDs or placeholder logs) in UI tabs, and never build standalone service modules without wiring them to a caller or explicitly marking them out-of-scope in the plan.
2. **Verify SAP CPI Contracts Against Reference:** Before coding any SAP CPI OData/Operations call or BPMN DOM selector, verify the exact path, `urlExtension` (`/itspaces/`), `runtimePathExtension` (`location/<id>/`), and entity keys against `CPI-Helper-Chrome-Extension-dev/` (and SAP docs if ambiguous).
3. **No Raw `innerHTML` Interpolation:** Build dynamic UI inside Shadow DOM using `document.createElement` / `textContent` (or an explicit sanitizer). Never interpolate API data, URLs, hostnames, or user prompts into `innerHTML`.
4. **Verify Worktree Tooling Before Claiming Passes:** In git worktrees, confirm `node_modules` resolves and run `npm run typecheck`, `npm test`, and `npm run build` after the final edit. Do not test private methods via `as any` or assert hardcoded mock UI strings.
5. **Changelog Alignment:** When working in `/plan` mode, create the `aiChangeLog/` entry only after plan approval and immediately before executing edits.
