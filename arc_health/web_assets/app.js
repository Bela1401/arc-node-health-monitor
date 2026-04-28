(function () {
  "use strict";

  const STORAGE_KEYS = {
    history: "arc-health-remote-history-v1",
    savedNodes: "arc-health-remote-saved-nodes-v1",
    preferences: "arc-health-remote-preferences-v1",
  };
  const HISTORY_LIMIT = 180;
  const SAVED_NODES_LIMIT = 12;
  const DEFAULT_INTERVAL = 30;
  const DEFAULT_TAB = "summary";
  const STATUS_LABELS = {
    healthy: "Healthy",
    warning: "Warning",
    critical: "Critical",
    unknown: "Unknown",
  };
  const STATUS_COLORS = {
    healthy: "#22c55e",
    warning: "#f59e0b",
    critical: "#ef4444",
    unknown: "#64748b",
    accent: "#ff8f3f",
  };
  const DEFAULT_SUMMARY = "Run a remote public check to see live RPC, metrics, and reachability results.";

  const elements = {
    form: document.getElementById("health-form"),
    target: document.getElementById("target"),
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
    sidebar: document.getElementById("sidebar"),
    sidebarOverlay: document.getElementById("sidebar-overlay"),
    sidebarToggle: document.getElementById("sidebar-toggle"),
    navLinks: Array.from(document.querySelectorAll(".nav-link")),
    dataPanel: document.getElementById("data-panel"),
  };

  if (!elements.form) {
    return;
  }

  const state = {
    latestResponse: null,
    lastError: null,
    isChecking: false,
    autoRefreshTimer: null,
    history: readStorage(STORAGE_KEYS.history, []),
    savedNodes: readStorage(STORAGE_KEYS.savedNodes, []),
    preferences: {
      autoRefresh: false,
      refreshInterval: DEFAULT_INTERVAL,
      activeTab: DEFAULT_TAB,
      dataPanelCollapsed: false,
      lastTarget: "",
      ...readStorage(STORAGE_KEYS.preferences, {}),
    },
  };

  init();

  function init() {
    bindEvents();
    hydrateForm();
    setActiveTab(state.preferences.activeTab || DEFAULT_TAB);
    updateDataPanelCollapse(Boolean(state.preferences.dataPanelCollapsed));
    renderAll();
    if (getTrimmedValue(elements.target)) {
      handleCheck({ quiet: true });
    }
  }

  function bindEvents() {
    elements.form.addEventListener("submit", function (event) {
      event.preventDefault();
      handleCheck({ quiet: false });
    });
    elements.headerRefreshButton.addEventListener("click", function () {
      handleCheck({ quiet: false });
    });
    elements.saveNodeButton.addEventListener("click", saveCurrentNode);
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
    elements.copyRawJson.addEventListener("click", copyRawJson);
    elements.toggleDataPanel.addEventListener("click", function () {
      updateDataPanelCollapse(!state.preferences.dataPanelCollapsed);
      persistPreferences();
    });
    elements.tabs.forEach(function (button) {
      button.addEventListener("click", function () {
        setActiveTab(button.dataset.tab || DEFAULT_TAB);
      });
    });
    elements.clearHistoryButton.addEventListener("click", function () {
      state.history = [];
      writeStorage(STORAGE_KEYS.history, state.history);
      renderCharts();
      renderDebugPanel();
      showFormStatus("Stored chart history cleared.", "success");
    });
    elements.clearSavedNodesButton.addEventListener("click", function () {
      state.savedNodes = [];
      writeStorage(STORAGE_KEYS.savedNodes, state.savedNodes);
      renderSavedNodes();
      renderDebugPanel();
      showFormStatus("Saved nodes cleared.", "success");
    });
    elements.savedNodesList.addEventListener("click", handleSavedNodeAction);
    elements.sidebarToggle.addEventListener("click", openSidebar);
    elements.sidebarOverlay.addEventListener("click", closeSidebar);
    elements.navLinks.forEach(function (link) {
      link.addEventListener("click", function () {
        setActiveNavLink(link.getAttribute("href") || "#overview");
        closeSidebar();
      });
    });
    document.addEventListener("visibilitychange", function () {
      if (document.hidden) {
        clearAutoRefreshTimer();
      } else {
        scheduleAutoRefresh();
      }
    });
  }

  async function handleCheck(options) {
    const payload = collectPayload();
    if (!payload.target) {
      showFormStatus("Enter a public Arc node IP or hostname before running a check.", "error");
      return;
    }
    if (state.isChecking) {
      return;
    }

    state.isChecking = true;
    state.preferences.lastTarget = payload.target;
    persistPreferences();
    setLoadingState(true);
    if (!options || !options.quiet) {
      showFormStatus("Running remote public check...", "loading");
    }

    try {
      const response = await fetch("/api/check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await response.json().catch(function () {
        return null;
      });
      if (!response.ok) {
        throw new Error(buildApiError(response.status, body));
      }

      state.latestResponse = body;
      state.lastError = null;
      pushHistoryEntry(buildHistoryEntry(body));
      renderAll();
      showFormStatus("Remote check completed successfully.", "success");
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
      target: getTrimmedValue(elements.target),
      network: "arc-testnet",
      expected_chain_id: 5042002,
    };
  }

  function hydrateForm() {
    setValue(elements.target, state.preferences.lastTarget || "");
    elements.autoRefreshToggle.checked = Boolean(state.preferences.autoRefresh);
    state.preferences.refreshInterval = normalizeRefreshInterval(state.preferences.refreshInterval);
    elements.refreshInterval.value = String(state.preferences.refreshInterval);
  }

  function renderAll() {
    renderHeader();
    renderStatusStrip();
    renderKpis();
    renderDiagnostics();
    renderCharts();
    renderMetricsTable();
    renderTargetDetails();
    renderSummaryPanel();
    renderRawJson();
    renderDebugPanel();
    renderSavedNodes();
  }

  function renderHeader() {
    const response = state.latestResponse;
    const target = response ? response.target : getTrimmedValue(elements.target) || "No target selected";
    const overall = response ? normalizeStatus(response.overall) : state.lastError ? "critical" : "unknown";
    const lastChecked = getSnapshotEpoch(response);

    elements.headerTarget.textContent = target;
    elements.headerNetwork.textContent = "Arc Testnet";
    elements.headerLastChecked.textContent = lastChecked ? "Last checked: " + formatTimestamp(lastChecked) : "Last checked: never";
    elements.headerOverallBadge.className = "status-badge " + statusClass(overall);
    elements.headerOverallBadge.textContent = STATUS_LABELS[overall];
    elements.controlProbeMode.textContent = formatProbeMode(response && response.mode);
    elements.lastCheckedInline.textContent = lastChecked ? formatTimestamp(lastChecked) : "Never";
  }

  function renderStatusStrip() {
    if (!state.latestResponse) {
      elements.statusStrip.innerHTML = [
        renderStatusPill("Overall", state.lastError ? "Error" : "Idle", state.lastError || "Waiting for first remote check", state.lastError ? "critical" : "unknown"),
        renderStatusPill("RPC", "Unknown", "No probe data yet", "unknown"),
        renderStatusPill("Execution", "Unknown", "No public metrics sample yet", "unknown"),
        renderStatusPill("Consensus", "Unknown", "No public metrics sample yet", "unknown"),
        renderStatusPill("Metrics", "Unknown", "No public metrics sample yet", "unknown"),
        renderStatusPill("Sync", "Unknown", "No chain observation yet", "unknown"),
      ].join("");
      return;
    }

    const response = state.latestResponse;
    const rpc = response.rpc;
    const execution = response.metrics.execution;
    const consensus = response.metrics.consensus;
    const metricsStatus = deriveMetricsAggregateStatus(execution, consensus);
    const syncStatus = deriveSyncStatus(response);

    elements.statusStrip.innerHTML = [
      renderStatusPill("Overall", STATUS_LABELS[normalizeStatus(response.overall)], deriveHeadline(response), normalizeStatus(response.overall)),
      renderStatusPill("RPC", rpc.reachable ? "Reachable" : "Unreachable", rpc.reachable ? formatLatency(rpc.latencyMs) : fallbackText(rpc.error, "No RPC response"), rpc.reachable ? "healthy" : "critical"),
      renderStatusPill("Execution", execution.reachable ? "Reachable" : "Unavailable", execution.reachable ? formatLatency(execution.latencyMs) : fallbackText(execution.error, "Metrics offline"), execution.reachable ? "healthy" : "warning"),
      renderStatusPill("Consensus", consensus.reachable ? "Reachable" : "Unavailable", consensus.reachable ? formatLatency(consensus.latencyMs) : fallbackText(consensus.error, "Metrics offline"), consensus.reachable ? "healthy" : "warning"),
      renderStatusPill("Metrics", metricsStatus.value, metricsStatus.subtext, metricsStatus.status),
      renderStatusPill("Sync", syncStatus.value, syncStatus.subtext, syncStatus.status),
    ].join("");
  }

  function renderStatusPill(label, value, subtext, status) {
    return [
      '<article class="status-pill ' + statusClass(status) + '">',
      '<span class="status-pill-label">' + escapeHtml(label) + "</span>",
      '<strong class="status-pill-value">' + escapeHtml(value) + "</strong>",
      '<span class="status-pill-subtext">' + escapeHtml(subtext) + "</span>",
      "</article>",
    ].join("");
  }

  function renderKpis() {
    if (!state.latestResponse) {
      const emptyCards = [
        "Overall",
        "RPC",
        "Block Height",
        "Chain ID",
        "Client Version",
        "Execution Metrics",
        "Consensus Metrics",
        "Open Ports",
      ];
      elements.kpiGrid.innerHTML = emptyCards.map(function (title) {
        return renderKpiCard({
          title: title,
          value: "--",
          description: "Run a remote public check to populate this card.",
          status: "unknown",
          badge: "Idle",
          trend: "No trend yet",
          sparklineValues: [],
        });
      }).join("");
      return;
    }

    const response = state.latestResponse;
    const snapshot = response.snapshot;
    const history = getRenderableHistory();
    const rpc = response.rpc;
    const execution = response.metrics.execution;
    const consensus = response.metrics.consensus;
    const block = snapshot.block_observation;
    const openPorts = countOpenPorts(response.ports);

    const cards = [
      {
        title: "Overall",
        value: STATUS_LABELS[normalizeStatus(response.overall)],
        description: deriveHeadline(response),
        status: normalizeStatus(response.overall),
        badge: STATUS_LABELS[normalizeStatus(response.overall)],
        trend: describeStatusTrend(history),
        sparklineValues: history.map(function (entry) { return entry.statusCode; }),
      },
      {
        title: "RPC",
        value: rpc.reachable ? formatLatency(rpc.latencyMs) : "Unreachable",
        description: rpc.reachable ? "Public RPC responded to JSON-RPC calls." : fallbackText(rpc.error, "Public RPC did not answer."),
        status: rpc.reachable ? "healthy" : "critical",
        badge: rpc.reachable ? "Reachable" : "Failed",
        trend: describeNumericTrend(history, "rpcLatencyMs", " ms"),
        sparklineValues: history.map(function (entry) { return entry.rpcLatencyMs; }),
      },
      {
        title: "Block Height",
        value: rpc.blockNumber !== null ? formatInteger(rpc.blockNumber) : "n/a",
        description: block.block_number !== null ? describeBlockObservation(block) : "No block number was returned by the remote RPC endpoint.",
        status: block.block_number !== null ? (block.progressing === false ? "warning" : "healthy") : "critical",
        badge: block.progressing === false ? "Stalled" : block.block_number !== null ? "Observed" : "Unavailable",
        trend: describeNumericTrend(history, "blockNumber", " blocks"),
        sparklineValues: history.map(function (entry) { return entry.blockNumber; }),
      },
      {
        title: "Chain ID",
        value: rpc.chainId !== null ? String(rpc.chainId) : "n/a",
        description: rpc.chainId === 5042002 ? "Matches Arc Testnet." : rpc.chainId !== null ? "Returned by the public RPC endpoint." : "Could not confirm chain ID remotely.",
        status: rpc.chainId === 5042002 ? "healthy" : rpc.chainId !== null ? "warning" : "critical",
        badge: rpc.chainId === 5042002 ? "Arc Testnet" : rpc.chainId !== null ? "Unexpected" : "Unknown",
        trend: history.length > 1 ? "Stable across recent checks" : "First sample",
        sparklineValues: history.map(function (entry) { return entry.chainId; }),
      },
      {
        title: "Client Version",
        value: shortenValue(rpc.clientVersion, 28),
        description: rpc.clientVersion ? "Reported by web3_clientVersion." : "Client version is unavailable from this remote RPC endpoint.",
        status: rpc.clientVersion ? "healthy" : rpc.reachable ? "warning" : "critical",
        badge: rpc.clientVersion ? "Detected" : "Unavailable",
        trend: describeStableFieldTrend(history, "clientVersion"),
        sparklineValues: history.map(function (entry) { return entry.statusCode; }),
      },
      {
        title: "Execution Metrics",
        value: execution.reachable ? "Reachable" : "Unavailable",
        description: execution.reachable ? "Public endpoint returned Prometheus text." : fallbackText(execution.error, "Execution metrics are not publicly reachable."),
        status: execution.reachable ? "healthy" : "warning",
        badge: execution.reachable ? "9001 open" : "9001 issue",
        trend: execution.latencyMs !== null ? formatLatency(execution.latencyMs) : "No latency sample",
        sparklineValues: history.map(function (entry) { return entry.executionReachable ? 1 : 0; }),
      },
      {
        title: "Consensus Metrics",
        value: consensus.reachable ? "Reachable" : "Unavailable",
        description: consensus.reachable ? "Public endpoint returned Prometheus text." : fallbackText(consensus.error, "Consensus metrics are not publicly reachable."),
        status: consensus.reachable ? "healthy" : "warning",
        badge: consensus.reachable ? "29000 open" : "29000 issue",
        trend: consensus.latencyMs !== null ? formatLatency(consensus.latencyMs) : "No latency sample",
        sparklineValues: history.map(function (entry) { return entry.consensusReachable ? 1 : 0; }),
      },
      {
        title: "Open Ports",
        value: openPorts + " / 3",
        description: summarizePortStatuses(response.portDetails),
        status: openPorts === 3 ? "healthy" : openPorts >= 1 ? "warning" : "critical",
        badge: openPorts === 3 ? "Open" : openPorts >= 1 ? "Partial" : "Closed",
        trend: describeNumericTrend(history, "openPorts", " ports"),
        sparklineValues: history.map(function (entry) { return entry.openPorts; }),
      },
    ];

    elements.kpiGrid.innerHTML = cards.map(renderKpiCard).join("");
  }

  function renderKpiCard(card) {
    return [
      '<article class="kpi-card">',
      '<div class="kpi-card-top"><div class="kpi-title">' + escapeHtml(card.title) + '</div><span class="status-badge ' + statusClass(card.status) + '">' + escapeHtml(card.badge) + "</span></div>",
      '<div class="kpi-value">' + escapeHtml(card.value) + "</div>",
      '<p class="kpi-description">' + escapeHtml(card.description) + "</p>",
      '<div class="kpi-meta"><span class="kpi-trend">' + escapeHtml(card.trend) + '</span><div class="sparkline">' + renderSparkline(card.sparklineValues, card.status) + "</div></div>",
      "</article>",
    ].join("");
  }

  function renderDiagnostics() {
    const diagnostic = getPrimaryDiagnostic();
    if (!diagnostic) {
      elements.diagnosticEmpty.classList.remove("hidden");
      elements.diagnosticPanel.classList.add("hidden");
      elements.diagnosticSeverityBadge.className = "status-badge status-unknown";
      elements.diagnosticSeverityBadge.textContent = "Unknown";
      return;
    }

    elements.diagnosticEmpty.classList.add("hidden");
    elements.diagnosticPanel.classList.remove("hidden");
    elements.diagnosticSeverityBadge.className = "status-badge " + statusClass(diagnostic.status);
    elements.diagnosticSeverityBadge.textContent = STATUS_LABELS[diagnostic.status] || diagnostic.status;
    elements.diagnosticSummary.textContent = diagnostic.summary;
    elements.diagnosticDescription.textContent = diagnostic.description;
    elements.diagnosticCause.textContent = diagnostic.cause;
    elements.diagnosticService.textContent = diagnostic.service;
    elements.diagnosticFix.textContent = diagnostic.fix;
    elements.diagnosticProbeMode.textContent = diagnostic.mode;
    if (diagnostic.banner) {
      elements.diagnosticBanner.classList.remove("hidden");
      elements.diagnosticBanner.innerHTML = "<p>" + escapeHtml(diagnostic.banner) + "</p>";
    } else {
      elements.diagnosticBanner.classList.add("hidden");
      elements.diagnosticBanner.innerHTML = "";
    }
  }

  function renderCharts() {
    const history = getRenderableHistory();
    renderLatencyChart(history);
    renderBlockChart(history);
    renderServiceRing(history, state.latestResponse);
    renderMetricsBars(history, state.latestResponse);
  }

  function renderLatencyChart(history) {
    const datapoints = history.filter(function (entry) { return isFiniteNumber(entry.rpcLatencyMs); }).map(function (entry) {
      return { label: formatShortTimestamp(entry.generatedAtEpoch), value: entry.rpcLatencyMs };
    });
    elements.rpcLatencyChart.innerHTML = renderLineChart(datapoints, STATUS_COLORS.healthy, "Run multiple remote checks to build an RPC latency chart.");
    elements.rpcChartTrend.textContent = datapoints.length > 1 ? datapoints.length + " samples" : datapoints.length === 1 ? "First sample" : "Waiting for data";
  }

  function renderBlockChart(history) {
    const datapoints = history.filter(function (entry) { return isFiniteNumber(entry.blockNumber); }).map(function (entry) {
      return { label: formatShortTimestamp(entry.generatedAtEpoch), value: entry.blockNumber };
    });
    elements.blockHeightChart.innerHTML = renderLineChart(datapoints, STATUS_COLORS.accent, "Run multiple remote checks to build a block height chart.");
    elements.blockChartTrend.textContent = datapoints.length > 1 ? describeNumericTrend(history, "blockNumber", " blocks") : datapoints.length === 1 ? "First sample" : "Waiting for data";
  }

  function renderServiceRing(history, response) {
    const latest = response;
    if (!latest) {
      elements.serviceHealthRing.innerHTML = renderChartPlaceholder("Service health will appear after the first remote check.");
      elements.serviceRingTrend.textContent = "Waiting for data";
      return;
    }
    const slices = [
      { label: "RPC", active: latest.rpc.reachable, color: STATUS_COLORS.healthy },
      { label: "Execution metrics", active: latest.metrics.execution.reachable, color: STATUS_COLORS.accent },
      { label: "Consensus metrics", active: latest.metrics.consensus.reachable, color: STATUS_COLORS.warning },
    ];
    const activeCount = slices.filter(function (item) { return item.active; }).length;
    elements.serviceHealthRing.innerHTML = renderRingChart(slices, activeCount);
    elements.serviceRingTrend.textContent = activeCount + " / " + slices.length + " public services reachable";
  }

  function renderMetricsBars(history, response) {
    if (!response) {
      elements.metricsAvailabilityChart.innerHTML = renderChartPlaceholder("Metrics availability will appear after the first remote check.");
      elements.metricsBarTrend.textContent = "Waiting for data";
      return;
    }
    const executionSuccessRate = percentage(history.map(function (entry) { return entry.executionReachable ? 1 : 0; }));
    const consensusSuccessRate = percentage(history.map(function (entry) { return entry.consensusReachable ? 1 : 0; }));
    elements.metricsAvailabilityChart.innerHTML = renderBarChart([
      { label: "Execution metrics", percent: executionSuccessRate, color: STATUS_COLORS.accent },
      { label: "Consensus metrics", percent: consensusSuccessRate, color: STATUS_COLORS.warning },
    ]);
    elements.metricsBarTrend.textContent = "Recent reachability trend";
  }

  function renderMetricsTable() {
    if (!state.latestResponse) {
      elements.metricsTableBody.innerHTML = '<tr><td colspan="6" class="muted-copy">Run a remote check to populate the metrics table.</td></tr>';
      return;
    }

    const response = state.latestResponse;
    const rows = [
      createMetricsRow("RPC", response.rpc.reachable, null, response.rpc.latencyMs, true, rpcDetails(response)),
      createMetricsRow(
        "Execution metrics",
        response.metrics.execution.reachable,
        response.metrics.execution.httpStatus,
        response.metrics.execution.latencyMs,
        response.metrics.execution.prometheusText,
        metricDetails(response.metrics.execution)
      ),
      createMetricsRow(
        "Consensus metrics",
        response.metrics.consensus.reachable,
        response.metrics.consensus.httpStatus,
        response.metrics.consensus.latencyMs,
        response.metrics.consensus.prometheusText,
        metricDetails(response.metrics.consensus)
      ),
    ];
    elements.metricsTableBody.innerHTML = rows.join("");
  }

  function createMetricsRow(name, reachable, httpStatus, latencyMs, structuredFormat, details) {
    const status = reachable ? "healthy" : "warning";
    return [
      "<tr>",
      "<td>" + escapeHtml(name) + "</td>",
      '<td><span class="status-badge ' + statusClass(status) + '">' + escapeHtml(reachable ? "Reachable" : "Unavailable") + "</span></td>",
      "<td>" + escapeHtml(httpStatus === null || httpStatus === undefined ? "n/a" : String(httpStatus)) + "</td>",
      "<td>" + escapeHtml(formatLatency(latencyMs)) + "</td>",
      "<td>" + escapeHtml(structuredFormat === null || structuredFormat === undefined ? "n/a" : structuredFormat ? "Prometheus text" : "Unexpected") + "</td>",
      '<td class="metric-detail">' + details + "</td>",
      "</tr>",
    ].join("");
  }

  function renderTargetDetails() {
    if (!state.latestResponse) {
      elements.targetDisplayHost.textContent = "-";
      elements.targetResolvedHost.textContent = "-";
      elements.targetProbeMode.textContent = "-";
      elements.targetRpcUrl.textContent = "-";
      elements.targetExecutionUrl.textContent = "-";
      elements.targetConsensusUrl.textContent = "-";
      return;
    }

    const details = state.latestResponse.targetDetails;
    elements.targetDisplayHost.textContent = details.display_host;
    elements.targetResolvedHost.textContent = details.resolved_host;
    elements.targetProbeMode.textContent = formatProbeMode(details.probe_mode);
    elements.targetRpcUrl.textContent = details.rpc_url;
    elements.targetExecutionUrl.textContent = details.execution_metrics_url;
    elements.targetConsensusUrl.textContent = details.consensus_metrics_url;
  }

  function renderSummaryPanel() {
    if (!state.latestResponse) {
      elements.summaryMessage.textContent = state.lastError || DEFAULT_SUMMARY;
      elements.notesList.innerHTML = "<li>No diagnostics yet.</li>";
      return;
    }

    const response = state.latestResponse;
    const diagnostics = Array.isArray(response.diagnostics) ? response.diagnostics : [];
    elements.summaryMessage.textContent = deriveHeadline(response);
    if (!diagnostics.length) {
      elements.notesList.innerHTML = "<li>No diagnostics returned.</li>";
      return;
    }
    elements.notesList.innerHTML = diagnostics.map(function (item) {
      return "<li><strong>" + escapeHtml(item.title) + ":</strong> " + escapeHtml(item.message) + "</li>";
    }).join("");
  }

  function renderRawJson() {
    elements.rawJsonOutput.textContent = state.latestResponse ? JSON.stringify(state.latestResponse, null, 2) : "{\n  \"status\": \"idle\"\n}";
  }

  function renderDebugPanel() {
    elements.debugHistoryDepth.textContent = state.history.length + " checks";
    elements.debugLastError.textContent = state.lastError || "None";
    elements.debugAutoRefresh.textContent = state.preferences.autoRefresh ? "Enabled (" + state.preferences.refreshInterval + "s)" : "Disabled";
    elements.debugSavedCount.textContent = String(state.savedNodes.length);
  }

  function renderSavedNodes() {
    if (!state.savedNodes.length) {
      elements.savedNodesEmpty.classList.remove("hidden");
      elements.savedNodesList.innerHTML = "";
      return;
    }
    elements.savedNodesEmpty.classList.add("hidden");
    elements.savedNodesList.innerHTML = state.savedNodes.map(function (item) {
      return [
        '<article class="saved-node-card">',
        '<div class="saved-node-copy">',
        '<strong>' + escapeHtml(item.target) + "</strong>",
        '<span class="muted-copy">Arc Testnet public target</span>',
        "</div>",
        '<div class="saved-node-actions">',
        '<button class="secondary-button compact-button" type="button" data-action="load" data-target="' + escapeHtml(item.target) + '">Load</button>',
        '<button class="secondary-button compact-button" type="button" data-action="remove" data-target="' + escapeHtml(item.target) + '">Remove</button>',
        "</div>",
        "</article>",
      ].join("");
    }).join("");
  }

  function saveCurrentNode() {
    const target = getTrimmedValue(elements.target);
    if (!target) {
      showFormStatus("Enter a target before saving it.", "error");
      return;
    }
    const existing = state.savedNodes.filter(function (item) { return item.target !== target; });
    existing.unshift({ target: target });
    state.savedNodes = existing.slice(0, SAVED_NODES_LIMIT);
    writeStorage(STORAGE_KEYS.savedNodes, state.savedNodes);
    renderSavedNodes();
    renderDebugPanel();
    showFormStatus("Node saved for quick reload.", "success");
  }

  function handleSavedNodeAction(event) {
    const button = event.target.closest("button[data-action]");
    if (!button) {
      return;
    }
    const target = button.getAttribute("data-target") || "";
    const action = button.getAttribute("data-action");
    if (action === "load") {
      setValue(elements.target, target);
      state.preferences.lastTarget = target;
      persistPreferences();
      handleCheck({ quiet: false });
      return;
    }
    if (action === "remove") {
      state.savedNodes = state.savedNodes.filter(function (item) { return item.target !== target; });
      writeStorage(STORAGE_KEYS.savedNodes, state.savedNodes);
      renderSavedNodes();
      renderDebugPanel();
    }
  }

  function setActiveTab(tabName) {
    state.preferences.activeTab = tabName;
    persistPreferences();
    elements.tabs.forEach(function (button) {
      const active = (button.dataset.tab || DEFAULT_TAB) === tabName;
      button.classList.toggle("is-active", active);
    });
    elements.panels.forEach(function (panel) {
      const active = (panel.dataset.panel || DEFAULT_TAB) === tabName;
      panel.classList.toggle("is-active", active);
    });
  }

  function updateDataPanelCollapse(collapsed) {
    state.preferences.dataPanelCollapsed = collapsed;
    if (collapsed) {
      elements.dataPanel.classList.add("hidden");
      elements.toggleDataPanel.textContent = "Expand";
    } else {
      elements.dataPanel.classList.remove("hidden");
      elements.toggleDataPanel.textContent = "Collapse";
    }
  }

  function openSidebar() {
    elements.sidebar.classList.add("is-open");
    elements.sidebarOverlay.classList.add("is-open");
  }

  function closeSidebar() {
    elements.sidebar.classList.remove("is-open");
    elements.sidebarOverlay.classList.remove("is-open");
  }

  function setActiveNavLink(hash) {
    elements.navLinks.forEach(function (link) {
      link.classList.toggle("is-active", link.getAttribute("href") === hash);
    });
  }

  function scheduleAutoRefresh() {
    clearAutoRefreshTimer();
    if (!state.preferences.autoRefresh || document.hidden) {
      return;
    }
    state.autoRefreshTimer = window.setTimeout(function () {
      handleCheck({ quiet: true });
    }, state.preferences.refreshInterval * 1000);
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
    elements.saveNodeButton.disabled = isLoading;
  }

  async function copyRawJson() {
    const raw = elements.rawJsonOutput.textContent || "";
    try {
      await navigator.clipboard.writeText(raw);
      showFormStatus("Raw JSON copied to clipboard.", "success");
    } catch (error) {
      showFormStatus("Could not copy raw JSON.", "error");
    }
  }

  function pushHistoryEntry(entry) {
    const filtered = state.history.filter(function (item) {
      return item.targetKey !== entry.targetKey || item.generatedAtEpoch !== entry.generatedAtEpoch;
    });
    filtered.push(entry);
    state.history = filtered.slice(-HISTORY_LIMIT);
    writeStorage(STORAGE_KEYS.history, state.history);
  }

  function buildHistoryEntry(response) {
    const snapshot = response.snapshot;
    return {
      targetKey: buildTargetKey(response.targetDetails.display_host),
      generatedAtEpoch: getSnapshotEpoch(response),
      statusCode: statusToCode(response.overall),
      rpcLatencyMs: response.rpc.latencyMs,
      blockNumber: response.rpc.blockNumber,
      chainId: response.rpc.chainId,
      clientVersion: response.rpc.clientVersion,
      openPorts: countOpenPorts(response.ports),
      executionReachable: Boolean(response.metrics.execution.reachable),
      consensusReachable: Boolean(response.metrics.consensus.reachable),
      syncDistance: response.rpc.syncDistance,
      progressing: snapshot.block_observation.progressing,
    };
  }

  function getRenderableHistory() {
    const currentKey = buildTargetKey(getActiveTargetKey());
    return state.history.filter(function (entry) { return entry.targetKey === currentKey; });
  }

  function getActiveTargetKey() {
    if (state.latestResponse && state.latestResponse.targetDetails) {
      return state.latestResponse.targetDetails.display_host;
    }
    return getTrimmedValue(elements.target);
  }

  function getSnapshotEpoch(response) {
    return response && response.snapshot ? response.snapshot.generated_at_epoch : null;
  }

  function getPrimaryDiagnostic() {
    if (state.latestResponse && Array.isArray(state.latestResponse.diagnostics) && state.latestResponse.diagnostics.length) {
      const item = state.latestResponse.diagnostics[0];
      return {
        status: normalizeStatus(item.severity),
        summary: item.title,
        description: item.message,
        cause: item.title,
        service: item.affectedService || "Unknown",
        fix: item.suggestedFix || "No suggested fix provided.",
        mode: formatProbeMode(state.latestResponse.mode),
        banner: "This checker tests public endpoints exposed by the submitted node IP or hostname.",
      };
    }
    if (state.lastError) {
      return {
        status: "critical",
        summary: "The remote check failed before a snapshot could be rendered.",
        description: state.lastError,
        cause: "The request was rejected before backend health probes completed.",
        service: "Request / validation",
        fix: "Verify that the target is a public IP or hostname and that the submitted node exposes public endpoints.",
        mode: "Remote public check",
        banner: "Remote mode checks only publicly reachable endpoints. Private ports will appear as unreachable.",
      };
    }
    return null;
  }

  function deriveMetricsAggregateStatus(execution, consensus) {
    const reachableCount = [execution, consensus].filter(function (item) { return item.reachable; }).length;
    if (reachableCount === 2) {
      return { value: "Healthy", subtext: "Execution and consensus metrics responded", status: "healthy" };
    }
    if (reachableCount === 1) {
      return { value: "Partial", subtext: "Only one public metrics endpoint responded", status: "warning" };
    }
    return { value: "Unavailable", subtext: "No public metrics endpoints responded", status: "critical" };
  }

  function deriveSyncStatus(response) {
    const rpc = response.rpc;
    const block = response.snapshot.block_observation;
    if (!rpc.reachable) {
      return { value: "Unknown", subtext: "RPC did not respond", status: "critical" };
    }
    if (rpc.syncing === true) {
      return {
        value: "Syncing",
        subtext: rpc.syncDistance !== null ? formatInteger(rpc.syncDistance) + " blocks behind" : "Node reports syncing",
        status: "warning",
      };
    }
    if (block.progressing === false) {
      return { value: "Stalled", subtext: "Block height did not advance in time", status: "warning" };
    }
    if (block.block_number !== null) {
      return { value: "Progressing", subtext: "Latest block looks current", status: "healthy" };
    }
    return { value: "Unknown", subtext: "No block observation yet", status: "unknown" };
  }

  function deriveHeadline(response) {
    if (!response) {
      return DEFAULT_SUMMARY;
    }
    if (Array.isArray(response.diagnostics) && response.diagnostics.length) {
      return response.diagnostics[0].title;
    }
    return "Node public endpoints look healthy.";
  }

  function describeBlockObservation(block) {
    if (block.previous_block_number === null) {
      return "First stored public observation for this target.";
    }
    if (block.regressed) {
      return "Observed block number moved backwards and needs investigation.";
    }
    if (block.progressing === false) {
      return "Public RPC stayed on the same block beyond the stall threshold.";
    }
    return "Block height is still moving within the configured stall threshold.";
  }

  function describeStatusTrend(history) {
    if (history.length < 2) {
      return "First sample";
    }
    const current = history[history.length - 1].statusCode;
    const previous = history[history.length - 2].statusCode;
    if (current === previous) {
      return "Status unchanged vs previous check";
    }
    return current > previous ? "Improved vs previous check" : "Worse vs previous check";
  }

  function describeStableFieldTrend(history, fieldName) {
    if (history.length < 2) {
      return "First sample";
    }
    const current = history[history.length - 1][fieldName];
    const previous = history[history.length - 2][fieldName];
    return current && current === previous ? "Stable vs previous check" : "Updated with latest check";
  }

  function rpcDetails(response) {
    const rpc = response.rpc;
    return [
      detailLine("Block", rpc.blockNumber !== null ? formatInteger(rpc.blockNumber) : "n/a"),
      detailLine("Chain ID", rpc.chainId !== null ? String(rpc.chainId) : "n/a"),
      detailLine("Client", rpc.clientVersion || "Unavailable"),
      detailLine("Peers", rpc.peerCount !== null ? String(rpc.peerCount) : "Unavailable"),
    ].join("");
  }

  function metricDetails(metric) {
    return [
      detailLine("Latency", formatLatency(metric.latencyMs)),
      detailLine("Prometheus", metric.prometheusText ? "Yes" : metric.reachable ? "Unexpected" : "No"),
      detailLine("Error", fallbackText(metric.error, "None")),
    ].join("");
  }

  function countOpenPorts(ports) {
    return Object.values(ports || {}).filter(function (status) { return status === "open"; }).length;
  }

  function summarizePortStatuses(portDetails) {
    if (!Array.isArray(portDetails) || !portDetails.length) {
      return "No port probe results.";
    }
    return portDetails.map(function (item) {
      return item.port + ": " + humanizePortStatus(item.status);
    }).join(" | ");
  }

  function humanizePortStatus(status) {
    if (status === "connection_refused") {
      return "refused";
    }
    return status || "unknown";
  }

  function formatProbeMode(mode) {
    return mode === "local_self" ? "Local self-host check" : "Remote public check";
  }

  function buildApiError(status, body) {
    if (body && body.error) {
      return body.retry_after_seconds
        ? body.error + " Retry after " + body.retry_after_seconds + " seconds."
        : body.error;
    }
    return "Checker request failed with HTTP " + status + ".";
  }

  function showFormStatus(message, kind) {
    elements.formStatus.textContent = message || "";
    elements.formStatus.className = "form-status";
    if (kind) {
      elements.formStatus.classList.add("is-" + kind);
    }
  }

  function getTrimmedValue(element) {
    return element && typeof element.value === "string" ? element.value.trim() : "";
  }

  function setValue(element, value) {
    if (element) {
      element.value = value;
    }
  }

  function normalizeRefreshInterval(value) {
    const parsed = Number(value);
    return parsed === 10 || parsed === 30 || parsed === 60 ? parsed : DEFAULT_INTERVAL;
  }

  function persistPreferences() {
    writeStorage(STORAGE_KEYS.preferences, state.preferences);
  }

  function readStorage(key, fallback) {
    try {
      const raw = window.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (error) {
      return fallback;
    }
  }

  function writeStorage(key, value) {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
      return;
    }
  }

  function buildTargetKey(value) {
    return String(value || "").trim().toLowerCase();
  }

  function normalizeStatus(status) {
    return STATUS_LABELS[status] ? status : "unknown";
  }

  function statusClass(status) {
    return "status-" + normalizeStatus(status);
  }

  function statusToCode(status) {
    if (status === "healthy") return 3;
    if (status === "warning") return 2;
    if (status === "critical") return 1;
    return 0;
  }

  function formatLatency(value) {
    return isFiniteNumber(value) ? value.toFixed(1) + " ms" : "n/a";
  }

  function formatTimestamp(epochSeconds) {
    const date = new Date(Number(epochSeconds) * 1000);
    return Number.isNaN(date.getTime())
      ? "Unknown"
      : new Intl.DateTimeFormat(undefined, {
          year: "numeric",
          month: "short",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        }).format(date);
  }

  function formatShortTimestamp(epochSeconds) {
    const date = new Date(Number(epochSeconds) * 1000);
    return Number.isNaN(date.getTime())
      ? "--"
      : new Intl.DateTimeFormat(undefined, {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        }).format(date);
  }

  function formatInteger(value) {
    return new Intl.NumberFormat(undefined).format(Number(value));
  }

  function describeNumericTrend(history, fieldName, suffix) {
    if (history.length < 2) {
      return "First sample";
    }
    const current = history[history.length - 1][fieldName];
    const previous = history[history.length - 2][fieldName];
    if (!isFiniteNumber(current) || !isFiniteNumber(previous)) {
      return "No comparable trend";
    }
    const delta = current - previous;
    if (delta === 0) {
      return "No change vs previous sample";
    }
    return (delta > 0 ? "+" : "") + formatIntegerIfWhole(delta) + suffix + " vs previous";
  }

  function formatIntegerIfWhole(value) {
    if (!isFiniteNumber(value)) {
      return "n/a";
    }
    return Number.isInteger(value) ? formatInteger(value) : value.toFixed(1);
  }

  function percentage(values) {
    if (!values.length) {
      return 0;
    }
    const total = values.reduce(function (sum, value) { return sum + Number(value || 0); }, 0);
    return Math.round((total / values.length) * 100);
  }

  function shortenValue(value, maxLength) {
    if (!value) {
      return "Unavailable";
    }
    return value.length <= maxLength ? value : value.slice(0, maxLength - 1) + "...";
  }

  function fallbackText(value, fallback) {
    return value === null || value === undefined || value === "" ? fallback : String(value);
  }

  function isFiniteNumber(value) {
    return typeof value === "number" && Number.isFinite(value);
  }

  function detailLine(label, value) {
    return "<strong>" + escapeHtml(label) + ":</strong> " + escapeHtml(value) + "<br />";
  }

  function renderLineChart(datapoints, color, emptyMessage) {
    if (!datapoints.length) {
      return renderChartPlaceholder(emptyMessage);
    }
    const values = datapoints.map(function (item) { return item.value; });
    const width = 640;
    const height = 220;
    const padding = { top: 18, right: 18, bottom: 24, left: 18 };
    const coordinates = createLineCoordinates(values, width, height, padding);
    const linePath = coordinates.map(function (point, index) {
      return (index === 0 ? "M " : "L ") + point.x.toFixed(2) + " " + point.y.toFixed(2);
    }).join(" ");
    const areaBaseY = height - padding.bottom;
    const areaPath = linePath + " L " + coordinates[coordinates.length - 1].x.toFixed(2) + " " + areaBaseY + " L " + coordinates[0].x.toFixed(2) + " " + areaBaseY + " Z";
    return [
      '<svg class="chart-svg svg-chart" viewBox="0 0 ' + width + " " + height + '" role="img">',
      '<path d="' + areaPath + '" fill="' + withOpacity(color, 0.14) + '"></path>',
      '<path d="' + linePath + '" fill="none" stroke="' + color + '" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"></path>',
      "</svg>",
    ].join("");
  }

  function renderSparkline(values, status) {
    const finiteValues = values.filter(isFiniteNumber);
    if (!finiteValues.length) {
      return '<span class="muted-copy">No trend yet</span>';
    }
    const width = 128;
    const height = 48;
    const padding = { top: 8, right: 4, bottom: 8, left: 4 };
    const coordinates = createLineCoordinates(finiteValues, width, height, padding);
    const path = coordinates.map(function (point, index) {
      return (index === 0 ? "M " : "L ") + point.x.toFixed(2) + " " + point.y.toFixed(2);
    }).join(" ");
    const latestPoint = coordinates[coordinates.length - 1];
    const color = STATUS_COLORS[normalizeStatus(status)] || STATUS_COLORS.unknown;
    return [
      '<svg class="chart-svg" viewBox="0 0 ' + width + " " + height + '" role="presentation">',
      '<path d="' + path + '" fill="none" stroke="' + color + '" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"></path>',
      '<circle cx="' + latestPoint.x.toFixed(2) + '" cy="' + latestPoint.y.toFixed(2) + '" r="3" fill="' + color + '"></circle>',
      "</svg>",
    ].join("");
  }

  function renderRingChart(slices, activeCount) {
    const radius = 54;
    const circumference = 2 * Math.PI * radius;
    const segment = circumference / slices.length;
    const tracks = slices.map(function (slice, index) {
      const dash = Math.max(segment - 8, 0);
      const offset = circumference - (index * segment + dash / 2);
      const stroke = slice.active ? slice.color : "rgba(255,255,255,0.09)";
      return '<circle cx="80" cy="80" r="' + radius + '" fill="none" stroke="' + stroke + '" stroke-width="14" stroke-linecap="round" stroke-dasharray="' + dash.toFixed(2) + " " + (circumference - dash).toFixed(2) + '" stroke-dashoffset="' + offset.toFixed(2) + '" transform="rotate(-90 80 80)"></circle>';
    }).join("");
    const legend = slices.map(function (slice) {
      return [
        '<div class="legend-row">',
        '<span class="legend-key"><span class="legend-dot" style="background:' + escapeHtml(slice.active ? slice.color : "rgba(255,255,255,0.12)") + '"></span>' + escapeHtml(slice.label) + "</span>",
        "<strong>" + escapeHtml(slice.active ? "reachable" : "offline") + "</strong>",
        "</div>",
      ].join("");
    }).join("");
    return [
      '<div class="service-ring-wrap">',
      '<div class="ring-chart-grid">',
      '<svg class="ring-chart" viewBox="0 0 160 160" role="img">',
      '<circle cx="80" cy="80" r="' + radius + '" fill="none" stroke="rgba(255,255,255,0.06)" stroke-width="14"></circle>',
      tracks,
      "</svg>",
      '<div class="ring-summary"><strong>' + activeCount + " / " + slices.length + '</strong><span class="muted-copy">public services reachable</span></div>',
      '<div class="ring-legend">' + legend + "</div>",
      "</div>",
      "</div>",
    ].join("");
  }

  function renderBarChart(rows) {
    return [
      '<div class="bar-chart-wrap">',
      rows.map(function (row) {
        return [
          '<div class="bar-row">',
          '<div class="bar-meta"><span>' + escapeHtml(row.label) + "</span><strong>" + row.percent + "%</strong></div>",
          '<div class="bar-track"><div class="bar-fill" style="width:' + row.percent + "%;background:" + escapeHtml(row.color) + '"></div></div>',
          "</div>",
        ].join("");
      }).join(""),
      "</div>",
    ].join("");
  }

  function renderChartPlaceholder(message) {
    return '<div class="chart-placeholder">' + escapeHtml(message) + "</div>";
  }

  function createLineCoordinates(values, width, height, padding) {
    const min = Math.min.apply(null, values);
    const max = Math.max.apply(null, values);
    const range = max - min || 1;
    const chartWidth = width - padding.left - padding.right;
    const chartHeight = height - padding.top - padding.bottom;
    return values.map(function (value, index) {
      const x = padding.left + chartWidth * (values.length === 1 ? 0.5 : index / (values.length - 1));
      const ratio = (value - min) / range;
      const y = padding.top + chartHeight - ratio * chartHeight;
      return { x: x, y: y };
    });
  }

  function withOpacity(hexColor, opacity) {
    const normalized = hexColor.replace("#", "");
    if (normalized.length !== 6) {
      return hexColor;
    }
    const red = parseInt(normalized.slice(0, 2), 16);
    const green = parseInt(normalized.slice(2, 4), 16);
    const blue = parseInt(normalized.slice(4, 6), 16);
    return "rgba(" + red + ", " + green + ", " + blue + ", " + opacity + ")";
  }

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }
})();
