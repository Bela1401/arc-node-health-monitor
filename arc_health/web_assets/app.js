(function () {
  "use strict";

  const STORAGE_KEYS = {
    history: "arc-health-dashboard-history-v2",
    savedNodes: "arc-health-dashboard-saved-nodes-v2",
    preferences: "arc-health-dashboard-preferences-v2",
  };
  const HISTORY_LIMIT = 180;
  const SAVED_NODES_LIMIT = 12;
  const DEFAULT_INTERVAL = 30;
  const DEFAULT_TAB = "summary";
  const STATUS_LABELS = { healthy: "Healthy", warning: "Warning", critical: "Critical", unknown: "Unknown" };
  const STATUS_COLORS = { healthy: "#22c55e", warning: "#f59e0b", critical: "#ef4444", unknown: "#64748b", accent: "#ff8f3f" };
  const EMPTY_KPI_CARDS = [
    "Overall Health",
    "RPC Latency",
    "Block Height",
    "Chain Progression",
    "Sync Distance",
    "Execution Metrics",
    "Consensus Metrics",
    "Client Version",
    "Peer Count",
  ];

  const elements = {
    form: document.getElementById("health-form"),
    rpcUrl: document.getElementById("rpc_url"),
    host: document.getElementById("host"),
    network: document.getElementById("network"),
    expectedChainId: document.getElementById("expected_chain_id"),
    rpcPort: document.getElementById("rpc_port"),
    executionMetricsPort: document.getElementById("execution_metrics_port"),
    consensusMetricsPort: document.getElementById("consensus_metrics_port"),
    timeoutSeconds: document.getElementById("timeout_seconds"),
    submitButton: document.getElementById("submit-button"),
    saveNodeButton: document.getElementById("save-node-button"),
    formStatus: document.getElementById("form-status"),
    autoRefreshToggle: document.getElementById("auto-refresh-toggle"),
    refreshInterval: document.getElementById("refresh-interval"),
    lastCheckedInline: document.getElementById("last-checked-inline"),
    headerTarget: document.getElementById("header-target"),
    headerNetwork: document.getElementById("header-network"),
    headerLastChecked: document.getElementById("header-last-checked"),
    headerRefreshButton: document.getElementById("header-refresh-button"),
    headerOverallBadge: document.getElementById("header-overall-badge"),
    controlProbeMode: document.getElementById("control-probe-mode"),
    statusStrip: document.getElementById("status-strip"),
    kpiGrid: document.getElementById("kpi-grid"),
    rpcLatencyChart: document.getElementById("rpc-latency-chart"),
    blockHeightChart: document.getElementById("block-height-chart"),
    serviceHealthRing: document.getElementById("service-health-ring"),
    metricsAvailabilityChart: document.getElementById("metrics-availability-chart"),
    rpcChartTrend: document.getElementById("rpc-chart-trend"),
    blockChartTrend: document.getElementById("block-chart-trend"),
    serviceRingTrend: document.getElementById("service-ring-trend"),
    metricsBarTrend: document.getElementById("metrics-bar-trend"),
    diagnosticEmpty: document.getElementById("diagnostic-empty"),
    diagnosticPanel: document.getElementById("diagnostic-panel"),
    diagnosticSeverityBadge: document.getElementById("diagnostic-severity-badge"),
    diagnosticSummary: document.getElementById("diagnostic-summary"),
    diagnosticDescription: document.getElementById("diagnostic-description"),
    diagnosticCause: document.getElementById("diagnostic-cause"),
    diagnosticService: document.getElementById("diagnostic-service"),
    diagnosticFix: document.getElementById("diagnostic-fix"),
    diagnosticProbeMode: document.getElementById("diagnostic-probe-mode"),
    diagnosticBanner: document.getElementById("diagnostic-banner"),
    metricsTableBody: document.getElementById("metrics-table-body"),
    targetDisplayHost: document.getElementById("target-display-host"),
    targetResolvedHost: document.getElementById("target-resolved-host"),
    targetProbeMode: document.getElementById("target-probe-mode"),
    targetRpcUrl: document.getElementById("target-rpc-url"),
    targetExecutionUrl: document.getElementById("target-execution-url"),
    targetConsensusUrl: document.getElementById("target-consensus-url"),
    toggleDataPanel: document.getElementById("toggle-data-panel"),
    copyRawJson: document.getElementById("copy-raw-json"),
    tabs: Array.from(document.querySelectorAll(".tab-button")),
    panels: Array.from(document.querySelectorAll(".tab-panel")),
    tabsRoot: document.querySelector(".tabs"),
    tabPanelsRoot: document.querySelector(".tab-panels"),
    summaryMessage: document.getElementById("summary-message"),
    notesList: document.getElementById("notes-list"),
    rawJsonOutput: document.getElementById("raw-json-output"),
    debugHistoryDepth: document.getElementById("debug-history-depth"),
    debugLastError: document.getElementById("debug-last-error"),
    debugAutoRefresh: document.getElementById("debug-auto-refresh"),
    debugSavedCount: document.getElementById("debug-saved-count"),
    clearHistoryButton: document.getElementById("clear-history-button"),
    clearSavedNodesButton: document.getElementById("clear-saved-nodes-button"),
    savedNodesList: document.getElementById("saved-nodes-list"),
    savedNodesEmpty: document.getElementById("saved-nodes-empty"),
    savedNodeCount: document.getElementById("saved-node-count"),
    sidebar: document.getElementById("sidebar"),
    sidebarOverlay: document.getElementById("sidebar-overlay"),
    sidebarToggle: document.getElementById("sidebar-toggle"),
    sidebarClose: document.getElementById("sidebar-close"),
    navLinks: Array.from(document.querySelectorAll(".nav-link")),
  };

  if (!elements.form) {
    return;
  }

  const state = {
    latestResponse: null,
    latestHistoryEntry: null,
    lastError: null,
    currentTargetKey: "",
    history: readStorage(STORAGE_KEYS.history, []),
    savedNodes: readStorage(STORAGE_KEYS.savedNodes, []),
    preferences: {
      autoRefresh: false,
      refreshInterval: DEFAULT_INTERVAL,
      activeTab: DEFAULT_TAB,
      dataPanelCollapsed: false,
      lastForm: {},
      ...readStorage(STORAGE_KEYS.preferences, {}),
    },
    autoRefreshTimer: null,
    isChecking: false,
  };

  init();

  function init() {
    bindEvents();
    hydrateFormFromPreferences();
    setActiveTab(state.preferences.activeTab || DEFAULT_TAB);
    updateDataPanelCollapse(Boolean(state.preferences.dataPanelCollapsed));
    renderAll();
    if (getTrimmedValue(elements.host) || getTrimmedValue(elements.rpcUrl)) {
      handleCheck({ source: "startup", quiet: true });
    }
  }

  function bindEvents() {
    elements.form.addEventListener("submit", function (event) {
      event.preventDefault();
      handleCheck({ source: "manual" });
    });
    elements.headerRefreshButton.addEventListener("click", function () { handleCheck({ source: "manual" }); });
    elements.saveNodeButton.addEventListener("click", handleSaveNode);
    elements.autoRefreshToggle.addEventListener("change", function () {
      state.preferences.autoRefresh = elements.autoRefreshToggle.checked;
      persistPreferences();
      renderDebugPanel();
      scheduleAutoRefresh();
    });
    elements.refreshInterval.addEventListener("change", function () {
      state.preferences.refreshInterval = normalizeRefreshInterval(elements.refreshInterval.value);
      elements.refreshInterval.value = String(state.preferences.refreshInterval);
      persistPreferences();
      renderDebugPanel();
      scheduleAutoRefresh();
    });
    elements.copyRawJson.addEventListener("click", copyRawJsonToClipboard);
    elements.toggleDataPanel.addEventListener("click", function () {
      updateDataPanelCollapse(!state.preferences.dataPanelCollapsed);
      persistPreferences();
    });
    elements.tabs.forEach(function (button) { button.addEventListener("click", function () { setActiveTab(button.dataset.tab || DEFAULT_TAB); }); });
    elements.clearHistoryButton.addEventListener("click", function () {
      state.history = [];
      writeStorage(STORAGE_KEYS.history, state.history);
      renderCharts();
      renderDebugPanel();
      showFormStatus("Stored chart history cleared.", "success");
    });
    if (elements.clearSavedNodesButton) {
      elements.clearSavedNodesButton.addEventListener("click", function () {
        state.savedNodes = [];
        writeStorage(STORAGE_KEYS.savedNodes, state.savedNodes);
        renderSavedNodes();
        renderDebugPanel();
        showFormStatus("Saved nodes cleared.", "success");
      });
    }
    if (elements.savedNodesList) {
      elements.savedNodesList.addEventListener("click", handleSavedNodeListClick);
    }
    elements.sidebarToggle.addEventListener("click", openSidebar);
    if (elements.sidebarClose) {
      elements.sidebarClose.addEventListener("click", closeSidebar);
    }
    elements.sidebarOverlay.addEventListener("click", closeSidebar);
    elements.navLinks.forEach(function (link) { link.addEventListener("click", function () { setActiveNavLink(link.getAttribute("href") || "#overview"); closeSidebar(); }); });
    document.addEventListener("visibilitychange", function () { document.hidden ? clearAutoRefreshTimer() : scheduleAutoRefresh(); });
  }

  async function handleCheck(options) {
    const payload = collectPayload();
    if (!payload.host && !payload.rpc_url) {
      showFormStatus("Enter a public HTTPS RPC URL or a public IP / hostname before running a check.", "error");
      return;
    }
    state.currentTargetKey = buildTargetKey(payload);
    state.preferences.lastForm = payload;
    persistPreferences();
    if (state.isChecking) {
      return;
    }
    state.isChecking = true;
    setLoadingState(true);
    if (!options || !options.quiet) {
      showFormStatus("Running Arc node health check...", "loading");
    }
    try {
      const response = await fetch("/api/check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      let body = null;
      try { body = await response.json(); } catch (error) { body = null; }
      if (!response.ok) {
        throw new Error(buildApiError(response.status, body));
      }
      state.latestResponse = body;
      state.lastError = null;
      state.latestHistoryEntry = buildHistoryEntry(payload, body);
      state.currentTargetKey = state.latestHistoryEntry.targetKey;
      pushHistoryEntry(state.latestHistoryEntry);
      renderAll();
      showFormStatus("Check completed successfully.", "success");
    } catch (error) {
      state.lastError = error instanceof Error ? error.message : String(error);
      renderAll();
      showFormStatus(state.lastError, "error");
    } finally {
      state.isChecking = false;
      setLoadingState(false);
      scheduleAutoRefresh();
    }
  }

  function collectPayload() {
    return {
      rpc_url: getTrimmedValue(elements.rpcUrl),
      host: getTrimmedValue(elements.host),
      network: getTrimmedValue(elements.network) || "arc-testnet",
      expected_chain_id: getNumberOrBlank(elements.expectedChainId),
      rpc_port: getNumberOrBlank(elements.rpcPort),
      execution_metrics_port: getNumberOrBlank(elements.executionMetricsPort),
      consensus_metrics_port: getNumberOrBlank(elements.consensusMetricsPort),
      timeout_seconds: getNumberOrBlank(elements.timeoutSeconds),
    };
  }

  function hydrateFormFromPreferences() {
    const lastForm = state.preferences.lastForm || {};
    setValue(elements.rpcUrl, lastForm.rpc_url || "");
    setValue(elements.host, lastForm.host || "");
    setValue(elements.network, lastForm.network || "arc-testnet");
    setValue(elements.expectedChainId, stringifyStoredValue(lastForm.expected_chain_id, "5042002"));
    setValue(elements.rpcPort, stringifyStoredValue(lastForm.rpc_port, "8545"));
    setValue(elements.executionMetricsPort, stringifyStoredValue(lastForm.execution_metrics_port, "9001"));
    setValue(elements.consensusMetricsPort, stringifyStoredValue(lastForm.consensus_metrics_port, "29000"));
    setValue(elements.timeoutSeconds, stringifyStoredValue(lastForm.timeout_seconds, "5"));
    elements.autoRefreshToggle.checked = Boolean(state.preferences.autoRefresh);
    state.preferences.refreshInterval = normalizeRefreshInterval(state.preferences.refreshInterval);
    elements.refreshInterval.value = String(state.preferences.refreshInterval);
  }

  function renderAll() {
    renderHeader();
    renderStatusStrip();
    renderDiagnostics();
    renderKpis();
    renderCharts();
    renderMetricsTable();
    renderTargetDetails();
    renderSummaryPanel();
    renderRawJsonPanel();
    renderDebugPanel();
    renderSavedNodes();
  }

  function renderHeader() {
    const snapshot = getSnapshot();
    const target = getTarget();
    const payload = collectPayload();
    const overallStatus = snapshot ? normalizeStatus(snapshot.overall && snapshot.overall.status) : state.lastError ? "critical" : "unknown";
    const displayHost = target ? target.display_host : payload.host || payload.rpc_url || "No target selected";
    const network = target ? target.network : payload.network || "Arc Testnet";
    const checkedEpoch = snapshot ? snapshot.generated_at_epoch : null;
    elements.headerTarget.textContent = displayHost || "No target selected";
    elements.headerNetwork.textContent = networkLabel(network);
    elements.headerLastChecked.textContent = checkedEpoch ? "Last checked: " + formatTimestamp(checkedEpoch) : "Last checked: never";
    elements.headerOverallBadge.className = "status-badge " + statusClass(overallStatus);
    elements.headerOverallBadge.textContent = state.lastError && !snapshot ? "Error" : STATUS_LABELS[overallStatus];
    elements.controlProbeMode.textContent = formatProbeMode(target ? target.probe_mode : payload.rpc_url ? "public_rpc_url" : "public_host_ports");
    elements.lastCheckedInline.textContent = checkedEpoch ? formatTimestamp(checkedEpoch) : "Never";
  }

  function renderStatusStrip() {
    const snapshot = getSnapshot();
    if (!snapshot) {
      const items = [
        { label: "Overall", value: state.lastError ? "Error" : "Idle", subtext: state.lastError || "Waiting for first check", status: state.lastError ? "critical" : "unknown" },
        { label: "RPC", value: "Unknown", subtext: "No probe data yet", status: "unknown" },
        { label: "Execution", value: "Unknown", subtext: "No service signal yet", status: "unknown" },
        { label: "Consensus", value: "Unknown", subtext: "No service signal yet", status: "unknown" },
        { label: "Metrics", value: "Unknown", subtext: "No metrics sample yet", status: "unknown" },
        { label: "Sync", value: "Unknown", subtext: "No chain observation yet", status: "unknown" },
      ];
      elements.statusStrip.innerHTML = items.map(renderStatusPill).join("");
      return;
    }
    const rpc = snapshot.checks.rpc;
    const metricsHealth = deriveMetricsHealth(snapshot);
    const syncHealth = deriveSyncHealth(snapshot);
    const items = [
      { label: "Overall", value: STATUS_LABELS[normalizeStatus(snapshot.overall.status)], subtext: snapshot.overall.summary, status: normalizeStatus(snapshot.overall.status) },
      { label: "RPC", value: rpc.success ? "Reachable" : "Failed", subtext: rpc.success ? formatLatency(rpc.latency_ms) : fallbackText(rpc.error, "RPC error"), status: rpc.success ? "healthy" : "critical" },
      { label: "Execution", value: snapshot.services.execution.up ? "Up" : "Down", subtext: joinEvidence(snapshot.services.execution.evidence), status: snapshot.services.execution.up ? "healthy" : "critical" },
      { label: "Consensus", value: snapshot.services.consensus.up ? "Up" : "Down", subtext: joinEvidence(snapshot.services.consensus.evidence), status: snapshot.services.consensus.up ? "healthy" : "critical" },
      { label: "Metrics", value: metricsHealth.value, subtext: metricsHealth.subtext, status: metricsHealth.status },
      { label: "Sync", value: syncHealth.value, subtext: syncHealth.subtext, status: syncHealth.status },
    ];
    elements.statusStrip.innerHTML = items.map(renderStatusPill).join("");
  }

  function renderStatusPill(item) {
    return [
      '<article class="status-pill ' + statusClass(item.status) + '">',
      '<span class="status-pill-label">' + escapeHtml(item.label) + "</span>",
      '<strong class="status-pill-value">' + escapeHtml(item.value) + "</strong>",
      '<span class="status-pill-subtext">' + escapeHtml(item.subtext) + "</span>",
      "</article>",
    ].join("");
  }

  function renderKpis() {
    const snapshot = getSnapshot();
    const history = getRenderableHistory();
    if (!snapshot) {
      elements.kpiGrid.innerHTML = EMPTY_KPI_CARDS.map(function (title) {
        return [
          '<article class="kpi-card">',
          '<div class="kpi-card-top"><div class="kpi-title">' + escapeHtml(title) + '</div><span class="status-badge status-unknown">Idle</span></div>',
          '<div class="kpi-value">--</div>',
          '<p class="kpi-description">Run the checker to populate this widget.</p>',
          '<div class="kpi-meta"><span class="kpi-trend">No trend yet</span><div class="sparkline">' + renderSparklinePlaceholder() + "</div></div>",
          "</article>",
        ].join("");
      }).join("");
      return;
    }
    const cards = buildKpiCards(snapshot, history);
    elements.kpiGrid.innerHTML = cards.map(function (card) {
      return [
        '<article class="kpi-card">',
        '<div class="kpi-card-top"><div class="kpi-title">' + escapeHtml(card.title) + '</div><span class="status-badge ' + statusClass(card.status) + '">' + escapeHtml(card.badge || STATUS_LABELS[normalizeStatus(card.status)]) + "</span></div>",
        '<div class="kpi-value">' + escapeHtml(card.value) + "</div>",
        '<p class="kpi-description">' + escapeHtml(card.description) + "</p>",
        '<div class="kpi-meta"><span class="kpi-trend">' + escapeHtml(card.trend) + '</span><div class="sparkline">' + renderSparkline(card.sparklineValues, card.status) + "</div></div>",
        "</article>",
      ].join("");
    }).join("");
  }

  function renderCharts() {
    const snapshot = getSnapshot();
    const history = getRenderableHistory();
    renderLatencyChart(history);
    renderBlockChart(history);
    renderServiceRing(snapshot);
    renderMetricsBars(snapshot, history);
  }

  function renderLatencyChart(history) {
    const datapoints = history.filter(function (entry) { return isFiniteNumber(entry.rpcLatencyMs); }).map(function (entry) {
      return { label: formatShortTimestamp(entry.generatedAtEpoch), value: entry.rpcLatencyMs };
    });
    elements.rpcLatencyChart.innerHTML = renderLineChart(datapoints, {
      color: STATUS_COLORS.healthy,
      empty: "Run multiple checks to build an RPC latency trend line.",
      footer: function (values) { return "Latest " + formatLatency(values[values.length - 1]) + " | avg " + formatLatency(average(values)); },
    });
    elements.rpcChartTrend.textContent = datapoints.length > 1 ? datapoints.length + " samples" : datapoints.length === 1 ? "First sample" : "Waiting for data";
  }

  function renderBlockChart(history) {
    const datapoints = history.filter(function (entry) { return isFiniteNumber(entry.blockNumber); }).map(function (entry) {
      return { label: formatShortTimestamp(entry.generatedAtEpoch), value: entry.blockNumber };
    });
    elements.blockHeightChart.innerHTML = renderLineChart(datapoints, {
      color: STATUS_COLORS.accent,
      empty: "Run multiple checks to build a block height progression chart.",
      footer: function (values) {
        const latest = values[values.length - 1];
        const delta = values.length > 1 ? latest - values[0] : null;
        return delta === null ? "Latest " + formatInteger(latest) : "Latest " + formatInteger(latest) + " | +" + formatInteger(delta) + " over window";
      },
    });
    elements.blockChartTrend.textContent = datapoints.length > 1 ? "Window delta " + formatInteger(datapoints[datapoints.length - 1].value - datapoints[0].value) : datapoints.length === 1 ? "First sample" : "Waiting for data";
  }

  function renderServiceRing(snapshot) {
    if (!snapshot) {
      elements.serviceHealthRing.innerHTML = renderChartPlaceholder("Service health ring will appear after the first check.");
      elements.serviceRingTrend.textContent = "Waiting for data";
      return;
    }
    const metricsHealth = deriveMetricsHealth(snapshot);
    const syncHealth = deriveSyncHealth(snapshot);
    const items = [
      { label: "RPC", status: snapshot.checks.rpc.success ? "healthy" : "critical" },
      { label: "Execution", status: snapshot.services.execution.up ? "healthy" : "critical" },
      { label: "Consensus", status: snapshot.services.consensus.up ? "healthy" : "critical" },
      { label: "Metrics", status: metricsHealth.status },
      { label: "Sync", status: syncHealth.status },
    ];
    const healthyCount = items.filter(function (item) { return item.status === "healthy"; }).length;
    const circumference = 2 * Math.PI * 64;
    const segment = circumference / items.length;
    const gap = 7;
    let offset = 0;
    const circles = items.map(function (item) {
      const circle = [
        '<circle cx="120" cy="120" r="64" fill="none" stroke="' + STATUS_COLORS[item.status] + '" stroke-width="18"',
        ' stroke-linecap="round"',
        ' stroke-dasharray="' + Math.max(0, segment - gap) + " " + circumference + '"',
        ' stroke-dashoffset="' + (-offset) + '"',
        ' transform="rotate(-90 120 120)"></circle>',
      ].join("");
      offset += segment;
      return circle;
    }).join("");
    const legend = items.map(function (item) {
      return [
        '<div class="legend-row">',
        '<span class="legend-key"><span class="legend-dot" style="background:' + STATUS_COLORS[item.status] + '"></span>' + escapeHtml(item.label) + "</span>",
        '<span class="status-badge ' + statusClass(item.status) + '">' + escapeHtml(STATUS_LABELS[item.status]) + "</span>",
        "</div>",
      ].join("");
    }).join("");
    elements.serviceHealthRing.innerHTML = [
      '<div class="service-ring-wrap"><div class="ring-chart-grid">',
      '<svg class="chart-svg ring-chart" viewBox="0 0 240 240" role="img" aria-label="Service health ring chart">',
      '<circle cx="120" cy="120" r="64" fill="none" stroke="rgba(255,255,255,0.07)" stroke-width="18"></circle>',
      circles,
      "</svg>",
      '<div class="ring-summary"><span class="mini-label">Healthy services</span><strong>' + healthyCount + "/" + items.length + "</strong><span>" + escapeHtml(STATUS_LABELS[normalizeStatus(snapshot.overall.status)]) + "</span></div>",
      '<div class="ring-legend">' + legend + "</div></div></div>",
    ].join("");
    elements.serviceRingTrend.textContent = healthyCount + " of " + items.length + " signals healthy";
  }

  function renderMetricsBars(snapshot, history) {
    if (!snapshot) {
      elements.metricsAvailabilityChart.innerHTML = renderChartPlaceholder("Metrics availability history will appear after the first check.");
      elements.metricsBarTrend.textContent = "Waiting for data";
      return;
    }
    const checks = [
      { key: "rpc", configuredField: "rpcConfigured", successField: "rpcSuccess", label: "RPC" },
      { key: "execution", configuredField: "executionConfigured", successField: "executionSuccess", label: "Execution metrics" },
      { key: "consensus", configuredField: "consensusConfigured", successField: "consensusSuccess", label: "Consensus metrics" },
    ];
    const rows = checks.map(function (check) {
      const samples = history.filter(function (entry) { return entry[check.configuredField]; });
      const successful = samples.filter(function (entry) { return entry[check.successField]; }).length;
      const ratio = samples.length ? Math.round((successful / samples.length) * 100) : 0;
      const status = ratio === 100 ? "healthy" : ratio === 0 ? "critical" : "warning";
      const suffix = samples.length ? successful + "/" + samples.length + " successful checks" : "Not configured or no samples yet";
      return [
        '<div class="bar-row">',
        '<div class="bar-meta"><strong>' + escapeHtml(check.label) + "</strong><span>" + ratio + "%</span></div>",
        '<div class="bar-track"><div class="bar-fill" style="width:' + ratio + "%;background:" + STATUS_COLORS[status] + ';"></div></div>',
        '<span class="muted-copy">' + escapeHtml(suffix) + "</span>",
        "</div>",
      ].join("");
    }).join("");
    elements.metricsAvailabilityChart.innerHTML = '<div class="bar-chart-wrap">' + rows + "</div>";
    elements.metricsBarTrend.textContent = history.length ? "Based on last " + history.length + " checks" : "Latest check only";
  }

  function renderDiagnostics() {
    const snapshot = getSnapshot();
    const target = getTarget();
    if (!snapshot && !state.lastError) {
      elements.diagnosticEmpty.classList.remove("hidden");
      elements.diagnosticPanel.classList.add("hidden");
      elements.diagnosticSeverityBadge.className = "status-badge status-unknown";
      elements.diagnosticSeverityBadge.textContent = "Unknown";
      return;
    }
    const diagnostic = snapshot ? deriveDiagnostic(snapshot, target) : deriveErrorDiagnostic(state.lastError);
    elements.diagnosticEmpty.classList.add("hidden");
    elements.diagnosticPanel.classList.remove("hidden");
    elements.diagnosticSeverityBadge.className = "status-badge " + statusClass(diagnostic.status);
    elements.diagnosticSeverityBadge.textContent = STATUS_LABELS[normalizeStatus(diagnostic.status)];
    elements.diagnosticSummary.textContent = diagnostic.summary;
    elements.diagnosticDescription.textContent = diagnostic.description;
    elements.diagnosticCause.textContent = diagnostic.cause;
    elements.diagnosticService.textContent = diagnostic.service;
    elements.diagnosticFix.textContent = diagnostic.fix;
    elements.diagnosticProbeMode.textContent = diagnostic.probeMode;
    if (diagnostic.banner) {
      elements.diagnosticBanner.classList.remove("hidden");
      elements.diagnosticBanner.innerHTML = "<p>" + escapeHtml(diagnostic.banner) + "</p>";
    } else {
      elements.diagnosticBanner.classList.add("hidden");
      elements.diagnosticBanner.textContent = "";
    }
  }

  function renderMetricsTable() {
    const snapshot = getSnapshot();
    if (!snapshot) {
      elements.metricsTableBody.innerHTML = '<tr><td colspan="6" class="muted-copy">Run a check to populate endpoint details.</td></tr>';
      return;
    }
    const rpc = snapshot.checks.rpc;
    const execution = snapshot.checks.execution_metrics;
    const consensus = snapshot.checks.consensus_metrics;
    const rows = [
      {
        component: "RPC",
        status: rpc.success ? "healthy" : "critical",
        statusText: rpc.success ? "Reachable" : "Failed",
        http: "JSON-RPC",
        latency: rpc.success ? formatLatency(rpc.latency_ms) : "n/a",
        samples: "--",
        details: [detailLine("Block", rpc.block_number !== null ? formatInteger(rpc.block_number) : "Unavailable"), detailLine("Chain ID", rpc.chain_id !== null ? String(rpc.chain_id) : "Unavailable"), detailLine("Client", fallbackText(rpc.client_version, "Not reported")), detailLine("Peers", rpc.peer_count !== null ? String(rpc.peer_count) : "Unknown"), detailLine("Sync", formatSyncState(rpc))].join(""),
      },
      {
        component: "Execution metrics",
        status: execution.configured ? (execution.success ? "healthy" : "critical") : "unknown",
        statusText: execution.configured ? (execution.success ? "Reachable" : "Failed") : "Not configured",
        http: execution.http_status !== null ? String(execution.http_status) : "--",
        latency: execution.success ? formatLatency(execution.latency_ms) : execution.configured ? "n/a" : "--",
        samples: execution.sample_count !== null ? formatInteger(execution.sample_count) : "--",
        details: [detailLine("Endpoint", fallbackText(execution.endpoint, "Disabled")), detailLine("Signal", execution.success ? "Prometheus text parsed" : fallbackText(execution.error, "No response")), detailLine("Future", "Native Arc metrics can be surfaced here when the metric names are known.")].join(""),
      },
      {
        component: "Consensus metrics",
        status: consensus.configured ? (consensus.success ? "healthy" : "critical") : "unknown",
        statusText: consensus.configured ? (consensus.success ? "Reachable" : "Failed") : "Not configured",
        http: consensus.http_status !== null ? String(consensus.http_status) : "--",
        latency: consensus.success ? formatLatency(consensus.latency_ms) : consensus.configured ? "n/a" : "--",
        samples: consensus.sample_count !== null ? formatInteger(consensus.sample_count) : "--",
        details: [detailLine("Endpoint", fallbackText(consensus.endpoint, "Disabled")), detailLine("Signal", consensus.success ? "Prometheus text parsed" : fallbackText(consensus.error, "No response")), detailLine("Future", "Consensus-specific parsing can be layered in without changing the checker API.")].join(""),
      },
    ];
    elements.metricsTableBody.innerHTML = rows.map(function (row) {
      return [
        "<tr>",
        "<td><strong>" + escapeHtml(row.component) + "</strong></td>",
        '<td><span class="status-badge ' + statusClass(row.status) + '">' + escapeHtml(row.statusText) + "</span></td>",
        "<td>" + escapeHtml(row.http) + "</td>",
        "<td>" + escapeHtml(row.latency) + "</td>",
        "<td>" + escapeHtml(row.samples) + "</td>",
        '<td class="metric-detail">' + row.details + "</td>",
        "</tr>",
      ].join("");
    }).join("");
  }

  function renderTargetDetails() {
    const target = getTarget();
    if (!target) {
      elements.targetDisplayHost.textContent = "-";
      elements.targetResolvedHost.textContent = "-";
      elements.targetProbeMode.textContent = "-";
      elements.targetRpcUrl.textContent = "-";
      elements.targetExecutionUrl.textContent = "-";
      elements.targetConsensusUrl.textContent = "-";
      return;
    }
    elements.targetDisplayHost.textContent = target.display_host || "-";
    elements.targetResolvedHost.textContent = target.resolved_host || "-";
    elements.targetProbeMode.textContent = formatProbeMode(target.probe_mode);
    elements.targetRpcUrl.textContent = fallbackText(target.rpc_url, "Unavailable");
    elements.targetExecutionUrl.textContent = fallbackText(target.execution_metrics_url, "Not configured");
    elements.targetConsensusUrl.textContent = fallbackText(target.consensus_metrics_url, "Not configured");
  }

  function renderSummaryPanel() {
    const snapshot = getSnapshot();
    const target = getTarget();
    const history = getRenderableHistory();
    const notes = [];
    if (snapshot) {
      const summary = [target ? target.display_host : "This node", "is", STATUS_LABELS[normalizeStatus(snapshot.overall.status)].toLowerCase(), "on", networkLabel(snapshot.network), "."].join(" ");
      const rpcLatencyText = snapshot.checks.rpc.success ? "RPC responded in " + formatLatency(snapshot.checks.rpc.latency_ms) + "." : "RPC did not answer successfully.";
      const blockText = snapshot.block_observation.block_number !== null ? "Latest observed block is " + formatInteger(snapshot.block_observation.block_number) + "." : "No block height could be observed from RPC.";
      const syncText = deriveSyncHealth(snapshot).subtext + ".";
      elements.summaryMessage.textContent = summary + " " + rpcLatencyText + " " + blockText + " " + syncText;
      snapshot.overall.notes.forEach(function (note) { notes.push(note); });
      if (target && target.probe_mode === "local_self") {
        notes.push("This result used self-host mapping, so the dashboard probed local node endpoints instead of public ports.");
      } else if (target && target.probe_mode === "public_rpc_url") {
        notes.push("This result used the recommended shared HTTPS RPC mode. Only the provided RPC URL and any explicit public metrics URLs were probed.");
      }
      if (history.length) {
        notes.push("Chart history currently stores " + history.length + " local samples for this target.");
      }
    } else if (state.lastError) {
      elements.summaryMessage.textContent = "The last check failed before any snapshot was rendered.";
      notes.push(state.lastError);
    } else {
      elements.summaryMessage.textContent = "Run a check to see a compact operator summary.";
    }
    elements.notesList.innerHTML = notes.length ? notes.map(function (note) { return "<li>" + escapeHtml(note) + "</li>"; }).join("") : "<li>No warnings or critical notes yet.</li>";
  }

  function renderRawJsonPanel() {
    elements.rawJsonOutput.textContent = state.latestResponse ? JSON.stringify(state.latestResponse, null, 2) : "// Raw JSON will appear here after the first successful check.";
  }

  function renderDebugPanel() {
    const history = getRenderableHistory();
    const activeInterval = normalizeRefreshInterval(state.preferences.refreshInterval);
    elements.debugHistoryDepth.textContent = history.length + " checks";
    elements.debugLastError.textContent = state.lastError || "None";
    elements.debugAutoRefresh.textContent = state.preferences.autoRefresh ? "Enabled (" + activeInterval + "s)" : "Disabled";
    elements.debugSavedCount.textContent = String(state.savedNodes.length);
    if (elements.savedNodeCount) {
      elements.savedNodeCount.textContent = String(state.savedNodes.length);
    }
  }

  function renderSavedNodes() {
    if (!elements.savedNodesList || !elements.savedNodesEmpty || !elements.savedNodeCount) {
      return;
    }
    const nodes = state.savedNodes.slice().sort(function (left, right) { return right.savedAt - left.savedAt; });
    elements.savedNodeCount.textContent = String(nodes.length);
    if (!nodes.length) {
      elements.savedNodesList.innerHTML = "";
      elements.savedNodesEmpty.classList.remove("hidden");
      return;
    }
    elements.savedNodesEmpty.classList.add("hidden");
    elements.savedNodesList.innerHTML = nodes.map(function (node) {
      const displayTarget = node.host || node.rpc_url || "Saved target";
      const metricsMeta = ["RPC " + fallbackText(node.rpc_port, "default"), node.execution_metrics_port === "" ? "EL off" : "EL " + node.execution_metrics_port, node.consensus_metrics_port === "" ? "CL off" : "CL " + node.consensus_metrics_port].join(" | ");
      return [
        '<article class="saved-node-card">',
        '<div class="saved-node-main"><div class="saved-node-name">' + escapeHtml(displayTarget) + '</div><div class="saved-node-meta">' + escapeHtml(networkLabel(node.network)) + " | " + escapeHtml(metricsMeta) + "</div></div>",
        '<div class="saved-node-actions">',
        '<button class="secondary-button" type="button" data-action="load" data-node-id="' + escapeHtml(node.id) + '">Load</button>',
        '<button class="secondary-button" type="button" data-action="remove" data-node-id="' + escapeHtml(node.id) + '">Remove</button>',
        "</div></article>",
      ].join("");
    }).join("");
  }

  function handleSavedNodeListClick(event) {
    const target = event.target.closest("[data-action]");
    if (!target) {
      return;
    }
    const nodeId = target.getAttribute("data-node-id");
    if (!nodeId) {
      return;
    }
    if (target.getAttribute("data-action") === "load") {
      loadSavedNode(nodeId);
      closeSidebar();
      return;
    }
    if (target.getAttribute("data-action") === "remove") {
      removeSavedNode(nodeId);
    }
  }

  function handleSaveNode() {
    const payload = collectPayload();
    if (!payload.host && !payload.rpc_url) {
      showFormStatus("Enter a public HTTPS RPC URL or a host before saving a node preset.", "error");
      return;
    }
    const node = { id: buildTargetKey(payload), rpc_url: payload.rpc_url, host: payload.host, network: payload.network, expected_chain_id: payload.expected_chain_id, rpc_port: payload.rpc_port, execution_metrics_port: payload.execution_metrics_port, consensus_metrics_port: payload.consensus_metrics_port, timeout_seconds: payload.timeout_seconds, savedAt: Date.now() };
    state.savedNodes = state.savedNodes.filter(function (item) { return item.id !== node.id; }).concat(node).slice(-SAVED_NODES_LIMIT);
    writeStorage(STORAGE_KEYS.savedNodes, state.savedNodes);
    renderSavedNodes();
    renderDebugPanel();
    showFormStatus("Node preset saved to this browser.", "success");
  }

  function loadSavedNode(nodeId) {
    const node = state.savedNodes.find(function (item) { return item.id === nodeId; });
    if (!node) {
      return;
    }
    setValue(elements.rpcUrl, node.rpc_url || "");
    setValue(elements.host, node.host || "");
    setValue(elements.network, node.network || "arc-testnet");
    setValue(elements.expectedChainId, stringifyStoredValue(node.expected_chain_id, ""));
    setValue(elements.rpcPort, stringifyStoredValue(node.rpc_port, ""));
    setValue(elements.executionMetricsPort, stringifyStoredValue(node.execution_metrics_port, ""));
    setValue(elements.consensusMetricsPort, stringifyStoredValue(node.consensus_metrics_port, ""));
    setValue(elements.timeoutSeconds, stringifyStoredValue(node.timeout_seconds, "5"));
    state.preferences.lastForm = collectPayload();
    persistPreferences();
    handleCheck({ source: "saved" });
  }

  function removeSavedNode(nodeId) {
    state.savedNodes = state.savedNodes.filter(function (item) { return item.id !== nodeId; });
    writeStorage(STORAGE_KEYS.savedNodes, state.savedNodes);
    renderSavedNodes();
    renderDebugPanel();
    showFormStatus("Saved node removed.", "success");
  }

  function scheduleAutoRefresh() {
    clearAutoRefreshTimer();
    if (!state.preferences.autoRefresh || (!getTrimmedValue(elements.host) && !getTrimmedValue(elements.rpcUrl)) || document.hidden) {
      return;
    }
    state.autoRefreshTimer = window.setTimeout(function () { handleCheck({ source: "auto", quiet: true }); }, normalizeRefreshInterval(state.preferences.refreshInterval) * 1000);
  }

  function clearAutoRefreshTimer() {
    if (state.autoRefreshTimer) {
      window.clearTimeout(state.autoRefreshTimer);
      state.autoRefreshTimer = null;
    }
  }

  function setLoadingState(isLoading) {
    elements.submitButton.disabled = isLoading;
    elements.headerRefreshButton.disabled = isLoading;
    elements.headerRefreshButton.textContent = isLoading ? "Refreshing..." : "Refresh now";
  }

  function setActiveTab(tabName) {
    const normalized = tabName || DEFAULT_TAB;
    state.preferences.activeTab = normalized;
    persistPreferences();
    elements.tabs.forEach(function (button) { button.classList.toggle("is-active", button.dataset.tab === normalized); });
    elements.panels.forEach(function (panel) { panel.classList.toggle("is-active", panel.dataset.panel === normalized); });
  }

  function updateDataPanelCollapse(collapsed) {
    state.preferences.dataPanelCollapsed = Boolean(collapsed);
    if (elements.tabsRoot) { elements.tabsRoot.classList.toggle("hidden", state.preferences.dataPanelCollapsed); }
    if (elements.tabPanelsRoot) { elements.tabPanelsRoot.classList.toggle("hidden", state.preferences.dataPanelCollapsed); }
    elements.toggleDataPanel.textContent = state.preferences.dataPanelCollapsed ? "Expand" : "Collapse";
  }

  function openSidebar() {
    elements.sidebar.classList.add("is-open");
    elements.sidebarOverlay.classList.add("is-open");
  }

  function closeSidebar() {
    elements.sidebar.classList.remove("is-open");
    elements.sidebarOverlay.classList.remove("is-open");
  }

  function setActiveNavLink(targetHash) {
    elements.navLinks.forEach(function (link) { link.classList.toggle("is-active", link.getAttribute("href") === targetHash); });
  }

  function copyRawJsonToClipboard() {
    if (!state.latestResponse) {
      showFormStatus("No JSON snapshot is available yet.", "error");
      return;
    }
    const text = JSON.stringify(state.latestResponse, null, 2);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { showFormStatus("Raw JSON copied to clipboard.", "success"); }).catch(function () { fallbackCopy(text); });
      return;
    }
    fallbackCopy(text);
  }

  function fallbackCopy(text) {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "readonly");
    textarea.style.position = "absolute";
    textarea.style.left = "-9999px";
    document.body.appendChild(textarea);
    textarea.select();
    try {
      document.execCommand("copy");
      showFormStatus("Raw JSON copied to clipboard.", "success");
    } catch (error) {
      showFormStatus("Clipboard copy failed in this browser.", "error");
    } finally {
      document.body.removeChild(textarea);
    }
  }
  function buildHistoryEntry(payload, body) {
    const snapshot = body.snapshot || {};
    const rpc = snapshot.checks ? snapshot.checks.rpc || {} : {};
    const execution = snapshot.checks ? snapshot.checks.execution_metrics || {} : {};
    const consensus = snapshot.checks ? snapshot.checks.consensus_metrics || {} : {};
    return {
      targetKey: buildTargetKey(payload),
      rpcUrl: payload.rpc_url || "",
      host: payload.host,
      network: payload.network || "arc-testnet",
      displayHost: body.target ? body.target.display_host : payload.host || payload.rpc_url,
      resolvedHost: body.target ? body.target.resolved_host : payload.host || payload.rpc_url,
      probeMode: body.target ? body.target.probe_mode : payload.rpc_url ? "public_rpc_url" : "public_host_ports",
      generatedAt: snapshot.generated_at || new Date().toISOString(),
      generatedAtEpoch: snapshot.generated_at_epoch || Math.round(Date.now() / 1000),
      overallStatus: snapshot.overall ? snapshot.overall.status : "unknown",
      rpcLatencyMs: rpc.latency_ms,
      blockNumber: snapshot.block_observation ? snapshot.block_observation.block_number : null,
      blockProgressing: snapshot.block_observation ? snapshot.block_observation.progressing : null,
      syncDistance: rpc.sync_distance,
      rpcSuccess: rpc.success,
      rpcConfigured: Boolean(rpc.configured),
      executionSuccess: execution.success,
      executionConfigured: Boolean(execution.configured),
      consensusSuccess: consensus.success,
      consensusConfigured: Boolean(consensus.configured),
      executionUp: snapshot.services && snapshot.services.execution ? snapshot.services.execution.up : false,
      consensusUp: snapshot.services && snapshot.services.consensus ? snapshot.services.consensus.up : false,
      clientVersion: rpc.client_version || null,
      peerCount: rpc.peer_count,
    };
  }

  function pushHistoryEntry(entry) {
    state.history = state.history.filter(function (item) {
      return !(item.targetKey === entry.targetKey && item.generatedAtEpoch === entry.generatedAtEpoch);
    }).concat(entry).slice(-HISTORY_LIMIT);
    writeStorage(STORAGE_KEYS.history, state.history);
  }

  function getRenderableHistory() {
    const targetKey = state.currentTargetKey || buildTargetKey(collectPayload());
    let scoped = state.history.filter(function (entry) { return entry.targetKey === targetKey; });
    if (state.latestHistoryEntry && state.latestHistoryEntry.targetKey === targetKey && !scoped.some(function (entry) { return entry.generatedAtEpoch === state.latestHistoryEntry.generatedAtEpoch; })) {
      scoped = scoped.concat(state.latestHistoryEntry);
    }
    return scoped.slice(-60);
  }

  function buildTargetKey(payload) {
    return [
      (payload.rpc_url || "").trim().toLowerCase(),
      (payload.host || "").trim().toLowerCase(),
      (payload.network || "arc-testnet").trim().toLowerCase(),
      stringifyKeyPart(payload.expected_chain_id, "default"),
      stringifyKeyPart(payload.rpc_port, "default"),
      stringifyKeyPart(payload.execution_metrics_port, "none"),
      stringifyKeyPart(payload.consensus_metrics_port, "none"),
      stringifyKeyPart(payload.timeout_seconds, "default"),
    ].join("|");
  }

  function deriveMetricsHealth(snapshot) {
    const checks = [snapshot.checks.execution_metrics, snapshot.checks.consensus_metrics].filter(Boolean);
    const configured = checks.filter(function (check) { return check.configured; });
    const successful = configured.filter(function (check) { return check.success; });
    if (!configured.length) {
      return { status: "unknown", value: "Not configured", subtext: "No metrics endpoints configured for this target" };
    }
    if (successful.length === configured.length) {
      return { status: "healthy", value: "Reachable", subtext: successful.length + "/" + configured.length + " metrics endpoints reachable" };
    }
    if (!successful.length) {
      return { status: "critical", value: "Failed", subtext: "No configured metrics endpoints answered" };
    }
    return { status: "warning", value: "Partial", subtext: successful.length + "/" + configured.length + " metrics endpoints reachable" };
  }

  function deriveSyncHealth(snapshot) {
    const rpc = snapshot.checks.rpc;
    const block = snapshot.block_observation;
    if (!rpc.configured || rpc.success === null) {
      return { status: "unknown", value: "Unknown", subtext: "No RPC sync signal yet" };
    }
    if (rpc.success === false) {
      return { status: "critical", value: "Offline", subtext: "RPC unreachable, so sync state is unknown" };
    }
    if (rpc.syncing === true) {
      return { status: "warning", value: formatSyncDistance(rpc.sync_distance), subtext: "RPC reports eth_syncing" };
    }
    if (block.progressing === false) {
      return { status: "warning", value: "Stalled", subtext: "Block height did not advance in time" };
    }
    if (block.progressing === true) {
      return { status: "healthy", value: "Current", subtext: "Chain progression looks healthy" };
    }
    return { status: "unknown", value: "First observation", subtext: "Need another sample to confirm progress" };
  }

  function buildKpiCards(snapshot, history) {
    const rpc = snapshot.checks.rpc;
    const execution = snapshot.checks.execution_metrics;
    const consensus = snapshot.checks.consensus_metrics;
    const block = snapshot.block_observation;
    const latencySeries = history.map(function (entry) { return entry.rpcLatencyMs; });
    const blockSeries = history.map(function (entry) { return entry.blockNumber; });
    const statusSeries = history.map(function (entry) { return entry.overallStatus === "healthy" ? 3 : entry.overallStatus === "warning" ? 2 : entry.overallStatus === "critical" ? 1 : 0; });
    const syncSeries = history.map(function (entry) { return entry.syncDistance; });
    return [
      { title: "Overall Health", value: STATUS_LABELS[normalizeStatus(snapshot.overall.status)], description: snapshot.overall.summary, status: normalizeStatus(snapshot.overall.status), badge: STATUS_LABELS[normalizeStatus(snapshot.overall.status)], trend: history.length ? history.length + " stored checks" : "First observation", sparklineValues: statusSeries },
      { title: "RPC Latency", value: rpc.success ? formatLatency(rpc.latency_ms) : "n/a", description: rpc.success ? "Time to complete eth_blockNumber on the current endpoint." : fallbackText(rpc.error, "RPC endpoint did not respond."), status: rpc.success ? (rpc.latency_ms > 1500 ? "warning" : "healthy") : "critical", badge: rpc.success ? "Reachable" : "Failed", trend: describeNumericTrend(history, "rpcLatencyMs", " ms"), sparklineValues: latencySeries },
      { title: "Block Height", value: block.block_number !== null ? formatInteger(block.block_number) : "n/a", description: block.previous_block_number !== null ? "Previous sample was " + formatInteger(block.previous_block_number) + "." : "Current best block observed from the RPC endpoint.", status: block.block_number !== null ? "healthy" : "critical", badge: block.block_number !== null ? "Observed" : "Unavailable", trend: block.block_delta !== null ? signedDelta(block.block_delta, " blocks") : "First observation", sparklineValues: blockSeries },
      { title: "Chain Progression", value: formatProgression(block), description: describeProgression(block), status: progressionStatus(block), badge: formatProgression(block), trend: block.seconds_since_last_progress !== null ? "Last progress " + formatDuration(block.seconds_since_last_progress) + " ago" : "Waiting for follow-up sample", sparklineValues: blockSeries },
      { title: "Sync Distance", value: formatSyncDistance(rpc.sync_distance), description: formatSyncDescription(rpc), status: syncDistanceStatus(rpc), badge: rpc.syncing === true ? "Syncing" : rpc.success ? "Current" : "Unknown", trend: describeNumericTrend(history, "syncDistance", " blocks"), sparklineValues: syncSeries },
      { title: "Execution Metrics", value: formatMetricsState(execution), description: execution.configured ? execution.success ? "Metrics endpoint reachable with " + formatInteger(execution.sample_count || 0) + " samples." : fallbackText(execution.error, "Execution metrics endpoint unavailable.") : "Execution metrics check is disabled for this target.", status: execution.configured ? (execution.success ? "healthy" : "critical") : "unknown", badge: execution.configured ? (execution.success ? "Reachable" : "Failed") : "Off", trend: execution.configured && execution.latency_ms !== null ? formatLatency(execution.latency_ms) : "No latency sample", sparklineValues: history.map(function (entry) { return entry.executionSuccess ? 1 : entry.executionConfigured ? 0 : null; }) },
      { title: "Consensus Metrics", value: formatMetricsState(consensus), description: consensus.configured ? consensus.success ? "Metrics endpoint reachable with " + formatInteger(consensus.sample_count || 0) + " samples." : fallbackText(consensus.error, "Consensus metrics endpoint unavailable.") : "Consensus metrics check is disabled for this target.", status: consensus.configured ? (consensus.success ? "healthy" : "critical") : "unknown", badge: consensus.configured ? (consensus.success ? "Reachable" : "Failed") : "Off", trend: consensus.configured && consensus.latency_ms !== null ? formatLatency(consensus.latency_ms) : "No latency sample", sparklineValues: history.map(function (entry) { return entry.consensusSuccess ? 1 : entry.consensusConfigured ? 0 : null; }) },
      { title: "Client Version", value: shortenValue(rpc.client_version, 24), description: rpc.client_version || "web3_clientVersion is not available on this endpoint.", status: rpc.client_version ? "healthy" : rpc.success ? "warning" : "unknown", badge: rpc.client_version ? "Detected" : "Unavailable", trend: rpc.chain_id !== null ? "Chain ID " + rpc.chain_id : "No chain ID sample", sparklineValues: statusSeries },
      { title: "Peer Count", value: rpc.peer_count !== null ? String(rpc.peer_count) : "Unknown", description: rpc.peer_count !== null ? "Reported by net_peerCount on the target RPC endpoint." : "Peer count is unavailable from this endpoint, so treat this as a placeholder.", status: rpc.peer_count !== null ? "healthy" : rpc.success ? "warning" : "unknown", badge: rpc.peer_count !== null ? "Reported" : "Placeholder", trend: describeNumericTrend(history, "peerCount", " peers"), sparklineValues: history.map(function (entry) { return entry.peerCount; }) },
    ];
  }

  function deriveDiagnostic(snapshot, target) {
    const rpc = snapshot.checks.rpc;
    const execution = snapshot.checks.execution_metrics;
    const consensus = snapshot.checks.consensus_metrics;
    const block = snapshot.block_observation;
    let cause = "All primary checks completed without major anomalies.";
    let service = "All services";
    let fix = "Keep the checker running and compare charts over time for drift.";
    if (rpc.success === false) {
      cause = "The checker could not reach the selected RPC endpoint or the endpoint rejected the RPC request.";
      service = "RPC";
      fix = target && target.probe_mode === "public_rpc_url"
        ? "Confirm the operator HTTPS RPC proxy is reachable, its TLS certificate is valid, and the proxy still forwards to the local Arc RPC."
        : "Confirm the node exposes a safe public read-only RPC or use self-host mapping for a local validator.";
    } else if (rpc.chain_id_matches_expected === false) {
      cause = "The RPC responded, but the chain ID does not match the expected Arc Testnet value.";
      service = "Network / RPC";
      fix = "Point the checker at the correct Arc endpoint and verify the expected chain ID is 5042002.";
    } else if (block.regressed) {
      cause = "The latest observed block number moved backwards compared with the previous stored sample.";
      service = "Execution / storage";
      fix = "Compare with a trusted Arc RPC and inspect local execution data or snapshot state before trusting the node.";
    } else if (block.progressing === false) {
      cause = "Block height stopped advancing beyond the configured stall threshold.";
      service = "Sync / consensus";
      fix = "Check consensus health, peer connectivity, and compare the block head with another trusted Arc RPC.";
    } else if (rpc.syncing === true) {
      cause = "The node reports that it is still syncing and has not fully caught up to chain head.";
      service = "Sync";
      fix = "Allow the node to finish syncing and watch sync distance. If it stalls, inspect peers, disk I/O, and consensus connectivity.";
    } else if (execution.configured && execution.success === false && snapshot.services.execution.up) {
      cause = "Execution metrics are down, but execution service evidence still exists through RPC.";
      service = "Execution metrics";
      fix = "Verify the EL metrics listener is enabled and reachable on the configured port.";
    } else if (consensus.configured && consensus.success === false && snapshot.services.consensus.up) {
      cause = "Consensus metrics are down, but chain progress still suggests the consensus path is alive.";
      service = "Consensus metrics";
      fix = "Verify the CL metrics listener is enabled and reachable on the configured port.";
    } else if (!snapshot.services.execution.up) {
      cause = "The execution service could not be confirmed from either RPC or execution metrics evidence.";
      service = "Execution";
      fix = "Inspect the execution client process, local RPC bind address, and service logs.";
    } else if (!snapshot.services.consensus.up) {
      cause = "The consensus service could not be confirmed from metrics or recent chain progression.";
      service = "Consensus";
      fix = "Inspect the consensus client process, its peer connectivity, and its execution-layer link.";
    }
    let banner = "";
    if (target && target.probe_mode === "local_self") {
      banner = "This result used self-host mode. The dashboard mapped the requested public IP or hostname back to local node endpoints on this same server.";
    } else if (target && target.probe_mode === "public_rpc_url") {
      banner = "Shared mode works with only a safe HTTPS RPC URL. Metrics remain optional unless the operator intentionally exposes or proxies them.";
    } else if (!execution.configured || !consensus.configured) {
      banner = "One or more metrics ports were left blank, so those probes were skipped on purpose. The health grade only reflects configured checks.";
    } else if (rpc.success === false) {
      banner = "Shared public deployments can only see internet-reachable RPC or metrics endpoints. A private 127.0.0.1-only node will still appear down from the public site.";
    }
    return { status: normalizeStatus(snapshot.overall.status), summary: snapshot.overall.summary, description: snapshot.overall.notes.length ? snapshot.overall.notes.join(" ") : "The latest snapshot did not add extra operator notes.", cause: cause, service: service, fix: fix, probeMode: formatProbeMode(target && target.probe_mode), banner: banner };
  }

  function deriveErrorDiagnostic(message) {
    return { status: "critical", summary: "The check failed before a snapshot could be rendered.", description: message || "The checker returned an error.", cause: "The request was rejected before backend health probes completed.", service: "Request / validation", fix: "Verify the target host is public, the selected ports are correct, and the checker backend is reachable.", probeMode: "Unknown", banner: "The last request did not produce a JSON snapshot, so the dashboard is keeping the previous data empty." };
  }

  function getSnapshot() { return state.latestResponse ? state.latestResponse.snapshot : null; }
  function getTarget() { return state.latestResponse ? state.latestResponse.target : null; }
  function buildApiError(status, body) { return body && body.error ? body.retry_after_seconds ? body.error + " Retry after " + body.retry_after_seconds + " seconds." : body.error : "Checker request failed with HTTP " + status + "."; }
  function showFormStatus(message, kind) { elements.formStatus.textContent = message || ""; elements.formStatus.className = "form-status"; if (kind) { elements.formStatus.classList.add("is-" + kind); } }
  function getTrimmedValue(element) { return element && typeof element.value === "string" ? element.value.trim() : ""; }
  function getNumberOrBlank(element) { const value = getTrimmedValue(element); if (value === "") { return ""; } const numeric = Number(value); return Number.isFinite(numeric) ? numeric : ""; }
  function setValue(element, value) { if (element) { element.value = value; } }
  function stringifyStoredValue(value, fallback) { return value === null || value === undefined ? fallback : String(value); }
  function stringifyKeyPart(value, fallback) { return value === null || value === undefined || value === "" ? fallback : String(value); }
  function normalizeRefreshInterval(value) { const parsed = Number(value); return parsed === 10 || parsed === 30 || parsed === 60 ? parsed : DEFAULT_INTERVAL; }
  function persistPreferences() { writeStorage(STORAGE_KEYS.preferences, state.preferences); }
  function readStorage(key, fallback) { try { const raw = window.localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; } catch (error) { return fallback; } }
  function writeStorage(key, value) { try { window.localStorage.setItem(key, JSON.stringify(value)); } catch (error) { return; } }
  function normalizeStatus(status) { return STATUS_LABELS[status] ? status : "unknown"; }
  function statusClass(status) { return "status-" + normalizeStatus(status); }
  function networkLabel(value) { return (value || "arc-testnet") === "arc-testnet" ? "Arc Testnet" : value || "Arc Testnet"; }
  function formatProbeMode(mode) {
    if (mode === "local_self") { return "Self-host mode"; }
    if (mode === "public_rpc_url") { return "HTTPS RPC mode"; }
    if (mode === "public_host_ports") { return "Host + ports mode"; }
    return "Public mode";
  }
  function formatLatency(value) { return typeof value === "number" && Number.isFinite(value) ? value.toFixed(1) + " ms" : "n/a"; }
  function formatTimestamp(epochSeconds) { const date = new Date(Number(epochSeconds) * 1000); return Number.isNaN(date.getTime()) ? "Unknown" : new Intl.DateTimeFormat(undefined, { year: "numeric", month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(date); }
  function formatShortTimestamp(epochSeconds) { const date = new Date(Number(epochSeconds) * 1000); return Number.isNaN(date.getTime()) ? "--" : new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(date); }
  function formatInteger(value) { return new Intl.NumberFormat(undefined).format(Number(value)); }
  function formatIntegerIfWhole(value) { return !isFiniteNumber(value) ? "n/a" : Number.isInteger(value) ? formatInteger(value) : value.toFixed(1); }
  function formatDuration(seconds) { return !isFiniteNumber(seconds) ? "n/a" : seconds < 60 ? Math.round(seconds) + "s" : seconds < 3600 ? Math.round(seconds / 60) + "m" : Math.round(seconds / 3600) + "h"; }
  function average(values) { return values.length ? values.reduce(function (sum, value) { return sum + value; }, 0) / values.length : 0; }
  function shortenValue(value, maxLength) { if (!value) { return "Unavailable"; } return value.length <= maxLength ? value : value.slice(0, maxLength - 1) + "..."; }
  function fallbackText(value, fallback) { return value === null || value === undefined || value === "" ? fallback : String(value); }
  function isFiniteNumber(value) { return typeof value === "number" && Number.isFinite(value); }
  function joinEvidence(evidence) { return Array.isArray(evidence) && evidence.length ? evidence.join(" + ") : "No evidence"; }
  function detailLine(label, value) { return "<strong>" + escapeHtml(label) + ":</strong> " + escapeHtml(value) + "<br />"; }
  function describeNumericTrend(history, fieldName, unitSuffix) { if (history.length < 2) { return "First sample"; } const current = history[history.length - 1][fieldName]; const previous = history[history.length - 2][fieldName]; if (!isFiniteNumber(current) || !isFiniteNumber(previous)) { return "No comparable trend"; } const delta = current - previous; return delta === 0 ? "No change vs previous sample" : signedDelta(delta, unitSuffix); }
  function signedDelta(value, suffix) { return (value > 0 ? "+" : "") + formatIntegerIfWhole(value) + suffix + " vs previous"; }
  function formatMetricsState(check) { return !check.configured ? "Not configured" : check.success ? "Reachable" : "Failed"; }
  function formatSyncDistance(value) { return !isFiniteNumber(value) ? "n/a" : value === 0 ? "0 blocks" : formatInteger(value) + " blocks"; }
  function formatSyncDescription(rpc) { if (rpc.success !== true) { return "Sync distance is unavailable because the RPC probe failed."; } if (rpc.syncing === true) { return rpc.sync_distance !== null ? "RPC reports the node is still syncing." : "RPC reports syncing, but it did not include a highest block."; } if (rpc.syncing === false) { return "The node reports that it is synced."; } return "This endpoint did not expose eth_syncing details."; }
  function formatSyncState(rpc) { if (rpc.syncing === true) { return rpc.sync_distance !== null ? "Syncing (" + formatInteger(rpc.sync_distance) + " behind)" : "Syncing"; } if (rpc.syncing === false) { return "Current"; } return "Unknown"; }
  function formatProgression(block) { return block.progressing === true ? "Progressing" : block.progressing === false ? "Stalled" : block.block_number !== null ? "First observation" : "Unknown"; }
  function describeProgression(block) { if (block.block_number === null) { return "No block number was returned by the current RPC endpoint."; } if (block.previous_block_number === null) { return "This is the first stored sample for the current target."; } if (block.regressed) { return "The observed block number moved backwards, which should be investigated."; } return block.progressing === false ? "The latest block did not advance within the configured stall threshold." : "Block height is still moving inside the configured stall threshold."; }
  function progressionStatus(block) { return block.regressed ? "critical" : block.progressing === false ? "warning" : block.progressing === true ? "healthy" : "unknown"; }
  function syncDistanceStatus(rpc) { return rpc.success !== true ? "unknown" : rpc.syncing === true ? "warning" : rpc.syncing === false ? "healthy" : "warning"; }
  function withOpacity(hexColor, opacity) { const normalized = hexColor.replace("#", ""); if (normalized.length !== 6) { return hexColor; } const red = parseInt(normalized.slice(0, 2), 16); const green = parseInt(normalized.slice(2, 4), 16); const blue = parseInt(normalized.slice(4, 6), 16); return "rgba(" + red + ", " + green + ", " + blue + ", " + opacity + ")"; }
  function renderLineChart(datapoints, options) { if (!datapoints.length) { return renderChartPlaceholder(options.empty); } const values = datapoints.map(function (point) { return point.value; }); const width = 640; const height = 220; const padding = { top: 18, right: 18, bottom: 24, left: 18 }; const coordinates = createLineCoordinates(values, width, height, padding); const linePath = coordinates.map(function (point, index) { return (index === 0 ? "M " : "L ") + point.x.toFixed(2) + " " + point.y.toFixed(2); }).join(" "); const areaBaseY = height - padding.bottom; const areaPath = linePath + " L " + coordinates[coordinates.length - 1].x.toFixed(2) + " " + areaBaseY + " L " + coordinates[0].x.toFixed(2) + " " + areaBaseY + " Z"; const grid = Array.from({ length: 4 }, function (_, index) { const y = padding.top + ((height - padding.top - padding.bottom) / 3) * index; return '<line x1="' + padding.left + '" y1="' + y.toFixed(2) + '" x2="' + (width - padding.right) + '" y2="' + y.toFixed(2) + '" stroke="rgba(255,255,255,0.06)" stroke-width="1"></line>'; }).join(""); const dots = coordinates.map(function (point) { return '<circle cx="' + point.x.toFixed(2) + '" cy="' + point.y.toFixed(2) + '" r="2.7" fill="' + options.color + '"></circle>'; }).join(""); return ['<div class="chart-caption"><span>' + escapeHtml(datapoints[0].label + " -> " + datapoints[datapoints.length - 1].label) + "</span><strong>" + escapeHtml(options.footer ? options.footer(values) : "") + "</strong></div>", '<svg class="chart-svg svg-chart" viewBox="0 0 ' + width + " " + height + '" role="img">', grid, '<path d="' + areaPath + '" fill="' + withOpacity(options.color, 0.14) + '"></path>', '<path d="' + linePath + '" fill="none" stroke="' + options.color + '" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"></path>', dots, "</svg>"].join(""); }
  function renderSparkline(values, status) { const finiteValues = values.filter(isFiniteNumber); if (!finiteValues.length) { return renderSparklinePlaceholder(); } const width = 128; const height = 48; const padding = { top: 8, right: 4, bottom: 8, left: 4 }; const coordinates = createLineCoordinates(finiteValues, width, height, padding); const path = coordinates.map(function (point, index) { return (index === 0 ? "M " : "L ") + point.x.toFixed(2) + " " + point.y.toFixed(2); }).join(" "); const latestPoint = coordinates[coordinates.length - 1]; const color = STATUS_COLORS[normalizeStatus(status)] || STATUS_COLORS.unknown; return ['<svg class="chart-svg" viewBox="0 0 ' + width + " " + height + '" role="presentation">', '<path d="' + path + '" fill="none" stroke="' + color + '" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"></path>', '<circle cx="' + latestPoint.x.toFixed(2) + '" cy="' + latestPoint.y.toFixed(2) + '" r="3" fill="' + color + '"></circle>', "</svg>"].join(""); }
  function renderSparklinePlaceholder() { return '<span class="muted-copy">No trend yet</span>'; }
  function renderChartPlaceholder(message) { return '<div class="chart-placeholder">' + escapeHtml(message) + "</div>"; }
  function createLineCoordinates(values, width, height, padding) { const min = Math.min.apply(null, values); const max = Math.max.apply(null, values); const range = max - min || 1; const chartWidth = width - padding.left - padding.right; const chartHeight = height - padding.top - padding.bottom; return values.map(function (value, index) { const x = padding.left + chartWidth * (values.length === 1 ? 0.5 : index / (values.length - 1)); const ratio = (value - min) / range; const y = padding.top + chartHeight - ratio * chartHeight; return { x: x, y: y }; }); }
  function escapeHtml(value) { return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\"/g, "&quot;").replace(/'/g, "&#39;"); }
})();
