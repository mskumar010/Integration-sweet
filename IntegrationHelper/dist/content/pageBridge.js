"use strict";
(() => {
  // src/content/pageBridge.ts
  function initPageBridge() {
    if (window.__IH_PAGE_BRIDGE_INITIALIZED__) {
      return;
    }
    window.__IH_PAGE_BRIDGE_INITIALIZED__ = true;
    function isSapAvailable() {
      const w = window;
      return typeof w.sap !== "undefined" && typeof w.sap.ui !== "undefined";
    }
    function detectTheme() {
      try {
        if (isSapAvailable()) {
          const w = window;
          const theme = w.sap.ui.getCore().getConfiguration().getTheme();
          const isDark = theme.toLowerCase().includes("dark") || theme.toLowerCase().includes("hcb");
          return { isDark, themeName: theme };
        }
      } catch {
      }
      const hasDarkClass = document.documentElement.classList.contains("sapUiTheme-sap_horizon_dark") || document.body.classList.contains("sapUiTheme-sap_horizon_dark");
      return { isDark: hasDarkClass, themeName: "fallback" };
    }
    window.addEventListener("message", (event) => {
      if (event.source !== window && event.source !== event.currentTarget) return;
      const msg = event.data;
      if (!msg || typeof msg !== "object") return;
      if (msg.source !== "integration-helper-content") return;
      if (!msg.action) return;
      switch (msg.action) {
        case "ping": {
          const response = {
            source: "integration-helper-page",
            nonce: msg.nonce || "",
            action: "pong",
            payload: { sapAvailable: isSapAvailable() }
          };
          window.postMessage(response, "*");
          break;
        }
        case "get-theme": {
          const themeInfo = detectTheme();
          const response = {
            source: "integration-helper-page",
            nonce: msg.nonce || "",
            action: "theme-response",
            payload: themeInfo
          };
          window.postMessage(response, "*");
          break;
        }
        case "apply-changes": {
          try {
            const w = window;
            if (typeof w.sap !== "undefined" && w.sap.ui && w.sap.ui.getCore) {
              w.sap.ui.getCore()?.applyChanges?.();
            }
          } catch {
          }
          break;
        }
        default:
          break;
      }
    });
  }
  if (typeof window !== "undefined") {
    initPageBridge();
  }
})();
