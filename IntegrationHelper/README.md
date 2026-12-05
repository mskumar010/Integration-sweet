# Integration Sweet (`IntegrationHelper/` Workspace Package)

Extension source, build configuration, unit tests, and packager for **Integration Sweet**.

For installation without a browser web store, direct ZIP downloads, feature overview, and project credits, see the main [README.md](../README.md).

## Direct Downloads (No Web Store)

- [Download Chrome / Edge Extension (`.zip`)](../releases/IntegrationSweet-chrome-edge.zip)
- [Download Firefox 128+ Extension (`.zip`)](../releases/IntegrationSweet-firefox.zip)

## Commands

```bash
npm run typecheck # Run TypeScript compiler check (tsc --noEmit)
npm run lint      # Run static security & extension hygiene checks
npm run build     # Build Chromium MV3 production bundle into dist/
npm run package   # Build dist/, dist-firefox/, and refresh ../releases/*.zip
npm test          # Execute full Vitest test suite once
npm run dev       # Watch build during development
```

## Key Directories

- `public/` — MV3 `manifest.json`, icons (`16`–`512`px), and BPMN/UI fonts (`DarkCpi.woff`, `SAPBPMNRegular.woff`)
- `src/content/` — Content script, `MAIN`-world `pageBridge.ts`, SAP CPI API clients, Shadow DOM drawer, tabs, and lazy modals
- `src/plugins/` — CPI-Helper-compatible `PluginRegistry` and builtin plugins
- `src/popup/` — Minimal toolbar popup launcher
- `src/background/` — MV3 service worker
- `scripts/` — Static linter (`lint.mjs`) and Chromium/Firefox zip packager (`package.mjs`)
- `tests/` — Vitest unit and integration specs
