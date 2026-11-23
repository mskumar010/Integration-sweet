"use strict";
(() => {
  // src/common/logger.ts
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

  // src/common/sandbox.ts
  function isExtensionAlive() {
    try {
      return typeof chrome !== "undefined" && Boolean(chrome?.runtime?.id);
    } catch {
      return false;
    }
  }
  async function safeRun(name, fn) {
    if (!isExtensionAlive()) {
      const error = new Error(`Extension context invalidated for feature [${name}]`);
      logger.warn(`[safeRun] ${error.message}`);
      return { success: false, error };
    }
    try {
      const result = await fn();
      return { success: true, data: result };
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      logger.warn(`[safeRun] Error in feature "${name}":`, error.message);
      return { success: false, error };
    }
  }

  // src/common/urlMatcher.ts
  var CPI_COLLECTION_URI_REGEX = /\/contentpackage\/(?<artifactId>[0-9a-zA-Z_\-.]+)/;
  var CPI_ARTIFACT_URI_REGEX = [
    [/\/integrationflows\/(?<artifactId>[0-9a-zA-Z_\-.]+)/, "IFlow"],
    [/\/odataservices\/(?<artifactId>[0-9a-zA-Z_\-.]+)/, "ODATA_API"],
    [/\/restapis\/(?<artifactId>[0-9a-zA-Z_\-.]+)/, "REST_API"],
    [/\/soapapis\/(?<artifactId>[0-9a-zA-Z_\-.]+)/, "SOAP_API"],
    [/\/valuemappings\/(?<artifactId>[0-9a-zA-Z_\-.]+)/, "Value_Mapping"],
    [/\/scriptcollections\/(?<artifactId>[0-9a-zA-Z_\-.]+)/, "Script_Collection"],
    [/\/messagemappings\/(?<artifactId>[0-9a-zA-Z_\-.]+)/, "Message_Mapping"],
    [/\/resources\/mapping\/(?<artifactId>[0-9a-zA-Z_\-.]+\.mmap)/, "M_Mapping"],
    [/\/resources\/mapping\/(?<artifactId>[0-9a-zA-Z_\-.]+\.opmap)/, "Operation_Mapping"],
    [/\/resources\/script\/(?<artifactId>[0-9a-zA-Z_\-.]+)/, "Script"],
    [/\/resources\/mapping\/(?<artifactId>[0-9a-zA-Z_\-.]+\.xslt)/, "XSLT"],
    [/\/contentpackage\/(?<artifactId>[0-9a-zA-Z_\-.]+)\/?(\?.*)?$/, "Package"]
  ];
  function detectCpiArtifact(url) {
    if (!url) return null;
    for (const [regex, artifactType] of CPI_ARTIFACT_URI_REGEX) {
      const match = url.match(regex);
      if (match?.groups?.["artifactId"]) {
        let packageId;
        const pkgMatch = url.match(CPI_COLLECTION_URI_REGEX);
        if (pkgMatch?.groups?.["artifactId"]) {
          packageId = pkgMatch.groups["artifactId"];
        }
        return {
          artifactType,
          artifactId: match.groups["artifactId"],
          ...packageId ? { packageId } : {}
        };
      }
    }
    return null;
  }

  // src/content/cpi/tenant.ts
  function detectEnvironmentTier(hostname) {
    const lower = hostname.toLowerCase();
    if (!lower.includes("pre-prod") && !lower.includes("preprod") && (lower.includes("prod") || lower.includes("prd") || lower.includes("-p.") || lower.includes("live") || lower.includes("production"))) {
      return { tier: "PRD", color: "#ff453a" };
    }
    if (lower.includes("test") || lower.includes("tst") || lower.includes("qa") || lower.includes("uat") || lower.includes("stage") || lower.includes("staging") || lower.includes("quality") || lower.includes("pre-prod") || lower.includes("preprod") || lower.includes("-t.") || lower.includes("-q.")) {
      return { tier: "QA", color: "#ffd60a" };
    }
    if (lower.includes("dev") || lower.includes("sandbox") || lower.includes("trial") || lower.includes("sbx") || lower.includes("demo") || lower.includes("poc") || lower.includes("-d.")) {
      return { tier: "DEV", color: "#30d158" };
    }
    return { tier: "UNKNOWN", color: "#0a84ff" };
  }
  var CPI_ARTIFACT_PATTERNS = [
    // Integration Flows (supports both /integrationflows/ and /integrationflow/)
    { regex: /\/integrationflows?\/([0-9a-zA-Z_\-.]+)/i, type: "IFlow" },
    { regex: /\/odataservices?\/([0-9a-zA-Z_\-.]+)/i, type: "Other" },
    { regex: /\/restapis?\/([0-9a-zA-Z_\-.]+)/i, type: "Other" },
    { regex: /\/soapapis?\/([0-9a-zA-Z_\-.]+)/i, type: "Other" },
    { regex: /\/apis?\/([0-9a-zA-Z_\-.]+)/i, type: "Other" },
    { regex: /\/mcpservers?\/([0-9a-zA-Z_\-.]+)/i, type: "Other" },
    { regex: /\/valuemappings?\/([0-9a-zA-Z_\-.]+)/i, type: "Other" },
    { regex: /\/scriptcollections?\/([0-9a-zA-Z_\-.]+)/i, type: "Other" },
    { regex: /\/messagemappings?\/([0-9a-zA-Z_\-.]+)/i, type: "Other" },
    // OData Designtime Artifacts
    { regex: /IntegrationDesigntimeArtifacts\s*\(\s*Id\s*=\s*'([^']+)'/i, type: "IFlow" },
    // Generic artifacts path
    { regex: /(?:integrationFlow|artifacts)\/([^/?&#]+)/i, type: "IFlow" },
    // Packages
    { regex: /\/contentpackages?\/([0-9a-zA-Z_\-.]+)/i, type: "Package" },
    { regex: /\/packages?\/([0-9a-zA-Z_\-.]+)/i, type: "Package" }
  ];
  function parseActiveArtifactFromUrl(urlOrHash) {
    if (!urlOrHash) return { id: null, type: "Other" };
    for (const { regex, type } of CPI_ARTIFACT_PATTERNS) {
      const match = urlOrHash.match(regex);
      if (match && match[1]) {
        return { id: decodeURIComponent(match[1]), type };
      }
    }
    return { id: null, type: "Other" };
  }
  function extractArtifactFromDOM() {
    if (typeof document === "undefined") return null;
    const selectors = [
      ".sapUxAPObjectPageHeaderTitleText",
      '[id*="idObjectPageHeaderTitle-left-inner"] span',
      '[id*="ObjectPageHeaderTitle"] .sapMTitle',
      "#shell--toolHeader-title",
      ".cpi-subheader strong"
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el && el.textContent) {
        const text = el.textContent.trim().split(" ")[0];
        if (text && text.length > 2 && !text.includes("Integration") && !text.includes("Design")) {
          return text;
        }
      }
    }
    return null;
  }
  function getTenantContext() {
    const host = typeof window !== "undefined" ? window.location.host : "localhost";
    const { tier, color } = detectEnvironmentTier(host);
    const currentHref = typeof window !== "undefined" ? window.location.href : "";
    const currentHash = typeof window !== "undefined" ? window.location.hash : "";
    const detected = detectCpiArtifact(currentHref) || detectCpiArtifact(currentHash);
    let activeArtifactId = detected?.artifactId ?? null;
    let activeArtifactType = "Other";
    if (detected?.artifactType === "IFlow") {
      activeArtifactType = "IFlow";
    } else if (detected?.artifactType === "Package") {
      activeArtifactType = "Package";
    } else if (detected) {
      activeArtifactType = "Other";
    }
    let activePackageId = detected?.packageId ?? null;
    if (!activeArtifactId) {
      let artifact = parseActiveArtifactFromUrl(currentHref);
      if (!artifact.id) {
        artifact = parseActiveArtifactFromUrl(currentHash);
      }
      if (!artifact.id) {
        const domId = extractArtifactFromDOM();
        if (domId) {
          artifact = { id: domId, type: "IFlow" };
        }
      }
      activeArtifactId = artifact.id;
      activeArtifactType = artifact.type;
    }
    if (!activePackageId) {
      const pkgMatch = (currentHref + " " + currentHash).match(/\/contentpackages?\/([0-9a-zA-Z_\-.]+)/i);
      if (pkgMatch && pkgMatch[1]) {
        activePackageId = decodeURIComponent(pkgMatch[1]);
      }
    }
    let urlExtension = "";
    const pathname = typeof window !== "undefined" ? window.location.pathname : "";
    if (pathname.includes("/itspaces/")) {
      urlExtension = "itspaces/";
    }
    return {
      host,
      tenantId: host.split(".")[0] || "tenant",
      environmentTier: tier,
      environmentColor: color,
      urlExtension,
      runtimePathExtension: "",
      activeArtifactId,
      activeArtifactType,
      activePackageId
    };
  }

  // src/content/cpi/api.ts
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

  // src/content/cpi/messages.ts
  async function fetchRecentMessages(flowId, urlExtension = "", top = 20) {
    if (!flowId) return [];
    const url = `/${urlExtension}odata/api/v1/MessageProcessingLogs?$filter=IntegrationFlowName eq '${encodeURIComponent(
      flowId
    )}' and Status ne 'DISCARDED'&$top=${top}&$format=json&$orderby=LogEnd desc&$select=Status,LogEnd,LogStart,MessageGuid,LogLevel,AlternateWebLink,IntegrationFlowName`;
    try {
      const data = await CpiApiClient.fetch(url);
      const results = data?.d?.results || [];
      return results.map((item) => {
        const rawStart = String(item.LogStart || "");
        const rawEnd = String(item.LogEnd || "");
        const { dateStr, timeStr, timestamp } = parseODataDateTime(rawEnd || rawStart);
        return {
          messageGuid: String(item.MessageGuid || ""),
          status: String(item.Status || "UNKNOWN"),
          logStart: rawStart ? parseODataTime(rawStart) : timeStr,
          logEnd: timeStr,
          dateStr,
          timeStr,
          rawTimestamp: timestamp,
          logLevel: String(item.LogLevel || "INFO"),
          flowName: String(item.IntegrationFlowName || flowId),
          alternateWebLink: item.AlternateWebLink ? String(item.AlternateWebLink) : void 0
        };
      });
    } catch (err) {
      logger.warn("[fetchRecentMessages] Error loading messages:", err);
      return [];
    }
  }
  async function fetchMessageRunId(messageGuid, urlExtension = "") {
    if (!messageGuid) return null;
    const url = `/${urlExtension}odata/api/v1/MessageProcessingLogs('${messageGuid}')/Runs?$format=json`;
    try {
      const data = await CpiApiClient.fetch(url);
      const results = data?.d?.results || [];
      if (results.length === 0) return null;
      const first = results[0];
      if (results.length > 1 && first && first.OverallState !== "COMPLETED" && results[1]) {
        return results[1].Id;
      }
      return first?.Id || null;
    } catch (err) {
      logger.warn(`[fetchMessageRunId] Error loading runs for [${messageGuid}]:`, err);
      return null;
    }
  }
  async function fetchRunSteps(runId, urlExtension = "") {
    if (!runId) return [];
    const url = `/${urlExtension}odata/api/v1/MessageProcessingLogRuns('${runId}')/RunSteps?$format=json`;
    try {
      const data = await CpiApiClient.fetch(url);
      return data?.d?.results || [];
    } catch (err) {
      logger.warn(`[fetchRunSteps] Error loading run steps for [${runId}]:`, err);
      return [];
    }
  }
  function parseODataDateTime(raw) {
    if (!raw) {
      const now = /* @__PURE__ */ new Date();
      return {
        dateStr: now.toISOString().substring(0, 10),
        timeStr: now.toLocaleTimeString([], { hour12: false }),
        timestamp: now.getTime()
      };
    }
    const match = raw.match(/\/Date\((\d+)\)\//);
    const timestamp = match && match[1] ? parseInt(match[1], 10) : Date.parse(raw) || Date.now();
    const d = new Date(timestamp);
    const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const timeStr = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
    return { dateStr, timeStr, timestamp };
  }
  function parseODataTime(raw) {
    const { timeStr } = parseODataDateTime(raw);
    return timeStr;
  }

  // src/content/cpi/traceManager.ts
  var TraceManager = class {
    static keepAliveTimer = null;
    static activeFlowId = null;
    static isTraceActive = false;
    static getStatus() {
      return this.isTraceActive;
    }
    /**
     * Sets log level on the active artifact (TRACE or INFO).
     */
    static async setLogLevel(flowId, level, urlExtension = "", runtimeLocationId = "") {
      if (!flowId) return false;
      this.activeFlowId = flowId;
      const isTrace = level === "TRACE";
      try {
        const commandUrl = `/${urlExtension}Operations/com.sap.it.op.tmn.commands.dashboard.webui.IntegrationComponentSetMplLogLevelCommand`;
        const payloadObj = {
          artifactSymbolicName: flowId,
          mplLogLevel: level.toUpperCase(),
          nodeType: "IFLMAP"
        };
        if (runtimeLocationId) {
          payloadObj.runtimeLocationId = runtimeLocationId;
        }
        const payload = JSON.stringify(payloadObj);
        await CpiApiClient.fetch(commandUrl, {
          method: "POST",
          headers: {
            Accept: "application/xml",
            "Content-Type": "application/json;charset=UTF-8"
          },
          body: payload,
          useCsrf: true
        });
        this.isTraceActive = isTrace;
        logger.info(`[TraceManager] Set log level to ${level} for flow [${flowId}]`);
        if (isTrace) {
          this.startKeepAlive(flowId, urlExtension);
        } else {
          this.stopKeepAlive();
        }
        return true;
      } catch (err) {
        logger.warn(`[TraceManager] Primary setLogLevel with Accept application/xml failed for [${flowId}], trying fallback:`, err);
        try {
          const commandUrl = `/${urlExtension}Operations/com.sap.it.op.tmn.commands.dashboard.webui.IntegrationComponentSetMplLogLevelCommand`;
          await CpiApiClient.fetch(commandUrl, {
            method: "POST",
            headers: {
              "Content-Type": "application/json;charset=UTF-8"
            },
            body: JSON.stringify({
              artifactSymbolicName: flowId,
              mplLogLevel: level.toUpperCase(),
              nodeType: "IFLMAP"
            }),
            useCsrf: true
          });
          this.isTraceActive = isTrace;
          if (isTrace) {
            this.startKeepAlive(flowId, urlExtension);
          } else {
            this.stopKeepAlive();
          }
          return true;
        } catch (fallback1Err) {
          logger.warn(`[TraceManager] Primary fallback without Accept header failed, trying runtime artifact PUT:`, fallback1Err);
        }
        try {
          const fallbackUrl = `/api/v1/IntegrationRuntimeArtifacts('${flowId}')`;
          await CpiApiClient.fetch(fallbackUrl, {
            method: "PUT",
            headers: {
              Accept: "application/xml",
              "Content-Type": "application/json;charset=UTF-8"
            },
            body: JSON.stringify({ LogLevel: level.toUpperCase() }),
            useCsrf: true
          });
          this.isTraceActive = isTrace;
          if (isTrace) {
            this.startKeepAlive(flowId, urlExtension);
          } else {
            this.stopKeepAlive();
          }
          return true;
        } catch (fallbackErr) {
          logger.error(`[TraceManager] Failed to set log level for [${flowId}]:`, fallbackErr);
          return false;
        }
      }
    }
    /**
     * Starts periodic keep-alive: retriggers trace every 8.5 minutes (510,000 ms).
     */
    static startKeepAlive(flowId, urlExtension = "") {
      this.stopKeepAlive();
      this.activeFlowId = flowId;
      this.isTraceActive = true;
      const intervalMs = 8.5 * 60 * 1e3;
      this.keepAliveTimer = window.setInterval(async () => {
        if (!this.activeFlowId) {
          this.stopKeepAlive();
          return;
        }
        logger.info(`[TraceManager] Refreshing trace keep-alive for flow [${this.activeFlowId}]...`);
        await this.setLogLevel(this.activeFlowId, "TRACE", urlExtension);
      }, intervalMs);
      logger.info(`[TraceManager] Trace keep-alive active for [${flowId}]. Retriggering every 8.5 minutes.`);
    }
    static stopKeepAlive() {
      if (this.keepAliveTimer !== null) {
        clearInterval(this.keepAliveTimer);
        this.keepAliveTimer = null;
      }
      this.isTraceActive = false;
      logger.info("[TraceManager] Trace keep-alive stopped.");
    }
  };

  // src/common/geometry.ts
  function distance(p1, p2) {
    return Math.hypot(p2.x - p1.x, p2.y - p1.y);
  }
  function parseSvgPathPoints(d) {
    if (!d || typeof d !== "string") return [];
    const points = [];
    let current = { x: 0, y: 0 };
    let startPoint = { x: 0, y: 0 };
    const commandRegex = /([a-df-z])([^a-df-z]*)/gi;
    let match;
    while ((match = commandRegex.exec(d)) !== null) {
      const cmd = match[1] ?? "";
      const argsStr = match[2]?.trim() ?? "";
      const numRegex = /[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?/g;
      const nums = [];
      let numMatch;
      while ((numMatch = numRegex.exec(argsStr)) !== null) {
        const n = parseFloat(numMatch[0]);
        if (!Number.isNaN(n)) nums.push(n);
      }
      switch (cmd) {
        case "M": {
          for (let i = 0; i < nums.length; i += 2) {
            const x = nums[i] ?? current.x;
            const y = nums[i + 1] ?? current.y;
            current = { x, y };
            if (i === 0) startPoint = { ...current };
            points.push({ ...current });
          }
          break;
        }
        case "m": {
          for (let i = 0; i < nums.length; i += 2) {
            const x = current.x + (nums[i] ?? 0);
            const y = current.y + (nums[i + 1] ?? 0);
            current = { x, y };
            if (i === 0) startPoint = { ...current };
            points.push({ ...current });
          }
          break;
        }
        case "L": {
          for (let i = 0; i < nums.length; i += 2) {
            const x = nums[i] ?? current.x;
            const y = nums[i + 1] ?? current.y;
            current = { x, y };
            points.push({ ...current });
          }
          break;
        }
        case "l": {
          for (let i = 0; i < nums.length; i += 2) {
            const x = current.x + (nums[i] ?? 0);
            const y = current.y + (nums[i + 1] ?? 0);
            current = { x, y };
            points.push({ ...current });
          }
          break;
        }
        case "H": {
          for (const x of nums) {
            current = { x, y: current.y };
            points.push({ ...current });
          }
          break;
        }
        case "h": {
          for (const dx of nums) {
            current = { x: current.x + dx, y: current.y };
            points.push({ ...current });
          }
          break;
        }
        case "V": {
          for (const y of nums) {
            current = { x: current.x, y };
            points.push({ ...current });
          }
          break;
        }
        case "v": {
          for (const dy of nums) {
            current = { x: current.x, y: current.y + dy };
            points.push({ ...current });
          }
          break;
        }
        case "C": {
          for (let i = 0; i < nums.length; i += 6) {
            const x1 = nums[i] ?? current.x;
            const y1 = nums[i + 1] ?? current.y;
            const x2 = nums[i + 2] ?? current.x;
            const y2 = nums[i + 3] ?? current.y;
            const x = nums[i + 4] ?? current.x;
            const y = nums[i + 5] ?? current.y;
            const midX = 0.125 * current.x + 0.375 * x1 + 0.375 * x2 + 0.125 * x;
            const midY = 0.125 * current.y + 0.375 * y1 + 0.375 * y2 + 0.125 * y;
            points.push({ x: midX, y: midY });
            current = { x, y };
            points.push({ ...current });
          }
          break;
        }
        case "c": {
          for (let i = 0; i < nums.length; i += 6) {
            const x1 = current.x + (nums[i] ?? 0);
            const y1 = current.y + (nums[i + 1] ?? 0);
            const x2 = current.x + (nums[i + 2] ?? 0);
            const y2 = current.y + (nums[i + 3] ?? 0);
            const x = current.x + (nums[i + 4] ?? 0);
            const y = current.y + (nums[i + 5] ?? 0);
            const midX = 0.125 * current.x + 0.375 * x1 + 0.375 * x2 + 0.125 * x;
            const midY = 0.125 * current.y + 0.375 * y1 + 0.375 * y2 + 0.125 * y;
            points.push({ x: midX, y: midY });
            current = { x, y };
            points.push({ ...current });
          }
          break;
        }
        case "S":
        case "Q": {
          for (let i = 0; i < nums.length; i += 4) {
            const x1 = nums[i] ?? current.x;
            const y1 = nums[i + 1] ?? current.y;
            const x = nums[i + 2] ?? current.x;
            const y = nums[i + 3] ?? current.y;
            const midX = 0.25 * current.x + 0.5 * x1 + 0.25 * x;
            const midY = 0.25 * current.y + 0.5 * y1 + 0.25 * y;
            points.push({ x: midX, y: midY });
            current = { x, y };
            points.push({ ...current });
          }
          break;
        }
        case "s":
        case "q": {
          for (let i = 0; i < nums.length; i += 4) {
            const x1 = current.x + (nums[i] ?? 0);
            const y1 = current.y + (nums[i + 1] ?? 0);
            const x = current.x + (nums[i + 2] ?? 0);
            const y = current.y + (nums[i + 3] ?? 0);
            const midX = 0.25 * current.x + 0.5 * x1 + 0.25 * x;
            const midY = 0.25 * current.y + 0.5 * y1 + 0.25 * y;
            points.push({ x: midX, y: midY });
            current = { x, y };
            points.push({ ...current });
          }
          break;
        }
        case "T": {
          for (let i = 0; i < nums.length; i += 2) {
            const x = nums[i] ?? current.x;
            const y = nums[i + 1] ?? current.y;
            current = { x, y };
            points.push({ ...current });
          }
          break;
        }
        case "t": {
          for (let i = 0; i < nums.length; i += 2) {
            const x = current.x + (nums[i] ?? 0);
            const y = current.y + (nums[i + 1] ?? 0);
            current = { x, y };
            points.push({ ...current });
          }
          break;
        }
        case "A": {
          for (let i = 0; i < nums.length; i += 7) {
            const x = nums[i + 5] ?? current.x;
            const y = nums[i + 6] ?? current.y;
            const midX = (current.x + x) / 2;
            const midY = (current.y + y) / 2;
            points.push({ x: midX, y: midY });
            current = { x, y };
            points.push({ ...current });
          }
          break;
        }
        case "a": {
          for (let i = 0; i < nums.length; i += 7) {
            const x = current.x + (nums[i + 5] ?? 0);
            const y = current.y + (nums[i + 6] ?? 0);
            const midX = (current.x + x) / 2;
            const midY = (current.y + y) / 2;
            points.push({ x: midX, y: midY });
            current = { x, y };
            points.push({ ...current });
          }
          break;
        }
        case "Z":
        case "z": {
          current = { ...startPoint };
          points.push({ ...current });
          break;
        }
      }
    }
    return points;
  }
  function extractSegments(points) {
    const segments = [];
    if (points.length < 2) return segments;
    for (let i = 0; i < points.length - 1; i++) {
      const start = points[i];
      const end = points[i + 1];
      if (!start || !end) continue;
      const len = distance(start, end);
      if (len === 0) continue;
      const dx = (end.x - start.x) / len;
      const dy = (end.y - start.y) / len;
      const unitNormal = { x: -dy, y: dx };
      segments.push({
        start,
        end,
        length: len,
        unitNormal
      });
    }
    return segments;
  }
  function calculateBadgePlacement(d, _minLength = 40) {
    const points = parseSvgPathPoints(d);
    const segments = extractSegments(points);
    if (segments.length === 0) {
      return null;
    }
    const totalLength = segments.reduce((sum, s) => sum + s.length, 0);
    if (totalLength < 15) {
      return null;
    }
    let longestIdx = 0;
    let maxLen = -1;
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      if (seg && seg.length > maxLen) {
        maxLen = seg.length;
        longestIdx = i;
      }
    }
    const bestSegment = segments[longestIdx];
    const midpoint = {
      x: (bestSegment.start.x + bestSegment.end.x) / 2,
      y: (bestSegment.start.y + bestSegment.end.y) / 2
    };
    return {
      point: midpoint,
      normal: bestSegment.unitNormal,
      segmentLength: bestSegment.length,
      segmentIndex: longestIdx
    };
  }

  // src/content/ui/icons.ts
  function renderSvg(pathContent, size = 16, strokeWidth = 2, extraClass = "") {
    return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round" class="ih-svg-icon ${extraClass}" aria-hidden="true">${pathContent}</svg>`;
  }
  var ICONS = {
    // Navigation & Actions
    trace: '<circle cx="5" cy="6" r="2"/><circle cx="19" cy="18" r="2"/><path d="M7 6h7a3 3 0 0 1 0 6H10a3 3 0 0 0 0 6h7"/>',
    messages: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
    info: '<circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>',
    logs: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/>',
    runtime: '<rect x="2" y="2" width="20" height="8" rx="2" ry="2"/><rect x="2" y="14" width="20" height="8" rx="2" ry="2"/><line x1="6" y1="6" x2="6.01" y2="6"/><line x1="6" y1="18" x2="6.01" y2="18"/>',
    search: '<circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
    jump: '<line x1="7" y1="17" x2="17" y2="7"/><polyline points="7 7 17 7 17 17"/>',
    recent: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
    collapse: '<polyline points="13 17 18 12 13 7"/><polyline points="6 17 11 12 6 7"/>',
    expand: '<polyline points="11 17 6 12 11 7"/><polyline points="18 17 13 12 18 7"/>',
    // Theme Toggles
    sun: '<circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>',
    moon: '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>',
    // Message Row Buttons
    chat: '<path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/>',
    calendar: '<rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>',
    wrenchPlus: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/><line x1="18" y1="2" x2="18" y2="6"/><line x1="16" y1="4" x2="20" y2="4"/>',
    // Utility
    refresh: '<path d="M23 4v6h-6"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>',
    pin: '<line x1="12" y1="17" x2="12" y2="22"/><path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a1 1 0 0 0 0-2H8a1 1 0 0 0 0 2h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24Z"/>',
    pinned: '<line x1="12" y1="17" x2="12" y2="22"/><path fill="currentColor" d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a1 1 0 0 0 0-2H8a1 1 0 0 0 0 2h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24Z"/>',
    close: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
    copy: '<rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
    check: '<polyline points="20 6 9 17 4 12"/>',
    cross: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
    chevronLeft: '<polyline points="15 18 9 12 15 6"/>',
    chevronRight: '<polyline points="9 18 15 12 9 6"/>',
    envelope: '<path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/>',
    lock: '<rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    unlock: '<rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/>',
    layers: '<polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/>',
    key: '<path d="m21 2-2 2m-1.5 1.5L14 9l-3 3-2-2-4 4 3 3 2-2 3-3 3.5-3.5M19 6l2 2"/>',
    variable: '<path d="M8 21s-4-3-4-9 4-9 4-9"/><path d="M16 3s4 3 4 9-4 9-4 9"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/>',
    queue: '<line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/>',
    shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>'
  };

  // src/content/ui/traceModal.css
  var traceModal_default = '/**\n * Big-Screen Floating Modal for CPI Helper Inline Trace Details.\n * Rendered centered on screen with dark backdrop blur.\n * Recreates exact CPI Helper tabbed inspection view.\n */\n\n.ih-modal-backdrop {\n  position: fixed;\n  inset: 0;\n  z-index: 9999999;\n  background: rgba(0, 0, 0, 0.45);\n  backdrop-filter: blur(2px);\n  display: flex;\n  align-items: center;\n  justify-content: center;\n  padding: 24px;\n  box-sizing: border-box;\n  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;\n  color: #1d2d3e;\n}\n\n.ih-modal-dialog {\n  width: 92vw;\n  max-width: 1060px;\n  height: 85vh;\n  max-height: 860px;\n  background: #ffffff;\n  border-radius: 8px;\n  box-shadow: 0 16px 48px rgba(0, 0, 0, 0.28);\n  display: flex;\n  flex-direction: column;\n  overflow: hidden;\n  border: 1px solid #d5d9e0;\n}\n\n/* Modal Header */\n.ih-modal-header {\n  height: 48px;\n  min-height: 48px;\n  background: #f7f8fa;\n  border-bottom: 1px solid #d5d9e0;\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  padding: 0 16px;\n}\n\n.ih-modal-title-area {\n  display: flex;\n  align-items: center;\n  gap: 10px;\n}\n\n.ih-modal-title {\n  font-size: 14px;\n  font-weight: 700;\n  color: #1d2d3e;\n}\n\n.ih-modal-step-badge {\n  font-size: 12px;\n  font-weight: 600;\n  padding: 2px 8px;\n  border-radius: 4px;\n  background: #e1f4ff;\n  color: #0070f2;\n  border: 1px solid #b3dcff;\n}\n\n.ih-modal-close-btn {\n  background: transparent;\n  border: none;\n  cursor: pointer;\n  padding: 6px;\n  border-radius: 4px;\n  color: #556b82;\n  display: flex;\n  align-items: center;\n  justify-content: center;\n}\n\n.ih-modal-close-btn:hover {\n  background: #eaecee;\n  color: #1d2d3e;\n}\n\n/* Modal Tabs Navigation */\n.ih-modal-tabs-bar {\n  display: flex;\n  align-items: center;\n  background: #ffffff;\n  border-bottom: 1px solid #d5d9e0;\n  padding: 0 12px;\n  gap: 4px;\n}\n\n.ih-modal-tab-btn {\n  background: transparent;\n  border: none;\n  border-bottom: 3px solid transparent;\n  padding: 10px 14px;\n  font-size: 13px;\n  font-weight: 600;\n  color: #556b82;\n  cursor: pointer;\n  transition: all 0.15s ease;\n}\n\n.ih-modal-tab-btn:hover {\n  color: #0070f2;\n}\n\n.ih-modal-tab-btn.ih-active {\n  color: #0070f2;\n  border-bottom-color: #0070f2;\n}\n\n/* Modal Body Content */\n.ih-modal-body {\n  flex: 1;\n  overflow: auto;\n  padding: 16px;\n  background: #ffffff;\n}\n\n/* Modal Tables */\n.ih-modal-table {\n  width: 100%;\n  border-collapse: collapse;\n  font-size: 12px;\n  line-height: 1.4;\n}\n\n.ih-modal-table th {\n  text-align: left;\n  padding: 8px 12px;\n  background: #f4f5f7;\n  border-bottom: 2px solid #d5d9e0;\n  color: #1d2d3e;\n  font-weight: 600;\n  position: sticky;\n  top: 0;\n}\n\n.ih-modal-table td {\n  padding: 7px 12px;\n  border-bottom: 1px solid #e5e8ed;\n  color: #1d2d3e;\n  word-break: break-all;\n}\n\n.ih-modal-table tr:hover td {\n  background: #f9fafb;\n}\n\n/* Payload Code View */\n.ih-modal-payload-container {\n  display: flex;\n  flex-direction: column;\n  height: 100%;\n}\n\n.ih-modal-payload-toolbar {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  margin-bottom: 8px;\n}\n\n.ih-modal-code {\n  flex: 1;\n  background: #f8f9fa;\n  border: 1px solid #d5d9e0;\n  border-radius: 4px;\n  padding: 12px;\n  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;\n  font-size: 12px;\n  line-height: 1.45;\n  white-space: pre-wrap;\n  word-break: break-all;\n  overflow: auto;\n}\n\n/* Modal Footer */\n.ih-modal-footer {\n  height: 52px;\n  min-height: 52px;\n  background: #f7f8fa;\n  border-top: 1px solid #d5d9e0;\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  padding: 0 16px;\n}\n\n.ih-modal-nav-group {\n  display: flex;\n  align-items: center;\n  gap: 8px;\n}\n\n.ih-modal-btn {\n  padding: 6px 14px;\n  border-radius: 4px;\n  font-size: 12px;\n  font-weight: 600;\n  cursor: pointer;\n  display: inline-flex;\n  align-items: center;\n  gap: 6px;\n  border: 1px solid #bcc3ca;\n  background: #ffffff;\n  color: #0064d9;\n  transition: all 0.15s ease;\n}\n\n.ih-modal-btn:hover {\n  background: #eaecee;\n}\n\n.ih-modal-btn:disabled {\n  opacity: 0.4;\n  cursor: not-allowed;\n}\n\n.ih-modal-btn-primary {\n  background: #0070f2;\n  border-color: #0070f2;\n  color: #ffffff;\n}\n\n.ih-modal-btn-primary:hover {\n  background: #0056b3;\n}\n';

  // src/content/ui/traceModal.ts
  var TraceModal = class {
    static hostEl = null;
    static keydownListener = null;
    static activeStep = null;
    static activeRunId = "";
    static allSteps = [];
    static urlExtension = "";
    static activeTab = "properties";
    static loadRequestId = 0;
    static async show(options) {
      this.activeStep = options.step;
      this.activeRunId = options.runId;
      this.allSteps = options.allSteps && options.allSteps.length > 0 ? options.allSteps : [options.step];
      this.urlExtension = options.urlExtension || "";
      this.mount();
      await this.renderContent();
    }
    static hide() {
      if (this.keydownListener) {
        window.removeEventListener("keydown", this.keydownListener);
        this.keydownListener = null;
      }
      if (this.hostEl) {
        this.hostEl.remove();
        this.hostEl = null;
      }
    }
    static mount() {
      this.hide();
      const host = document.createElement("div");
      host.id = "ih-trace-modal-root";
      const shadow = host.attachShadow({ mode: "open" });
      const style = document.createElement("style");
      style.textContent = traceModal_default;
      shadow.appendChild(style);
      const backdrop = document.createElement("div");
      backdrop.className = "ih-modal-backdrop";
      backdrop.addEventListener("click", (e) => {
        if (e.target === backdrop) this.hide();
      });
      const dialog = document.createElement("div");
      dialog.className = "ih-modal-dialog";
      backdrop.appendChild(dialog);
      shadow.appendChild(backdrop);
      document.body.appendChild(host);
      this.hostEl = host;
      this.keydownListener = (e) => {
        if (e.key === "Escape") {
          this.hide();
        }
      };
      window.addEventListener("keydown", this.keydownListener);
    }
    static async renderContent() {
      if (!this.hostEl || !this.hostEl.shadowRoot || !this.activeStep) return;
      const dialog = this.hostEl.shadowRoot.querySelector(".ih-modal-dialog");
      if (!dialog) return;
      const step = this.activeStep;
      if (this.activeTab === "error" && !step.Error) {
        this.activeTab = "properties";
      }
      const stepName = step.ModelStepId || step.StepId || "Step";
      const currentIndex = this.allSteps.findIndex(
        (s) => step.ChildCount !== void 0 && s.ChildCount === step.ChildCount || s.ModelStepId && s.ModelStepId === step.ModelStepId || s.StepId && s.StepId === step.StepId
      );
      const hasPrev = currentIndex > 0;
      const hasNext = currentIndex >= 0 && currentIndex < this.allSteps.length - 1;
      dialog.innerHTML = `
      <div class="ih-modal-header">
        <div class="ih-modal-title-area">
          <span class="ih-modal-title">CPI Helper - Content Before Step</span>
          <span class="ih-modal-step-badge">${this.escapeHtml(stepName)}</span>
        </div>
        <button class="ih-modal-close-btn" id="ih-modal-btn-close" title="Close Modal">
          ${renderSvg(ICONS.close, 18)}
        </button>
      </div>

      <div class="ih-modal-tabs-bar">
        <button class="ih-modal-tab-btn ${this.activeTab === "properties" ? "ih-active" : ""}" data-tab="properties">Properties</button>
        <button class="ih-modal-tab-btn ${this.activeTab === "headers" ? "ih-active" : ""}" data-tab="headers">Headers</button>
        <button class="ih-modal-tab-btn ${this.activeTab === "body" ? "ih-active" : ""}" data-tab="body">Body</button>
        <button class="ih-modal-tab-btn ${this.activeTab === "log" ? "ih-active" : ""}" data-tab="log">Log</button>
        <button class="ih-modal-tab-btn ${this.activeTab === "info" ? "ih-active" : ""}" data-tab="info">Info</button>
        ${step.Error ? `<button class="ih-modal-tab-btn ${this.activeTab === "error" ? "ih-active" : ""}" data-tab="error" style="color: #c11f1f;">Error</button>` : ""}
      </div>

      <div class="ih-modal-body" id="ih-modal-tab-content">
        <div style="padding: 24px; text-align: center; color: #556b82;">
          ${renderSvg(ICONS.refresh, 24, 2, "ih-spin")}
          <div style="margin-top: 8px;">Loading trace data...</div>
        </div>
      </div>

      <div class="ih-modal-footer">
        <div class="ih-modal-nav-group">
          <button class="ih-modal-btn" id="ih-modal-btn-prev" ${!hasPrev ? "disabled" : ""}>
            ${renderSvg(ICONS.chevronLeft, 14)} Prev Step
          </button>
          <button class="ih-modal-btn" id="ih-modal-btn-next" ${!hasNext ? "disabled" : ""}>
            Next Step ${renderSvg(ICONS.chevronRight, 14)}
          </button>
        </div>
        <button class="ih-modal-btn ih-modal-btn-primary" id="ih-modal-btn-close-footer">
          Close
        </button>
      </div>
    `;
      dialog.querySelector("#ih-modal-btn-close")?.addEventListener("click", () => this.hide());
      dialog.querySelector("#ih-modal-btn-close-footer")?.addEventListener("click", () => this.hide());
      dialog.querySelector("#ih-modal-btn-prev")?.addEventListener("click", () => {
        if (hasPrev && this.allSteps[currentIndex - 1]) {
          this.activeStep = this.allSteps[currentIndex - 1];
          this.renderContent();
        }
      });
      dialog.querySelector("#ih-modal-btn-next")?.addEventListener("click", () => {
        if (hasNext && this.allSteps[currentIndex + 1]) {
          this.activeStep = this.allSteps[currentIndex + 1];
          this.renderContent();
        }
      });
      dialog.querySelectorAll(".ih-modal-tab-btn").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          const targetTab = e.currentTarget.getAttribute("data-tab");
          if (targetTab) {
            this.activeTab = targetTab;
            this.renderContent();
          }
        });
      });
      await this.loadActiveTabData();
    }
    static async loadActiveTabData() {
      if (!this.hostEl || !this.hostEl.shadowRoot || !this.activeStep) return;
      const contentEl = this.hostEl.shadowRoot.querySelector("#ih-modal-tab-content");
      if (!contentEl) return;
      const requestId = ++this.loadRequestId;
      const currentTab = this.activeTab;
      const step = this.activeStep;
      const runId = this.activeRunId;
      const normalizedExt = this.urlExtension ? this.urlExtension.replace(/^\/+|\/+$/g, "") : "";
      const baseExt = normalizedExt ? `${normalizedExt}/` : "";
      try {
        if (this.activeTab === "info") {
          contentEl.innerHTML = this.renderInfoTable(step, runId);
          return;
        }
        if (this.activeTab === "error") {
          const errorText = typeof step.Error === "string" ? step.Error : step.Error ? "Error occurred during step execution." : "No error details recorded.";
          contentEl.innerHTML = `
          <div style="background: #ffeaf4; border: 1px solid #e90b0b; border-radius: 4px; padding: 16px; color: #c11f1f; font-family: monospace; font-size: 13px; white-space: pre-wrap;">
            ${this.escapeHtml(errorText)}
          </div>
        `;
          return;
        }
        const traceMsgUrl = `/${baseExt}odata/api/v1/MessageProcessingLogRunSteps(RunId='${runId}',ChildCount=${step.ChildCount ?? 1})/TraceMessages?$format=json`;
        const traceResp = await CpiApiClient.fetch(traceMsgUrl).catch(() => null);
        if (this.loadRequestId !== requestId || this.activeTab !== currentTab || this.activeStep !== step) {
          return;
        }
        const traceId = traceResp?.d?.results?.[0]?.TraceId;
        if (!traceId) {
          if (this.activeTab === "log") {
            await this.renderLogTab(contentEl, runId, step.ChildCount ?? 0, baseExt, requestId);
          } else {
            contentEl.innerHTML = `<div style="padding: 24px; text-align: center; color: #556b82;">No trace payload or headers found for step (trace may have expired or was deactivated).</div>`;
          }
          return;
        }
        if (this.activeTab === "properties") {
          const propsUrl = `/${baseExt}odata/api/v1/TraceMessages(${traceId})/ExchangeProperties?$format=json`;
          const propsResp = await CpiApiClient.fetch(propsUrl);
          if (this.loadRequestId !== requestId || this.activeTab !== currentTab || this.activeStep !== step) return;
          contentEl.innerHTML = this.renderKeyValueTable(propsResp?.d?.results || []);
        } else if (this.activeTab === "headers") {
          const headersUrl = `/${baseExt}odata/api/v1/TraceMessages(${traceId})/Properties?$format=json`;
          const headersResp = await CpiApiClient.fetch(headersUrl);
          if (this.loadRequestId !== requestId || this.activeTab !== currentTab || this.activeStep !== step) return;
          contentEl.innerHTML = this.renderKeyValueTable(headersResp?.d?.results || []);
        } else if (this.activeTab === "body") {
          const bodyUrl = `/${baseExt}odata/api/v1/TraceMessages(${traceId})/$value`;
          const bodyText = await CpiApiClient.fetch(bodyUrl, { headers: { Accept: "*/*" } });
          if (this.loadRequestId !== requestId || this.activeTab !== currentTab || this.activeStep !== step) return;
          contentEl.innerHTML = `
          <div class="ih-modal-payload-container">
            <div class="ih-modal-payload-toolbar">
              <span style="font-size: 11px; color: #556b82; font-weight: 600;">Message Body / Payload Before Step</span>
              <button class="ih-modal-btn" id="ih-modal-btn-copy-body">
                ${renderSvg(ICONS.copy, 13)} Copy Payload
              </button>
            </div>
            <pre class="ih-modal-code">${this.escapeHtml(bodyText || "(Empty Payload)")}</pre>
          </div>
        `;
          contentEl.querySelector("#ih-modal-btn-copy-body")?.addEventListener("click", () => {
            if (navigator.clipboard?.writeText) {
              navigator.clipboard.writeText(bodyText || "").catch(() => {
              });
            }
            const btn = contentEl.querySelector("#ih-modal-btn-copy-body");
            if (btn) btn.innerHTML = `${renderSvg(ICONS.check, 13)} Copied!`;
          });
        } else if (this.activeTab === "log") {
          await this.renderLogTab(contentEl, runId, step.ChildCount ?? 0, baseExt, requestId);
        }
      } catch (err) {
        if (this.loadRequestId !== requestId || this.activeTab !== currentTab || this.activeStep !== step) return;
        contentEl.innerHTML = `
        <div style="padding: 24px; text-align: center; color: #c11f1f;">
          Failed to load step details: ${this.escapeHtml(err instanceof Error ? err.message : String(err))}
        </div>
      `;
      }
    }
    static async renderLogTab(container, runId, childCount, baseExt, requestId) {
      const logUrl = `/${baseExt}odata/api/v1/MessageProcessingLogRunSteps(RunId='${runId}',ChildCount=${childCount})/?$expand=RunStepProperties&$format=json`;
      const resp = await CpiApiClient.fetch(logUrl).catch(() => null);
      if (requestId !== void 0 && (this.loadRequestId !== requestId || this.activeTab !== "log")) return;
      const list = resp?.d?.RunStepProperties?.results || [];
      container.innerHTML = this.renderKeyValueTable(list);
    }
    static renderKeyValueTable(items) {
      if (!items || items.length === 0) {
        return `<div style="padding: 24px; text-align: center; color: #556b82;">No entries found.</div>`;
      }
      const sorted = [...items].sort((a, b) => a.Name.toLowerCase().localeCompare(b.Name.toLowerCase()));
      return `
      <table class="ih-modal-table">
        <thead>
          <tr>
            <th style="width: 35%;">Name</th>
            <th>Value</th>
          </tr>
        </thead>
        <tbody>
          ${sorted.map(
        (item) => `
            <tr>
              <td style="font-weight: 600; color: #0070f2;">${this.escapeHtml(item.Name)}</td>
              <td>${this.escapeHtml(String(item.Value ?? ""))}</td>
            </tr>
          `
      ).join("")}
        </tbody>
      </table>
    `;
    }
    static renderInfoTable(step, runId) {
      let startStr = "-";
      let stopStr = "-";
      let durationMs = "-";
      if (step.StepStart) {
        const match = step.StepStart.match(/\d+/);
        if (match) startStr = new Date(parseInt(match[0], 10)).toISOString();
      }
      if (step.StepStop) {
        const match = step.StepStop.match(/\d+/);
        if (match) stopStr = new Date(parseInt(match[0], 10)).toISOString();
      }
      if (step.StepStart && step.StepStop) {
        const s = parseInt(step.StepStart.match(/\d+/)?.[0] || "0", 10);
        const e = parseInt(step.StepStop.match(/\d+/)?.[0] || "0", 10);
        if (e >= s) durationMs = `${e - s} ms`;
      }
      const rows = [
        { name: "ModelStepId", value: step.ModelStepId || "-" },
        { name: "StepId", value: step.StepId || "-" },
        { name: "RunId", value: runId },
        { name: "ChildCount", value: step.ChildCount !== void 0 ? String(step.ChildCount) : "-" },
        { name: "BranchId", value: step.BranchId || "-" },
        { name: "Start Time", value: startStr },
        { name: "End Time", value: stopStr },
        { name: "Duration", value: durationMs },
        { name: "Error", value: step.Error ? typeof step.Error === "string" ? step.Error : "True" : "None" }
      ];
      return `
      <table class="ih-modal-table">
        <thead>
          <tr>
            <th style="width: 35%;">Property</th>
            <th>Value</th>
          </tr>
        </thead>
        <tbody>
          ${rows.map(
        (r) => `
            <tr>
              <td style="font-weight: 600; color: #0070f2;">${this.escapeHtml(r.name)}</td>
              <td>${this.escapeHtml(r.value)}</td>
            </tr>
          `
      ).join("")}
        </tbody>
      </table>
    `;
    }
    static escapeHtml(str) {
      return String(str ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
    }
  };

  // src/content/cpi/traceBadges.ts
  function safeQuerySelector(root, selector) {
    try {
      return root.querySelector(selector);
    } catch {
      return null;
    }
  }
  function findElementByDataId(root, candidateSelector, targetId) {
    if (!targetId) return null;
    const baseId = targetId.includes("#") ? targetId.split("#")[0] : null;
    if (!targetId.includes('"') && !targetId.includes("\\")) {
      const selectorParts = candidateSelector.split(",").map((s) => `${s.trim()}[data-element-id="${targetId}"]`);
      const direct = safeQuerySelector(root, selectorParts.join(", "));
      if (direct) return direct;
      if (baseId && !baseId.includes('"') && !baseId.includes("\\")) {
        const baseParts = candidateSelector.split(",").map((s) => `${s.trim()}[data-element-id="${baseId}"]`);
        const baseDirect = safeQuerySelector(root, baseParts.join(", "));
        if (baseDirect) return baseDirect;
      }
    }
    try {
      const candidates = root.querySelectorAll(candidateSelector);
      for (let i = 0; i < candidates.length; i++) {
        const el = candidates[i];
        const attr = el?.getAttribute("data-element-id");
        if (attr === targetId || baseId && attr === baseId) {
          return el;
        }
      }
    } catch {
    }
    return null;
  }
  var TraceBadgeManager = class _TraceBadgeManager {
    static onBadgeClick = null;
    static activeMessageGuid = null;
    static activeSteps = [];
    static activeRunId = "";
    static activeUrlExtension = "";
    static markedElements = [];
    static isScanning = false;
    static isStepError(step) {
      if (!step) return false;
      return step.Error === true || typeof step.Error === "string" && step.Error.toLowerCase() === "true" || Boolean(step.Error) && step.Error !== "false";
    }
    static init(onBadgeClick, autoScan = false) {
      this.onBadgeClick = onBadgeClick;
      if (autoScan) {
        this.scanAndInjectBadges();
      }
    }
    static getActiveMessageGuid() {
      return this.activeMessageGuid;
    }
    /**
     * Activates inline trace debugging for a specific message run.
     */
    static async showInlineTrace(messageGuid, _flowId = "", urlExtension = "") {
      if (!messageGuid) return false;
      this.hideInlineTrace();
      this.activeMessageGuid = messageGuid;
      logger.info(`[TraceBadgeManager] Activating inline trace for message [${messageGuid}]...`);
      try {
        const runId = await fetchMessageRunId(messageGuid, urlExtension);
        if (this.activeMessageGuid !== messageGuid) return false;
        if (!runId) {
          logger.warn(`[TraceBadgeManager] No RunId found for message [${messageGuid}]`);
          this.activeMessageGuid = null;
          return false;
        }
        const steps = await fetchRunSteps(runId, urlExtension);
        if (this.activeMessageGuid !== messageGuid) return false;
        if (steps.length === 0) {
          logger.warn(`[TraceBadgeManager] No executed run steps found for run [${runId}]`);
          this.activeMessageGuid = null;
          return false;
        }
        logger.info(`[TraceBadgeManager] Found ${steps.length} executed run steps. Highlighting BPMN diagram...`);
        _TraceBadgeManager.activeSteps = steps;
        _TraceBadgeManager.activeRunId = runId;
        _TraceBadgeManager.activeUrlExtension = urlExtension;
        this.markExecutedSteps(steps, runId);
        return true;
      } catch (err) {
        logger.error(`[TraceBadgeManager] Error activating inline trace for [${messageGuid}]:`, err);
        this.activeMessageGuid = null;
        return false;
      }
    }
    /**
     * Deactivates inline trace and clears all diagram markings.
     */
    static hideInlineTrace() {
      this.activeMessageGuid = null;
      _TraceBadgeManager.activeSteps = [];
      _TraceBadgeManager.activeRunId = "";
      _TraceBadgeManager.activeUrlExtension = "";
      TraceModal.hide();
      this.markedElements.forEach((el) => {
        el.classList.remove(
          "ih-trace-active-step",
          "ih-trace-flow-active",
          "ih-trace-flow-error",
          "cpiHelper_inlineInfo",
          "cpiHelper_inlineInfo_error",
          "ih-step-error"
        );
        el.removeAttribute("data-ih-step-active");
        el.removeAttribute("ch_inline_active");
        el.removeAttribute("data-ih-badge-injected");
      });
      this.markedElements = [];
      document.querySelectorAll(".ih-trace-badge, .ih-iteration-scrubber").forEach((el) => {
        el.parentNode?.removeChild(el);
      });
      document.querySelectorAll("[data-ih-badge-injected]").forEach((edge) => {
        edge.removeAttribute("data-ih-badge-injected");
      });
      document.querySelectorAll(
        ".ih-trace-flow-active, .ih-trace-flow-error, .ih-trace-active-step, .ih-step-error"
      ).forEach((el) => {
        el.classList.remove(
          "ih-trace-flow-active",
          "ih-trace-flow-error",
          "ih-trace-active-step",
          "ih-step-error"
        );
      });
      logger.info("[TraceBadgeManager] Inline trace deactivated. Diagram cleared.");
    }
    /**
     * Marks executed steps on the BPMN diagram.
     * Native SAP UI5 BPMN step shapes remain unblocked and natively interactable (no onclick interception).
     * Trace inspection is performed via clickable envelope badges positioned on sequence flow lines.
     */
    static markExecutedSteps(steps, runId) {
      const stepGroups = /* @__PURE__ */ new Map();
      steps.forEach((step) => {
        const key = step.ModelStepId || step.StepId;
        if (!key) return;
        if (!stepGroups.has(key)) {
          stepGroups.set(key, []);
        }
        stepGroups.get(key).push(step);
      });
      stepGroups.forEach((groupSteps, stepKey) => {
        const firstStep = groupSteps[0];
        if (!firstStep) return;
        const candidateIds = [firstStep.ModelStepId, firstStep.StepId, stepKey].filter(
          (id) => Boolean(id)
        );
        if (candidateIds.length === 0) return;
        const durationMs = this.calculateStepDuration(firstStep);
        const isError = this.isStepError(firstStep);
        let edgeEl = null;
        let matchedId = "";
        for (const id of candidateIds) {
          edgeEl = this.resolveEdgeElement(id);
          if (edgeEl) {
            matchedId = id;
            break;
          }
        }
        if (edgeEl) {
          const visualPath = this.getVisualPathFromEdge(edgeEl);
          if (visualPath) {
            const containerGroup = edgeEl.tagName.toLowerCase() === "path" ? void 0 : edgeEl;
            this.injectBadgeOnFlow(visualPath, containerGroup, {
              durationMs,
              runId,
              childCount: firstStep.ChildCount,
              isError,
              stepId: matchedId,
              iterations: groupSteps
            });
          }
          return;
        }
        let shapeEl = null;
        for (const id of candidateIds) {
          shapeEl = this.resolveShapeElement(id);
          if (shapeEl) {
            matchedId = id;
            break;
          }
        }
        if (shapeEl) {
          const target = this.getShapeVisualTarget(shapeEl);
          target.classList.add("ih-trace-active-step");
          target.setAttribute("data-ih-step-active", "true");
          if (isError) {
            target.classList.add("ih-step-error");
          }
          this.markedElements.push(target);
          const connectingFlow = this.findConnectingFlowForShape(shapeEl);
          if (connectingFlow) {
            this.injectBadgeOnFlow(connectingFlow.path, connectingFlow.container, {
              durationMs,
              runId,
              childCount: firstStep.ChildCount,
              isError,
              stepId: matchedId,
              iterations: groupSteps
            });
          }
        }
      });
    }
    static resolveEdgeElement(stepId) {
      const candidates = [
        `BPMNEdge_${stepId}`,
        stepId
      ];
      if (stepId.includes("#")) {
        candidates.push(`BPMNEdge_${stepId.split("#")[0]}`);
        candidates.push(stepId.split("#")[0]);
      }
      for (const id of candidates) {
        const el = document.getElementById(id);
        if (el && (el.tagName.toLowerCase() === "path" || el.classList.contains("djs-connection") || el.id.startsWith("BPMNEdge_"))) {
          return el;
        }
      }
      const byDataId = findElementByDataId(
        document,
        'svg g.djs-connection, svg g[id^="BPMNEdge_"], svg path.sequenceFlow, svg path',
        stepId
      );
      if (byDataId) return byDataId;
      return null;
    }
    static resolveShapeElement(stepId) {
      const candidates = [
        `BPMNShape_${stepId}`,
        stepId
      ];
      if (stepId.includes("#")) {
        candidates.push(`BPMNShape_${stepId.split("#")[0]}`);
        candidates.push(stepId.split("#")[0]);
      }
      for (const id of candidates) {
        const el = document.getElementById(id);
        if (el) return el;
      }
      const byDataId = findElementByDataId(
        document,
        "g.djs-shape, g.djs-element, [data-element-id]",
        stepId
      );
      if (byDataId) return byDataId;
      return null;
    }
    static getShapeVisualTarget(shapeEl) {
      return shapeEl.querySelector("g > rect") || shapeEl.querySelector("g > circle") || shapeEl.querySelector("g > path:not(.djs-outline)") || shapeEl.querySelector("rect, circle, path") || shapeEl;
    }
    static getVisualPathFromEdge(edgeEl) {
      if (edgeEl.tagName.toLowerCase() === "path") {
        return edgeEl;
      }
      return edgeEl.querySelector(
        "g.djs-visual > path:not(.djs-outline), path.djs-visual:not(.djs-outline), path:not(.djs-outline):not(.ih-envelope-icon)"
      );
    }
    /**
     * Finds sequence flow path connected to the given shape by geometric proximity.
     */
    static findConnectingFlowForShape(shapeEl) {
      let x = 0;
      let y = 0;
      let w = 0;
      let h = 0;
      const rect = shapeEl.querySelector("rect") || (shapeEl.tagName.toLowerCase() === "rect" ? shapeEl : null);
      if (rect) {
        x = parseFloat(rect.getAttribute("x") || "0");
        y = parseFloat(rect.getAttribute("y") || "0");
        w = parseFloat(rect.getAttribute("width") || "0");
        h = parseFloat(rect.getAttribute("height") || "0");
      } else {
        const circle = shapeEl.querySelector("circle") || (shapeEl.tagName.toLowerCase() === "circle" ? shapeEl : null);
        if (circle) {
          const cx = parseFloat(circle.getAttribute("cx") || "0");
          const cy = parseFloat(circle.getAttribute("cy") || "0");
          const r = parseFloat(circle.getAttribute("r") || "0");
          x = cx - r;
          y = cy - r;
          w = r * 2;
          h = r * 2;
        } else {
          const polygon = shapeEl.querySelector("polygon") || (shapeEl.tagName.toLowerCase() === "polygon" ? shapeEl : null);
          if (polygon) {
            const ptsAttr = polygon.getAttribute("points") || "";
            const pts = ptsAttr.trim().split(/[\s,]+/).map(Number).filter((n) => !Number.isNaN(n));
            if (pts.length >= 4) {
              let minX = Infinity;
              let maxX = -Infinity;
              let minY = Infinity;
              let maxY = -Infinity;
              for (let i = 0; i < pts.length; i += 2) {
                const px = pts[i];
                const py = pts[i + 1];
                if (px < minX) minX = px;
                if (px > maxX) maxX = px;
                if (py < minY) minY = py;
                if (py > maxY) maxY = py;
              }
              if (Number.isFinite(minX) && maxX > minX) {
                x = minX;
                y = minY;
                w = maxX - minX;
                h = maxY - minY;
              }
            }
          }
        }
      }
      const shapeContainer = shapeEl.closest('g.djs-shape, g.djs-element, [data-element-id], g[id^="BPMNShape_"]') || shapeEl;
      const transformCandidates = [
        shapeEl.getAttribute("transform"),
        shapeContainer !== shapeEl ? shapeContainer.getAttribute("transform") : null,
        shapeEl.parentElement && shapeEl.parentElement.tagName.toLowerCase() !== "svg" ? shapeEl.parentElement.getAttribute("transform") : null
      ];
      for (const tf of transformCandidates) {
        if (!tf) continue;
        let matched = false;
        const translateRegex = /translate\(\s*([-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?)(?:[,\s]+([-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?))?\s*\)/gi;
        let tm;
        while ((tm = translateRegex.exec(tf)) !== null) {
          if (tm[1]) {
            x += parseFloat(tm[1]) || 0;
            matched = true;
          }
          if (tm[2]) {
            y += parseFloat(tm[2]) || 0;
          }
        }
        const matrixRegex = /matrix\(\s*[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?[\s,]+[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?[\s,]+[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?[\s,]+[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?[\s,]+([-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?)[\s,]+([-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?)\s*\)/gi;
        let mm;
        while ((mm = matrixRegex.exec(tf)) !== null) {
          if (mm[1]) {
            x += parseFloat(mm[1]) || 0;
            matched = true;
          }
          if (mm[2]) {
            y += parseFloat(mm[2]) || 0;
          }
        }
        if (matched) break;
      }
      if (w === 0 && h === 0) {
        try {
          const bbox = shapeEl.getBBox?.();
          if (bbox && (bbox.width > 0 || bbox.height > 0)) {
            x = bbox.x;
            y = bbox.y;
            w = bbox.width;
            h = bbox.height;
          }
        } catch {
        }
      }
      if (w === 0 && h === 0) {
        w = 100;
        h = 80;
      }
      const margin = 35;
      const allFlows = Array.from(
        document.querySelectorAll(
          'g.djs-connection g.djs-visual > path:not(.djs-outline):not(.djs-hit):not(.ih-envelope-icon), g.djs-connection path.djs-visual:not(.djs-outline):not(.djs-hit):not(.ih-envelope-icon), g.djs-connection path:not(.djs-outline):not(.djs-hit):not(.ih-envelope-icon), g[id^="BPMNEdge_"] path:not(.djs-outline):not(.djs-hit):not(.ih-envelope-icon), path[id^="BPMNEdge_"]:not(.djs-outline):not(.djs-hit):not(.ih-envelope-icon), path.djs-connection:not(.djs-outline):not(.djs-hit):not(.ih-envelope-icon), path.sequenceFlow:not(.djs-outline):not(.djs-hit):not(.ih-envelope-icon), path[data-element-type="sequenceFlow"]:not(.djs-outline):not(.djs-hit):not(.ih-envelope-icon)'
        )
      );
      const candidateFlows = [];
      for (const path of allFlows) {
        if (path.closest("defs") || path.closest("symbol") || path.closest("marker") || path.closest("clipPath") || path.closest("pattern") || path.closest("mask") || path.closest(".ih-trace-badge") || path.closest(".djs-outline") || path.closest(".djs-hit") || path.classList.contains("djs-outline") || path.classList.contains("djs-hit") || this.isElementHidden(path)) {
          continue;
        }
        const d = path.getAttribute("d");
        if (!d) continue;
        if (path.getAttribute("data-ih-badge-injected") === "true") {
          continue;
        }
        const container = path.closest('g.djs-connection, g[id^="BPMNEdge_"]') || path.parentElement;
        if (container && this.isDedicatedEdgeContainer(container)) {
          if (container.querySelector(".ih-trace-badge") || container.getAttribute("data-ih-badge-injected") === "true") {
            continue;
          }
        }
        const points = parseSvgPathPoints(d);
        if (points.length < 2) continue;
        const startPt = points[0];
        const endPt = points[points.length - 1];
        const isStartNear = startPt.x >= x - margin && startPt.x <= x + w + margin && startPt.y >= y - margin && startPt.y <= y + h + margin;
        const isEndNear = endPt.x >= x - margin && endPt.x <= x + w + margin && endPt.y >= y - margin && endPt.y <= y + h + margin;
        if (isStartNear || isEndNear) {
          const startDist = Math.hypot(
            Math.max(0, x - startPt.x, startPt.x - (x + w)),
            Math.max(0, y - startPt.y, startPt.y - (y + h))
          );
          const endDist = Math.hypot(
            Math.max(0, x - endPt.x, endPt.x - (x + w)),
            Math.max(0, y - endPt.y, endPt.y - (y + h))
          );
          candidateFlows.push({
            path,
            container: container ?? void 0,
            isStartNear,
            isEndNear,
            startDist,
            endDist
          });
        }
      }
      const outgoing = candidateFlows.filter((c) => c.isStartNear).sort((a, b) => a.startDist - b.startDist)[0];
      if (outgoing) {
        return { path: outgoing.path, container: outgoing.container };
      }
      const incoming = candidateFlows.filter((c) => c.isEndNear).sort((a, b) => a.endDist - b.endDist)[0];
      if (incoming) {
        return { path: incoming.path, container: incoming.container };
      }
      return null;
    }
    static calculateStepDuration(step) {
      try {
        if (!step.StepStart || !step.StepStop) return 15;
        const parseTs = (raw) => {
          const m = raw.match(/\/Date\((\d+)\)\//);
          if (m && m[1]) return parseInt(m[1], 10);
          const parsed = Date.parse(raw);
          if (Number.isFinite(parsed)) return parsed;
          const numOnly = raw.match(/\d+/);
          return numOnly ? parseInt(numOnly[0], 10) : NaN;
        };
        const start = parseTs(step.StepStart);
        const stop = parseTs(step.StepStop);
        if (Number.isFinite(start) && Number.isFinite(stop)) {
          const diff = stop - start;
          return Number.isFinite(diff) && diff >= 0 ? diff : 15;
        }
      } catch {
      }
      return 15;
    }
    static isDedicatedEdgeContainer(el) {
      if (!el || el.tagName.toLowerCase() === "svg") return false;
      return el.classList.contains("djs-connection") || el.id.startsWith("BPMNEdge_") || el.getAttribute("data-element-type") === "sequenceFlow";
    }
    static isElementHidden(el) {
      if (el.isConnected !== void 0 && !el.isConnected) {
        return true;
      }
      let curr = el;
      while (curr && curr !== document.body && curr !== document.documentElement) {
        const tag = curr.tagName ? curr.tagName.toLowerCase() : "";
        if (tag === "defs" || tag === "symbol" || tag === "template" || tag === "marker" || tag === "clippath" || tag === "pattern" || tag === "mask") {
          return true;
        }
        if (curr.getAttribute("display") === "none" || curr.getAttribute("visibility") === "hidden" || curr.getAttribute("visibility") === "collapse" || curr.getAttribute("opacity") === "0" || curr.hasAttribute("hidden")) {
          return true;
        }
        const styleAttr = curr.getAttribute("style") || "";
        if (/display\s*:\s*none/i.test(styleAttr) || /visibility\s*:\s*(hidden|collapse)/i.test(styleAttr) || /opacity\s*:\s*0(?:\.0+)?(?!\d)/i.test(styleAttr)) {
          return true;
        }
        if (curr.style) {
          const s = curr.style;
          if (s.display === "none" || s.visibility === "hidden" || s.visibility === "collapse" || s.opacity === "0") {
            return true;
          }
        }
        curr = curr.parentElement || curr.parentNode;
      }
      return false;
    }
    static computePlacement(path) {
      if (path.closest("defs") || path.closest("symbol") || path.closest("marker") || path.closest("clipPath") || path.closest("pattern") || path.closest("mask") || path.closest(".ih-trace-badge") || path.closest(".djs-outline") || path.closest(".djs-hit") || path.classList.contains("djs-outline") || path.classList.contains("djs-hit") || path.classList.contains("ih-envelope-icon") || this.isElementHidden(path)) {
        return null;
      }
      try {
        if (typeof path.getTotalLength === "function") {
          const totalLen = path.getTotalLength();
          if (totalLen && totalLen >= 20 && Number.isFinite(totalLen)) {
            const midPoint = path.getPointAtLength(totalLen / 2);
            if (midPoint && (Math.abs(midPoint.x) >= 5 || Math.abs(midPoint.y) >= 5)) {
              const delta = Math.min(2, totalLen / 4);
              const p1 = path.getPointAtLength(Math.max(0, totalLen / 2 - delta));
              const p2 = path.getPointAtLength(Math.min(totalLen, totalLen / 2 + delta));
              const dx = p2.x - p1.x;
              const dy = p2.y - p1.y;
              const segLen = Math.hypot(dx, dy) || 1;
              const normal = { x: -dy / segLen, y: dx / segLen };
              return {
                point: { x: midPoint.x, y: midPoint.y },
                normal
              };
            }
          }
        }
      } catch {
      }
      const d = path.getAttribute("d");
      if (!d || !d.trim()) return null;
      const placement = calculateBadgePlacement(d, 30);
      if (!placement) return null;
      if (Math.abs(placement.point.x) < 5 && Math.abs(placement.point.y) < 5) {
        return null;
      }
      return {
        point: placement.point,
        normal: placement.normal
      };
    }
    /**
     * Scans SVG sequence flows and injects envelope trace badges.
     * Guarantees strict deduplication: exactly 1 badge per sequence flow.
     */
    static scanAndInjectBadges() {
      if (this.isScanning) return;
      this.isScanning = true;
      try {
        const edgeContainers = document.querySelectorAll(
          'svg g.djs-connection, svg g[id^="BPMNEdge_"]'
        );
        edgeContainers.forEach((edge) => {
          if (this.isElementHidden(edge) || edge.querySelector(".ih-trace-badge") || edge.getAttribute("data-ih-badge-injected") === "true") {
            return;
          }
          const visualPath = edge.querySelector(
            "g.djs-visual > path:not(.djs-outline):not(.ih-envelope-icon), path.djs-visual:not(.djs-outline):not(.ih-envelope-icon), path:not(.djs-outline):not(.ih-envelope-icon)"
          );
          if (visualPath) {
            this.injectBadgeOnFlow(visualPath, edge);
          }
        });
        const standaloneFlows = document.querySelectorAll(
          'svg path.sequenceFlow:not(.djs-outline):not(.ih-envelope-icon), svg path[data-element-type="sequenceFlow"]:not(.djs-outline):not(.ih-envelope-icon), svg path[id^="BPMNEdge_"]:not(.djs-outline):not(.ih-envelope-icon), svg path.djs-connection:not(.djs-outline):not(.ih-envelope-icon)'
        );
        standaloneFlows.forEach((path) => {
          if (path.closest(".ih-trace-badge") || path.closest("defs") || path.closest("symbol") || this.isElementHidden(path)) {
            return;
          }
          if (path.getAttribute("data-ih-badge-injected") === "true") return;
          const parent = path.closest('g.djs-connection, g[id^="BPMNEdge_"]') || path.parentElement;
          if (parent && this.isDedicatedEdgeContainer(parent)) {
            if (parent.querySelector(".ih-trace-badge") || parent.getAttribute("data-ih-badge-injected") === "true") {
              return;
            }
          }
          this.injectBadgeOnFlow(path, parent && this.isDedicatedEdgeContainer(parent) ? parent : void 0);
        });
      } finally {
        this.isScanning = false;
      }
    }
    /**
     * Injects exactly one envelope badge directly onto a sequence flow SVG line.
     */
    static injectBadgeOnFlow(path, container, stepOptions) {
      if (path.closest(".ih-trace-badge") || path.closest("defs") || path.closest("symbol") || path.closest("marker") || path.closest("clipPath") || path.closest("pattern") || path.closest("mask") || path.closest(".djs-outline") || path.classList.contains("djs-outline") || path.classList.contains("ih-envelope-icon") || this.isElementHidden(path) || container && this.isElementHidden(container)) {
        return;
      }
      const edgeGroup = (container && container.tagName.toLowerCase() !== "path" ? container : null) || path.closest('g.djs-connection, g[id^="BPMNEdge_"]') || (path.parentElement && path.parentElement.tagName.toLowerCase() !== "path" ? path.parentElement : path.ownerSVGElement);
      if (!edgeGroup) return;
      if (path.getAttribute("data-ih-badge-injected") === "true") return;
      if (this.isDedicatedEdgeContainer(edgeGroup)) {
        if (edgeGroup.querySelector(".ih-trace-badge")) return;
        if (edgeGroup.getAttribute("data-ih-badge-injected") === "true") return;
      }
      const placement = this.computePlacement(path);
      if (!placement) return;
      const { point } = placement;
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y) || Math.abs(point.x) < 5 && Math.abs(point.y) < 5) {
        return;
      }
      const badgeX = Math.round(point.x * 10) / 10;
      const badgeY = Math.round(point.y * 10) / 10;
      const rawId = edgeGroup && this.isDedicatedEdgeContainer(edgeGroup) && edgeGroup.getAttribute("data-element-id") || (edgeGroup && this.isDedicatedEdgeContainer(edgeGroup) && edgeGroup.id && !edgeGroup.id.startsWith("ih-") ? edgeGroup.id : null) || path.getAttribute("data-element-id") || (path.id && !path.id.startsWith("ih-") ? path.id : null) || stepOptions?.stepId || `flow_${Math.abs(Math.round(badgeX))}_${Math.abs(Math.round(badgeY))}`;
      const cleanId = rawId.replace(/^BPMNEdge_/, "");
      const badgeId = `ih-badge-${cleanId}`;
      if (document.getElementById(badgeId)) {
        return;
      }
      const existingBadges = document.querySelectorAll(".ih-trace-badge");
      for (let i = 0; i < existingBadges.length; i++) {
        const b = existingBadges[i];
        if (b?.getAttribute("data-badge-for") === cleanId || stepOptions?.stepId && b?.getAttribute("data-step-id") === stepOptions.stepId) {
          return;
        }
      }
      let iterations = stepOptions?.iterations;
      if (!iterations && stepOptions?.childCount === void 0 && (stepOptions?.stepId || cleanId)) {
        const targetId = stepOptions?.stepId || cleanId;
        const matched = _TraceBadgeManager.activeSteps.filter(
          (s) => s.ModelStepId === targetId || s.StepId === targetId
        );
        if (matched.length > 1) {
          iterations = matched;
        }
      }
      const isMultiIteration = Boolean(iterations && iterations.length > 1);
      const totalIterations = iterations ? iterations.length : 1;
      let activeIterationIndex = 0;
      const isError = iterations ? this.isStepError(iterations[0]) : Boolean(stepOptions?.isError);
      const badgeGroup = document.createElementNS("http://www.w3.org/2000/svg", "g");
      badgeGroup.id = badgeId;
      badgeGroup.setAttribute("class", `ih-trace-badge ${isError ? "ih-trace-badge-error" : "ih-trace-badge-success"}`);
      badgeGroup.setAttribute("data-edge-id", cleanId);
      badgeGroup.setAttribute("data-badge-for", cleanId);
      if (stepOptions?.stepId) {
        badgeGroup.setAttribute("data-step-id", stepOptions.stepId);
      }
      badgeGroup.setAttribute("transform", `translate(${badgeX}, ${badgeY})`);
      badgeGroup.setAttribute("style", "cursor: pointer; pointer-events: auto;");
      const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
      rect.setAttribute("x", "-14");
      rect.setAttribute("y", "-9");
      rect.setAttribute("width", "28");
      rect.setAttribute("height", "18");
      rect.setAttribute("rx", "5");
      rect.setAttribute("class", `ih-trace-badge-bg ${isError ? "ih-trace-badge-bg-error" : "ih-trace-badge-bg-success"}`);
      rect.setAttribute("fill", isError ? "#d32f2f" : "#107e3e");
      const icon = document.createElementNS("http://www.w3.org/2000/svg", "path");
      icon.setAttribute("class", "ih-envelope-icon");
      icon.setAttribute("d", "M-7,-5 L7,-5 L7,5 L-7,5 Z M-6,-3.5 L0,1 L6,-3.5 M-6,4 L-1.5,0 M6,4 L1.5,0");
      icon.setAttribute("fill", "none");
      icon.setAttribute("stroke", "#ffffff");
      icon.setAttribute("stroke-width", "1.2");
      badgeGroup.appendChild(rect);
      badgeGroup.appendChild(icon);
      if (isMultiIteration && iterations) {
        const scrubber = document.createElementNS("http://www.w3.org/2000/svg", "g");
        scrubber.setAttribute("class", "ih-iteration-scrubber");
        scrubber.setAttribute("transform", "translate(18, -9)");
        scrubber.setAttribute("style", "cursor: default; pointer-events: auto;");
        const pillBg = document.createElementNS("http://www.w3.org/2000/svg", "rect");
        pillBg.setAttribute("class", "ih-scrubber-pill-bg");
        pillBg.setAttribute("x", "0");
        pillBg.setAttribute("y", "0");
        pillBg.setAttribute("width", "88");
        pillBg.setAttribute("height", "18");
        pillBg.setAttribute("rx", "9");
        pillBg.setAttribute("fill", "#1e293b");
        pillBg.setAttribute("stroke", "#334155");
        pillBg.setAttribute("stroke-width", "1");
        scrubber.appendChild(pillBg);
        const prevGroup = document.createElementNS("http://www.w3.org/2000/svg", "g");
        prevGroup.setAttribute("class", "ih-scrubber-prev");
        prevGroup.setAttribute("role", "button");
        prevGroup.setAttribute("aria-label", "Previous Iteration");
        prevGroup.setAttribute("style", "cursor: default; opacity: 0.4;");
        const prevHit = document.createElementNS("http://www.w3.org/2000/svg", "rect");
        prevHit.setAttribute("x", "0");
        prevHit.setAttribute("y", "0");
        prevHit.setAttribute("width", "18");
        prevHit.setAttribute("height", "18");
        prevHit.setAttribute("fill", "transparent");
        const prevPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
        prevPath.setAttribute("d", "M 11 5 L 6 9 L 11 13");
        prevPath.setAttribute("stroke", "#94a3b8");
        prevPath.setAttribute("stroke-width", "1.5");
        prevPath.setAttribute("fill", "none");
        prevPath.setAttribute("stroke-linecap", "round");
        prevPath.setAttribute("stroke-linejoin", "round");
        prevGroup.appendChild(prevHit);
        prevGroup.appendChild(prevPath);
        scrubber.appendChild(prevGroup);
        const text = document.createElementNS("http://www.w3.org/2000/svg", "text");
        text.setAttribute("class", "ih-scrubber-text");
        text.setAttribute("x", "44");
        text.setAttribute("y", "12.5");
        text.setAttribute("fill", "#f8fafc");
        text.setAttribute("font-size", "9");
        text.setAttribute("font-family", "-apple-system, BlinkMacSystemFont, sans-serif");
        text.setAttribute("font-weight", "600");
        text.setAttribute("text-anchor", "middle");
        text.setAttribute("style", "user-select: none; pointer-events: none;");
        text.textContent = `Trace 1/${totalIterations}`;
        scrubber.appendChild(text);
        const nextGroup = document.createElementNS("http://www.w3.org/2000/svg", "g");
        nextGroup.setAttribute("class", "ih-scrubber-next");
        nextGroup.setAttribute("role", "button");
        nextGroup.setAttribute("aria-label", "Next Iteration");
        nextGroup.setAttribute(
          "style",
          totalIterations > 1 ? "cursor: pointer; opacity: 1;" : "cursor: default; opacity: 0.4;"
        );
        const nextHit = document.createElementNS("http://www.w3.org/2000/svg", "rect");
        nextHit.setAttribute("x", "70");
        nextHit.setAttribute("y", "0");
        nextHit.setAttribute("width", "18");
        nextHit.setAttribute("height", "18");
        nextHit.setAttribute("fill", "transparent");
        const nextPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
        nextPath.setAttribute("d", "M 77 5 L 82 9 L 77 13");
        nextPath.setAttribute("stroke", "#94a3b8");
        nextPath.setAttribute("stroke-width", "1.5");
        nextPath.setAttribute("fill", "none");
        nextPath.setAttribute("stroke-linecap", "round");
        nextPath.setAttribute("stroke-linejoin", "round");
        nextGroup.appendChild(nextHit);
        nextGroup.appendChild(nextPath);
        scrubber.appendChild(nextGroup);
        const updateIteration = (newIndex) => {
          if (newIndex < 0) newIndex = 0;
          if (newIndex >= totalIterations) newIndex = totalIterations - 1;
          activeIterationIndex = newIndex;
          text.textContent = `Trace ${activeIterationIndex + 1}/${totalIterations}`;
          if (activeIterationIndex === 0) {
            prevGroup.setAttribute("style", "cursor: default; opacity: 0.4;");
          } else {
            prevGroup.setAttribute("style", "cursor: pointer; opacity: 1;");
          }
          if (activeIterationIndex === totalIterations - 1) {
            nextGroup.setAttribute("style", "cursor: default; opacity: 0.4;");
          } else {
            nextGroup.setAttribute("style", "cursor: pointer; opacity: 1;");
          }
          const currentStep = iterations[activeIterationIndex];
          const stepHasError = this.isStepError(currentStep);
          badgeGroup.setAttribute(
            "class",
            `ih-trace-badge ${stepHasError ? "ih-trace-badge-error" : "ih-trace-badge-success"}`
          );
          rect.setAttribute(
            "class",
            `ih-trace-badge-bg ${stepHasError ? "ih-trace-badge-bg-error" : "ih-trace-badge-bg-success"}`
          );
          rect.setAttribute("fill", stepHasError ? "#d32f2f" : "#107e3e");
          if (stepHasError) {
            path.classList.add("ih-trace-flow-error");
          } else {
            path.classList.remove("ih-trace-flow-error");
          }
        };
        prevGroup.addEventListener("click", (e) => {
          e.stopPropagation();
          e.preventDefault();
          if (activeIterationIndex > 0) {
            updateIteration(activeIterationIndex - 1);
          }
        });
        nextGroup.addEventListener("click", (e) => {
          e.stopPropagation();
          e.preventDefault();
          if (activeIterationIndex < totalIterations - 1) {
            updateIteration(activeIterationIndex + 1);
          }
        });
        badgeGroup.appendChild(scrubber);
      }
      badgeGroup.addEventListener("click", (e) => {
        e.stopPropagation();
        e.preventDefault();
        logger.info(`[TraceBadgeManager] Clicked trace envelope badge [${cleanId}]`);
        const matchingStep = iterations && iterations[activeIterationIndex] || _TraceBadgeManager.activeSteps.find(
          (s) => stepOptions?.childCount !== void 0 ? s.ChildCount === stepOptions.childCount : stepOptions?.stepId && (s.ModelStepId === stepOptions.stepId || s.StepId === stepOptions.stepId) || cleanId && (s.ModelStepId === cleanId || s.StepId === cleanId)
        ) || {
          StepId: stepOptions?.stepId || cleanId,
          ModelStepId: stepOptions?.stepId || cleanId,
          ChildCount: stepOptions?.childCount ?? 1,
          RunId: stepOptions?.runId || _TraceBadgeManager.activeRunId,
          Error: isError
        };
        const currentStepIsError = this.isStepError(matchingStep);
        TraceModal.show({
          step: matchingStep,
          runId: stepOptions?.runId || _TraceBadgeManager.activeRunId,
          allSteps: iterations && iterations.length > 0 ? iterations : _TraceBadgeManager.activeSteps.length > 0 ? _TraceBadgeManager.activeSteps : [matchingStep],
          urlExtension: _TraceBadgeManager.activeUrlExtension
        });
        if (this.onBadgeClick) {
          this.onBadgeClick({
            sequenceFlowId: stepOptions?.stepId || cleanId,
            durationMs: stepOptions?.durationMs ?? 15,
            runId: stepOptions?.runId,
            childCount: matchingStep.ChildCount,
            isError: currentStepIsError
          });
        }
      });
      path.setAttribute("data-ih-badge-injected", "true");
      if (this.isDedicatedEdgeContainer(edgeGroup)) {
        edgeGroup.setAttribute("data-ih-badge-injected", "true");
      }
      path.classList.add("ih-trace-flow-active");
      if (isError) {
        path.classList.add("ih-trace-flow-error");
      }
      edgeGroup.appendChild(badgeGroup);
      this.markedElements.push(path);
    }
    static destroy() {
      this.hideInlineTrace();
      this.onBadgeClick = null;
    }
  };

  // src/content/cpi/unlock.ts
  var UnlockManager = class {
    /**
     * Checks if an artifact has an active edit lock.
     */
    static async checkLock(artifactId) {
      if (!artifactId) return { isLocked: false };
      try {
        const url = `/api/v1/Locks('${encodeURIComponent(artifactId)}')?$format=json`;
        const resp = await CpiApiClient.fetch(url);
        if (resp?.d?.ResourceId) {
          return {
            isLocked: true,
            lockedBy: resp.d.UserId,
            lockedAt: resp.d.LockTime,
            lockId: resp.d.ResourceId
          };
        }
      } catch {
      }
      return { isLocked: false };
    }
    /**
     * Unlocks an artifact by deleting its lock entity.
     */
    static async releaseLock(artifactId) {
      if (!artifactId) return false;
      try {
        const url = `/api/v1/Locks('${encodeURIComponent(artifactId)}')`;
        await CpiApiClient.fetch(url, {
          method: "DELETE",
          useCsrf: true
        });
        logger.info(`[UnlockManager] Successfully released lock for [${artifactId}]`);
        return true;
      } catch (err) {
        logger.error(`[UnlockManager] Failed to release lock for [${artifactId}]:`, err);
        return false;
      }
    }
  };

  // src/content/cpi/environmentStripe.ts
  var EnvironmentStripe = class {
    static stripeEl = null;
    static inject() {
      if (this.stripeEl || document.getElementById("ih-env-stripe")) {
        return;
      }
      const { tier, color } = detectEnvironmentTier(window.location.host);
      const stripe = document.createElement("div");
      stripe.id = "ih-env-stripe";
      stripe.setAttribute("data-env-tier", tier);
      stripe.title = `IntegrationHelper: Environment [${tier}] (${window.location.host})`;
      Object.assign(stripe.style, {
        position: "fixed",
        top: "0px",
        left: "0px",
        right: "0px",
        height: "3px",
        backgroundColor: color,
        zIndex: "10000",
        pointerEvents: "none",
        boxShadow: `0 1px 4px ${color}80`,
        transition: "background-color 0.3s ease"
      });
      document.body.appendChild(stripe);
      this.stripeEl = stripe;
      logger.info(`[EnvironmentStripe] Injected 3px stripe for environment [${tier}] (${color}).`);
    }
    static remove() {
      if (this.stripeEl?.parentNode) {
        this.stripeEl.parentNode.removeChild(this.stripeEl);
        this.stripeEl = null;
      }
    }
  };

  // src/content/cpi/keystoreMonitor.ts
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

  // src/content/ui/keystoreView.ts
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

  // src/common/navigation.ts
  function normalizeUrlExtension(ext) {
    if (!ext) return "";
    let cleaned = ext.trim().replace(/^\/+/, "");
    if (cleaned && !cleaned.endsWith("/")) {
      cleaned += "/";
    }
    return cleaned;
  }
  var NavigationManager = class {
    modalHandler = null;
    /**
     * Registers a modal navigation handler for in-modal display.
     */
    registerModalHandler(handler) {
      this.modalHandler = handler;
    }
    getModalHandler() {
      return this.modalHandler;
    }
    /**
     * Opens the target URL in a new browser tab.
     */
    openInNewTab(targetUrl) {
      if (!targetUrl) return null;
      if (typeof window !== "undefined" && window.open) {
        return window.open(targetUrl, "_blank", "noopener,noreferrer");
      }
      return null;
    }
    /**
     * Opens or triggers modal navigation. If a modal handler is registered,
     * invokes it. Otherwise dispatches a custom event 'ih-open-modal-navigation'
     * on the window as a clean decoupling hook for future modal implementations.
     */
    openInModal(targetUrl, target) {
      if (!targetUrl) return;
      if (this.modalHandler) {
        this.modalHandler(targetUrl, target);
        return;
      }
      if (typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent("ih-open-modal-navigation", {
            detail: { url: targetUrl, target }
          })
        );
      }
    }
    /**
     * Builds the Monitor Message Processing deep link for the specified artifact.
     * Pattern: /${urlExtension}shell/monitoring/Messages/${encodeURIComponent(JSON.stringify(filter))}
     */
    buildMonitorMessagesUrl(options) {
      const {
        artifactId,
        urlExtension = "",
        packageId = "ALL",
        status = "ALL",
        type = "ALL",
        time = "PASTHOUR",
        runtimeLocationId
      } = options;
      const ext = normalizeUrlExtension(urlExtension);
      const filterPayload = {
        status,
        packageId,
        artifactIds: [artifactId],
        type,
        time
      };
      if (runtimeLocationId) {
        filterPayload["edge"] = { runtimeLocationId };
      }
      const encoded = encodeURIComponent(JSON.stringify(filterPayload));
      return `/${ext}shell/monitoring/Messages/${encoded}`;
    }
    /**
     * Builds the Manage Integration Content deep link for the specified artifact.
     * Pattern: /${urlExtension}shell/monitoring/Artifacts/${encodeURIComponent(JSON.stringify({ artifact: artifactId }))}
     */
    buildManageContentUrl(options) {
      const { artifactId, urlExtension = "" } = options;
      const ext = normalizeUrlExtension(urlExtension);
      const encoded = encodeURIComponent(JSON.stringify({ artifact: artifactId }));
      return `/${ext}shell/monitoring/Artifacts/${encoded}`;
    }
    /**
     * Builds the Package Design deep link.
     * Pattern: /${urlExtension}shell/design/contentpackage/${encodeURIComponent(packageId)}?section=ARTIFACTS
     */
    buildPackageDesignUrl(options) {
      const { packageId, urlExtension = "", section = "ARTIFACTS" } = options;
      const ext = normalizeUrlExtension(urlExtension);
      const query = section ? `?section=${encodeURIComponent(section)}` : "";
      return `/${ext}shell/design/contentpackage/${encodeURIComponent(packageId)}${query}`;
    }
    /**
     * Creates a Monitor Messages NavigationTarget.
     */
    createMonitorMessagesTarget(options) {
      const url = this.buildMonitorMessagesUrl(options);
      return {
        type: "MONITOR_MESSAGES",
        title: `Monitor Message Processing (${options.artifactId})`,
        url,
        openInNewTab: (customUrl) => this.openInNewTab(customUrl || url),
        openInModal: (customUrl) => this.openInModal(customUrl || url, this.createMonitorMessagesTarget(options))
      };
    }
    /**
     * Creates a Manage Integration Content NavigationTarget.
     */
    createManageContentTarget(options) {
      const url = this.buildManageContentUrl(options);
      return {
        type: "MANAGE_CONTENT",
        title: `Manage Integration Content (${options.artifactId})`,
        url,
        openInNewTab: (customUrl) => this.openInNewTab(customUrl || url),
        openInModal: (customUrl) => this.openInModal(customUrl || url, this.createManageContentTarget(options))
      };
    }
    /**
     * Creates a Package Design NavigationTarget.
     */
    createPackageDesignTarget(options) {
      const url = this.buildPackageDesignUrl(options);
      return {
        type: "PACKAGE_DESIGN",
        title: `Package Design (${options.packageId})`,
        url,
        openInNewTab: (customUrl) => this.openInNewTab(customUrl || url),
        openInModal: (customUrl) => this.openInModal(customUrl || url, this.createPackageDesignTarget(options))
      };
    }
    /**
     * Creates a generic NavigationTarget.
     */
    createGenericTarget(title, url) {
      return {
        type: "GENERIC",
        title,
        url,
        openInNewTab: (customUrl) => this.openInNewTab(customUrl || url),
        openInModal: (customUrl) => this.openInModal(customUrl || url)
      };
    }
  };
  var navigationManager = new NavigationManager();

  // src/content/ui/drawer.ts
  var Drawer = class _Drawer {
    constructor(cssContent = "") {
      this.cssContent = cssContent;
      this.tenantContext = getTenantContext();
    }
    hostEl = null;
    shadowRoot = null;
    rootEl = null;
    isOpen = false;
    isPinned = false;
    activeTab = "messages";
    keydownHandler = null;
    tenantContext;
    messages = [];
    selectedStepInfo = null;
    activeInlineTraceGuid = null;
    jumpMenuEl = null;
    currentKeystoreView = null;
    urlChangeHandler = () => {
      this.refreshContext();
    };
    /**
     * Theme Auto-Detection:
     * If browser is dark OR SAP Integration Suite is dark -> 'dark'.
     * Otherwise -> 'light' (white).
     */
    static detectTheme() {
      if (typeof window === "undefined") return "light";
      const browserDark = !!(window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
      const sapThemeAttr = document.documentElement?.getAttribute("data-sap-ui-theme") || document.body?.getAttribute("data-sap-ui-theme") || "";
      const bodyClasses = document.body?.className || "";
      const htmlClasses = document.documentElement?.className || "";
      const sapDark = /dark|hcb|hcl/i.test(sapThemeAttr) || /sap_horizon_dark|sap_fiori_3_dark|dark/i.test(bodyClasses + " " + htmlClasses);
      return browserDark || sapDark ? "dark" : "light";
    }
    mount() {
      if (document.getElementById("ih-drawer-host")) {
        logger.debug("Drawer host already mounted.");
        return;
      }
      const host = document.createElement("div");
      host.id = "ih-drawer-host";
      host.style.position = "fixed";
      host.style.top = "0";
      host.style.right = "0";
      host.style.bottom = "0";
      host.style.left = "auto";
      host.style.width = "0";
      host.style.height = "100vh";
      host.style.zIndex = "2147483647";
      host.style.pointerEvents = "none";
      const initialTheme = _Drawer.detectTheme();
      host.setAttribute("data-theme", initialTheme);
      const shadow = host.attachShadow({ mode: "open" });
      this.hostEl = host;
      this.shadowRoot = shadow;
      const style = document.createElement("style");
      const flowNavStyles = `
      .ih-flow-actions-bar {
        display: flex;
        gap: 8px;
        padding: 8px 16px;
        background: var(--ih-bg-secondary);
        border-bottom: 1px solid var(--ih-border);
      }
      .ih-flow-actions-bar.ih-hidden {
        display: none !important;
      }
      .ih-flow-action-btn {
        flex: 1;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        padding: 6px 10px;
        font-size: 11px;
        font-weight: 500;
        color: var(--ih-text-primary);
        background: var(--ih-bg-primary);
        border: 1px solid var(--ih-border);
        border-radius: 6px;
        cursor: pointer;
        transition: all 0.15s ease;
        white-space: nowrap;
        text-overflow: ellipsis;
        overflow: hidden;
      }
      .ih-flow-action-btn:hover {
        background: var(--ih-bg-hover);
        border-color: var(--ih-accent);
        color: var(--ih-accent);
      }
      .ih-flow-action-btn svg {
        flex-shrink: 0;
      }
      .ih-jump-header {
        font-size: 10px;
        font-weight: 600;
        text-transform: uppercase;
        letter-spacing: 0.5px;
        color: var(--ih-text-muted);
        padding: 4px 10px 2px;
      }
      .ih-jump-divider {
        height: 1px;
        background: var(--ih-border-light);
        margin: 4px 6px;
      }
      .ih-jump-item-flow {
        font-weight: 500;
      }
    `;
      style.textContent = this.cssContent + "\n" + flowNavStyles;
      shadow.appendChild(style);
      const drawerRoot = document.createElement("div");
      drawerRoot.className = "ih-drawer-root ih-drawer-collapsed";
      drawerRoot.setAttribute("role", "complementary");
      drawerRoot.setAttribute("aria-label", "IntegrationHelper Panel");
      const rail = this.buildRail();
      drawerRoot.appendChild(rail);
      const body = this.buildBody();
      drawerRoot.appendChild(body);
      shadow.appendChild(drawerRoot);
      document.body.appendChild(host);
      this.rootEl = drawerRoot;
      document.body.classList.add("ih-drawer-collapsed");
      window.addEventListener("hashchange", this.urlChangeHandler);
      window.addEventListener("popstate", this.urlChangeHandler);
      if (typeof chrome !== "undefined" && chrome.storage?.local) {
        chrome.storage.local.get(["drawerOpen", "drawerPinned", "theme"], (result) => {
          if (result["theme"] && result["theme"] !== "auto") {
            host.setAttribute("data-theme", result["theme"]);
          }
          if (result["drawerPinned"] === true) {
            this.isPinned = true;
            this.open();
          } else if (result["drawerOpen"] === true) {
            this.open();
          }
        });
      }
      this.keydownHandler = (e) => {
        if (e.key === "Escape" && this.isOpen && !this.isPinned) {
          e.stopPropagation();
          this.close();
        }
      };
      window.addEventListener("keydown", this.keydownHandler, true);
      this.refreshMessages();
      this.checkKeystoreAlert();
      logger.info(`IntegrationHelper Drawer mounted in ShadowRoot (Theme: ${initialTheme}).`);
    }
    buildRail() {
      const rail = document.createElement("div");
      rail.className = "ih-drawer-rail";
      const logo = document.createElement("div");
      logo.className = "ih-rail-logo";
      logo.title = "IntegrationHelper: Toggle Panel";
      logo.innerHTML = `
      <svg viewBox="0 0 24 24">
        <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5"/>
      </svg>
    `;
      logo.addEventListener("click", () => this.toggle());
      rail.appendChild(logo);
      const railEnvDot = document.createElement("div");
      railEnvDot.className = `ih-rail-env-dot ih-rail-env-dot--${this.tenantContext.environmentTier}`;
      railEnvDot.id = "ih-rail-env-dot";
      railEnvDot.title = `Environment: ${this.tenantContext.environmentTier} (${this.tenantContext.host})`;
      rail.appendChild(railEnvDot);
      const divider1 = document.createElement("div");
      divider1.className = "ih-rail-divider";
      rail.appendChild(divider1);
      const traceBtn = document.createElement("button");
      traceBtn.className = "ih-rail-btn";
      traceBtn.id = "ih-tab-btn-trace";
      traceBtn.title = "Trace: Toggle Trace Mode on active iFlow";
      traceBtn.innerHTML = `
      <svg viewBox="0 0 24 24"><circle cx="5" cy="6" r="2"/><circle cx="19" cy="18" r="2"/><path d="M7 6h7a3 3 0 0 1 0 6H10a3 3 0 0 0 0 6h7"/></svg>
    `;
      if (TraceManager.getStatus()) {
        const dot = document.createElement("span");
        dot.className = "ih-rail-dot-active";
        traceBtn.appendChild(dot);
      }
      traceBtn.addEventListener("click", async () => {
        await this.toggleTraceLogLevel();
      });
      rail.appendChild(traceBtn);
      const msgBtn = document.createElement("button");
      msgBtn.className = `ih-rail-btn ${this.activeTab === "messages" ? "ih-rail-btn-active" : ""}`;
      msgBtn.id = "ih-tab-btn-messages";
      msgBtn.title = "Messages: View Execution Logs";
      msgBtn.innerHTML = `<svg viewBox="0 0 24 24"><path d="M4 5h16v11H8l-4 4z"/><path d="M8 9h8M8 12h5"/></svg>`;
      msgBtn.addEventListener("click", () => {
        this.switchTab("messages");
        if (!this.isOpen) this.open();
      });
      rail.appendChild(msgBtn);
      const infoBtn = document.createElement("button");
      infoBtn.className = `ih-rail-btn ${this.activeTab === "info" ? "ih-rail-btn-active" : ""}`;
      infoBtn.id = "ih-tab-btn-info";
      infoBtn.title = "Info: Artifact Details & Locks";
      infoBtn.innerHTML = `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 11v6"/><path d="M12 7.5v.01"/></svg>`;
      infoBtn.addEventListener("click", () => {
        this.switchTab("info");
        if (!this.isOpen) this.open();
      });
      rail.appendChild(infoBtn);
      const logsBtn = document.createElement("button");
      logsBtn.className = `ih-rail-btn ${this.activeTab === "logs" ? "ih-rail-btn-active" : ""}`;
      logsBtn.id = "ih-tab-btn-logs";
      logsBtn.title = "Logs: System & Trace Logs";
      logsBtn.innerHTML = `<svg viewBox="0 0 24 24"><path d="M6 3h9l3 3v15H6z"/><path d="M9 10h6M9 14h6M9 18h4"/></svg>`;
      logsBtn.addEventListener("click", () => {
        this.switchTab("logs");
        if (!this.isOpen) this.open();
      });
      rail.appendChild(logsBtn);
      const runtimeBtn = document.createElement("button");
      runtimeBtn.className = `ih-rail-btn ${this.activeTab === "runtime" ? "ih-rail-btn-active" : ""}`;
      runtimeBtn.id = "ih-tab-btn-runtime";
      runtimeBtn.title = "Runtime Locations";
      runtimeBtn.innerHTML = `
      <svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="6" rx="1.5"/><rect x="4" y="14" width="16" height="6" rx="1.5"/><path d="M8 7h.01M8 17h.01"/></svg>
      <span class="ih-rail-badge">1</span>
    `;
      runtimeBtn.addEventListener("click", () => {
        this.switchTab("runtime");
        if (!this.isOpen) this.open();
      });
      rail.appendChild(runtimeBtn);
      const keystoreBtn = document.createElement("button");
      keystoreBtn.className = `ih-rail-btn ${this.activeTab === "keystore" ? "ih-rail-btn-active" : ""}`;
      keystoreBtn.id = "ih-tab-btn-keystore";
      keystoreBtn.title = "Keystore: Certificates & Expiration";
      keystoreBtn.innerHTML = renderSvg(ICONS.key, 16);
      keystoreBtn.addEventListener("click", () => {
        this.switchTab("keystore");
        if (!this.isOpen) this.open();
      });
      rail.appendChild(keystoreBtn);
      const divider2 = document.createElement("div");
      divider2.className = "ih-rail-divider";
      rail.appendChild(divider2);
      const gotoLabel = document.createElement("div");
      gotoLabel.className = "ih-rail-section-label";
      gotoLabel.textContent = "Go to";
      rail.appendChild(gotoLabel);
      const searchBtn = document.createElement("button");
      searchBtn.className = `ih-rail-btn ${this.activeTab === "search" ? "ih-rail-btn-active" : ""}`;
      searchBtn.id = "ih-tab-btn-search";
      searchBtn.title = "Search Artifacts & Content";
      searchBtn.innerHTML = `<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/></svg>`;
      searchBtn.addEventListener("click", () => {
        this.switchTab("search");
        if (!this.isOpen) this.open();
      });
      rail.appendChild(searchBtn);
      const jumpBtn = document.createElement("button");
      jumpBtn.className = "ih-rail-btn";
      jumpBtn.id = "ih-tab-btn-jump";
      jumpBtn.title = "Jump to SAP Monitoring";
      jumpBtn.innerHTML = `<svg viewBox="0 0 24 24"><path d="M5 12h12"/><path d="M13 6l6 6-6 6"/><path d="M5 5v14"/></svg>`;
      jumpBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.toggleJumpMenu();
      });
      rail.appendChild(jumpBtn);
      const recentBtn = document.createElement("button");
      recentBtn.className = `ih-rail-btn ${this.activeTab === "recent" ? "ih-rail-btn-active" : ""}`;
      recentBtn.id = "ih-tab-btn-recent";
      recentBtn.title = "Recent Artifacts";
      recentBtn.innerHTML = `<svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v4h4"/><path d="M12 8v4l3 2"/></svg>`;
      recentBtn.addEventListener("click", () => {
        this.switchTab("recent");
        if (!this.isOpen) this.open();
      });
      rail.appendChild(recentBtn);
      const footer = document.createElement("div");
      footer.className = "ih-rail-footer";
      const settingsBtn = document.createElement("button");
      settingsBtn.className = `ih-rail-btn ${this.activeTab === "settings" ? "ih-rail-btn-active" : ""}`;
      settingsBtn.id = "ih-tab-btn-settings";
      settingsBtn.title = "Settings & Appearance";
      settingsBtn.innerHTML = `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/></svg>`;
      settingsBtn.addEventListener("click", () => {
        this.switchTab("settings");
        if (!this.isOpen) this.open();
      });
      footer.appendChild(settingsBtn);
      const themeBtn = document.createElement("button");
      themeBtn.className = "ih-rail-btn";
      themeBtn.id = "ih-tab-btn-theme";
      const currentTheme = this.hostEl?.getAttribute("data-theme") || "light";
      themeBtn.title = `Switch Theme (Current: ${currentTheme === "dark" ? "Dark" : "Light"})`;
      themeBtn.innerHTML = renderSvg(currentTheme === "dark" ? ICONS.sun : ICONS.moon, 16);
      themeBtn.addEventListener("click", () => {
        this.toggleTheme();
      });
      footer.appendChild(themeBtn);
      const collapseBtn = document.createElement("button");
      collapseBtn.className = "ih-rail-btn";
      collapseBtn.title = "Collapse Sidebar";
      collapseBtn.innerHTML = renderSvg(ICONS.collapse, 16);
      collapseBtn.addEventListener("click", () => this.toggle());
      footer.appendChild(collapseBtn);
      rail.appendChild(footer);
      return rail;
    }
    buildBody() {
      const body = document.createElement("div");
      body.className = "ih-drawer-body";
      const header = document.createElement("div");
      header.className = "ih-drawer-header";
      const titleGroup = document.createElement("div");
      titleGroup.className = "ih-drawer-title-group";
      const title = document.createElement("div");
      title.className = "ih-drawer-title";
      title.id = "ih-panel-title";
      title.textContent = "Recent Messages";
      const subtitle = document.createElement("div");
      subtitle.className = "ih-drawer-subtitle";
      subtitle.id = "ih-panel-subtitle";
      subtitle.textContent = this.tenantContext.activeArtifactId || this.tenantContext.tenantId;
      const envBadge = document.createElement("div");
      envBadge.className = `ih-env-badge ih-env-badge--${this.tenantContext.environmentTier}`;
      envBadge.id = "ih-env-header-badge";
      envBadge.title = `Environment: ${this.tenantContext.environmentTier} (${this.tenantContext.host})`;
      envBadge.innerHTML = `
      <span class="ih-env-dot"></span>
      <span class="ih-env-text">${this.tenantContext.environmentTier}</span>
    `;
      titleGroup.appendChild(title);
      titleGroup.appendChild(subtitle);
      titleGroup.appendChild(envBadge);
      header.appendChild(titleGroup);
      const actions = document.createElement("div");
      actions.className = "ih-drawer-actions";
      const pinBtn = document.createElement("button");
      pinBtn.className = `ih-icon-btn ${this.isPinned ? "ih-icon-btn-active" : ""}`;
      pinBtn.id = "ih-pin-btn";
      pinBtn.title = "Pin Drawer Open";
      pinBtn.innerHTML = renderSvg(this.isPinned ? ICONS.pinned : ICONS.pin, 15);
      pinBtn.addEventListener("click", () => this.togglePin());
      actions.appendChild(pinBtn);
      const closeBtn = document.createElement("button");
      closeBtn.className = "ih-icon-btn";
      closeBtn.title = "Collapse Drawer";
      closeBtn.innerHTML = renderSvg(ICONS.close, 15);
      closeBtn.addEventListener("click", () => this.close());
      actions.appendChild(closeBtn);
      header.appendChild(actions);
      body.appendChild(header);
      const flowBar = document.createElement("div");
      flowBar.className = "ih-flow-actions-bar";
      flowBar.id = "ih-flow-actions-bar";
      const monitorBtn = document.createElement("button");
      monitorBtn.className = "ih-flow-action-btn ih-btn-nav-monitor";
      monitorBtn.id = "ih-btn-nav-monitor-messages";
      monitorBtn.innerHTML = `${renderSvg(ICONS.messages, 13)} <span>Monitor Messages</span>`;
      monitorBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const artifactId = this.tenantContext.activeArtifactId;
        if (artifactId) {
          const url = navigationManager.buildMonitorMessagesUrl({
            artifactId,
            urlExtension: this.tenantContext.urlExtension,
            runtimeLocationId: this.tenantContext.runtimeLocationId
          });
          navigationManager.openInNewTab(url);
        }
      });
      const contentBtn = document.createElement("button");
      contentBtn.className = "ih-flow-action-btn ih-btn-nav-artifacts";
      contentBtn.id = "ih-btn-nav-manage-content";
      contentBtn.innerHTML = `${renderSvg(ICONS.layers, 13)} <span>Manage Content</span>`;
      contentBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const artifactId = this.tenantContext.activeArtifactId;
        if (artifactId) {
          const url = navigationManager.buildManageContentUrl({
            artifactId,
            urlExtension: this.tenantContext.urlExtension
          });
          navigationManager.openInNewTab(url);
        }
      });
      flowBar.appendChild(monitorBtn);
      flowBar.appendChild(contentBtn);
      if (!this.tenantContext.activeArtifactId) {
        flowBar.classList.add("ih-hidden");
      } else {
        monitorBtn.title = `Monitor Message Processing for ${this.tenantContext.activeArtifactId}`;
        contentBtn.title = `Manage Integration Content for ${this.tenantContext.activeArtifactId}`;
      }
      body.appendChild(flowBar);
      const content = document.createElement("div");
      content.className = "ih-drawer-content";
      content.id = "ih-drawer-content";
      body.appendChild(content);
      this.renderCurrentTab(content);
      return body;
    }
    switchTab(tabId) {
      this.activeTab = tabId;
      this.closeJumpMenu();
      const shadow = this.shadowRoot;
      if (shadow) {
        shadow.querySelectorAll(".ih-rail-btn").forEach((btn) => {
          btn.classList.remove("ih-rail-btn-active");
        });
        const activeBtn = shadow.getElementById(`ih-tab-btn-${tabId}`);
        if (activeBtn) activeBtn.classList.add("ih-rail-btn-active");
        const titleMap = {
          messages: "Recent Messages",
          trace: "Trace Wire Inspector",
          logs: "System Logs",
          info: "Artifact Info & Runtime",
          runtime: "Runtime Locations",
          search: "Artifact Search",
          recent: "Recent Artifacts",
          settings: "Settings & Themes",
          keystore: "Keystore & Certificates"
        };
        const titleEl = shadow.getElementById("ih-panel-title");
        if (titleEl) titleEl.textContent = titleMap[tabId];
        const contentEl = shadow.getElementById("ih-drawer-content");
        if (contentEl) {
          contentEl.innerHTML = "";
          this.renderCurrentTab(contentEl);
        }
      }
    }
    renderCurrentTab(container) {
      switch (this.activeTab) {
        case "messages":
          container.innerHTML = "";
          this.renderMessagesView(container);
          break;
        case "trace":
          this.renderTraceView(container);
          break;
        case "logs":
          this.renderLogsView(container);
          break;
        case "info":
          this.renderInfoView(container);
          break;
        case "runtime":
          this.renderRuntimeView(container);
          break;
        case "search":
          this.renderSearchView(container);
          break;
        case "recent":
          this.renderRecentView(container);
          break;
        case "settings":
          this.renderSettingsView(container);
          break;
        case "keystore":
          if (this.currentKeystoreView) {
            this.currentKeystoreView.destroy();
            this.currentKeystoreView = null;
          }
          this.currentKeystoreView = new KeystoreView();
          this.currentKeystoreView.mount(container);
          break;
      }
    }
    /**
     * Renders the Messages view matching CPI Helper Image 1.
     */
    renderMessagesView(container) {
      container.innerHTML = "";
      const headerBar = document.createElement("div");
      headerBar.className = "ih-messages-header";
      const now = /* @__PURE__ */ new Date();
      const updateTimeStr = now.toLocaleTimeString([], { hour12: false });
      const runtimeName = this.tenantContext.tenantId || "cloudintegration";
      headerBar.innerHTML = `
      <div class="ih-messages-meta">
        <span>Runtime: <strong>${runtimeName}</strong></span>
        <span>Update: ${updateTimeStr} <button class="ih-btn-secondary" id="ih-btn-refresh-msg" style="padding: 1px 6px; font-size: 11px;" title="Refresh Messages">${renderSvg(ICONS.refresh, 12)}</button></span>
      </div>
      <div class="ih-messages-status-row">
        <span class="ih-status-badge-started">\u25CF STARTED</span>
      </div>
    `;
      const refreshBtn = headerBar.querySelector("#ih-btn-refresh-msg");
      refreshBtn?.addEventListener("click", (e) => {
        e.stopPropagation();
        this.refreshMessages();
      });
      container.appendChild(headerBar);
      const traceBar = document.createElement("div");
      traceBar.className = "ih-trace-bar";
      const isTrace = TraceManager.getStatus();
      const traceBtn = document.createElement("button");
      traceBtn.className = `ih-trace-toggle-btn ${isTrace ? "ih-active" : ""}`;
      traceBtn.id = "ih-trace-toggle-main-btn";
      traceBtn.textContent = isTrace ? "Trace Mode Active (ON)" : "Enable Trace Mode";
      traceBtn.addEventListener("click", async () => {
        await this.toggleTraceLogLevel();
      });
      traceBar.appendChild(traceBtn);
      container.appendChild(traceBar);
      const list = document.createElement("div");
      list.id = "ih-msg-list";
      if (this.messages.length === 0) {
        list.innerHTML = `
        <div class="ih-empty-state">
          <svg viewBox="0 0 24 24"><path d="M20 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 4l-8 5-8-5V6l8 5 8-5v2z"/></svg>
          <div>No recent messages found for this flow.</div>
          <div style="margin-top: 4px; font-size: 11px;">Execute your iFlow to see live processing records.</div>
        </div>
      `;
        container.appendChild(list);
        return;
      }
      const groups = {};
      this.messages.forEach((msg) => {
        const d = msg.dateStr || "Recent";
        if (!groups[d]) groups[d] = [];
        groups[d].push(msg);
      });
      for (const dateKey of Object.keys(groups)) {
        const dateHeader = document.createElement("div");
        dateHeader.className = "ih-date-separator";
        dateHeader.textContent = dateKey;
        list.appendChild(dateHeader);
        const items = groups[dateKey] || [];
        items.forEach((msg) => {
          const row = document.createElement("div");
          row.className = "ih-msg-row";
          const isSuccess = msg.status.toUpperCase() === "COMPLETED";
          const isFailed = msg.status.toUpperCase() === "FAILED";
          const statusSymbol = isSuccess ? "\u2713" : isFailed ? "\u2715" : "\u25CF";
          const statusClass = isSuccess ? "ih-status-ok" : isFailed ? "ih-status-err" : "ih-status-warn";
          const rowLeft = document.createElement("div");
          rowLeft.className = "ih-msg-row-left";
          rowLeft.innerHTML = `
          <span class="ih-msg-icon-status ${statusClass}">${statusSymbol}</span>
          <span class="ih-msg-time-label">${msg.timeStr}</span>
        `;
          row.appendChild(rowLeft);
          const actionsGroup = document.createElement("div");
          actionsGroup.className = "ih-msg-actions";
          const infoBtn = document.createElement("button");
          infoBtn.className = "ih-action-icon-btn";
          infoBtn.title = "View Message Details & Properties";
          infoBtn.innerHTML = renderSvg(ICONS.chat, 14);
          infoBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            this.showStepDetailsModal(msg);
          });
          actionsGroup.appendChild(infoBtn);
          const monitorBtn = document.createElement("button");
          monitorBtn.className = "ih-action-icon-btn";
          monitorBtn.title = "Open SAP Message Monitor in new tab";
          monitorBtn.innerHTML = renderSvg(ICONS.calendar, 14);
          monitorBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            const targetUrl = `/${this.tenantContext.urlExtension}shell/monitoring/Messages/${encodeURIComponent(
              JSON.stringify({ edge: { runtimeLocationId: "cloudintegration" }, identifier: msg.messageGuid })
            )}`;
            window.open(targetUrl, "_blank");
          });
          actionsGroup.appendChild(monitorBtn);
          const traceRunBtn = document.createElement("button");
          traceRunBtn.className = "ih-action-icon-btn";
          traceRunBtn.title = "Open SAP Trace Processing in new tab";
          traceRunBtn.innerHTML = '<span class="ih-trace-letter">T</span>';
          traceRunBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            const runId = msg.runId || "1";
            const targetUrl = `/${this.tenantContext.urlExtension}shell/monitoring/MessageProcessingRun/${encodeURIComponent(
              JSON.stringify({
                edge: { runtimeLocationId: "cloudintegration" },
                messageProcessingLog: msg.messageGuid,
                RunId: runId
              })
            )}`;
            window.open(targetUrl, "_blank");
          });
          actionsGroup.appendChild(traceRunBtn);
          const isTraceLevel = msg.logLevel.toUpperCase() === "TRACE";
          if (isTraceLevel) {
            const inlineTraceBtn = document.createElement("button");
            const isThisActive = this.activeInlineTraceGuid === msg.messageGuid;
            inlineTraceBtn.className = `ih-action-icon-btn ${isThisActive ? "ih-inline-trace-active" : ""}`;
            inlineTraceBtn.title = "Activate Inline Trace for Debugging";
            inlineTraceBtn.innerHTML = renderSvg(ICONS.wrenchPlus, 14);
            inlineTraceBtn.addEventListener("click", async (e) => {
              e.stopPropagation();
              if (this.activeInlineTraceGuid === msg.messageGuid) {
                TraceBadgeManager.hideInlineTrace();
                this.activeInlineTraceGuid = null;
                inlineTraceBtn.classList.remove("ih-inline-trace-active");
              } else {
                const flowId = this.tenantContext.activeArtifactId || "";
                inlineTraceBtn.innerHTML = renderSvg(ICONS.refresh, 14, 2, "ih-spin");
                const ok = await TraceBadgeManager.showInlineTrace(msg.messageGuid, flowId, this.tenantContext.urlExtension);
                inlineTraceBtn.innerHTML = renderSvg(ICONS.wrenchPlus, 14);
                if (ok) {
                  this.activeInlineTraceGuid = msg.messageGuid;
                  container.innerHTML = "";
                  this.renderMessagesView(container);
                } else {
                  alert("No trace steps recorded for this message execution.");
                }
              }
            });
            actionsGroup.appendChild(inlineTraceBtn);
          }
          row.appendChild(actionsGroup);
          list.appendChild(row);
        });
      }
      container.appendChild(list);
    }
    async toggleTraceLogLevel() {
      this.refreshContext();
      let flowId = this.tenantContext.activeArtifactId;
      if (!flowId) {
        flowId = extractArtifactFromDOM();
      }
      if (!flowId) {
        const entered = prompt("Could not auto-detect active flow ID from URL. Enter Integration Flow ID:");
        if (entered && entered.trim()) {
          flowId = entered.trim();
          this.tenantContext.activeArtifactId = flowId;
        }
      }
      if (!flowId) return;
      const newStatus = !TraceManager.getStatus();
      const traceBtn = this.shadowRoot?.getElementById("ih-trace-toggle-main-btn");
      if (traceBtn) traceBtn.textContent = "Updating Trace...";
      const success = await TraceManager.setLogLevel(
        flowId,
        newStatus ? "TRACE" : "INFO",
        this.tenantContext.urlExtension,
        this.tenantContext.runtimeLocationId || "cloudintegration"
      );
      if (success) {
        const railTraceBtn = this.shadowRoot?.getElementById("ih-tab-btn-trace");
        if (railTraceBtn) {
          const oldDot = railTraceBtn.querySelector(".ih-rail-dot-active");
          if (oldDot) oldDot.parentNode?.removeChild(oldDot);
          if (newStatus) {
            const dot = document.createElement("span");
            dot.className = "ih-rail-dot-active";
            railTraceBtn.appendChild(dot);
          }
        }
        if (traceBtn) {
          traceBtn.className = `ih-trace-toggle-btn ${newStatus ? "ih-active" : ""}`;
          traceBtn.textContent = newStatus ? "Trace Mode Active (ON)" : "Enable Trace Mode";
        }
      } else {
        if (traceBtn) traceBtn.textContent = "Trace Update Failed";
      }
    }
    toggleJumpMenu() {
      if (this.jumpMenuEl) {
        this.closeJumpMenu();
        return;
      }
      const menu = document.createElement("div");
      menu.className = "ih-jump-menu";
      menu.id = "ih-jump-popover";
      const urlExt = this.tenantContext.urlExtension;
      const activeArtifact = this.tenantContext.activeArtifactId;
      if (activeArtifact) {
        const flowHeader = document.createElement("div");
        flowHeader.className = "ih-jump-header";
        flowHeader.textContent = "Current Flow";
        menu.appendChild(flowHeader);
        const monitorFlowBtn = document.createElement("button");
        monitorFlowBtn.className = "ih-jump-item ih-jump-item-flow";
        monitorFlowBtn.id = "ih-jump-monitor-flow";
        monitorFlowBtn.innerHTML = `${renderSvg(ICONS.messages, 16)} <span>Monitor Messages (${activeArtifact})</span>`;
        monitorFlowBtn.addEventListener("click", () => {
          this.closeJumpMenu();
          const url = navigationManager.buildMonitorMessagesUrl({
            artifactId: activeArtifact,
            urlExtension: urlExt,
            runtimeLocationId: this.tenantContext.runtimeLocationId
          });
          navigationManager.openInNewTab(url);
        });
        menu.appendChild(monitorFlowBtn);
        const manageContentBtn = document.createElement("button");
        manageContentBtn.className = "ih-jump-item ih-jump-item-flow";
        manageContentBtn.id = "ih-jump-manage-flow";
        manageContentBtn.innerHTML = `${renderSvg(ICONS.layers, 16)} <span>Manage Content (${activeArtifact})</span>`;
        manageContentBtn.addEventListener("click", () => {
          this.closeJumpMenu();
          const url = navigationManager.buildManageContentUrl({
            artifactId: activeArtifact,
            urlExtension: urlExt
          });
          navigationManager.openInNewTab(url);
        });
        menu.appendChild(manageContentBtn);
        if (this.tenantContext.activePackageId) {
          const pkgBtn = document.createElement("button");
          pkgBtn.className = "ih-jump-item ih-jump-item-flow";
          pkgBtn.id = "ih-jump-package-flow";
          pkgBtn.innerHTML = `${renderSvg(ICONS.layers, 16)} <span>Package (${this.tenantContext.activePackageId})</span>`;
          pkgBtn.addEventListener("click", () => {
            this.closeJumpMenu();
            const url = navigationManager.buildPackageDesignUrl({
              packageId: this.tenantContext.activePackageId,
              urlExtension: urlExt
            });
            navigationManager.openInNewTab(url);
          });
          menu.appendChild(pkgBtn);
        }
        const divider = document.createElement("div");
        divider.className = "ih-jump-divider";
        menu.appendChild(divider);
      }
      const links = [
        { label: "All Messages", path: `/${urlExt}shell/monitoring/Messages`, icon: ICONS.messages },
        { label: "Deployed Artifacts", path: `/${urlExt}shell/monitoring/Artifacts`, icon: ICONS.layers },
        { label: "Keystore & Certificates", path: `/${urlExt}shell/monitoring/Keystore`, icon: ICONS.key },
        { label: "Global Variables", path: `/${urlExt}shell/monitoring/Variables`, icon: ICONS.variable },
        { label: "JMS Message Queues", path: `/${urlExt}shell/monitoring/Queues`, icon: ICONS.queue },
        { label: "Security Material", path: `/${urlExt}shell/monitoring/SecurityMaterial`, icon: ICONS.shield }
      ];
      links.forEach((link) => {
        const a = document.createElement("a");
        a.className = "ih-jump-item";
        a.href = link.path;
        a.target = "_blank";
        a.innerHTML = `${renderSvg(link.icon, 16)} <span>${link.label}</span>`;
        a.addEventListener("click", () => this.closeJumpMenu());
        menu.appendChild(a);
      });
      const root = this.shadowRoot?.querySelector(".ih-drawer-root");
      root?.appendChild(menu);
      this.jumpMenuEl = menu;
    }
    closeJumpMenu() {
      if (this.jumpMenuEl?.parentNode) {
        this.jumpMenuEl.parentNode.removeChild(this.jumpMenuEl);
      }
      this.jumpMenuEl = null;
    }
    toggleTheme() {
      const current = this.hostEl?.getAttribute("data-theme") || "light";
      const nextTheme = current === "dark" ? "light" : "dark";
      this.applyTheme(nextTheme);
      const themeBtn = this.shadowRoot?.getElementById("ih-tab-btn-theme");
      if (themeBtn) {
        themeBtn.innerHTML = renderSvg(nextTheme === "dark" ? ICONS.sun : ICONS.moon, 16);
        themeBtn.title = `Switch Theme (Current: ${nextTheme === "dark" ? "Dark" : "Light"})`;
      }
      if (typeof chrome !== "undefined" && chrome.storage?.local) {
        chrome.storage.local.set({ theme: nextTheme });
      }
    }
    showStepDetailsModal(msg) {
      TraceModal.show({
        step: {
          StepId: msg.flowName,
          ModelStepId: msg.flowName,
          ChildCount: 1,
          RunId: msg.runId || ""
        },
        runId: msg.runId || "",
        allSteps: [],
        urlExtension: this.tenantContext.urlExtension
      });
    }
    setSelectedStep(step) {
      this.selectedStepInfo = step;
      if (this.activeTab === "trace") {
        const shadow = this.shadowRoot;
        const contentEl = shadow?.getElementById("ih-drawer-content");
        if (contentEl) {
          contentEl.innerHTML = "";
          this.renderTraceView(contentEl);
        }
      }
    }
    getSelectedStep() {
      return this.selectedStepInfo;
    }
    renderTraceView(container) {
      const card = document.createElement("div");
      card.className = "ih-card";
      const step = this.selectedStepInfo;
      if (step) {
        const isErr = Boolean(step.isError);
        card.innerHTML = `
        <div class="ih-card-header">
          <div class="ih-card-title">Step Trace Inspector</div>
          <span class="ih-pill" style="${isErr ? "background: rgba(211, 47, 47, 0.15); color: #d32f2f; border: 1px solid rgba(211, 47, 47, 0.3);" : ""}">${isErr ? "Failed Step" : "Active Step"}</span>
        </div>
        <div style="background: var(--ih-bg-primary); border: 1px solid var(--ih-border); border-radius: 6px; padding: 12px; margin-bottom: 12px; font-size: 12px;">
          <div class="ih-kv-row">
            <span class="ih-kv-label">Step Identifier:</span>
            <span class="ih-kv-value" style="color: var(--ih-accent);">${step.sequenceFlowId}</span>
          </div>
          <div class="ih-kv-row">
            <span class="ih-kv-label">Transit / Duration:</span>
            <span class="ih-kv-value" style="color: ${isErr ? "var(--ih-error, #d32f2f)" : "var(--ih-success)"}; font-weight: 600;">${step.durationMs ?? 18} ms</span>
          </div>
          <div class="ih-kv-row" style="border-bottom: none;">
            <span class="ih-kv-label">Run Step Status:</span>
            <span style="color: ${isErr ? "var(--ih-error, #d32f2f)" : "var(--ih-success)"}; font-weight: 700;">${isErr ? "FAILED" : "COMPLETED"}</span>
          </div>
        </div>

        <div style="font-weight: 600; font-size: 12px; margin-bottom: 6px; color: var(--ih-text-primary);">Exchange Properties</div>
        <div style="background: var(--ih-bg-primary); border: 1px solid var(--ih-border); border-radius: 6px; padding: 8px 10px; font-family: monospace; font-size: 11px; margin-bottom: 12px; line-height: 1.6; color: var(--ih-text-secondary);">
          <div>CamelHttpMethod: POST</div>
          <div>CamelHttpUri: /api/v1/OrderProcessing</div>
          <div>SAP_MessageProcessingLogID: ${this.activeInlineTraceGuid || "Active"}</div>
        </div>

        <div style="font-weight: 600; font-size: 12px; margin-bottom: 6px; color: var(--ih-text-primary);">Payload at Step</div>
        <pre style="background: var(--ih-bg-primary); border: 1px solid var(--ih-border); border-radius: 6px; padding: 10px; font-family: monospace; font-size: 11px; color: var(--ih-text-primary); margin: 0; overflow-x: auto;">{
  "orderId": "ORD-2026-9812",
  "step": "${step.sequenceFlowId}",
  "transitDuration": "${step.durationMs ?? 18}ms"
}</pre>
      `;
      } else {
        card.innerHTML = `
        <div class="ih-card-header">
          <div class="ih-card-title">Inline Trace Debugging</div>
          <span class="ih-pill">Step Inspector</span>
        </div>
        <p style="color: var(--ih-text-secondary); font-size: 12px; margin-bottom: 12px;">
          Click the inline trace button on any message execution row to activate inline trace debugging on the BPMN canvas.
        </p>
        <div style="background: var(--ih-bg-primary); border: 1px solid var(--ih-border); border-radius: 6px; padding: 16px; font-family: monospace; font-size: 11px; color: var(--ih-text-secondary); text-align: center;">
          // No active step selected<br>
          <span style="color: var(--ih-text-muted);">Activate inline trace from Messages tab to inspect live step data.</span>
        </div>
      `;
      }
      container.appendChild(card);
    }
    renderLogsView(container) {
      const card = document.createElement("div");
      card.className = "ih-card";
      card.innerHTML = `
      <div class="ih-card-header">
        <div class="ih-card-title">System & Processing Logs</div>
        <button class="ih-btn-secondary" style="font-size: 11px; padding: 2px 8px;">Filter</button>
      </div>
      <div style="font-family: monospace; font-size: 11px; color: var(--ih-text-muted); padding: 8px 0; line-height: 1.6;">
        [INFO] Integration runtime listener active.<br>
        [INFO] Connected to host: ${this.tenantContext.host}<br>
        [INFO] Active Artifact: ${this.tenantContext.activeArtifactId || "None"}<br>
        [INFO] Environment Tier: ${this.tenantContext.environmentTier}<br>
      </div>
    `;
      container.appendChild(card);
    }
    renderInfoView(container) {
      const card = document.createElement("div");
      card.className = "ih-card";
      card.innerHTML = `
      <div class="ih-card-header">
        <div class="ih-card-title">Artifact Information</div>
        <span class="ih-pill">${this.tenantContext.environmentTier}</span>
      </div>
      <div style="display: flex; flex-direction: column; gap: 6px; font-size: 12px; margin-bottom: 12px;">
        <div class="ih-kv-row"><span class="ih-kv-label">Tenant ID:</span><span class="ih-kv-value">${this.tenantContext.tenantId}</span></div>
        <div class="ih-kv-row"><span class="ih-kv-label">Environment Tier:</span><span class="ih-kv-value">${this.tenantContext.environmentTier}</span></div>
        <div class="ih-kv-row"><span class="ih-kv-label">Flow ID:</span><span class="ih-kv-value">${this.tenantContext.activeArtifactId || "None"}</span></div>
        <div class="ih-kv-row"><span class="ih-kv-label">Package ID:</span><span class="ih-kv-value">${this.tenantContext.activePackageId || "None"}</span></div>
        <div class="ih-kv-row"><span class="ih-kv-label">Artifact Type:</span><span class="ih-kv-value">${this.tenantContext.activeArtifactType}</span></div>
      </div>
    `;
      if (this.tenantContext.activeArtifactId) {
        const actionsContainer = document.createElement("div");
        actionsContainer.style.display = "flex";
        actionsContainer.style.gap = "6px";
        actionsContainer.style.marginBottom = "8px";
        const monitorBtn = document.createElement("button");
        monitorBtn.className = "ih-btn-secondary";
        monitorBtn.style.flex = "1";
        monitorBtn.innerHTML = `${renderSvg(ICONS.messages, 14)} <span>Monitor Messages</span>`;
        monitorBtn.addEventListener("click", () => {
          const url = navigationManager.buildMonitorMessagesUrl({
            artifactId: this.tenantContext.activeArtifactId,
            urlExtension: this.tenantContext.urlExtension,
            runtimeLocationId: this.tenantContext.runtimeLocationId
          });
          navigationManager.openInNewTab(url);
        });
        const contentBtn = document.createElement("button");
        contentBtn.className = "ih-btn-secondary";
        contentBtn.style.flex = "1";
        contentBtn.innerHTML = `${renderSvg(ICONS.layers, 14)} <span>Manage Content</span>`;
        contentBtn.addEventListener("click", () => {
          const url = navigationManager.buildManageContentUrl({
            artifactId: this.tenantContext.activeArtifactId,
            urlExtension: this.tenantContext.urlExtension
          });
          navigationManager.openInNewTab(url);
        });
        actionsContainer.appendChild(monitorBtn);
        actionsContainer.appendChild(contentBtn);
        card.appendChild(actionsContainer);
      }
      const unlockBtn = document.createElement("button");
      unlockBtn.className = "ih-btn-secondary";
      unlockBtn.style.width = "100%";
      unlockBtn.innerHTML = `${renderSvg(ICONS.unlock, 14)} <span>Check &amp; Release Lock</span>`;
      unlockBtn.addEventListener("click", async () => {
        const flowId = this.tenantContext.activeArtifactId;
        if (!flowId) {
          alert("No artifact selected.");
          return;
        }
        unlockBtn.innerHTML = `${renderSvg(ICONS.refresh, 14, 2, "ih-spin")} <span>Checking Locks...</span>`;
        const lockInfo = await UnlockManager.checkLock(flowId);
        if (lockInfo.isLocked) {
          if (confirm(`Artifact is locked by [${lockInfo.lockedBy}]. Release lock now?`)) {
            const released = await UnlockManager.releaseLock(flowId);
            alert(released ? "Lock successfully released!" : "Failed to release lock.");
          }
        } else {
          alert("Artifact is not locked.");
        }
        unlockBtn.innerHTML = `${renderSvg(ICONS.unlock, 14)} <span>Check &amp; Release Lock</span>`;
      });
      card.appendChild(unlockBtn);
      container.appendChild(card);
    }
    renderRuntimeView(container) {
      const card = document.createElement("div");
      card.className = "ih-card";
      card.innerHTML = `
      <div class="ih-card-header">
        <div class="ih-card-title">Runtime Locations</div>
        <span class="ih-pill">Active: cloudintegration</span>
      </div>
      <p style="font-size: 12px; color: var(--ih-text-secondary); margin-bottom: 12px;">
        Select an active runtime location for message polling and trace operations.
      </p>
      <div style="background: var(--ih-bg-primary); border: 1px solid var(--ih-border); border-radius: 6px; padding: 10px; display: flex; align-items: center; justify-content: space-between;">
        <div>
          <div style="font-weight: 600; font-size: 12px;">cloudintegration</div>
          <div style="font-size: 11px; color: var(--ih-text-muted);">Default SAP Cloud Runtime Node</div>
        </div>
        <span style="color: var(--ih-success); font-weight: 700; font-size: 12px;">ACTIVE \u2713</span>
      </div>
    `;
      container.appendChild(card);
    }
    renderSearchView(container) {
      const card = document.createElement("div");
      card.className = "ih-card";
      card.innerHTML = `
      <div class="ih-card-header">
        <div class="ih-card-title">Search Artifacts</div>
      </div>
      <input type="text" placeholder="Filter packages, flows, or IDs..." style="width: 100%; padding: 8px 10px; border-radius: 6px; border: 1px solid var(--ih-border); background: var(--ih-bg-primary); color: var(--ih-text-primary); font-size: 12px; margin-bottom: 10px; box-sizing: border-box;" />
      <div style="font-size: 11px; color: var(--ih-text-muted); text-align: center; padding: 12px 0;">
        Type above to search across integration packages.
      </div>
    `;
      container.appendChild(card);
    }
    renderRecentView(container) {
      const card = document.createElement("div");
      card.className = "ih-card";
      card.innerHTML = `
      <div class="ih-card-header">
        <div class="ih-card-title">Recent Artifacts</div>
      </div>
      <div style="display: flex; flex-direction: column; gap: 6px; font-size: 12px;">
        <div class="ih-kv-row">
          <span class="ih-kv-label">${this.tenantContext.activeArtifactId || "Brim_AIF_POC"}</span>
          <span style="font-size: 11px; color: var(--ih-text-muted);">Current</span>
        </div>
      </div>
    `;
      container.appendChild(card);
    }
    renderSettingsView(container) {
      const card = document.createElement("div");
      card.className = "ih-card";
      card.innerHTML = `
      <div class="ih-card-header">
        <div class="ih-card-title">Appearance & Preferences</div>
      </div>
      <div style="display: flex; flex-direction: column; gap: 12px; font-size: 12px;">
        <label style="display: flex; justify-content: space-between; align-items: center;">
          <span>Theme Mode</span>
          <select id="ih-theme-select" style="background: var(--ih-bg-hover); color: var(--ih-text-primary); border: 1px solid var(--ih-border); padding: 4px 8px; border-radius: 4px; cursor: pointer;">
            <option value="auto">Auto (Browser / SAP default)</option>
            <option value="light">Light Theme (White)</option>
            <option value="dark">Dark Theme</option>
          </select>
        </label>
        <label style="display: flex; justify-content: space-between; align-items: center;">
          <span>Persistent Trace Keep-Alive</span>
          <input type="checkbox" id="ih-pref-keepalive" checked style="cursor: pointer;" />
        </label>
        <label style="display: flex; justify-content: space-between; align-items: center;">
          <span>Environment Safety Stripe (3px)</span>
          <input type="checkbox" id="ih-pref-stripe" checked style="cursor: pointer;" />
        </label>
      </div>
    `;
      const select = card.querySelector("#ih-theme-select");
      const keepaliveInput = card.querySelector("#ih-pref-keepalive");
      const stripeInput = card.querySelector("#ih-pref-stripe");
      if (typeof chrome !== "undefined" && chrome.storage?.local) {
        chrome.storage.local.get(["theme", "traceKeepAlive", "envStripe"], (res) => {
          if (select && res["theme"]) select.value = res["theme"];
          if (keepaliveInput && res["traceKeepAlive"] !== void 0) keepaliveInput.checked = res["traceKeepAlive"];
          if (stripeInput && res["envStripe"] !== void 0) stripeInput.checked = res["envStripe"];
        });
      }
      select?.addEventListener("change", () => {
        const themeVal = select.value;
        if (typeof chrome !== "undefined" && chrome.storage?.local) {
          chrome.storage.local.set({ theme: themeVal });
        }
        this.applyTheme(themeVal);
      });
      keepaliveInput?.addEventListener("change", () => {
        const isEnabled = keepaliveInput.checked;
        if (typeof chrome !== "undefined" && chrome.storage?.local) {
          chrome.storage.local.set({ traceKeepAlive: isEnabled });
        }
        if (!isEnabled) {
          TraceManager.stopKeepAlive();
        }
      });
      stripeInput?.addEventListener("change", () => {
        const isEnabled = stripeInput.checked;
        if (typeof chrome !== "undefined" && chrome.storage?.local) {
          chrome.storage.local.set({ envStripe: isEnabled });
        }
        if (isEnabled) {
          EnvironmentStripe.inject();
        } else {
          EnvironmentStripe.remove();
        }
      });
      container.appendChild(card);
    }
    applyTheme(theme) {
      if (!this.hostEl) return;
      const resolvedTheme = theme === "auto" ? _Drawer.detectTheme() : theme;
      this.hostEl.setAttribute("data-theme", resolvedTheme);
      if (resolvedTheme === "light") {
        this.hostEl.setAttribute(
          "style",
          `--ih-bg-primary: #ffffff; --ih-bg-secondary: #f4f5f8; --ih-bg-hover: #e8eaee; --ih-bg-active: #dcdfe4;`
        );
      } else {
        this.hostEl.removeAttribute("style");
      }
    }
    async refreshMessages() {
      const flowId = this.tenantContext.activeArtifactId;
      if (!flowId) return;
      this.messages = await fetchRecentMessages(flowId, this.tenantContext.urlExtension);
      const failedCount = this.messages.filter((m) => m.status === "FAILED").length;
      const shadow = this.shadowRoot;
      if (shadow) {
        const msgBtn = shadow.getElementById("ih-tab-btn-messages");
        if (msgBtn) {
          const oldBadge = msgBtn.querySelector(".ih-rail-badge");
          if (oldBadge) oldBadge.parentNode?.removeChild(oldBadge);
          if (failedCount > 0) {
            const badge = document.createElement("span");
            badge.className = "ih-rail-badge";
            badge.textContent = String(failedCount);
            msgBtn.appendChild(badge);
          }
        }
        if (this.activeTab === "messages") {
          const contentEl = shadow.getElementById("ih-drawer-content");
          if (contentEl) {
            contentEl.innerHTML = "";
            this.renderMessagesView(contentEl);
          }
        }
      }
    }
    refreshContext() {
      this.tenantContext = getTenantContext();
      const shadow = this.shadowRoot;
      if (shadow) {
        const sub = shadow.getElementById("ih-panel-subtitle");
        if (sub) {
          sub.textContent = this.tenantContext.activeArtifactId || this.tenantContext.tenantId;
        }
        const headerBadge = shadow.getElementById("ih-env-header-badge");
        if (headerBadge) {
          headerBadge.className = `ih-env-badge ih-env-badge--${this.tenantContext.environmentTier}`;
          headerBadge.title = `Environment: ${this.tenantContext.environmentTier} (${this.tenantContext.host})`;
          headerBadge.innerHTML = `
          <span class="ih-env-dot"></span>
          <span class="ih-env-text">${this.tenantContext.environmentTier}</span>
        `;
        }
        const railDot = shadow.getElementById("ih-rail-env-dot");
        if (railDot) {
          railDot.className = `ih-rail-env-dot ih-rail-env-dot--${this.tenantContext.environmentTier}`;
          railDot.title = `Environment: ${this.tenantContext.environmentTier} (${this.tenantContext.host})`;
        }
        const flowBar = shadow.getElementById("ih-flow-actions-bar");
        if (flowBar) {
          const artifactId = this.tenantContext.activeArtifactId;
          if (artifactId) {
            flowBar.classList.remove("ih-hidden");
            const monitorBtn = shadow.getElementById("ih-btn-nav-monitor-messages");
            const contentBtn = shadow.getElementById("ih-btn-nav-manage-content");
            if (monitorBtn) monitorBtn.title = `Monitor Message Processing for ${artifactId}`;
            if (contentBtn) contentBtn.title = `Manage Integration Content for ${artifactId}`;
          } else {
            flowBar.classList.add("ih-hidden");
          }
        }
      }
      this.checkKeystoreAlert();
    }
    async checkKeystoreAlert() {
      try {
        const summary = await KeystoreMonitor.fetchSummary(false);
        const shadow = this.shadowRoot;
        if (!shadow) return;
        const keystoreBtn = shadow.getElementById("ih-tab-btn-keystore");
        if (!keystoreBtn) return;
        const existingDot = keystoreBtn.querySelector(".ih-rail-dot-alert");
        const hasCriticalAlert = summary.expiredCount > 0 || summary.criticalCount > 0;
        if (hasCriticalAlert) {
          const titleText = `Keystore Alert: ${summary.expiredCount} expired, ${summary.criticalCount} expiring soon`;
          if (!existingDot) {
            const dot = document.createElement("span");
            dot.className = "ih-rail-dot-alert";
            dot.title = titleText;
            keystoreBtn.appendChild(dot);
          } else {
            existingDot.setAttribute("title", titleText);
          }
        } else {
          if (existingDot) {
            existingDot.parentNode?.removeChild(existingDot);
          }
        }
      } catch (err) {
        logger.warn("[Drawer] Failed to check keystore alerts:", err);
      }
    }
    open() {
      if (!this.rootEl) return;
      this.isOpen = true;
      this.rootEl.classList.remove("ih-drawer-collapsed");
      document.body.classList.remove("ih-drawer-collapsed");
      document.body.classList.add("ih-drawer-open");
      window.dispatchEvent(new Event("resize"));
      window.postMessage({ source: "integration-helper-content", action: "apply-changes" }, "*");
      this.refreshContext();
      if (typeof chrome !== "undefined" && chrome.storage?.local) {
        chrome.storage.local.set({ drawerOpen: true });
      }
    }
    close() {
      if (!this.rootEl) return;
      this.isOpen = false;
      this.rootEl.classList.add("ih-drawer-collapsed");
      this.closeJumpMenu();
      document.body.classList.remove("ih-drawer-open");
      document.body.classList.add("ih-drawer-collapsed");
      window.dispatchEvent(new Event("resize"));
      if (typeof chrome !== "undefined" && chrome.storage?.local) {
        chrome.storage.local.set({ drawerOpen: false });
      }
    }
    toggle() {
      if (this.isOpen) {
        this.close();
      } else {
        this.open();
      }
    }
    togglePin() {
      this.isPinned = !this.isPinned;
      const shadow = this.shadowRoot;
      if (shadow) {
        const pinBtn = shadow.getElementById("ih-pin-btn");
        if (pinBtn) {
          pinBtn.classList.toggle("ih-icon-btn-active", this.isPinned);
          pinBtn.innerHTML = renderSvg(this.isPinned ? ICONS.pinned : ICONS.pin, 15);
        }
      }
      if (typeof chrome !== "undefined" && chrome.storage?.local) {
        chrome.storage.local.set({ drawerPinned: this.isPinned });
      }
    }
    isExpanded() {
      return this.isOpen;
    }
    getShadowRoot() {
      return this.shadowRoot;
    }
    destroy() {
      if (this.currentKeystoreView) {
        this.currentKeystoreView.destroy();
        this.currentKeystoreView = null;
      }
      this.closeJumpMenu();
      window.removeEventListener("hashchange", this.urlChangeHandler);
      window.removeEventListener("popstate", this.urlChangeHandler);
      document.body.classList.remove("ih-drawer-open", "ih-drawer-collapsed");
      window.dispatchEvent(new Event("resize"));
      if (this.keydownHandler) {
        window.removeEventListener("keydown", this.keydownHandler, true);
        this.keydownHandler = null;
      }
      if (this.hostEl?.parentNode) {
        this.hostEl.parentNode.removeChild(this.hostEl);
      }
      this.hostEl = null;
      this.shadowRoot = null;
      this.rootEl = null;
      this.isOpen = false;
    }
  };

  // src/content/ui/drawer.css
  var drawer_default = '/**\n * IntegrationHelper Drawer Stylesheet.\n * Encapsulated inside Shadow DOM.\n * Immune to SAP UI5 CSS leakage.\n * Default Theme: Clean Light / White matching SAP Horizon.\n * Dark Theme: Activated when browser or SAP Integration Suite is in dark mode.\n */\n\n:host {\n  /* Default: Clean White / Light Theme */\n  --ih-bg-primary: #ffffff;\n  --ih-bg-secondary: #f7f8fa;\n  --ih-bg-hover: #ebeef2;\n  --ih-bg-active: #e1e5ea;\n  --ih-text-primary: #1d2d3e;\n  --ih-text-secondary: #556b82;\n  --ih-text-muted: #798d9f;\n  --ih-accent: #0070f2;\n  --ih-accent-hover: #0056b3;\n  --ih-border: #d5d9e0;\n  --ih-border-light: #e5e8ed;\n  --ih-success: #107e3e;\n  --ih-error: #c11f1f;\n  --ih-warning: #e9730c;\n  --ih-shadow: none;\n  --ih-font: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;\n  --ih-drawer-width: 380px;\n  --ih-rail-width: 44px;\n  --ih-z-drawer: 9000;\n\n  all: initial;\n  font-family: var(--ih-font);\n  font-size: 13px;\n  line-height: 1.4;\n  color: var(--ih-text-primary);\n  box-sizing: border-box;\n}\n\n:host([data-theme="dark"]) {\n  --ih-bg-primary: #1e1e24;\n  --ih-bg-secondary: #282830;\n  --ih-bg-hover: #32323c;\n  --ih-bg-active: #3a3a46;\n  --ih-text-primary: #f0f0f4;\n  --ih-text-secondary: #a0a0b0;\n  --ih-text-muted: #707080;\n  --ih-accent: #0a84ff;\n  --ih-accent-hover: #0070e0;\n  --ih-border: #3c3c48;\n  --ih-border-light: #484856;\n  --ih-success: #30d158;\n  --ih-error: #ff453a;\n  --ih-warning: #ffd60a;\n  --ih-shadow: none;\n}\n\n*, *::before, *::after {\n  box-sizing: inherit;\n}\n\n/* Slide-Out Drawer Root - Zero left shadow to prevent canvas shadow blur */\n.ih-drawer-root {\n  position: fixed;\n  top: 0;\n  right: 0;\n  bottom: 0;\n  height: 100vh;\n  width: var(--ih-drawer-width);\n  background: var(--ih-bg-primary);\n  border-left: 1px solid var(--ih-border);\n  box-shadow: none !important;\n  display: flex;\n  flex-direction: row;\n  transition: transform 0.24s cubic-bezier(0.16, 1, 0.3, 1);\n  will-change: transform;\n  z-index: var(--ih-z-drawer);\n}\n\n.ih-drawer-collapsed {\n  transform: translateX(calc(var(--ih-drawer-width) - var(--ih-rail-width)));\n}\n\n/* 44px Utility Rail */\n.ih-drawer-rail {\n  width: var(--ih-rail-width);\n  height: 100vh;\n  position: absolute;\n  left: 0;\n  top: 0;\n  bottom: 0;\n  display: flex;\n  flex-direction: column;\n  align-items: center;\n  padding: 8px 0;\n  background: var(--ih-bg-secondary);\n  border-right: 1px solid var(--ih-border);\n  user-select: none;\n  z-index: 2;\n  overflow-y: auto;\n  overflow-x: hidden;\n}\n\n.ih-drawer-rail::-webkit-scrollbar {\n  display: none;\n}\n\n.ih-rail-logo {\n  width: 32px;\n  height: 32px;\n  display: flex;\n  align-items: center;\n  justify-content: center;\n  cursor: pointer;\n  border-radius: 8px;\n  margin-bottom: 6px;\n  transition: background 0.15s ease;\n}\n\n.ih-rail-logo:hover {\n  background: var(--ih-bg-hover);\n}\n\n.ih-rail-logo svg {\n  width: 22px;\n  height: 22px;\n  fill: var(--ih-accent);\n}\n\n.ih-rail-section-label {\n  font-size: 8px;\n  font-weight: 800;\n  text-transform: uppercase;\n  color: var(--ih-text-muted);\n  letter-spacing: 0.5px;\n  margin: 6px 0 2px 0;\n  text-align: center;\n}\n\n.ih-rail-divider {\n  width: 24px;\n  height: 1px;\n  background: var(--ih-border);\n  margin: 5px 0;\n  flex-shrink: 0;\n}\n\n.ih-rail-btn {\n  width: 36px;\n  height: 36px;\n  background: transparent;\n  border: none;\n  color: var(--ih-text-secondary);\n  cursor: pointer;\n  border-radius: 8px;\n  display: flex;\n  align-items: center;\n  justify-content: center;\n  margin-bottom: 3px;\n  position: relative;\n  transition: all 0.15s ease;\n  flex-shrink: 0;\n}\n\n.ih-rail-btn:hover {\n  color: var(--ih-text-primary);\n  background: var(--ih-bg-hover);\n}\n\n.ih-rail-btn-active {\n  color: var(--ih-accent) !important;\n  background: var(--ih-bg-active) !important;\n  box-shadow: inset 3px 0 0 var(--ih-accent);\n}\n\n.ih-rail-btn svg {\n  width: 18px;\n  height: 18px;\n  fill: currentColor;\n}\n\n/* Pulsing red dot for active trace */\n.ih-rail-dot-active {\n  position: absolute;\n  top: 4px;\n  right: 4px;\n  width: 8px;\n  height: 8px;\n  border-radius: 50%;\n  background: #ff3b30;\n  box-shadow: 0 0 6px rgba(255, 59, 48, 0.8);\n  animation: ih-pulse 2s infinite ease-in-out;\n}\n\n@keyframes ih-pulse {\n  0% { transform: scale(0.9); opacity: 0.8; }\n  50% { transform: scale(1.25); opacity: 1; }\n  100% { transform: scale(0.9); opacity: 0.8; }\n}\n\n/* Pulsing red dot for keystore alert */\n.ih-rail-dot-alert {\n  position: absolute;\n  top: 4px;\n  right: 4px;\n  width: 8px;\n  height: 8px;\n  border-radius: 50%;\n  background: var(--ih-error);\n  box-shadow: 0 0 6px rgba(193, 31, 31, 0.8);\n  animation: ih-pulse 2s infinite ease-in-out;\n  pointer-events: none;\n}\n\n/* Rail Environment Status Dot (Visible when drawer is collapsed) */\n.ih-rail-env-dot {\n  width: 8px;\n  height: 8px;\n  border-radius: 50%;\n  margin: 2px auto 6px auto;\n  cursor: default;\n  transition: transform 0.2s ease, background-color 0.2s ease;\n  flex-shrink: 0;\n}\n\n.ih-rail-env-dot:hover {\n  transform: scale(1.3);\n}\n\n.ih-rail-env-dot--DEV {\n  background-color: var(--ih-success);\n  box-shadow: 0 0 6px var(--ih-success);\n}\n\n.ih-rail-env-dot--QA {\n  background-color: var(--ih-warning);\n  box-shadow: 0 0 6px var(--ih-warning);\n}\n\n.ih-rail-env-dot--PRD {\n  background-color: var(--ih-error);\n  box-shadow: 0 0 6px var(--ih-error);\n}\n\n.ih-rail-env-dot--UNKNOWN {\n  background-color: var(--ih-accent);\n  box-shadow: 0 0 6px var(--ih-accent);\n}\n\n/* Environment Traffic Light Badge (Header & Info View) */\n.ih-env-badge {\n  display: inline-flex;\n  align-items: center;\n  gap: 5px;\n  padding: 2px 7px;\n  border-radius: 10px;\n  font-size: 10px;\n  font-weight: 700;\n  letter-spacing: 0.5px;\n  text-transform: uppercase;\n  line-height: 1;\n  white-space: nowrap;\n  flex-shrink: 0;\n}\n\n.ih-env-dot {\n  width: 6px;\n  height: 6px;\n  border-radius: 50%;\n  background-color: currentColor;\n  box-shadow: 0 0 5px currentColor;\n  flex-shrink: 0;\n}\n\n.ih-env-badge--DEV {\n  background: rgba(48, 209, 88, 0.15);\n  color: var(--ih-success);\n  border: 1px solid rgba(48, 209, 88, 0.3);\n}\n\n.ih-env-badge--QA {\n  background: rgba(233, 115, 12, 0.15);\n  color: var(--ih-warning);\n  border: 1px solid rgba(233, 115, 12, 0.3);\n}\n\n.ih-env-badge--PRD {\n  background: rgba(193, 31, 31, 0.15);\n  color: var(--ih-error);\n  border: 1px solid rgba(193, 31, 31, 0.3);\n}\n\n.ih-env-badge--UNKNOWN {\n  background: rgba(0, 112, 242, 0.15);\n  color: var(--ih-accent);\n  border: 1px solid rgba(0, 112, 242, 0.3);\n}\n\n.ih-pill {\n  display: inline-flex;\n  align-items: center;\n  padding: 2px 8px;\n  border-radius: 12px;\n  font-size: 11px;\n  font-weight: 600;\n  background: var(--ih-bg-hover);\n  color: var(--ih-text-secondary);\n  border: 1px solid var(--ih-border);\n}\n\n.ih-rail-badge {\n  position: absolute;\n  top: 2px;\n  right: 2px;\n  min-width: 14px;\n  height: 14px;\n  padding: 0 3px;\n  border-radius: 7px;\n  background: var(--ih-accent);\n  color: #fff;\n  font-size: 9px;\n  font-weight: 700;\n  display: flex;\n  align-items: center;\n  justify-content: center;\n  line-height: 1;\n}\n\n.ih-rail-footer {\n  margin-top: auto;\n  display: flex;\n  flex-direction: column;\n  align-items: center;\n  width: 100%;\n  padding-top: 6px;\n}\n\n/* 336px Drawer Body */\n.ih-drawer-body {\n  margin-left: var(--ih-rail-width);\n  flex: 1;\n  height: 100vh;\n  display: flex;\n  flex-direction: column;\n  overflow: hidden;\n  background: var(--ih-bg-primary);\n}\n\n/* Drawer Header */\n.ih-drawer-header {\n  height: 48px;\n  padding: 0 14px;\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  border-bottom: 1px solid var(--ih-border);\n  background: var(--ih-bg-secondary);\n  flex-shrink: 0;\n}\n\n.ih-drawer-title-group {\n  display: flex;\n  align-items: center;\n  gap: 8px;\n  min-width: 0;\n}\n\n.ih-drawer-title {\n  font-size: 13px;\n  font-weight: 600;\n  color: var(--ih-text-primary);\n  white-space: nowrap;\n}\n\n.ih-drawer-subtitle {\n  font-size: 11px;\n  color: var(--ih-text-muted);\n  white-space: nowrap;\n  overflow: hidden;\n  text-overflow: ellipsis;\n}\n\n.ih-drawer-actions {\n  display: flex;\n  align-items: center;\n  gap: 4px;\n}\n\n.ih-icon-btn {\n  width: 28px;\n  height: 28px;\n  display: flex;\n  align-items: center;\n  justify-content: center;\n  background: transparent;\n  border: none;\n  color: var(--ih-text-secondary);\n  cursor: pointer;\n  border-radius: 6px;\n  transition: all 0.15s ease;\n}\n\n.ih-icon-btn:hover {\n  background: var(--ih-bg-hover);\n  color: var(--ih-text-primary);\n}\n\n.ih-icon-btn-active {\n  background: var(--ih-bg-active);\n  color: var(--ih-accent);\n}\n\n.ih-icon-btn svg {\n  width: 16px;\n  height: 16px;\n  fill: currentColor;\n}\n\n/* Drawer Content Container */\n.ih-drawer-content {\n  flex: 1;\n  overflow-y: auto;\n  overflow-x: hidden;\n  padding: 0;\n}\n\n/* Messages Header Bar (matching Image 1) */\n.ih-messages-header {\n  padding: 10px 14px;\n  background: var(--ih-bg-secondary);\n  border-bottom: 1px solid var(--ih-border);\n  display: flex;\n  flex-direction: column;\n  gap: 6px;\n}\n\n.ih-messages-meta {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  font-size: 11px;\n  color: var(--ih-text-secondary);\n}\n\n.ih-messages-status-row {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n}\n\n.ih-status-badge-started {\n  font-weight: 700;\n  color: var(--ih-success);\n  font-size: 12px;\n}\n\n/* Trace Action Bar */\n.ih-trace-bar {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  padding: 8px 12px;\n  background: var(--ih-bg-secondary);\n  border-bottom: 1px solid var(--ih-border);\n}\n\n.ih-trace-toggle-btn {\n  background: var(--ih-accent);\n  color: #fff;\n  border: none;\n  padding: 5px 12px;\n  border-radius: 6px;\n  font-size: 11px;\n  font-weight: 600;\n  cursor: pointer;\n  transition: background 0.15s ease;\n}\n\n.ih-trace-toggle-btn:hover {\n  background: var(--ih-accent-hover);\n}\n\n.ih-trace-toggle-btn.ih-active {\n  background: var(--ih-error);\n}\n\n/* Date Group Header */\n.ih-date-separator {\n  padding: 6px 12px;\n  font-size: 11px;\n  font-weight: 700;\n  color: var(--ih-text-muted);\n  background: var(--ih-bg-secondary);\n  border-bottom: 1px solid var(--ih-border-light);\n  letter-spacing: 0.5px;\n}\n\n/* Message Row (exact 4 buttons like Image 1 & 2) */\n.ih-msg-row {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  padding: 6px 12px;\n  border-bottom: 1px solid var(--ih-border-light);\n  transition: background 0.12s ease;\n}\n\n.ih-msg-row:hover {\n  background: var(--ih-bg-hover);\n}\n\n.ih-msg-row-left {\n  display: flex;\n  align-items: center;\n  gap: 8px;\n}\n\n.ih-msg-icon-status {\n  font-size: 12px;\n  font-weight: bold;\n}\n.ih-status-ok { color: var(--ih-success); }\n.ih-status-err { color: var(--ih-error); }\n.ih-status-warn { color: var(--ih-warning); }\n\n.ih-msg-time-label {\n  font-family: monospace;\n  font-size: 12px;\n  font-weight: 600;\n  color: var(--ih-text-primary);\n}\n\n.ih-msg-actions {\n  display: flex;\n  align-items: center;\n  gap: 3px;\n}\n\n.ih-action-icon-btn {\n  width: 24px;\n  height: 24px;\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  background: transparent;\n  border: 1px solid var(--ih-border);\n  border-radius: 4px;\n  color: var(--ih-text-secondary);\n  cursor: pointer;\n  padding: 0;\n  font-size: 11px;\n  font-weight: bold;\n  transition: all 0.15s ease;\n}\n\n.ih-action-icon-btn:hover {\n  background: var(--ih-bg-active);\n  color: var(--ih-accent);\n  border-color: var(--ih-accent);\n}\n\n.ih-action-icon-btn.ih-inline-trace-active {\n  background: var(--ih-success) !important;\n  color: #ffffff !important;\n  border-color: var(--ih-success) !important;\n}\n\n.ih-action-icon-btn svg {\n  width: 14px;\n  height: 14px;\n  fill: none;\n  stroke: currentColor;\n  stroke-width: 2;\n  stroke-linecap: round;\n  stroke-linejoin: round;\n}\n\n.ih-trace-letter {\n  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;\n  font-weight: 700;\n  font-size: 11px;\n  line-height: 1;\n}\n\n/* Cards & Views */\n.ih-card {\n  background: var(--ih-bg-secondary);\n  border: 1px solid var(--ih-border);\n  border-radius: 8px;\n  padding: 12px;\n  margin: 12px;\n}\n\n.ih-card-title {\n  font-size: 12px;\n  font-weight: 600;\n  color: var(--ih-text-primary);\n  margin-bottom: 8px;\n}\n\n/* Key-Value Inspection Rows */\n.ih-kv-row {\n  display: flex;\n  justify-content: space-between;\n  align-items: center;\n  padding: 5px 0;\n  border-bottom: 1px solid var(--ih-border-light);\n  font-size: 12px;\n}\n\n.ih-kv-label {\n  color: var(--ih-text-secondary);\n  font-weight: 500;\n}\n\n.ih-kv-value {\n  color: var(--ih-text-primary);\n  font-family: monospace;\n  font-size: 11px;\n  max-width: 190px;\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n}\n\n/* Jump to Menu Popover */\n.ih-jump-menu {\n  position: absolute;\n  right: calc(var(--ih-rail-width) + 8px);\n  top: 150px;\n  background: var(--ih-bg-primary);\n  border: 1px solid var(--ih-border);\n  border-radius: 8px;\n  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.25);\n  padding: 6px;\n  width: 190px;\n  z-index: 9999;\n  display: flex;\n  flex-direction: column;\n  gap: 2px;\n}\n\n.ih-jump-item {\n  display: flex;\n  align-items: center;\n  gap: 8px;\n  padding: 6px 10px;\n  font-size: 12px;\n  color: var(--ih-text-primary);\n  text-decoration: none;\n  border-radius: 4px;\n  cursor: pointer;\n  background: transparent;\n  border: none;\n  text-align: left;\n}\n\n.ih-jump-item:hover {\n  background: var(--ih-bg-hover);\n  color: var(--ih-accent);\n}\n\n.ih-jump-item svg {\n  flex-shrink: 0;\n  fill: none;\n  stroke: currentColor;\n  stroke-width: 2;\n}\n\n/* Empty State */\n.ih-empty-state {\n  text-align: center;\n  padding: 36px 16px;\n  color: var(--ih-text-muted);\n  font-size: 12px;\n}\n\n.ih-empty-state svg {\n  width: 32px;\n  height: 32px;\n  fill: var(--ih-text-muted);\n  margin-bottom: 8px;\n}\n\n/* Buttons */\n.ih-btn-primary {\n  background: var(--ih-accent);\n  color: #fff;\n  border: none;\n  padding: 6px 12px;\n  border-radius: 6px;\n  font-size: 12px;\n  font-weight: 500;\n  cursor: pointer;\n  transition: background 0.15s ease;\n}\n\n.ih-btn-primary:hover {\n  background: var(--ih-accent-hover);\n}\n\n.ih-btn-secondary {\n  background: var(--ih-bg-hover);\n  color: var(--ih-text-primary);\n  border: 1px solid var(--ih-border);\n  padding: 4px 10px;\n  border-radius: 6px;\n  font-size: 11px;\n  cursor: pointer;\n}\n\n.ih-btn-secondary:hover {\n  background: var(--ih-bg-active);\n}\n';

  // src/content/index.ts
  var drawerInstance = null;
  var sessionNonce = Math.random().toString(36).substring(2, 15);
  async function initContentScript() {
    if (!isExtensionAlive()) {
      logger.warn("Content script initiated after extension context invalidated.");
      return;
    }
    const win = window;
    if (win.__IH_CONTENT_INITIALIZED__) {
      return;
    }
    win.__IH_CONTENT_INITIALIZED__ = true;
    logger.info("Initializing IntegrationHelper Content Script on:", window.location.href);
    EnvironmentStripe.inject();
    drawerInstance = new Drawer(drawer_default);
    drawerInstance.mount();
    win.__IH_DRAWER__ = drawerInstance;
    TraceBadgeManager.init((stepInfo) => {
      logger.info("BPMN Sequence Flow badge clicked:", stepInfo);
      if (drawerInstance) {
        drawerInstance.setSelectedStep(stepInfo);
      }
    });
    if (typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
      chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
        if (message.type === "TOGGLE_DRAWER") {
          drawerInstance?.toggle();
          sendResponse({ success: true, isOpen: drawerInstance?.isExpanded() });
          return true;
        }
        if (message.type === "OPEN_DRAWER") {
          if (message.tab) {
            drawerInstance?.switchTab(message.tab);
          }
          drawerInstance?.open();
          sendResponse({ success: true, isOpen: true });
          return true;
        }
        return false;
      });
    }
    window.addEventListener("message", (event) => {
      if (event.source !== window) return;
      const msg = event.data;
      if (!msg || typeof msg !== "object") return;
      if (msg.source !== "integration-helper-page" || msg.nonce !== sessionNonce) return;
      logger.debug("Content script received validated bridge message:", msg.action, msg.payload);
    });
    window.postMessage(
      {
        source: "integration-helper-content",
        nonce: sessionNonce,
        action: "ping"
      },
      "*"
    );
  }
  safeRun("content-script-init", initContentScript);
})();
