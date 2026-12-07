/* fila-tarefas — painel da esteira (vanilla JS, sem dependências externas).
   A chave de API fica só em sessionStorage (nunca em localStorage) e nunca
   é enviada para outro lugar além desta origem. */

"use strict";

const $ = (selector) => document.querySelector(selector);

const state = {
  apiKey: sessionStorage.getItem("fila-api-key") || "",
  filter: "all",
  selectedJobId: null,
  jobs: [],
  timer: null,
};

const STATUS_LABEL = {
  pending: "pendente",
  running: "rodando",
  completed: "concluída",
  failed: "falhou",
  dead: "DLQ",
  cancelled: "cancelada",
};

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function headers() {
  return { "content-type": "application/json", "x-api-key": state.apiKey };
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { ...headers(), ...(options.headers || {}) },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = (data && data.error && data.error.message) || `HTTP ${response.status}`;
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }
  return data;
}

function setLive(connected, text) {
  const indicator = $("#live-indicator");
  indicator.classList.toggle("on", connected);
  $("#live-text").textContent = text;
}

function formatMs(ms) {
  if (ms === null || ms === undefined) return "—";
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  return `${(ms / 60_000).toFixed(1)} min`;
}

function formatTime(iso) {
  if (!iso) return "—";
  return new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function renderStats(stats) {
  const by = stats.by_status || {};
  $("#count-pending").textContent = by.pending || 0;
  $("#count-running").textContent = by.running || 0;
  $("#count-completed").textContent = by.completed || 0;
  $("#count-failed").textContent = by.failed || 0;
  $("#count-dead").textContent = by.dead || 0;
  $("#stat-total").textContent = stats.total ?? 0;
  $("#stat-success").textContent =
    stats.success_rate === null ? "—" : `${(stats.success_rate * 100).toFixed(1)}%`;
  $("#stat-avg").textContent = formatMs(stats.avg_duration_ms);
  $("#stat-hour").textContent = stats.completed_last_hour ?? 0;
  $("#stat-failed-hour").textContent = stats.failed_last_hour ?? 0;
  $("#stat-oldest").textContent = formatMs(stats.oldest_pending_age_ms);
}

function renderFlow(jobs) {
  const flow = $("#flow");
  const recent = jobs.slice(0, 8);
  if (recent.length === 0) {
    flow.innerHTML = '<span class="flow-empty">Nenhuma tarefa ainda — enfileire a primeira acima.</span>';
    return;
  }
  flow.innerHTML = recent
    .map(
      (job) =>
        `<span class="flow-chip st-${escapeHtml(job.status)}" title="${escapeHtml(job.id)}"><span class="dot"></span>${escapeHtml(job.type)} · ${escapeHtml(STATUS_LABEL[job.status] || job.status)} · #${escapeHtml(job.id.slice(0, 8))}</span>`,
    )
    .join("");
}

function renderJobs(jobs) {
  const body = $("#jobs-body");
  const filtered =
    state.filter === "all" ? jobs : jobs.filter((job) => job.status === state.filter);
  if (filtered.length === 0) {
    body.innerHTML = '<tr><td colspan="9" class="empty">Nenhuma tarefa neste estado.</td></tr>';
    return;
  }
  body.innerHTML = filtered
    .map(
      (job) => `<tr data-id="${escapeHtml(job.id)}">
        <td class="mono">#${escapeHtml(job.id.slice(0, 8))}</td>
        <td>${escapeHtml(job.type)}</td>
        <td><span class="badge ${escapeHtml(job.status)}">${escapeHtml(STATUS_LABEL[job.status] || job.status)}</span></td>
        <td>${escapeHtml(job.priority)}</td>
        <td>${escapeHtml(job.attempts)}/${escapeHtml(job.max_attempts)}</td>
        <td>${escapeHtml(formatTime(job.created_at))}</td>
        <td>${escapeHtml(formatMs(job.duration_ms))}</td>
        <td class="error-cell" title="${escapeHtml(job.last_error || "")}">${escapeHtml(job.last_error ? job.last_error.slice(0, 60) : "")}</td>
        <td>${job.status === "dead" || job.status === "failed" ? '<button type="button" class="filter retry-btn" data-id="' + escapeHtml(job.id) + '">reprocessar</button>' : ""}</td>
      </tr>`,
    )
    .join("");
  body.querySelectorAll("tr[data-id]").forEach((row) => {
    row.addEventListener("click", (event) => {
      if (event.target.closest(".retry-btn")) return;
      openDrawer(row.getAttribute("data-id"));
    });
  });
  body.querySelectorAll(".retry-btn").forEach((button) => {
    button.addEventListener("click", async (event) => {
      event.stopPropagation();
      await retryJob(button.getAttribute("data-id"));
    });
  });
}

async function refresh() {
  if (!state.apiKey) return;
  try {
    const [stats, list] = await Promise.all([
      api("/v1/stats"),
      api("/v1/jobs?limit=50&offset=0"),
    ]);
    state.jobs = list.jobs || [];
    renderStats(stats);
    renderFlow(state.jobs);
    renderJobs(state.jobs);
    setLive(true, "ao vivo · atualizando a cada 2s");
  } catch (error) {
    setLive(false, error.status === 401 ? "chave inválida — confira a chave" : `erro: ${error.message}`);
  }
}

function startPolling() {
  stopPolling();
  if ($("#auto-refresh").checked) {
    state.timer = window.setInterval(refresh, 2000);
  }
}

function stopPolling() {
  if (state.timer !== null) {
    window.clearInterval(state.timer);
    state.timer = null;
  }
}

async function openDrawer(jobId) {
  state.selectedJobId = jobId;
  try {
    const data = await api(`/v1/jobs/${encodeURIComponent(jobId)}`);
    const job = data.job;
    const events = data.events || [];
    $("#drawer-title").textContent = `#${job.id.slice(0, 8)} · ${job.type}`;
    const canRetry = ["dead", "failed", "cancelled"].includes(job.status);
    const canCancel = ["pending", "failed"].includes(job.status);
    $("#drawer-retry").disabled = !canRetry;
    $("#drawer-cancel").disabled = !canCancel;
    $("#drawer-body").innerHTML = `
      <h3>Estado</h3>
      <dl class="kv">
        <dt>estado</dt><dd><span class="badge ${escapeHtml(job.status)}">${escapeHtml(STATUS_LABEL[job.status] || job.status)}</span></dd>
        <dt>prioridade</dt><dd>${escapeHtml(job.priority)}</dd>
        <dt>tentativas</dt><dd>${escapeHtml(job.attempts)} / ${escapeHtml(job.max_attempts)}</dd>
        <dt>criada</dt><dd>${escapeHtml(job.created_at)}</dd>
        <dt>próxima tentativa</dt><dd>${escapeHtml(job.next_retry_at || "—")}</dd>
        <dt>duração</dt><dd>${escapeHtml(formatMs(job.duration_ms))}</dd>
        <dt>último erro</dt><dd>${escapeHtml(job.last_error || "—")}</dd>
        <dt>chave de idempotência</dt><dd>${escapeHtml(job.idempotency_key || "—")}</dd>
      </dl>
      <h3>Payload</h3>
      <pre>${escapeHtml(JSON.stringify(job.payload, null, 2))}</pre>
      <h3>Resultado</h3>
      <pre>${escapeHtml(job.result === null ? "(sem resultado)" : JSON.stringify(job.result, null, 2))}</pre>
      <h3>Eventos (auditoria)</h3>
      <ul class="timeline">
        ${events.length === 0 ? "<li>Nenhum evento registrado.</li>" : events.map((event) => `<li><span class="event-name">${escapeHtml(event.event)}</span><span class="event-time">${escapeHtml(event.created_at)}</span><span class="event-detail">${escapeHtml(event.detail || "")}</span></li>`).join("")}
      </ul>`;
    $("#drawer").hidden = false;
  } catch (error) {
    window.alert(`Não foi possível abrir a tarefa: ${error.message}`);
  }
}

function closeDrawer() {
  $("#drawer").hidden = true;
  state.selectedJobId = null;
}

async function retryJob(jobId) {
  try {
    await api(`/v1/jobs/${encodeURIComponent(jobId)}/retry`, { method: "POST" });
    await refresh();
    if (state.selectedJobId === jobId) await openDrawer(jobId);
  } catch (error) {
    window.alert(`Não foi possível reprocessar: ${error.message}`);
  }
}

async function cancelJob(jobId) {
  try {
    await api(`/v1/jobs/${encodeURIComponent(jobId)}/cancel`, { method: "POST" });
    await refresh();
    if (state.selectedJobId === jobId) await openDrawer(jobId);
  } catch (error) {
    window.alert(`Não foi possível cancelar: ${error.message}`);
  }
}

function init() {
  if (state.apiKey) $("#api-key").value = state.apiKey;

  $("#key-save").addEventListener("click", () => {
    const key = $("#api-key").value.trim();
    if (!key) {
      setLive(false, "informe a chave de API");
      return;
    }
    state.apiKey = key;
    sessionStorage.setItem("fila-api-key", key);
    refresh();
  });
  $("#api-key").addEventListener("keydown", (event) => {
    if (event.key === "Enter") $("#key-save").click();
  });

  $("#filters").addEventListener("click", (event) => {
    const button = event.target.closest(".filter");
    if (!button) return;
    document.querySelectorAll("#filters .filter").forEach((el) => el.classList.remove("active"));
    button.classList.add("active");
    state.filter = button.getAttribute("data-filter");
    renderJobs(state.jobs);
  });

  $("#auto-refresh").addEventListener("change", () => {
    if ($("#auto-refresh").checked) {
      startPolling();
      refresh();
    } else {
      stopPolling();
    }
  });

  $("#job-priority").addEventListener("input", (event) => {
    $("#priority-out").textContent = event.target.value;
  });

  $("#job-type").addEventListener("change", (event) => {
    const presets = {
      echo: '{"mensagem": "Olá da esteira"}',
      sleep: '{"ms": 3000}',
      "http-call": '{"url": "https://example.com", "method": "GET"}',
      "fail-always": '{"motivo": "demonstra retentativa e DLQ"}',
    };
    $("#job-payload").value = presets[event.target.value] || "{}";
  });

  $("#idempotency-generate").addEventListener("click", () => {
    $("#job-idempotency").value = `demo-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  });

  $("#enqueue-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const message = $("#enqueue-message");
    message.className = "form-message";
    message.textContent = "Enfileirando…";
    let payload;
    try {
      payload = JSON.parse($("#job-payload").value || "{}");
    } catch {
      message.textContent = "Payload não é um JSON válido.";
      message.classList.add("error");
      return;
    }
    const body = {
      type: $("#job-type").value,
      payload,
      priority: Number($("#job-priority").value),
      delay_seconds: Number($("#job-delay").value),
      max_attempts: Number($("#job-attempts").value),
      timeout_ms: 30000,
    };
    const idempotency = $("#job-idempotency").value.trim();
    if (idempotency) body.idempotency_key = idempotency;
    try {
      const data = await api("/v1/jobs", { method: "POST", body: JSON.stringify(body) });
      message.textContent = data.replayed
        ? `Chave já usada — tarefa existente #${data.job.id.slice(0, 8)} (sem duplicar).`
        : `Na esteira! Tarefa #${data.job.id.slice(0, 8)} criada.`;
      message.classList.add("ok");
      await refresh();
    } catch (error) {
      message.textContent = `Falha ao enfileirar: ${error.message}`;
      message.classList.add("error");
    }
  });

  $("#drawer-close").addEventListener("click", closeDrawer);
  $("#drawer-retry").addEventListener("click", () => {
    if (state.selectedJobId) void retryJob(state.selectedJobId);
  });
  $("#drawer-cancel").addEventListener("click", () => {
    if (state.selectedJobId) void cancelJob(state.selectedJobId);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeDrawer();
  });

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stopPolling();
    else if ($("#auto-refresh").checked) startPolling();
  });

  if (state.apiKey) {
    refresh();
    startPolling();
  } else {
    setLive(false, "informe a chave de API para conectar");
  }
}

document.addEventListener("DOMContentLoaded", init);
