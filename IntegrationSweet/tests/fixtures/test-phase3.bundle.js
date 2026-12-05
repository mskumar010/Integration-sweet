"use strict";
(() => {
  // IntegrationHelper/src/common/logger.ts
  var LEVEL_WEIGHTS = {
    debug: 0,
    info: 1,
    warn: 2,
    error: 3,
    silent: 4
  };
  var currentLevel = "warn";
  function shouldLog(level) {
    return LEVEL_WEIGHTS[level] >= LEVEL_WEIGHTS[currentLevel];
  }
  var logger = {
    debug(...args) {
      if (shouldLog("debug")) {
        console.debug("[IntegrationHelper:DEBUG]", ...args);
      }
    },
    info(...args) {
      if (shouldLog("info")) {
        console.info("[IntegrationHelper:INFO]", ...args);
      }
    },
    warn(...args) {
      if (shouldLog("warn")) {
        console.warn("[IntegrationHelper:WARN]", ...args);
      }
    },
    error(...args) {
      if (shouldLog("error")) {
        console.error("[IntegrationHelper:ERROR]", ...args);
      }
    }
  };

  // IntegrationHelper/src/content/cpi/api.ts
  var CpiApiClient = class {
    static cachedCsrfToken = null;
    static csrfFetchingPromise = null;
    /**
     * Fetches or refreshes the SAP CSRF token using X-CSRF-Token: Fetch.
     */
    static async getCsrfToken(forceRefresh = false) {
      if (!forceRefresh && this.cachedCsrfToken) {
        return this.cachedCsrfToken;
      }
      if (this.csrfFetchingPromise && !forceRefresh) {
        return this.csrfFetchingPromise;
      }
      this.csrfFetchingPromise = (async () => {
        try {
          const endpoints = [
            "/api/1.0/user",
            "/itspaces/api/1.0/user",
            "/odata/api/v1/",
            "/itspaces/odata/api/v1/"
          ];
          for (const endpoint of endpoints) {
            try {
              const resp = await fetch(endpoint, {
                method: "HEAD",
                headers: { "X-CSRF-Token": "Fetch" },
                credentials: "same-origin",
                signal: AbortSignal.timeout(6e3)
              });
              const token = resp.headers.get("x-csrf-token");
              if (token && token.toLowerCase() !== "required") {
                this.cachedCsrfToken = token;
                return token;
              }
            } catch {
            }
          }
          logger.warn("[CpiApiClient] Could not fetch CSRF token from candidate endpoints.");
          return null;
        } finally {
          this.csrfFetchingPromise = null;
        }
      })();
      return this.csrfFetchingPromise;
    }
    /**
     * Executes an authenticated fetch request against SAP Cloud Integration OData APIs.
     */
    static async fetch(url, options = {}) {
      const { method = "GET", headers = {}, body, useCsrf = false, timeoutMs = 25e3 } = options;
      const customAccept = Object.keys(headers).find((k) => k.toLowerCase() === "accept");
      const reqHeaders = {
        Accept: customAccept ? headers[customAccept] : "application/json",
        "X-Requested-With": "XMLHttpRequest",
        ...headers
      };
      if (useCsrf || method !== "GET") {
        const csrf = await this.getCsrfToken();
        if (csrf) {
          reqHeaders["X-CSRF-Token"] = csrf;
        }
      }
      if (body && typeof body === "string" && !reqHeaders["Content-Type"]) {
        reqHeaders["Content-Type"] = "application/json;charset=UTF-8";
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const cleanUrl = url.startsWith("http://") || url.startsWith("https://") ? url : url.replace(/^\/{2,}/, "/");
      try {
        let response = await fetch(cleanUrl, {
          method,
          headers: reqHeaders,
          body,
          credentials: "same-origin",
          signal: controller.signal
        });
        if (response.status === 403 && response.headers.get("x-csrf-token")?.toLowerCase() === "required") {
          logger.info("[CpiApiClient] CSRF token expired, refreshing and retrying request...");
          const freshToken = await this.getCsrfToken(true);
          if (freshToken) {
            reqHeaders["X-CSRF-Token"] = freshToken;
            response = await fetch(cleanUrl, {
              method,
              headers: reqHeaders,
              body,
              credentials: "same-origin",
              signal: controller.signal
            });
          }
        }
        if (!response.ok) {
          const errorText = await response.text().catch(() => "");
          throw new Error(`HTTP ${response.status} ${response.statusText}: ${errorText.substring(0, 300)}`);
        }
        const contentType = response.headers.get("content-type") || "";
        if (contentType.includes("application/json")) {
          return await response.json();
        }
        return await response.text();
      } finally {
        clearTimeout(timer);
      }
    }
  };

  // IntegrationHelper/src/content/cpi/keystoreMonitor.ts
  var KeystoreMonitor = class {
    static cache = null;
    static cacheTtlMs = 5 * 60 * 1e3;
    // 5 minutes TTL
    static lastFetchTime = 0;
    /**
     * Robustly parses SAP OData dates, supporting ISO strings, epoch milliseconds,
     * and OData v2 "/Date(1764115200000)/" formats.
     */
    static parseSapDate(dateVal) {
      if (dateVal === null || dateVal === void 0 || dateVal === "") {
        return { iso: "", ms: null };
      }
      if (typeof dateVal === "number") {
        const d = new Date(dateVal);
        return isNaN(d.getTime()) ? { iso: "", ms: null } : { iso: d.toISOString(), ms: d.getTime() };
      }
      const str = String(dateVal).trim();
      const odataMatch = str.match(/\/Date\((\d+)(?:[+-]\d+)?\)\//);
      if (odataMatch && odataMatch[1]) {
        const ms = parseInt(odataMatch[1], 10);
        const d = new Date(ms);
        return isNaN(d.getTime()) ? { iso: "", ms: null } : { iso: d.toISOString(), ms };
      }
      if (/^\d{4}-\d{2}-\d{2}/.test(str) || /^[A-Za-z]{3}\s+\d{1,2}/.test(str)) {
        const parsed2 = new Date(str);
        if (!isNaN(parsed2.getTime())) {
          return { iso: parsed2.toISOString(), ms: parsed2.getTime() };
        }
      }
      const parsed = new Date(str);
      if (!isNaN(parsed.getTime()) && parsed.getFullYear() >= 1990 && parsed.getFullYear() <= 2100) {
        return { iso: parsed.toISOString(), ms: parsed.getTime() };
      }
      return { iso: str, ms: null };
    }
    /**
     * Classifies remaining days into status tier:
     * - < 0: expired
     * - 0 to 30: critical
     * - 31 to 90: warning
     * - > 90: healthy
     */
    static classifyExpiry(daysRemaining) {
      if (daysRemaining === null || isNaN(daysRemaining)) {
        return "unknown";
      }
      if (daysRemaining < 0) {
        return "expired";
      }
      if (daysRemaining <= 30) {
        return "critical";
      }
      if (daysRemaining <= 90) {
        return "warning";
      }
      return "healthy";
    }
    /**
     * Calculates integer days remaining until expiry relative to a reference time.
     */
    static calculateDaysRemaining(expiryMs, referenceMs = Date.now()) {
      if (expiryMs === null || isNaN(expiryMs)) {
        return NaN;
      }
      return Math.floor((expiryMs - referenceMs) / (1e3 * 60 * 60 * 24));
    }
    /**
     * Summarizes and sorts a list of raw keystore items from SAP OData API.
     */
    static processEntries(rawItems, referenceTimeMs = Date.now()) {
      const entries = [];
      let expiredCount = 0;
      let criticalCount = 0;
      let warningCount = 0;
      let healthyCount = 0;
      let unknownCount = 0;
      for (const item of rawItems) {
        const notAfter = this.parseSapDate(item.ValidNotAfter);
        const notBefore = this.parseSapDate(item.ValidNotBefore);
        const days = this.calculateDaysRemaining(notAfter.ms, referenceTimeMs);
        const status = this.classifyExpiry(isNaN(days) ? null : days);
        switch (status) {
          case "expired":
            expiredCount++;
            break;
          case "critical":
            criticalCount++;
            break;
          case "warning":
            warningCount++;
            break;
          case "healthy":
            healthyCount++;
            break;
          default:
            unknownCount++;
            break;
        }
        entries.push({
          alias: item.Alias || "(unnamed)",
          validNotAfter: notAfter.iso,
          validNotAfterMs: notAfter.ms,
          validNotBefore: notBefore.iso,
          validNotBeforeMs: notBefore.ms,
          keyType: item.KeyType || "Unknown",
          daysRemaining: isNaN(days) ? -999999 : days,
          status
        });
      }
      entries.sort((a, b) => {
        const priority = {
          expired: 0,
          critical: 1,
          warning: 2,
          unknown: 3,
          healthy: 4
        };
        if (priority[a.status] !== priority[b.status]) {
          return priority[a.status] - priority[b.status];
        }
        return a.daysRemaining - b.daysRemaining;
      });
      return {
        entries,
        expiredCount,
        criticalCount,
        warningCount,
        healthyCount,
        unknownCount,
        hasAlerts: expiredCount > 0 || criticalCount > 0 || warningCount > 0,
        timestamp: referenceTimeMs
      };
    }
    /**
     * Fetches keystore entries from SAP CPI OData endpoint with caching and fallback.
     */
    static async fetchSummary(forceRefresh = false) {
      const now = Date.now();
      if (!forceRefresh && this.cache && now - this.lastFetchTime < this.cacheTtlMs) {
        return this.cache;
      }
      const candidateEndpoints = [
        "/api/v1/KeystoreEntries?$format=json&$select=Alias,ValidNotAfter,ValidNotBefore,KeyType",
        "/itspaces/odata/api/v1/KeystoreEntries?$format=json&$select=Alias,ValidNotAfter,ValidNotBefore,KeyType"
      ];
      let rawList = [];
      let lastError = null;
      for (const endpoint of candidateEndpoints) {
        try {
          const resp = await CpiApiClient.fetch(endpoint);
          if (resp && typeof resp === "object") {
            if ("d" in resp && resp.d && Array.isArray(resp.d.results)) {
              rawList = resp.d.results;
              break;
            } else if (Array.isArray(resp)) {
              rawList = resp;
              break;
            }
          }
        } catch (err) {
          lastError = err;
          logger.debug("[KeystoreMonitor] Endpoint failed:", endpoint, err);
        }
      }
      if (rawList.length === 0 && lastError) {
        logger.warn("[KeystoreMonitor] Failed to fetch Keystore entries from all candidate endpoints:", lastError);
      }
      const summary = this.processEntries(rawList, now);
      this.cache = summary;
      this.lastFetchTime = now;
      return summary;
    }
    /**
     * Clears the in-memory cache.
     */
    static clearCache() {
      this.cache = null;
      this.lastFetchTime = 0;
    }
  };

  // IntegrationHelper/src/content/ui/keystoreView.ts
  var KeystoreView = class {
    container = null;
    currentSummary = null;
    searchQuery = "";
    selectedStatusFilter = "all";
    sortColumn = "daysRemaining";
    sortAsc = true;
    /**
     * Mounts the Keystore view into the provided target element.
     */
    async mount(target) {
      this.container = target;
      this.renderLoading();
      try {
        this.currentSummary = await KeystoreMonitor.fetchSummary();
        this.render();
      } catch (err) {
        logger.error("[KeystoreView] Error loading keystore summary:", err);
        this.renderError("Failed to load keystore entries from SAP OData API.");
      }
    }
    /**
     * Renders loading state.
     */
    renderLoading() {
      if (!this.container) return;
      this.container.innerHTML = `
      <div class="ih-keystore-loading" role="status" aria-live="polite" style="padding: 24px; text-align: center; color: var(--ih-text-muted, #6b7280);">
        <span>Loading Keystore entries...</span>
      </div>
    `;
    }
    /**
     * Renders error state.
     */
    renderError(message) {
      if (!this.container) return;
      this.container.innerHTML = `
      <div class="ih-keystore-error" role="alert" style="padding: 24px; text-align: center; color: #bb0000;">
        <p>${message}</p>
        <button class="ih-btn ih-btn-refresh" style="margin-top: 12px; padding: 6px 12px; cursor: pointer;">Retry</button>
      </div>
    `;
      const retryBtn = this.container.querySelector(".ih-btn-refresh");
      retryBtn?.addEventListener("click", () => this.refresh(true));
    }
    /**
     * Refreshes keystore data from API.
     */
    async refresh(force = true) {
      this.renderLoading();
      try {
        this.currentSummary = await KeystoreMonitor.fetchSummary(force);
        this.render();
      } catch (err) {
        this.renderError("Failed to refresh keystore entries.");
      }
    }
    /**
     * Main render method.
     */
    render() {
      if (!this.container || !this.currentSummary) return;
      const filtered = this.getFilteredEntries();
      this.container.innerHTML = "";
      const root = document.createElement("div");
      root.className = "ih-keystore-container";
      root.style.display = "flex";
      root.style.flexDirection = "column";
      root.style.height = "100%";
      root.style.fontSize = "13px";
      root.style.fontFamily = "var(--ih-font, system-ui, sans-serif)";
      const toolbar = document.createElement("div");
      toolbar.className = "ih-keystore-toolbar";
      toolbar.style.padding = "12px";
      toolbar.style.borderBottom = "1px solid var(--ih-border, #e5e7eb)";
      toolbar.style.display = "flex";
      toolbar.style.flexDirection = "column";
      toolbar.style.gap = "8px";
      const searchRow = document.createElement("div");
      searchRow.style.display = "flex";
      searchRow.style.gap = "8px";
      const input = document.createElement("input");
      input.type = "search";
      input.placeholder = "Search aliases or types...";
      input.className = "ih-keystore-search";
      input.value = this.searchQuery;
      input.style.flex = "1";
      input.style.padding = "6px 10px";
      input.style.borderRadius = "4px";
      input.style.border = "1px solid var(--ih-border, #ccc)";
      input.style.background = "var(--ih-bg-input, #fff)";
      input.style.color = "var(--ih-text, #333)";
      input.addEventListener("input", (e) => {
        this.searchQuery = e.target.value;
        this.renderTableContent();
      });
      const refreshBtn = document.createElement("button");
      refreshBtn.textContent = "\u21BB";
      refreshBtn.title = "Refresh Keystore";
      refreshBtn.className = "ih-keystore-refresh-btn";
      refreshBtn.style.padding = "6px 12px";
      refreshBtn.style.cursor = "pointer";
      refreshBtn.addEventListener("click", () => this.refresh(true));
      searchRow.appendChild(input);
      searchRow.appendChild(refreshBtn);
      toolbar.appendChild(searchRow);
      const chipsRow = document.createElement("div");
      chipsRow.style.display = "flex";
      chipsRow.style.gap = "6px";
      chipsRow.style.flexWrap = "wrap";
      const chipConfigs = [
        { label: "All", filter: "all", count: this.currentSummary.entries.length },
        { label: "Expired", filter: "expired", count: this.currentSummary.expiredCount, color: "#bb0000" },
        { label: "Critical", filter: "critical", count: this.currentSummary.criticalCount, color: "#e9730c" },
        { label: "Warning", filter: "warning", count: this.currentSummary.warningCount, color: "#ca8a04" },
        { label: "Healthy", filter: "healthy", count: this.currentSummary.healthyCount, color: "#107e3e" }
      ];
      for (const chip of chipConfigs) {
        const chipBtn = document.createElement("button");
        chipBtn.textContent = `${chip.label} (${chip.count})`;
        chipBtn.className = "ih-chip";
        chipBtn.style.padding = "3px 8px";
        chipBtn.style.fontSize = "11px";
        chipBtn.style.borderRadius = "12px";
        chipBtn.style.border = "1px solid var(--ih-border, #ddd)";
        chipBtn.style.cursor = "pointer";
        chipBtn.style.background = this.selectedStatusFilter === chip.filter ? "var(--ih-primary, #0070f2)" : "transparent";
        chipBtn.style.color = this.selectedStatusFilter === chip.filter ? "#fff" : chip.color || "inherit";
        chipBtn.addEventListener("click", () => {
          this.selectedStatusFilter = chip.filter;
          this.render();
        });
        chipsRow.appendChild(chipBtn);
      }
      toolbar.appendChild(chipsRow);
      root.appendChild(toolbar);
      const tableWrap = document.createElement("div");
      tableWrap.className = "ih-keystore-table-wrap";
      tableWrap.style.flex = "1";
      tableWrap.style.overflow = "auto";
      const table = document.createElement("table");
      table.className = "ih-keystore-table";
      table.style.width = "100%";
      table.style.borderCollapse = "collapse";
      table.style.textAlign = "left";
      const thead = document.createElement("thead");
      thead.style.position = "sticky";
      thead.style.top = "0";
      thead.style.background = "var(--ih-bg-header, #f9fafb)";
      thead.style.borderBottom = "1px solid var(--ih-border, #e5e7eb)";
      const trHead = document.createElement("tr");
      const cols = [
        { id: "alias", label: "Alias" },
        { id: "status", label: "Status" },
        { id: "daysRemaining", label: "Expiry (Days)" },
        { id: "keyType", label: "Type" }
      ];
      for (const col of cols) {
        const th = document.createElement("th");
        th.style.padding = "8px 12px";
        th.style.cursor = "pointer";
        th.style.userSelect = "none";
        th.textContent = col.label + (this.sortColumn === col.id ? this.sortAsc ? " \u2191" : " \u2193" : "");
        th.addEventListener("click", () => {
          if (this.sortColumn === col.id) {
            this.sortAsc = !this.sortAsc;
          } else {
            this.sortColumn = col.id;
            this.sortAsc = true;
          }
          this.renderTableContent();
        });
        trHead.appendChild(th);
      }
      thead.appendChild(trHead);
      table.appendChild(thead);
      const tbody = document.createElement("tbody");
      tbody.className = "ih-keystore-tbody";
      table.appendChild(tbody);
      tableWrap.appendChild(table);
      root.appendChild(tableWrap);
      this.container.appendChild(root);
      this.populateRows(tbody, filtered);
    }
    /**
     * Updates table body without redrawing the whole toolbar.
     */
    renderTableContent() {
      if (!this.container) return;
      const tbody = this.container.querySelector(".ih-keystore-tbody");
      if (tbody) {
        const filtered = this.getFilteredEntries();
        this.populateRows(tbody, filtered);
      }
    }
    /**
     * Filters and sorts current entries.
     */
    getFilteredEntries() {
      if (!this.currentSummary) return [];
      let list = this.currentSummary.entries.slice();
      if (this.selectedStatusFilter !== "all") {
        list = list.filter((e) => e.status === this.selectedStatusFilter);
      }
      if (this.searchQuery.trim()) {
        const q = this.searchQuery.toLowerCase();
        list = list.filter((e) => e.alias.toLowerCase().includes(q) || e.keyType.toLowerCase().includes(q));
      }
      list.sort((a, b) => {
        let cmp = 0;
        if (this.sortColumn === "alias") {
          cmp = a.alias.localeCompare(b.alias);
        } else if (this.sortColumn === "keyType") {
          cmp = a.keyType.localeCompare(b.keyType);
        } else if (this.sortColumn === "daysRemaining") {
          cmp = a.daysRemaining - b.daysRemaining;
        } else if (this.sortColumn === "status") {
          const p = { expired: 0, critical: 1, warning: 2, unknown: 3, healthy: 4 };
          cmp = p[a.status] - p[b.status];
        }
        return this.sortAsc ? cmp : -cmp;
      });
      return list;
    }
    /**
     * Populates tbody rows.
     */
    populateRows(tbody, entries) {
      tbody.innerHTML = "";
      if (entries.length === 0) {
        const tr = document.createElement("tr");
        const td = document.createElement("td");
        td.colSpan = 4;
        td.style.padding = "24px";
        td.style.textAlign = "center";
        td.style.color = "var(--ih-text-muted, #9ca3af)";
        td.textContent = "No keystore entries match current filter.";
        tr.appendChild(td);
        tbody.appendChild(tr);
        return;
      }
      for (const entry of entries) {
        const tr = document.createElement("tr");
        tr.style.borderBottom = "1px solid var(--ih-border, #f3f4f6)";
        const tdAlias = document.createElement("td");
        tdAlias.style.padding = "8px 12px";
        tdAlias.style.fontWeight = "500";
        tdAlias.textContent = entry.alias;
        const tdStatus = document.createElement("td");
        tdStatus.style.padding = "8px 12px";
        const pill = document.createElement("span");
        pill.textContent = entry.status.toUpperCase();
        pill.style.padding = "2px 8px";
        pill.style.borderRadius = "10px";
        pill.style.fontSize = "11px";
        pill.style.fontWeight = "600";
        if (entry.status === "expired") {
          pill.style.background = "#fee2e2";
          pill.style.color = "#991b1b";
        } else if (entry.status === "critical") {
          pill.style.background = "#ffedd5";
          pill.style.color = "#9a3412";
        } else if (entry.status === "warning") {
          pill.style.background = "#fef9c3";
          pill.style.color = "#854d0e";
        } else {
          pill.style.background = "#dcfce7";
          pill.style.color = "#166534";
        }
        tdStatus.appendChild(pill);
        const tdDays = document.createElement("td");
        tdDays.style.padding = "8px 12px";
        tdDays.textContent = entry.daysRemaining < 0 ? `${Math.abs(entry.daysRemaining)} days ago` : `${entry.daysRemaining} days`;
        const tdType = document.createElement("td");
        tdType.style.padding = "8px 12px";
        tdType.textContent = entry.keyType;
        tr.appendChild(tdAlias);
        tr.appendChild(tdStatus);
        tr.appendChild(tdDays);
        tr.appendChild(tdType);
        tbody.appendChild(tr);
      }
    }
    /**
     * Destroys view and clears listeners.
     */
    destroy() {
      if (this.container) {
        this.container.innerHTML = "";
        this.container = null;
      }
    }
  };

  // IntegrationHelper/src/common/iflwParser.ts
  var IflwParser = class {
    /**
     * Parses an .iflw XML string and returns extracted channels, endpoints, and scripts.
     */
    static parse(xmlContent) {
      const summary = {
        channels: [],
        scripts: [],
        processDirectEndpoints: [],
        jmsQueues: []
      };
      if (!xmlContent || typeof xmlContent !== "string" || !xmlContent.trim()) {
        return summary;
      }
      try {
        const parser = new DOMParser();
        const doc = parser.parseFromString(xmlContent, "text/xml");
        const parserError = doc.querySelector("parsererror");
        if (parserError) {
          return summary;
        }
        const allElements = Array.from(doc.getElementsByTagName("*"));
        const getElementsByName = (name, root = doc) => {
          const rootElements = root === doc ? allElements : Array.from(root.getElementsByTagName("*"));
          return rootElements.filter((el) => el.localName === name || el.tagName === name || el.tagName.endsWith(`:${name}`));
        };
        const messageFlows = getElementsByName("messageFlow");
        for (const flow of messageFlows) {
          const id = flow.getAttribute("id") || "";
          const name = flow.getAttribute("name") || "";
          const props = {};
          const propertyNodes = getElementsByName("property", flow);
          for (const p of propertyNodes) {
            const k = p.getAttribute("key");
            const v = p.getAttribute("value");
            if (k) {
              props[k] = v || "";
            }
          }
          const componentType = props["ComponentType"] || props["componentType"] || "Generic";
          const directionRaw = props["direction"] || "";
          const direction = directionRaw.toLowerCase() === "sender" ? "Sender" : directionRaw.toLowerCase() === "receiver" ? "Receiver" : "Unknown";
          let endpoint = "";
          if (componentType === "ProcessDirect") {
            endpoint = props["address"] || "";
          } else if (componentType === "JMS") {
            endpoint = props["QueueName"] || props["queueName"] || "";
          } else if (componentType === "HTTP" || componentType === "HTTPS") {
            endpoint = props["httpAddressWithoutQueryParameters"] || props["address"] || props["url"] || "";
          } else if (componentType === "SOAP") {
            endpoint = props["address"] || "";
          } else {
            endpoint = props["address"] || props["url"] || props["host"] || "";
          }
          const isDynamic = /\$\{[^}]+\}/.test(endpoint);
          const channel = {
            id,
            name,
            componentType,
            direction,
            endpoint,
            isDynamic,
            properties: props
          };
          summary.channels.push(channel);
          if (componentType === "ProcessDirect" && endpoint) {
            summary.processDirectEndpoints.push({
              address: endpoint,
              isDynamic,
              direction
            });
          } else if (componentType === "JMS" && endpoint) {
            summary.jmsQueues.push({
              queueName: endpoint,
              isDynamic,
              direction
            });
          }
        }
        const activities = [
          ...getElementsByName("callActivity"),
          ...getElementsByName("serviceTask")
        ];
        for (const act of activities) {
          const stepId = act.getAttribute("id") || "";
          const propNodes = getElementsByName("property", act);
          let scriptFile = "";
          let scriptFunc = "";
          for (const p of propNodes) {
            const k = p.getAttribute("key");
            const v = p.getAttribute("value");
            if (k === "script" || k === "scriptFile") {
              scriptFile = v || "";
            } else if (k === "subScript" || k === "scriptFunction") {
              scriptFunc = v || "";
            }
          }
          if (scriptFile) {
            summary.scripts.push({
              fileName: scriptFile,
              functionName: scriptFunc || void 0,
              stepId
            });
          }
        }
      } catch {
      }
      return summary;
    }
  };

  // IntegrationHelper/src/services/deepSearchEngine.ts
  var DeepSearchEngine = class _DeepSearchEngine {
    iflows = /* @__PURE__ */ new Map();
    // Inverted index: key is normalized endpoint (e.g. lowercase trimmed)
    endpointIndex = /* @__PURE__ */ new Map();
    /**
     * Resolves the role of an integration channel based on adapter type and direction.
     */
    static determineRole(componentType, direction) {
      const comp = componentType.toLowerCase();
      const dir = direction.toLowerCase();
      if (comp === "processdirect") {
        if (dir === "sender") return "Provider";
        if (dir === "receiver") return "Consumer";
      } else if (comp === "jms") {
        if (dir === "receiver") return "Producer";
        if (dir === "sender") return "Consumer";
      } else {
        if (dir === "sender") return "Provider";
        if (dir === "receiver") return "Consumer";
      }
      return "Unknown";
    }
    /**
     * Normalizes an endpoint or queue string for index lookups.
     */
    static normalizeEndpoint(endpoint) {
      return endpoint ? endpoint.trim().toLowerCase() : "";
    }
    indexIFlow(bundleOrId, xmlContent, options) {
      let bundle;
      if (typeof bundleOrId === "string") {
        bundle = {
          id: bundleOrId,
          xmlContent: xmlContent || "",
          name: options?.name,
          packageId: options?.packageId,
          version: options?.version,
          files: options?.files
        };
      } else {
        bundle = bundleOrId;
      }
      if (!bundle || !bundle.id) {
        logger.warn("[DeepSearchEngine] Attempted to index invalid bundle without an ID.");
        return;
      }
      if (this.iflows.has(bundle.id)) {
        this.removeIFlow(bundle.id);
      }
      const summary = IflwParser.parse(bundle.xmlContent);
      this.iflows.set(bundle.id, { bundle, summary });
      for (const channel of summary.channels) {
        const endpoint = channel.endpoint ? channel.endpoint.trim() : "";
        if (!endpoint) continue;
        const normKey = _DeepSearchEngine.normalizeEndpoint(endpoint);
        const role = _DeepSearchEngine.determineRole(channel.componentType, channel.direction);
        let epType = "Other";
        if (channel.componentType.toLowerCase() === "processdirect") {
          epType = "ProcessDirect";
        } else if (channel.componentType.toLowerCase() === "jms") {
          epType = "JMS";
        }
        let existing = this.endpointIndex.get(normKey);
        if (!existing) {
          existing = {
            endpoint,
            type: epType,
            providers: [],
            consumers: [],
            matches: [],
            allMatches: []
          };
          this.endpointIndex.set(normKey, existing);
        }
        if (existing.type === "Other" && epType !== "Other") {
          existing.type = epType;
        }
        const match = {
          iflowId: bundle.id,
          iflowName: bundle.name,
          packageId: bundle.packageId,
          channelId: channel.id,
          channelName: channel.name,
          componentType: channel.componentType,
          direction: channel.direction,
          endpoint,
          isDynamic: channel.isDynamic,
          role
        };
        existing.matches.push(match);
        existing.allMatches.push(match);
        if (role === "Provider" || role === "Producer") {
          existing.providers.push(match);
        } else if (role === "Consumer") {
          existing.consumers.push(match);
        }
      }
    }
    /**
     * Indexes a collection of IFlow bundles.
     */
    indexIFlows(bundles) {
      if (!Array.isArray(bundles)) return;
      for (const bundle of bundles) {
        this.indexIFlow(bundle);
      }
    }
    /**
     * Removes an IFlow and all its associated matches from the inverted index.
     */
    removeIFlow(iflowId) {
      if (!this.iflows.has(iflowId)) {
        return false;
      }
      this.iflows.delete(iflowId);
      for (const [key, entry] of Array.from(this.endpointIndex.entries())) {
        entry.matches = entry.matches.filter((m) => m.iflowId !== iflowId);
        entry.allMatches = entry.matches;
        entry.providers = entry.providers.filter((m) => m.iflowId !== iflowId);
        entry.consumers = entry.consumers.filter((m) => m.iflowId !== iflowId);
        if (entry.matches.length === 0) {
          this.endpointIndex.delete(key);
        }
      }
      return true;
    }
    /**
     * Clears the entire index.
     */
    clear() {
      this.iflows.clear();
      this.endpointIndex.clear();
    }
    /**
     * Returns all indexed IFlow bundles.
     */
    getIndexedIFlows() {
      return Array.from(this.iflows.values()).map((v) => v.bundle);
    }
    /**
     * Returns a specific indexed IFlow by ID.
     */
    getIFlow(id) {
      return this.iflows.get(id)?.bundle;
    }
    /**
     * Checks whether an IFlow is currently indexed.
     */
    hasIFlow(id) {
      return this.iflows.has(id);
    }
    /**
     * Number of currently indexed IFlows.
     */
    getIFlowCount() {
      return this.iflows.size;
    }
    /**
     * Returns all unique endpoint names currently in the index.
     */
    getAllEndpoints() {
      return Array.from(this.endpointIndex.values()).map((e) => e.endpoint);
    }
    /**
     * Queries the Where-Used inverted index for a given endpoint, queue name, or partial search term.
     * Ranks exact matches first, then prefix matches, followed by substring matches.
     */
    searchWhereUsed(endpointOrName) {
      if (!endpointOrName || typeof endpointOrName !== "string") {
        return [];
      }
      const query = endpointOrName.trim();
      if (!query) {
        return [];
      }
      const queryNorm = query.toLowerCase();
      const stripLeadingSlash = (s) => s.replace(/^\/+/, "");
      const queryStripped = stripLeadingSlash(queryNorm);
      const exactMatches = [];
      const prefixMatches = [];
      const substringMatches = [];
      const metaMatches = [];
      for (const entry of this.endpointIndex.values()) {
        const epNorm = entry.endpoint.toLowerCase();
        const epStripped = stripLeadingSlash(epNorm);
        if (epNorm === queryNorm || queryStripped && epStripped === queryStripped) {
          exactMatches.push(entry);
        } else if (epNorm.startsWith(queryNorm) || queryStripped && epStripped.startsWith(queryStripped)) {
          prefixMatches.push(entry);
        } else if (epNorm.includes(queryNorm) || queryStripped && epStripped.includes(queryStripped)) {
          substringMatches.push(entry);
        } else {
          const matchesQuery = entry.matches.some(
            (m) => m.iflowId.toLowerCase().includes(queryNorm) || m.channelName.toLowerCase().includes(queryNorm) || m.iflowName && m.iflowName.toLowerCase().includes(queryNorm)
          );
          if (matchesQuery) {
            metaMatches.push(entry);
          }
        }
      }
      const cloneResult = (item) => ({
        endpoint: item.endpoint,
        type: item.type,
        providers: [...item.providers],
        consumers: [...item.consumers],
        matches: [...item.matches],
        allMatches: [...item.allMatches]
      });
      return [...exactMatches, ...prefixMatches, ...substringMatches, ...metaMatches].map(cloneResult);
    }
    /**
     * Executes a full-text search across all indexed IFlow XML content,
     * channels, properties, script references, and supplementary files.
     */
    searchFullText(query, options = {}) {
      const maxResults = options.maxResults ?? 500;
      const caseSensitive = options.caseSensitive ?? false;
      const results = [];
      if (!query) {
        return results;
      }
      if (typeof query === "string" && !query.trim()) {
        return results;
      }
      if (query instanceof RegExp && (!query.source || query.source === "(?:)" || query.source === "")) {
        return results;
      }
      let regex;
      if (query instanceof RegExp) {
        const flags = Array.from(new Set((query.flags + "g").split(""))).join("");
        regex = new RegExp(query.source, flags);
      } else {
        const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        regex = new RegExp(escaped, caseSensitive ? "g" : "gi");
      }
      const testString = (str) => {
        if (!str) return false;
        regex.lastIndex = 0;
        return regex.test(str);
      };
      const extractSnippet = (line, matchIndex, matchLength) => {
        const padding = 40;
        const start = Math.max(0, matchIndex - padding);
        const end = Math.min(line.length, matchIndex + matchLength + padding);
        let snippet = line.substring(start, end).trim();
        if (start > 0) snippet = "..." + snippet;
        if (end < line.length) snippet = snippet + "...";
        return snippet;
      };
      for (const { bundle, summary } of this.iflows.values()) {
        if (results.length >= maxResults) break;
        if (bundle.xmlContent) {
          const lines = bundle.xmlContent.split(/\r?\n/);
          for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
            if (results.length >= maxResults) break;
            const line = lines[lineIdx];
            regex.lastIndex = 0;
            let match;
            while ((match = regex.exec(line)) !== null) {
              results.push({
                iflowId: bundle.id,
                iflowName: bundle.name,
                packageId: bundle.packageId,
                matchedIn: "xml",
                snippet: extractSnippet(line, match.index, match[0].length),
                line: lineIdx + 1,
                column: match.index + 1,
                fileName: `${bundle.id}.iflw`
              });
              if (results.length >= maxResults) break;
              if (match[0].length === 0) {
                regex.lastIndex++;
              }
            }
          }
        }
        for (const ch of summary.channels) {
          if (results.length >= maxResults) break;
          if (testString(ch.name) || testString(ch.endpoint) || testString(ch.componentType)) {
            results.push({
              iflowId: bundle.id,
              iflowName: bundle.name,
              packageId: bundle.packageId,
              matchedIn: "channel",
              channelName: ch.name,
              snippet: `Channel [${ch.name}] type: ${ch.componentType}, endpoint: ${ch.endpoint}`,
              details: { channelId: ch.id, direction: ch.direction }
            });
          }
          for (const [key, val] of Object.entries(ch.properties)) {
            if (results.length >= maxResults) break;
            if (testString(key) || testString(val)) {
              results.push({
                iflowId: bundle.id,
                iflowName: bundle.name,
                packageId: bundle.packageId,
                matchedIn: "property",
                channelName: ch.name,
                propertyName: key,
                snippet: `Property in [${ch.name}]: ${key} = ${val}`,
                details: { key, value: val }
              });
            }
          }
        }
        for (const sc of summary.scripts) {
          if (results.length >= maxResults) break;
          if (testString(sc.fileName) || sc.functionName && testString(sc.functionName)) {
            results.push({
              iflowId: bundle.id,
              iflowName: bundle.name,
              packageId: bundle.packageId,
              matchedIn: "script",
              fileName: sc.fileName,
              snippet: `Script reference: ${sc.fileName}${sc.functionName ? ` -> ${sc.functionName}` : ""}`,
              details: { stepId: sc.stepId, functionName: sc.functionName }
            });
          }
        }
        if (bundle.files && Array.isArray(bundle.files)) {
          for (const file of bundle.files) {
            if (results.length >= maxResults) break;
            if (testString(file.path)) {
              results.push({
                iflowId: bundle.id,
                iflowName: bundle.name,
                packageId: bundle.packageId,
                matchedIn: "file",
                fileName: file.path,
                snippet: `File path: ${file.path}`
              });
            }
            if (file.content) {
              const fileLines = file.content.split(/\r?\n/);
              for (let fLineIdx = 0; fLineIdx < fileLines.length; fLineIdx++) {
                if (results.length >= maxResults) break;
                const fLine = fileLines[fLineIdx];
                regex.lastIndex = 0;
                let fileMatch;
                while ((fileMatch = regex.exec(fLine)) !== null) {
                  results.push({
                    iflowId: bundle.id,
                    iflowName: bundle.name,
                    packageId: bundle.packageId,
                    matchedIn: "file",
                    fileName: file.path,
                    snippet: extractSnippet(fLine, fileMatch.index, fileMatch[0].length),
                    line: fLineIdx + 1,
                    column: fileMatch.index + 1
                  });
                  if (results.length >= maxResults) break;
                  if (fileMatch[0].length === 0) {
                    regex.lastIndex++;
                  }
                }
              }
            }
          }
        }
      }
      return results;
    }
    /**
     * Generates a high-level summary of all indexed endpoints and queues.
     */
    getWhereUsedSummary() {
      let processDirectCount = 0;
      let jmsQueueCount = 0;
      let dynamicCount = 0;
      for (const entry of this.endpointIndex.values()) {
        if (entry.type === "ProcessDirect") processDirectCount++;
        if (entry.type === "JMS") jmsQueueCount++;
        if (entry.matches.some((m) => m.isDynamic)) dynamicCount++;
      }
      return {
        totalEndpoints: this.endpointIndex.size,
        processDirectCount,
        jmsQueueCount,
        dynamicCount,
        totalIFlows: this.iflows.size
      };
    }
  };
  var deepSearchEngine = new DeepSearchEngine();

  // IntegrationHelper/src/common/formatter.ts
  function detectPayloadType(input) {
    const trimmed = String(input ?? "").trim();
    if (trimmed.startsWith("<")) {
      return "xml";
    }
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      return "json";
    }
    const sqlOccurrence = trimmed.substring(0, 100).toLowerCase().match(/select|from|where|update|insert|upsert|create table|union|join|values|group by/gm)?.length;
    if (sqlOccurrence && sqlOccurrence >= 2 || trimmed.startsWith("--") && sqlOccurrence && sqlOccurrence >= 1 || trimmed.startsWith("--sql")) {
      return "sql";
    }
    return "text";
  }
  function tokenizeXml(source) {
    const tokens = [];
    const length = source.length;
    let index = 0;
    const push = (type, value) => {
      tokens.push({ type, value });
    };
    const until = (terminator, from) => {
      const end = source.indexOf(terminator, from);
      return end === -1 ? length : end + terminator.length;
    };
    while (index < length) {
      if (source[index] !== "<") {
        const end2 = source.indexOf("<", index);
        const stop = end2 === -1 ? length : end2;
        push("text", source.slice(index, stop));
        index = stop;
        continue;
      }
      let end;
      if (source.startsWith("<!--", index)) {
        end = until("-->", index + 4);
        push("comment", source.slice(index, end));
      } else if (source.startsWith("<![CDATA[", index)) {
        end = until("]]>", index + 9);
        push("cdata", source.slice(index, end));
      } else if (source.startsWith("<?", index)) {
        end = until("?>", index + 2);
        push("pi", source.slice(index, end));
      } else if (source.startsWith("<!", index)) {
        let depth = 0;
        end = index + 2;
        while (end < length) {
          const char = source[end];
          if (char === "[") depth++;
          else if (char === "]") depth--;
          else if (char === ">" && depth <= 0) break;
          end++;
        }
        end = Math.min(end + 1, length);
        push("doctype", source.slice(index, end));
      } else {
        let quote = null;
        end = index + 1;
        while (end < length) {
          const char = source[end];
          if (quote) {
            if (char === quote) quote = null;
          } else if (char === '"' || char === "'") {
            quote = char;
          } else if (char === ">") {
            break;
          } else if (char === "<") {
            end--;
            break;
          }
          end++;
        }
        end = Math.min(end + 1, length);
        const value = source.slice(index, end);
        if (value.startsWith("</")) {
          push("close", value);
        } else if (/\/\s*>$/.test(value)) {
          push("selfclose", value);
        } else {
          push("open", value);
        }
      }
      index = end;
    }
    return tokens;
  }
  function formatXml(source, indentSize = 2) {
    try {
      const tokens = tokenizeXml(String(source ?? ""));
      const unit = " ".repeat(indentSize > 0 ? indentSize : 2);
      const lines = [];
      let level = 0;
      const indent = () => unit.repeat(Math.max(level, 0));
      const isBlank = (token) => Boolean(token && token.type === "text" && token.value.trim() === "");
      for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i];
        if (!token) continue;
        switch (token.type) {
          case "text": {
            if (isBlank(token)) break;
            lines.push(indent() + token.value.trim());
            break;
          }
          case "open": {
            let j = i + 1;
            let inline = "";
            while (j < tokens.length && (tokens[j]?.type === "text" || tokens[j]?.type === "cdata")) {
              inline += tokens[j]?.value ?? "";
              j++;
            }
            const nextToken = tokens[j];
            if (nextToken && nextToken.type === "close") {
              const hasCdata = inline.includes("<![CDATA[");
              const content = inline.trim() === "" && !hasCdata ? "" : inline;
              lines.push(indent() + token.value + content + nextToken.value);
              i = j;
              break;
            }
            lines.push(indent() + token.value);
            level++;
            break;
          }
          case "close": {
            level--;
            lines.push(indent() + token.value);
            break;
          }
          default: {
            lines.push(indent() + token.value);
          }
        }
      }
      return lines.join("\n");
    } catch {
      return String(source ?? "");
    }
  }
  function formatJson(source, indentSize = 2) {
    try {
      const text = String(source ?? "").trim();
      if (!text) return "";
      const unit = " ".repeat(indentSize > 0 ? indentSize : 2);
      let out = "";
      let level = 0;
      let inString = false;
      const newline = () => "\n" + unit.repeat(Math.max(level, 0));
      const nextSignificant = (from) => {
        for (let k = from; k < text.length; k++) {
          const char = text[k];
          if (char && !/\s/.test(char)) return char;
        }
        return "";
      };
      for (let i = 0; i < text.length; i++) {
        const char = text[i];
        if (!char) continue;
        if (inString) {
          out += char;
          if (char === "\\") {
            out += text[++i] ?? "";
          } else if (char === '"') {
            inString = false;
          }
          continue;
        }
        switch (char) {
          case '"':
            inString = true;
            out += char;
            break;
          case "{":
          case "[": {
            const closing = char === "{" ? "}" : "]";
            if (nextSignificant(i + 1) === closing) {
              out += char + closing;
              i = text.indexOf(closing, i + 1);
            } else {
              level++;
              out += char + newline();
            }
            break;
          }
          case "}":
          case "]":
            level--;
            out += newline() + char;
            break;
          case ",":
            out += "," + newline();
            break;
          case ":":
            out += ": ";
            break;
          default:
            if (!/\s/.test(char)) out += char;
        }
      }
      return out;
    } catch {
      return String(source ?? "");
    }
  }
  function prettifyPayload(input, indentSize = 2) {
    const source = String(input ?? "");
    const type = detectPayloadType(source);
    let text = source;
    try {
      if (type === "xml") {
        text = formatXml(source.trim(), indentSize);
      } else if (type === "json") {
        text = formatJson(source.trim(), indentSize);
      }
    } catch {
      text = source;
    }
    return {
      text,
      type,
      changed: text !== source
    };
  }

  // IntegrationHelper/src/services/dataStoreClient.ts
  function encodeODataKey(value) {
    if (value === null || value === void 0) return "";
    const str = typeof value === "string" ? value : String(value);
    if (!str) return "";
    return encodeURIComponent(str.replace(/'/g, "''"));
  }
  function compareVersions(v1, v2) {
    const parseParts = (v) => {
      return (v || "").replace(/[^0-9.]/g, "").split(".").map((part) => parseInt(part, 10) || 0);
    };
    const parts1 = parseParts(v1);
    const parts2 = parseParts(v2);
    const maxLength = Math.max(parts1.length, parts2.length);
    for (let i = 0; i < maxLength; i++) {
      const num1 = parts1[i] ?? 0;
      const num2 = parts2[i] ?? 0;
      if (num1 > num2) return 1;
      if (num1 < num2) return -1;
    }
    return 0;
  }
  function safeBase64Decode(input) {
    if (typeof input !== "string") {
      return { decoded: String(input ?? ""), isBase64: false };
    }
    if (input.includes(" ") && !input.includes("\n") && !input.includes("\r")) {
      return { decoded: input, isBase64: false };
    }
    const cleaned = input.replace(/\s+/g, "");
    if (!cleaned || cleaned.length < 4) {
      return { decoded: input, isBase64: false };
    }
    let normalizedB64 = cleaned.replace(/-/g, "+").replace(/_/g, "/");
    const padLength = (4 - normalizedB64.length % 4) % 4;
    normalizedB64 = normalizedB64.padEnd(normalizedB64.length + padLength, "=");
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(normalizedB64)) {
      return { decoded: input, isBase64: false };
    }
    try {
      const binaryString = atob(normalizedB64);
      const bytes = new Uint8Array(binaryString.length);
      for (let i = 0; i < binaryString.length; i++) {
        bytes[i] = binaryString.charCodeAt(i);
      }
      if (bytes.length >= 2) {
        if (bytes[0] === 31 && bytes[1] === 139) {
          return { decoded: input, isBase64: false };
        }
        if (bytes.length >= 4 && bytes[0] === 80 && bytes[1] === 75 && bytes[2] === 3 && bytes[3] === 4) {
          return { decoded: input, isBase64: false };
        }
        if (binaryString.startsWith("%PDF")) {
          return { decoded: input, isBase64: false };
        }
        if (bytes.length >= 4 && bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71) {
          return { decoded: input, isBase64: false };
        }
        if (bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) {
          return { decoded: input, isBase64: false };
        }
      }
      let decodedText = "";
      try {
        const utf8Decoder = new TextDecoder("utf-8", { fatal: true });
        decodedText = utf8Decoder.decode(bytes);
      } catch {
        if (/[\x00-\x08\x0B\x0C\x0E-\x1F]/.test(binaryString)) {
          return { decoded: input, isBase64: false };
        }
        if (/[\x80-\x9F]/.test(binaryString)) {
          return { decoded: input, isBase64: false };
        }
        const nonAscii = binaryString.match(/[^\x20-\x7E\t\r\n]/g);
        const nonAsciiCount = nonAscii ? nonAscii.length : 0;
        if (nonAsciiCount > binaryString.length * 0.25) {
          return { decoded: input, isBase64: false };
        }
        try {
          const latin1Decoder = new TextDecoder("latin1");
          decodedText = latin1Decoder.decode(bytes);
        } catch {
          return { decoded: input, isBase64: false };
        }
      }
      const nonPrintable = decodedText.match(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g);
      const nonPrintableCount = nonPrintable ? nonPrintable.length : 0;
      if (nonPrintableCount > decodedText.length * 0.05) {
        return { decoded: input, isBase64: false };
      }
      return { decoded: decodedText, isBase64: true };
    } catch {
      return { decoded: input, isBase64: false };
    }
  }
  function decodeAndFormatPayload(rawInput) {
    if (rawInput === null || rawInput === void 0) {
      return {
        raw: "",
        decoded: "",
        formatted: "",
        isBase64: false,
        payloadType: "text",
        formattedChanged: false,
        sizeBytes: 0
      };
    }
    let rawStr = "";
    if (typeof rawInput === "object") {
      const obj = rawInput;
      if (typeof obj.value === "string") {
        rawStr = obj.value;
      } else if (obj.d && typeof obj.d === "object" && typeof obj.d.value === "string") {
        rawStr = obj.d.value;
      } else if (typeof obj.d === "string") {
        rawStr = obj.d;
      } else {
        rawStr = JSON.stringify(rawInput, null, 2);
      }
    } else {
      rawStr = String(rawInput);
    }
    const { decoded, isBase64 } = safeBase64Decode(rawStr);
    const prettified = prettifyPayload(decoded);
    const sizeBytes = new TextEncoder().encode(rawStr).length;
    return {
      raw: rawStr,
      decoded,
      formatted: prettified.text,
      isBase64,
      payloadType: prettified.type,
      formattedChanged: prettified.changed || isBase64,
      sizeBytes
    };
  }
  var DataStoreClient = class {
    basePath;
    runtimeVersion = null;
    concurrencyLimit;
    activeRequests = 0;
    queue = [];
    constructor(options = {}) {
      this.basePath = options.basePath || "";
      if (options.runtimeVersion) {
        this.runtimeVersion = options.runtimeVersion;
      }
      this.concurrencyLimit = Math.max(1, options.concurrencyLimit ?? 2);
    }
    /**
     * Safe base64 decoding helper exposed on the class.
     */
    static safeBase64Decode = safeBase64Decode;
    /**
     * Safe decoding and formatting helper exposed on the class.
     */
    static decodeAndFormatPayload = decodeAndFormatPayload;
    /**
     * Version comparison helper exposed on the class.
     */
    static compareVersions = compareVersions;
    /**
     * Sets or overrides the detected runtime version.
     */
    setRuntimeVersion(version) {
      this.runtimeVersion = version;
    }
    /**
     * Checks whether the current runtime version is at least the target version.
     */
    async isVersionAtLeast(targetVersion) {
      const current = await this.getRuntimeVersion();
      return compareVersions(current, targetVersion) >= 0;
    }
    /**
     * Retrieves or automatically detects the SAP CPI runtime version.
     * Caches the result across calls.
     */
    async getRuntimeVersion(forceRefresh = false) {
      if (!forceRefresh && this.runtimeVersion) {
        return this.runtimeVersion;
      }
      const candidateEndpoints = [
        ...this.buildCandidateUrls("/api/v1/ServiceInfo"),
        ...this.buildCandidateUrls("/api/v1/ComponentVersions"),
        ...this.buildCandidateUrls("/api/v1/")
      ];
      for (const ep of candidateEndpoints) {
        try {
          const resp = await this.enqueue(
            () => CpiApiClient.fetch(ep, { timeoutMs: 8e3 })
          );
          if (resp && typeof resp === "object") {
            const ver = resp.d?.ProductVersion || resp.ProductVersion || resp.d?.Version || resp.Version || Array.isArray(resp.d?.results) && resp.d.results[0]?.Version;
            if (typeof ver === "string" && /\d+\.\d+/.test(ver)) {
              this.runtimeVersion = ver;
              return ver;
            }
          }
        } catch {
        }
      }
      const fallback = "7.52.0";
      this.runtimeVersion = fallback;
      return fallback;
    }
    /**
     * Helper to construct candidate URLs considering tenant basePath and Neo /itspaces/odata mount point.
     */
    buildCandidateUrls(apiPath) {
      const cleanPath = apiPath.startsWith("/") ? apiPath : `/${apiPath}`;
      const base = (this.basePath || "").replace(/\/+$/, "");
      if (!base) {
        return [cleanPath, `/itspaces/odata${cleanPath}`];
      }
      if (base.includes("/itspaces/odata")) {
        return [`${base}${cleanPath}`];
      }
      return [
        `${base}${cleanPath}`,
        `${base}/itspaces/odata${cleanPath}`
      ];
    }
    async acquireSlot() {
      if (this.activeRequests < this.concurrencyLimit) {
        this.activeRequests++;
        return;
      }
      return new Promise((resolve) => {
        this.queue.push(() => {
          this.activeRequests++;
          resolve();
        });
      });
    }
    releaseSlot() {
      this.activeRequests--;
      const next = this.queue.shift();
      if (next) {
        next();
      }
    }
    /**
     * Concurrency throttle: wraps requests to avoid overloading the CPI tenant and triggering HTTP 503.
     */
    async enqueue(fn) {
      await this.acquireSlot();
      try {
        return await this.executeWithRetry(fn);
      } finally {
        this.releaseSlot();
      }
    }
    /**
     * Executes a request with exponential backoff on HTTP 429 / 503 errors.
     */
    async executeWithRetry(fn, maxRetries = 2) {
      let attempt = 0;
      while (true) {
        try {
          return await fn();
        } catch (err) {
          attempt++;
          const errMsg = String(err?.message || "");
          const isTransient = errMsg.includes("429") || errMsg.includes("503") || errMsg.includes("Failed to fetch");
          if (attempt <= maxRetries && isTransient) {
            const delayMs = Math.pow(2, attempt) * 500;
            logger.warn(`[DataStoreClient] Retrying after ${delayMs}ms due to transient error: ${errMsg}`);
            await new Promise((res) => setTimeout(res, delayMs));
            continue;
          }
          throw err;
        }
      }
    }
    /**
     * Queries Data Store Entries from the SAP CPI OData API.
     */
    async getDataStoreEntries(dataStoreName, options = {}) {
      let queryPath = `/api/v1/DataStoreEntries?$format=json`;
      const params = [];
      if (dataStoreName) {
        params.push(`$filter=DataStoreName eq '${encodeODataKey(dataStoreName)}'`);
      }
      if (options.top !== void 0) {
        params.push(`$top=${options.top}`);
      }
      if (options.skip !== void 0) {
        params.push(`$skip=${options.skip}`);
      }
      if (params.length > 0) {
        queryPath += "&" + params.join("&");
      }
      const candidateUrls = this.buildCandidateUrls(queryPath);
      let rawResults = [];
      let lastError = null;
      for (const url of candidateUrls) {
        try {
          const resp = await this.enqueue(
            () => CpiApiClient.fetch(url)
          );
          if (resp && typeof resp === "object") {
            if ("d" in resp && resp.d && Array.isArray(resp.d.results)) {
              rawResults = resp.d.results;
              break;
            } else if (Array.isArray(resp)) {
              rawResults = resp;
              break;
            }
          }
        } catch (err) {
          lastError = err;
        }
      }
      if (rawResults.length === 0 && lastError) {
        logger.warn("[DataStoreClient] Failed to fetch DataStore entries:", lastError);
      }
      return rawResults.map((item) => ({
        id: item.Id || item.id || "",
        dataStoreName: item.DataStoreName || item.dataStoreName || dataStoreName || "",
        type: item.Type || item.type,
        messageId: item.MessageId || item.messageId,
        retainUntil: item.RetainUntil || item.retainUntil || null,
        expiresAt: item.ExpiresAt || item.expiresAt || null,
        createdAt: item.CreatedAt || item.createdAt || null,
        ...item
      }));
    }
    /**
     * Fetches the payload of a specific Data Store entry via /$value,
     * automatically handling base64 decoding and safe formatting.
     */
    async getDataStorePayload(dataStoreName, id) {
      const dsKey = encodeODataKey(dataStoreName);
      const idKey = encodeODataKey(id);
      const path = `/api/v1/DataStoreEntries(DataStoreName='${dsKey}',Id='${idKey}')/$value`;
      const candidateEndpoints = this.buildCandidateUrls(path);
      let rawPayload = "";
      let fetched = false;
      let lastError = null;
      for (const url of candidateEndpoints) {
        try {
          const resp = await this.enqueue(
            () => CpiApiClient.fetch(url, { headers: { Accept: "*/*" } })
          );
          rawPayload = typeof resp === "string" ? resp : JSON.stringify(resp);
          fetched = true;
          break;
        } catch (err) {
          lastError = err;
        }
      }
      if (!fetched && lastError) {
        throw lastError;
      }
      const formatted = decodeAndFormatPayload(rawPayload);
      return {
        ...formatted,
        source: "DataStore",
        identifier: `${dataStoreName}/${id}`,
        timestamp: Date.now()
      };
    }
    /**
     * Deletes a Data Store entry from SAP CPI.
     */
    async deleteDataStoreEntry(dataStoreName, id) {
      const dsKey = encodeODataKey(dataStoreName);
      const idKey = encodeODataKey(id);
      const path = `/api/v1/DataStoreEntries(DataStoreName='${dsKey}',Id='${idKey}')`;
      const candidateEndpoints = this.buildCandidateUrls(path);
      let lastError = null;
      for (const url of candidateEndpoints) {
        try {
          await this.enqueue(
            () => CpiApiClient.fetch(url, { method: "DELETE", useCsrf: true })
          );
          return true;
        } catch (err) {
          lastError = err;
        }
      }
      if (lastError) throw lastError;
      return false;
    }
    /**
     * Lists available JMS queues on the tenant.
     */
    async getJmsQueues() {
      const candidateEndpoints = [
        ...this.buildCandidateUrls("/api/v1/JmsQueues?$format=json"),
        ...this.buildCandidateUrls("/api/v1/MessageQueues?$format=json")
      ];
      let rawList = [];
      let lastError = null;
      for (const url of candidateEndpoints) {
        try {
          const resp = await this.enqueue(
            () => CpiApiClient.fetch(url)
          );
          if (resp && typeof resp === "object") {
            if ("d" in resp && resp.d && Array.isArray(resp.d.results)) {
              rawList = resp.d.results;
              break;
            } else if (Array.isArray(resp)) {
              rawList = resp;
              break;
            }
          }
        } catch (err) {
          lastError = err;
        }
      }
      if (rawList.length === 0 && lastError) {
        logger.warn("[DataStoreClient] Failed to fetch JMS Queues:", lastError);
      }
      return rawList.map((item) => ({
        queueName: item.QueueName || item.queueName || item.Name || "",
        messageCount: item.MessageCount ?? item.messageCount ?? 0,
        capacity: item.Capacity ?? item.capacity,
        status: item.Status ?? item.status,
        ...item
      }));
    }
    /**
     * Lists messages in a specific JMS queue (version-aware).
     */
    async getQueueMessages(queueName, top = 50) {
      const isModern = await this.isVersionAtLeast("7.52");
      const qKey = encodeODataKey(queueName);
      const endpoints = isModern ? [
        ...this.buildCandidateUrls(`/api/v1/MessagingMessages?$filter=queueName eq '${qKey}'&$format=json&$top=${top}`),
        ...this.buildCandidateUrls(`/api/v1/QueueMessages?$filter=QueueName eq '${qKey}'&$format=json&$top=${top}`)
      ] : [
        ...this.buildCandidateUrls(`/api/v1/QueueMessages?$filter=QueueName eq '${qKey}'&$format=json&$top=${top}`),
        ...this.buildCandidateUrls(`/api/v1/MessagingMessages?$filter=queueName eq '${qKey}'&$format=json&$top=${top}`)
      ];
      let rawResults = [];
      let lastError = null;
      for (const url of endpoints) {
        try {
          const resp = await this.enqueue(
            () => CpiApiClient.fetch(url)
          );
          if (resp && typeof resp === "object") {
            if ("d" in resp && resp.d && Array.isArray(resp.d.results)) {
              rawResults = resp.d.results;
              break;
            } else if (Array.isArray(resp)) {
              rawResults = resp;
              break;
            }
          }
        } catch (err) {
          lastError = err;
        }
      }
      if (rawResults.length === 0 && lastError) {
        logger.warn("[DataStoreClient] Failed to fetch Queue Messages:", lastError);
      }
      return rawResults.map((item) => ({
        messageId: item.jmsMessageId || item.MessageId || item.Id || "",
        queueName: item.queueName || item.QueueName || queueName,
        timestamp: item.timestamp || item.CreatedAt || null,
        size: item.size || item.Size,
        ...item
      }));
    }
    /**
     * Version-aware JMS payload retriever.
     * If runtime version >= 7.52: uses MessagingMessages(jmsMessageId=...,queueName=...)/$value
     * If runtime version < 7.52:  uses QueueMessages(MessageId=...,QueueName=...)/$value
     */
    async getJmsMessagePayload(queueName, messageId) {
      const isModern = await this.isVersionAtLeast("7.52");
      const qKey = encodeODataKey(queueName);
      const msgKey = encodeODataKey(messageId);
      const modernPath = `/api/v1/MessagingMessages(jmsMessageId='${msgKey}',queueName='${qKey}')/$value`;
      const legacyPath = `/api/v1/QueueMessages(MessageId='${msgKey}',QueueName='${qKey}')/$value`;
      const candidateUrls = isModern ? [...this.buildCandidateUrls(modernPath), ...this.buildCandidateUrls(legacyPath)] : [...this.buildCandidateUrls(legacyPath), ...this.buildCandidateUrls(modernPath)];
      let rawPayload = "";
      let fetched = false;
      let lastError = null;
      for (const url of candidateUrls) {
        try {
          const resp = await this.enqueue(
            () => CpiApiClient.fetch(url, { headers: { Accept: "*/*" } })
          );
          rawPayload = typeof resp === "string" ? resp : JSON.stringify(resp);
          fetched = true;
          break;
        } catch (err) {
          lastError = err;
        }
      }
      if (!fetched && lastError) {
        throw lastError;
      }
      const formatted = decodeAndFormatPayload(rawPayload);
      return {
        ...formatted,
        source: "JMS",
        identifier: `${queueName}/${messageId}`,
        timestamp: Date.now()
      };
    }
  };
  var dataStoreClient = new DataStoreClient();

  // IntegrationHelper/tests/fixtures/test-phase3-entry.ts
  var originalFetch = window.fetch;
  window.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.includes("/api/v1/KeystoreEntries") || url.includes("/itspaces/odata/api/v1/KeystoreEntries")) {
      const mockData = {
        d: {
          results: [
            {
              Alias: "sap_btp_client_cert",
              ValidNotAfter: new Date(Date.now() - 2 * 864e5).toISOString(),
              ValidNotBefore: new Date(Date.now() - 365 * 864e5).toISOString(),
              KeyType: "Certificate"
            },
            {
              Alias: "s4hana_outbound_keypair",
              ValidNotAfter: new Date(Date.now() + 14 * 864e5).toISOString(),
              ValidNotBefore: new Date(Date.now() - 300 * 864e5).toISOString(),
              KeyType: "KeyPair"
            },
            {
              Alias: "successfactors_api_cert",
              ValidNotAfter: new Date(Date.now() + 65 * 864e5).toISOString(),
              ValidNotBefore: new Date(Date.now() - 200 * 864e5).toISOString(),
              KeyType: "Certificate"
            },
            {
              Alias: "digicert_global_root_ca",
              ValidNotAfter: new Date(Date.now() + 400 * 864e5).toISOString(),
              ValidNotBefore: new Date(Date.now() - 500 * 864e5).toISOString(),
              KeyType: "Certificate"
            }
          ]
        }
      };
      return new Response(JSON.stringify(mockData), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }
    return originalFetch(input, init);
  };
  var keystoreTarget = document.getElementById("keystore-root");
  if (keystoreTarget) {
    const keystoreView = new KeystoreView();
    keystoreView.mount(keystoreTarget);
  }
  var searchInput = document.getElementById("search-input");
  var searchResults = document.getElementById("search-results");
  var sampleXml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn2:definitions xmlns:bpmn2="http://www.omg.org/spec/BPMN/20100524/MODEL"
                   xmlns:ifl="http://sap.com/cpi/adapter" id="Definitions_1">
  <bpmn2:collaboration id="Collaboration_1">
    <bpmn2:messageFlow id="Flow_1" name="CallOrderProcess" sourceRef="P1" targetRef="P2">
      <bpmn2:extensionElements>
        <ifl:property key="ComponentType" value="ProcessDirect"/>
        <ifl:property key="address" value="/orders/process"/>
        <ifl:property key="direction" value="Receiver"/>
      </bpmn2:extensionElements>
    </bpmn2:messageFlow>
    <bpmn2:messageFlow id="Flow_2" name="DynamicPayment" sourceRef="P1" targetRef="P3">
      <bpmn2:extensionElements>
        <ifl:property key="ComponentType" value="ProcessDirect"/>
        <ifl:property key="address" value="\${header.paymentServiceUrl}"/>
        <ifl:property key="direction" value="Receiver"/>
      </bpmn2:extensionElements>
    </bpmn2:messageFlow>
    <bpmn2:messageFlow id="Flow_3" name="JMSDispatch" sourceRef="P1" targetRef="P4">
      <bpmn2:extensionElements>
        <ifl:property key="ComponentType" value="JMS"/>
        <ifl:property key="QueueName" value="Order_Dispatch_Queue"/>
        <ifl:property key="direction" value="Receiver"/>
      </bpmn2:extensionElements>
    </bpmn2:messageFlow>
  </bpmn2:collaboration>
  <bpmn2:process id="Process_1">
    <bpmn2:callActivity id="Call_1" name="Format Payload">
      <bpmn2:extensionElements>
        <ifl:property key="script" value="transformOrder.groovy"/>
        <ifl:property key="subScript" value="executeTransform"/>
      </bpmn2:extensionElements>
    </bpmn2:callActivity>
  </bpmn2:process>
