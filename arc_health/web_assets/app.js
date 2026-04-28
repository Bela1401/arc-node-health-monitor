(function () {
  "use strict";

  const STORAGE_KEYS = {
    history: "arc-health-public-history-v2",
    savedNodes: "arc-health-public-saved-nodes-v2",
    preferences: "arc-health-public-preferences-v2",
  };

  const HISTORY_LIMIT = 80;
  const SAVED_NODES_LIMIT = 12;
  const DEFAULT_INTERVAL = 30;
  const ARC_CHAIN_ID = 5042002;

  const STATUS_LABELS = {
    healthy: "Healthy",
    warning: "Warning",
    critical: "Critical",
    unknown: "Unknown",
  };

  const STATUS_ORDER = {
    healthy: 3,
    warning: 2,
    critical: 1,
    unknown: 0,
  };

  const elements = {
    form: document.getElementById("health-form"),
    target: document.getElementById("target"),
    submitButton: document.getElementById("submit-button"),
    formStatus: document.getElementById("form-status"),
    autoRefreshToggle: document.getElementById("auto-refresh-toggle"),
    refreshInterval: document.getElementById("refresh-interval"),
    lastCheckedInline: document.getElementById("last-checked-inline"),
    savedNodesRow: document.getElementById("saved-nodes-row"),
    savedNodesList: document.getElementById("saved-nodes-list"),
    errorPanel: document.getElementById("error-panel"),
    errorMessage: document.getElementById("error-message"),
    resultSection: document.getElementById("result-section"),
    overallTitle: document.getElementById("overall-title"),
    overallSummary: document.getElementById("overall-summary"),
    summaryTarget: document.getElementById("summary-target"),
    summaryTime: document.getElementById("summary-time"),
    overallBadge: document.getElementById("overall-badge"),
    mainCards: document.getElementById("main-cards"),
    fixTitle: document.getElementById("fix-title"),
    fixDescription: document.getElementById("fix-description"),
    fixList: document.getElementById("fix-list"),
    fixCommands: document.getElementById("fix-commands"),
    copySummaryButton: document.getElementById("copy-summary-button"),
    copyJsonButton: document.getElementById("copy-json-button"),
    saveNodeButton: document.getElementById("save-node-button"),
    endpointTableBody: document.getElementById("endpoint-table-body"),
    targetResolvedHost: document.getElementById("target-resolved-host"),
    targetRpcUrl: document.getElementById("target-rpc-url"),
    targetExecutionUrl: document.getElementById("target-execution-url"),
    targetConsensusUrl: document.getElementById("target-consensus-url"),
    historySection: document.getElementById("history-section"),
    rpcLatencyChart: document.getElementById("rpc-latency-chart"),
    blockHeightChart: document.getElementById("block-height-chart"),
    rawJsonOutput: document.getElementById("raw-json-output"),
    copyRawJson: document.getElementById("copy-raw-json"),
    debugHistoryDepth: document.getElementById("debug-history-depth"),
    debugLastError: document.getElementById("debug-last-error"),
    debugAutoRefresh: document.getElementById("debug-auto-refresh"),
    debugSavedCount: document.getElementById("debug-saved-count"),
    clearHistoryButton: document.getElementById("clear-history-button"),
    clearSavedNodesButton: document.getElementById("clear-saved-nodes-button"),
    exampleButtons: Array.from(document.querySelectorAll("[data-example]")),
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
      lastTarget: "",
      ...readStorage(STORAGE_KEYS.preferences, {}),
    },
  };

  init();

  function init() {
    hydrateForm();
    bindEvents();
    renderSavedNodes();
    renderAdvancedDetails();
    renderDebugInfo();
  }

  function bindEvents() {
    elements.form.addEventListener("submit", function (event) {
      event.preventDefault();
      handleCheck({ quiet: false });
    });

    elements.exampleButtons.forEach(function (button) {
      button.addEventListener("click", function () {
        elements.target.value = button.dataset.example || "";
        elements.target.focus();
      });
    });

    elements.autoRefreshToggle.addEventListener("change", function () {
      state.preferences.autoRefresh = elements.autoRefreshToggle.checked;
      persistPreferences();
      renderDebugInfo();
      scheduleAutoRefresh();
    });

    elements.refreshInterval.addEventListener("change", function () {
      state.preferences.refreshInterval = normalizeRefreshInterval(elements.refreshInterval.value);
      elements.refreshInterval.value = String(state.preferences.refreshInterval);
      persistPreferences();
      renderDebugInfo();
      scheduleAutoRefresh();
    });

    elements.copySummaryButton.addEventListener("click", copyResultSummary);
    elements.copyJsonButton.addEventListener("click", copyRawJson);
    elements.copyRawJson.addEventListener("click", copyRawJson);
    elements.saveNodeButton.addEventListener("click", saveCurrentNode);
    elements.savedNodesList.addEventListener("click", handleSavedNodeAction);

    elements.clearHistoryButton.addEventListener("click", function () {
      state.history = [];
      writeStorage(STORAGE_KEYS.history, state.history);
      renderCharts();
      renderDebugInfo();
      showFormStatus("History cleared.", "success");
    });

    elements.clearSavedNodesButton.addEventListener("click", function () {
      state.savedNodes = [];
      writeStorage(STORAGE_KEYS.savedNodes, state.savedNodes);
      renderSavedNodes();
      renderDebugInfo();
      showFormStatus("Saved nodes cleared.", "success");
    });

    document.addEventListener("visibilitychange", function () {
      if (document.hidden) {
        clearAutoRefreshTimer();
        return;
      }
      scheduleAutoRefresh();
    });
  }

  async function handleCheck(options) {
    const payload = collectPayload();
    if (!payload.target) {
      showError("Invalid target. Enter only a public IPv4, IPv6, or hostname. Do not include http://, ports, or paths.");
      showFormStatus("Enter a public IP or hostname first.", "error");
      return;
    }

    if (state.isChecking) {
      return;
    }

    state.isChecking = true;
    state.preferences.lastTarget = payload.target;
    persistPreferences();
    setLoadingState(true);
    hideError();
    if (!options || !options.quiet) {
      showFormStatus("Checking RPC, metrics, and public ports...", "loading");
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

      state.latestResponse = normalizeResponse(body);
      state.lastError = null;
      pushHistoryEntry(buildHistoryEntry(state.latestResponse));
      renderResult();
      renderAdvancedDetails();
      renderDebugInfo();
      showFormStatus("Check completed.", "success");
    } catch (error) {
      state.lastError = error instanceof Error ? error.message : String(error);
      showError(state.lastError);
      renderDebugInfo();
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
      expected_chain_id: ARC_CHAIN_ID,
    };
  }

  function hydrateForm() {
    elements.target.value = state.preferences.lastTarget || "";
    state.preferences.refreshInterval = normalizeRefreshInterval(state.preferences.refreshInterval);
    elements.refreshInterval.value = String(state.preferences.refreshInterval);
    elements.autoRefreshToggle.checked = Boolean(state.preferences.autoRefresh);
    elements.lastCheckedInline.textContent = "Last checked: never";
  }

  function normalizeResponse(response) {
    const safe = response || {};
    const rpc = safe.rpc || {};
    const metrics = safe.metrics || {};
    const execution = metrics.execution || {};
    const consensus = metrics.consensus || {};
    const targetDetails = safe.targetDetails || safe.target_details || {};
    const snapshot = safe.snapshot || {};

    return {
      ...safe,
      target: safe.target || targetDetails.display_host || getTrimmedValue(elements.target),
      mode: safe.mode || "remote",
      overall: normalizeStatus(safe.overall),
      rpc: {
        reachable: Boolean(rpc.reachable),
        latencyMs: numericOrNull(rpc.latencyMs),
        blockNumber: numericOrNull(rpc.blockNumber),
        chainId: numericOrNull(rpc.chainId),
        clientVersion: rpc.clientVersion || "",
        peerCount: numericOrNull(rpc.peerCount),
        syncing: rpc.syncing,
        syncDistance: numericOrNull(rpc.syncDistance),
        error: rpc.error || null,
      },
      metrics: {
        execution: normalizeMetric(execution),
        consensus: normalizeMetric(consensus),
      },
      ports: safe.ports || {},
      portDetails: Array.isArray(safe.portDetails) ? safe.portDetails : [],
      diagnostics: Array.isArray(safe.diagnostics) ? safe.diagnostics : [],
      targetDetails: {
        display_host: targetDetails.display_host || safe.target || getTrimmedValue(elements.target),
        resolved_host: targetDetails.resolved_host || targetDetails.resolvedHost || "-",
        rpc_url: targetDetails.rpc_url || targetDetails.rpcUrl || "",
        execution_metrics_url: targetDetails.execution_metrics_url || targetDetails.executionMetricsUrl || "",
        consensus_metrics_url: targetDetails.consensus_metrics_url || targetDetails.consensusMetricsUrl || "",
      },
      snapshot: {
        ...snapshot,
        generated_at_epoch: snapshot.generated_at_epoch || Date.now() / 1000,
        block_observation: snapshot.block_observation || {},
      },
    };
  }

  function normalizeMetric(metric) {
    return {
      reachable: Boolean(metric.reachable),
      latencyMs: numericOrNull(metric.latencyMs),
      httpStatus: metric.httpStatus || metric.http_status || null,
      prometheusText: Boolean(metric.prometheusText || metric.prometheus_text),
      sampleCount: numericOrNull(metric.sampleCount || metric.sample_count),
      bytesRead: numericOrNull(metric.bytesRead || metric.bytes_read),
      truncated: Boolean(metric.truncated),
      contentType: metric.contentType || metric.content_type || null,
      error: metric.error || null,
    };
  }

  function renderResult() {
    const response = state.latestResponse;
    if (!response) {
      return;
    }

    const overall = normalizeStatus(response.overall);
    const generatedAt = getSnapshotEpoch(response);
    const summary = buildHumanSummary(response);

    elements.resultSection.classList.remove("hidden");
    elements.overallTitle.textContent = STATUS_LABELS[overall];
    elements.overallSummary.textContent = summary;
    elements.summaryTarget.textContent = response.target;
    elements.summaryTime.textContent = formatTimestamp(generatedAt);
    elements.overallBadge.className = "status-badge " + statusClass(overall);
    elements.overallBadge.textContent = STATUS_LABELS[overall];
    elements.lastCheckedInline.textContent = "Last checked: " + formatTimestamp(generatedAt);

    renderMainCards(response);
    renderFixPanel(response);
  }

  function renderMainCards(response) {
    const rpcStatus = response.rpc.reachable ? "healthy" : "critical";
    const blockStatus = deriveBlockStatus(response);
    const metrics = summarizeMetrics(response);
    const ports = summarizePorts(response);

    const cards = [
      {
        title: "RPC",
        value: response.rpc.reachable ? "Reachable" : "Unreachable",
        detail: response.rpc.reachable
          ? "Latency " + formatLatency(response.rpc.latencyMs) + ". Chain ID " + fallbackText(response.rpc.chainId, "unknown") + "."
          : "Port 8545 did not respond from this server.",
        status: rpcStatus,
      },
      {
        title: "Block height",
        value: response.rpc.blockNumber !== null ? formatInteger(response.rpc.blockNumber) : "n/a",
        detail: response.rpc.blockNumber !== null
          ? describeBlock(response)
          : "No block number returned by public RPC.",
        status: blockStatus,
      },
      {
        title: "Metrics",
        value: metrics.value,
        detail: metrics.detail,
        status: metrics.status,
      },
      {
        title: "Ports",
        value: ports.value,
        detail: ports.detail,
        status: ports.status,
      },
    ];

    elements.mainCards.innerHTML = cards.map(renderStatusCard).join("");
  }

  function renderStatusCard(card) {
    return [
      '<article class="status-card state-' + normalizeStatus(card.status) + '">',
      "<header>",
      "<h3>" + escapeHtml(card.title) + "</h3>",
      '<span class="status-dot" aria-hidden="true"></span>',
      "</header>",
      '<div class="status-value">' + escapeHtml(card.value) + "</div>",
      "<p>" + escapeHtml(card.detail) + "</p>",
      "</article>",
    ].join("");
  }

  function renderFixPanel(response) {
    const diagnostics = getUsefulDiagnostics(response);
    const commandLines = buildFixCommands(diagnostics);

    if (!diagnostics.length) {
      elements.fixTitle.textContent = "Your public endpoints look healthy";
      elements.fixDescription.textContent = "RPC, block height, metrics, and public ports are reachable from this checker.";
      elements.fixList.innerHTML = '<li>No action required right now.</li>';
      elements.fixCommands.classList.add("hidden");
      elements.fixCommands.textContent = "";
      return;
    }

    const first = diagnostics[0];
    elements.fixTitle.textContent = first.title || "Check public endpoint access";
    elements.fixDescription.textContent = first.message || "One or more public endpoints did not respond from this checker.";
    elements.fixList.innerHTML = diagnostics.map(function (diagnostic) {
      const fix = diagnostic.suggestedFix || buildDefaultFix(diagnostic);
      return "<li>" + escapeHtml(fix) + "</li>";
    }).join("");

    if (commandLines.length) {
      elements.fixCommands.textContent = commandLines.join("\n");
      elements.fixCommands.classList.remove("hidden");
    } else {
      elements.fixCommands.classList.add("hidden");
      elements.fixCommands.textContent = "";
    }
  }

  function getUsefulDiagnostics(response) {
    if (Array.isArray(response.diagnostics) && response.diagnostics.length) {
      return response.diagnostics.filter(function (diagnostic) {
        return normalizeStatus(diagnostic.severity) !== "healthy";
      });
    }

    const diagnostics = [];
    if (!response.rpc.reachable) {
      diagnostics.push({
        severity: "critical",
        title: "RPC port 8545 is not reachable",
        message: "Your node may be working locally, but this public checker cannot reach RPC from the internet.",
        suggestedFix: "Check firewall rules, Docker port mapping, RPC bind address, and provider firewall settings.",
      });
    }

    if (!response.metrics.execution.reachable || !response.metrics.consensus.reachable) {
      diagnostics.push({
        severity: "warning",
        title: "Metrics endpoint is not publicly reachable",
        message: "One or both metrics endpoints did not respond from this checker.",
        suggestedFix: "Expose the intended metrics ports or keep them private and treat this as expected.",
      });
    }

    return diagnostics;
  }

  function buildFixCommands(diagnostics) {
    const joined = diagnostics.map(function (item) {
      return [item.title, item.message, item.suggestedFix].join(" ").toLowerCase();
    }).join(" ");
    const commands = [];

    if (joined.includes("rpc") || joined.includes("8545")) {
      commands.push("ufw allow 8545/tcp");
    }
    if (joined.includes("metrics") || joined.includes("9001") || joined.includes("29000")) {
      commands.push("ufw allow 9001/tcp");
      commands.push("ufw allow 29000/tcp");
    }

    return Array.from(new Set(commands));
  }

  function buildDefaultFix(diagnostic) {
    const text = [diagnostic.title, diagnostic.message].join(" ").toLowerCase();
    if (text.includes("rpc") || text.includes("8545")) {
      return "Check firewall, Docker port mapping, RPC bind address, and reverse proxy rules for port 8545.";
    }
    if (text.includes("metrics") || text.includes("9001") || text.includes("29000")) {
      return "Check whether metrics ports 9001 and 29000 are intentionally exposed and reachable.";
    }
    return "Review the affected endpoint and node logs, then run the check again.";
  }

  function renderAdvancedDetails() {
    const response = state.latestResponse;
    if (!response) {
      elements.endpointTableBody.innerHTML = '<tr><td colspan="4">Run a check to populate technical details.</td></tr>';
      elements.targetResolvedHost.textContent = "-";
      elements.targetRpcUrl.textContent = "-";
      elements.targetExecutionUrl.textContent = "-";
      elements.targetConsensusUrl.textContent = "-";
      elements.rawJsonOutput.textContent = "{}";
      renderCharts();
      return;
    }

    elements.endpointTableBody.innerHTML = buildEndpointRows(response).map(renderEndpointRow).join("");
    elements.targetResolvedHost.textContent = response.targetDetails.resolved_host || "-";
    elements.targetRpcUrl.textContent = response.targetDetails.rpc_url || "-";
    elements.targetExecutionUrl.textContent = response.targetDetails.execution_metrics_url || "-";
    elements.targetConsensusUrl.textContent = response.targetDetails.consensus_metrics_url || "-";
    elements.rawJsonOutput.textContent = JSON.stringify(response, null, 2);
    renderCharts();
  }

  function buildEndpointRows(response) {
    return [
      {
        name: "RPC",
        status: response.rpc.reachable ? "Reachable" : "Unreachable",
        latency: formatLatency(response.rpc.latencyMs),
        details: response.rpc.reachable
          ? "Block " + fallbackText(response.rpc.blockNumber, "n/a") + ", chain " + fallbackText(response.rpc.chainId, "n/a")
          : fallbackText(response.rpc.error, "Port 8545 did not respond."),
        state: response.rpc.reachable ? "healthy" : "critical",
      },
      {
        name: "Execution metrics",
        status: response.metrics.execution.reachable ? "Reachable" : "Unreachable",
        latency: formatLatency(response.metrics.execution.latencyMs),
        details: formatMetricDetails(response.metrics.execution, "Port 9001 did not respond."),
        state: response.metrics.execution.reachable ? "healthy" : "warning",
      },
      {
        name: "Consensus metrics",
        status: response.metrics.consensus.reachable ? "Reachable" : "Unreachable",
        latency: formatLatency(response.metrics.consensus.latencyMs),
        details: formatMetricDetails(response.metrics.consensus, "Port 29000 did not respond."),
        state: response.metrics.consensus.reachable ? "healthy" : "warning",
      },
    ].concat((response.portDetails || []).map(function (port) {
      return {
        name: "Port " + port.port,
        status: humanizePortStatus(port.status),
        latency: formatLatency(port.latencyMs),
        details: port.service || "Public TCP port probe",
        state: port.status === "open" ? "healthy" : "warning",
      };
    }));
  }

  function renderEndpointRow(row) {
    return [
      "<tr>",
      "<td>" + escapeHtml(row.name) + "</td>",
      '<td><span class="status-badge ' + statusClass(row.state) + '">' + escapeHtml(row.status) + "</span></td>",
      "<td>" + escapeHtml(row.latency) + "</td>",
      "<td>" + escapeHtml(row.details) + "</td>",
      "</tr>",
    ].join("");
  }

  function formatMetricDetails(metric, fallback) {
    if (!metric.reachable) {
      return fallbackText(metric.error, fallback);
    }

    const details = [
      "Prometheus text: " + (metric.prometheusText ? "yes" : "unexpected format"),
    ];
    if (metric.sampleCount !== null) {
      details.push(formatInteger(metric.sampleCount) + " samples checked");
    }
    if (metric.truncated) {
      details.push("large response sampled");
    }
    return details.join(", ");
  }

  function renderCharts() {
    const history = getTargetHistory();
    if (history.length < 2) {
      elements.historySection.classList.add("hidden");
      elements.rpcLatencyChart.innerHTML = "";
      elements.blockHeightChart.innerHTML = "";
      return;
    }

    elements.historySection.classList.remove("hidden");
    elements.rpcLatencyChart.innerHTML = renderLineChart(
      history.map(function (item) { return item.rpcLatencyMs; }).filter(isFiniteNumber),
      "#ff8f3f",
      "Need at least two latency samples."
    );
    elements.blockHeightChart.innerHTML = renderLineChart(
      history.map(function (item) { return item.blockNumber; }).filter(isFiniteNumber),
      "#22c55e",
      "Need at least two block samples."
    );
  }

  function renderLineChart(values, color, emptyMessage) {
    if (values.length < 2) {
      return '<div class="chart-placeholder">' + escapeHtml(emptyMessage) + "</div>";
    }

    const width = 640;
    const height = 220;
    const padding = { top: 22, right: 20, bottom: 26, left: 24 };
    const coordinates = createLineCoordinates(values, width, height, padding);
    const linePath = coordinates.map(function (point, index) {
      return (index === 0 ? "M " : "L ") + point.x.toFixed(2) + " " + point.y.toFixed(2);
    }).join(" ");
    const baseY = height - padding.bottom;
    const areaPath = linePath + " L " + coordinates[coordinates.length - 1].x.toFixed(2) + " " + baseY + " L " + coordinates[0].x.toFixed(2) + " " + baseY + " Z";

    return [
      '<svg class="chart-svg" viewBox="0 0 ' + width + " " + height + '" role="img">',
      '<path d="' + areaPath + '" fill="' + withOpacity(color, 0.12) + '"></path>',
      '<path d="' + linePath + '" fill="none" stroke="' + color + '" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"></path>',
      "</svg>",
    ].join("");
  }

  function renderSavedNodes() {
    if (!state.savedNodes.length) {
      elements.savedNodesRow.classList.add("hidden");
      elements.savedNodesList.innerHTML = "";
      return;
    }

    elements.savedNodesRow.classList.remove("hidden");
    elements.savedNodesList.innerHTML = state.savedNodes.map(function (item) {
      return [
        '<span class="saved-node">',
        '<button class="chip-button" type="button" data-saved-action="load" data-target="' + escapeHtml(item.target) + '">' + escapeHtml(item.target) + "</button>",
        '<button class="chip-button" type="button" aria-label="Remove ' + escapeHtml(item.target) + '" data-saved-action="remove" data-target="' + escapeHtml(item.target) + '">Remove</button>',
        "</span>",
      ].join("");
    }).join("");
  }

  function saveCurrentNode() {
    const target = state.latestResponse ? state.latestResponse.target : getTrimmedValue(elements.target);
    const key = buildTargetKey(target);
    if (!key) {
      showFormStatus("Run a check before saving a node.", "error");
      return;
    }

    state.savedNodes = state.savedNodes.filter(function (item) {
      return buildTargetKey(item.target) !== key;
    });
    state.savedNodes.unshift({
      target: target,
      savedAt: Date.now(),
    });
    state.savedNodes = state.savedNodes.slice(0, SAVED_NODES_LIMIT);
    writeStorage(STORAGE_KEYS.savedNodes, state.savedNodes);
    renderSavedNodes();
    renderDebugInfo();
    showFormStatus("Node saved.", "success");
  }

  function handleSavedNodeAction(event) {
    const button = event.target.closest("[data-saved-action]");
    if (!button) {
      return;
    }

    const target = button.dataset.target || "";
    const action = button.dataset.savedAction;
    if (action === "load") {
      elements.target.value = target;
      elements.target.focus();
      return;
    }

    if (action === "remove") {
      const key = buildTargetKey(target);
      state.savedNodes = state.savedNodes.filter(function (item) {
        return buildTargetKey(item.target) !== key;
      });
      writeStorage(STORAGE_KEYS.savedNodes, state.savedNodes);
      renderSavedNodes();
      renderDebugInfo();
    }
  }

  function renderDebugInfo() {
    elements.debugHistoryDepth.textContent = state.history.length + " checks";
    elements.debugLastError.textContent = state.lastError || "None";
    elements.debugAutoRefresh.textContent = state.preferences.autoRefresh
      ? "Every " + state.preferences.refreshInterval + "s"
      : "Disabled";
    elements.debugSavedCount.textContent = String(state.savedNodes.length);
  }

  function pushHistoryEntry(entry) {
    if (!entry.targetKey) {
      return;
    }

    state.history.push(entry);
    state.history = state.history.slice(-HISTORY_LIMIT);
    writeStorage(STORAGE_KEYS.history, state.history);
  }

  function buildHistoryEntry(response) {
    return {
      targetKey: buildTargetKey(response.target),
      generatedAtEpoch: getSnapshotEpoch(response),
      overall: normalizeStatus(response.overall),
      overallScore: STATUS_ORDER[normalizeStatus(response.overall)],
      rpcLatencyMs: response.rpc.latencyMs,
      blockNumber: response.rpc.blockNumber,
      executionReachable: response.metrics.execution.reachable,
      consensusReachable: response.metrics.consensus.reachable,
      openPorts: countOpenPorts(response.ports),
    };
  }

  function getTargetHistory() {
    const target = state.latestResponse ? state.latestResponse.target : getTrimmedValue(elements.target);
    const key = buildTargetKey(target);
    return state.history.filter(function (item) {
      return item.targetKey === key;
    });
  }

  function scheduleAutoRefresh() {
    clearAutoRefreshTimer();
    if (!state.preferences.autoRefresh || document.hidden || !getTrimmedValue(elements.target)) {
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
    elements.submitButton.classList.toggle("is-loading", isLoading);
    elements.saveNodeButton.disabled = isLoading;
  }

  async function copyResultSummary() {
    if (!state.latestResponse) {
      showFormStatus("Run a check before copying a summary.", "error");
      return;
    }

    const response = state.latestResponse;
    const diagnostics = getUsefulDiagnostics(response);
    const metrics = summarizeMetrics(response);
    const issue = diagnostics.length ? diagnostics[0].title : "None";
    const fix = diagnostics.length ? (diagnostics[0].suggestedFix || buildDefaultFix(diagnostics[0])) : "No action required.";
    const text = [
      "Arc Node Check",
      "Target: " + response.target,
      "Overall: " + STATUS_LABELS[normalizeStatus(response.overall)],
      "RPC: " + (response.rpc.reachable ? "Reachable (" + formatLatency(response.rpc.latencyMs) + ")" : "Unreachable"),
      "Block: " + fallbackText(response.rpc.blockNumber, "n/a"),
      "Metrics: " + metrics.value,
      "Issue: " + issue,
      "Suggested fix: " + fix,
    ].join("\n");

    await copyText(text, "Result summary copied.", "Could not copy result summary.");
  }

  async function copyRawJson() {
    const raw = elements.rawJsonOutput.textContent || "{}";
    await copyText(raw, "JSON copied.", "Could not copy JSON.");
  }

  async function copyText(text, successMessage, errorMessage) {
    try {
      await navigator.clipboard.writeText(text);
      showFormStatus(successMessage, "success");
    } catch (error) {
      showFormStatus(errorMessage, "error");
    }
  }

  function showError(message) {
    elements.errorMessage.textContent = message || "Something went wrong.";
    elements.errorPanel.classList.remove("hidden");
  }

  function hideError() {
    elements.errorPanel.classList.add("hidden");
  }

  function showFormStatus(message, kind) {
    elements.formStatus.textContent = message || "";
    elements.formStatus.className = "form-status";
    if (kind) {
      elements.formStatus.classList.add("is-" + kind);
    }
  }

  function buildHumanSummary(response) {
    const diagnostics = getUsefulDiagnostics(response);
    if (!diagnostics.length) {
      return "Node public endpoints look healthy.";
    }

    if (response.rpc.reachable && (!response.metrics.execution.reachable || !response.metrics.consensus.reachable)) {
      return "RPC is reachable, but one or more metrics endpoints are not public.";
    }

    return diagnostics[0].message || diagnostics[0].title || "One or more public checks need attention.";
  }

  function summarizeMetrics(response) {
    const reachable = [response.metrics.execution, response.metrics.consensus].filter(function (metric) {
      return metric.reachable;
    }).length;

    if (reachable === 2) {
      return {
        value: "2 / 2 reachable",
        detail: "Execution and consensus metrics responded.",
        status: "healthy",
      };
    }

    if (reachable === 1) {
      return {
        value: "1 / 2 reachable",
        detail: "One metrics endpoint is public; the other is not reachable.",
        status: "warning",
      };
    }

    return {
      value: "0 / 2 reachable",
      detail: "Metrics ports 9001 and 29000 did not respond publicly.",
      status: "warning",
    };
  }

  function summarizePorts(response) {
    const open = countOpenPorts(response.ports);
    const total = Math.max(Object.keys(response.ports || {}).length, 3);
    const detail = response.portDetails && response.portDetails.length
      ? response.portDetails.map(function (item) {
          return item.port + " " + humanizePortStatus(item.status);
        }).join(", ")
      : "No public port probe details returned.";

    return {
      value: open + " / " + total + " open",
      detail: detail,
      status: open === total ? "healthy" : open > 0 ? "warning" : "critical",
    };
  }

  function deriveBlockStatus(response) {
    if (response.rpc.blockNumber === null) {
      return response.rpc.reachable ? "warning" : "critical";
    }

    const observation = response.snapshot.block_observation || {};
    if (observation.regressed || observation.progressing === false) {
      return "warning";
    }

    return "healthy";
  }

  function describeBlock(response) {
    const observation = response.snapshot.block_observation || {};
    if (observation.previous_block_number === null || observation.previous_block_number === undefined) {
      return "First observed block for this target.";
    }
    if (observation.regressed) {
      return "Block height moved backwards; check sync state.";
    }
    if (observation.progressing === false) {
      return "Block height has not advanced within the stall threshold.";
    }
    return "Block height is progressing.";
  }

  function countOpenPorts(ports) {
    return Object.values(ports || {}).filter(function (status) {
      return status === "open";
    }).length;
  }

  function buildApiError(status, body) {
    if (body && body.error) {
      return body.retry_after_seconds
        ? body.error + " Retry after " + body.retry_after_seconds + " seconds."
        : body.error;
    }
    return "Checker request failed with HTTP " + status + ".";
  }

  function getSnapshotEpoch(response) {
    return response && response.snapshot ? Number(response.snapshot.generated_at_epoch) : Date.now() / 1000;
  }

  function normalizeStatus(status) {
    return Object.prototype.hasOwnProperty.call(STATUS_LABELS, status) ? status : "unknown";
  }

  function statusClass(status) {
    return "status-" + normalizeStatus(status);
  }

  function humanizePortStatus(status) {
    if (status === "connection_refused") {
      return "connection refused";
    }
    return status || "unknown";
  }

  function formatLatency(value) {
    return isFiniteNumber(value) ? value.toFixed(1) + " ms" : "n/a";
  }

  function formatInteger(value) {
    return new Intl.NumberFormat(undefined).format(Number(value));
  }

  function formatTimestamp(epochSeconds) {
    const date = new Date(Number(epochSeconds) * 1000);
    if (Number.isNaN(date.getTime())) {
      return "unknown";
    }
    return new Intl.DateTimeFormat("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).format(date);
  }

  function normalizeRefreshInterval(value) {
    const parsed = Number(value);
    return parsed === 10 || parsed === 30 || parsed === 60 ? parsed : DEFAULT_INTERVAL;
  }

  function numericOrNull(value) {
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }

  function isFiniteNumber(value) {
    return typeof value === "number" && Number.isFinite(value);
  }

  function fallbackText(value, fallback) {
    return value === null || value === undefined || value === "" ? fallback : String(value);
  }

  function getTrimmedValue(element) {
    return element && typeof element.value === "string" ? element.value.trim() : "";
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

  function createLineCoordinates(values, width, height, padding) {
    const min = Math.min.apply(null, values);
    const max = Math.max.apply(null, values);
    const range = max - min || 1;
    const chartWidth = width - padding.left - padding.right;
    const chartHeight = height - padding.top - padding.bottom;

    return values.map(function (value, index) {
      const x = padding.left + chartWidth * (index / (values.length - 1));
      const y = padding.top + chartHeight - ((value - min) / range) * chartHeight;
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