</bpmn2:definitions>`;
  var engine = new DeepSearchEngine();
  engine.indexIFlow("IFlow_Order_Processing", sampleXml, { name: "Order Processing Service" });
  function renderSearch(query = "") {
    if (!searchResults) return;
    const whereUsed = engine.searchWhereUsed(query);
    const fullText = query.trim() ? engine.searchFullText(query) : [];
    let html = `<div style="padding: 12px; background: #fff; border-radius: 6px; border: 1px solid #e5e7eb;">
    <h4 style="margin: 0 0 8px 0; font-size: 14px; color: #111;">Where-Used Results (${whereUsed.length})</h4>`;
    if (whereUsed.length === 0) {
      html += `<p style="color: #6b7280; font-size: 13px;">No endpoints match query.</p>`;
    } else {
      for (const res of whereUsed) {
        const isDynamic = res.matches.some((m) => m.isDynamic);
        html += `<div style="padding: 6px 0; border-bottom: 1px solid #f3f4f6;">
        <span style="font-weight: 600; color: #0070f2;">[${res.type}] ${res.endpoint}</span>
        ${isDynamic ? '<span style="color: #e9730c; font-size: 11px;">(Dynamic \\${...})</span>' : ""}
        <div style="font-size: 12px; color: #374151;">Referenced in: <b>${res.consumers.map((c) => c.iflowName).join(", ")}</b></div>
      </div>`;
      }
    }
    html += `<h4 style="margin: 16px 0 8px 0; font-size: 14px; color: #111;">Full-Text Search Matches (${fullText.length})</h4>`;
    if (fullText.length === 0) {
      html += `<p style="color: #6b7280; font-size: 13px;">No text matches.</p>`;
    } else {
      for (const match of fullText) {
        html += `<div style="padding: 4px 0; font-size: 12px; font-family: monospace;">Line ${match.line}: <code>${match.snippet}</code></div>`;
      }
    }
    html += `</div>`;
    searchResults.innerHTML = html;
  }
  if (searchInput) {
    searchInput.addEventListener("input", (e) => {
      renderSearch(e.target.value);
    });
    renderSearch();
  }
  var datastoreTarget = document.getElementById("datastore-root");
  if (datastoreTarget) {
    const sampleMimeBase64 = "PD94bWwgdmVyc2lvbj0iMS4wIiBlbmNvZGluZz0iVVRGLTgiPz4KPG9yZGVyPgogIDxpZD4x\r\nMjM0NTwvaWQ+CiAgPHN0YXR1cz5DT01QTEVURUQ8L3N0YXR1cz4KPC9vcmRlcj4=";
    const decodedResult = DataStoreClient.safeBase64Decode(sampleMimeBase64);
    datastoreTarget.innerHTML = `
    <div style="padding: 12px; background: #fff; border-radius: 6px; border: 1px solid #e5e7eb;">
      <div style="margin-bottom: 6px; font-weight: 600; font-size: 13px;">Encoded Base64 Payload (with MIME \\r\\n wraps):</div>
      <pre style="background: #f9fafb; padding: 8px; border-radius: 4px; font-size: 11px; overflow-x: auto;">${sampleMimeBase64}</pre>
      <div style="margin: 8px 0 6px 0; font-weight: 600; font-size: 13px; color: #107e3e;">Decoded XML Payload (isBase64: ${decodedResult.isBase64}):</div>
      <pre style="background: #f0fdf4; border: 1px solid #bbf7d0; padding: 8px; border-radius: 4px; font-size: 11px; overflow-x: auto; color: #166534;">${decodedResult.decoded.replace(/</g, "&lt;").replace(/>/g, "&gt;")}</pre>
    </div>
  `;
  }
})();
