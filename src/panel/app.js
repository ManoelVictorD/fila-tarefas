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

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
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
  flow.replaceChildren();
  if (recent.length === 0) {
    flow.append(el("span", "flow-empty", "Nenhuma tarefa ainda — enfileire a primeira acima."));
    return;
  }
  for (const job of recent) {
    const chip = el("span", `flow-chip st-${job.status}`);
    chip.title = job.id;
    chip.append(el("span", "dot"), document.createTextNode(`${job.type} · ${STATUS_LABEL[job.status] || job.status} · #${job.id.slice(0, 8)}`));
    flow.append(chip);
  }
}

function renderJobs(jobs) {
  const body = $("#jobs-body");
  const filtered = state.filter === "all" ? jobs : jobs.filter((job) => job.status === state.filter);
  body.replaceChildren();
  if (filtered.length === 0) {
    const row = el("tr"); const cell = el("td", "empty", "Nenhuma tarefa neste estado.");
    cell.colSpan = 9; row.append(cell); body.append(row); return;
  }
  for (const job of filtered) {
    const row = el("tr"); row.dataset.id = job.id;
    const badgeCell = el("td"); badgeCell.append(el("span", `badge ${job.status}`, STATUS_LABEL[job.status] || job.status));
    const errorCell = el("td", "error-cell", job.last_error ? job.last_error.slice(0, 60) : "");
    errorCell.title = job.last_error || "";
    const actionCell = el("td");
    if (job.status === "dead" || job.status === "failed") {
      const btn = el("button", "filter retry-btn", "reprocessar");
      btn.type = "button"; btn.dataset.id = job.id;
      btn.addEventListener("click", async (event) => { event.stopPropagation(); await retryJob(job.id); });
      actionCell.append(btn);
    }
    row.append(el("td", "mono", `#${job.id.slice(0, 8)}`), el("td", "", job.type), badgeCell,
      el("td", "", String(job.priority)), el("td", "", `${job.attempts}/${job.max_attempts}`),
      el("td", "", formatTime(job.created_at)), el("td", "", formatMs(job.duration_ms)), errorCell, actionCell);
    row.addEventListener("click", (event) => { if (!event.target.closest(".retry-btn")) openDrawer(job.id); });
    body.append(row);
  }
}

async function refresh() {
  if (!state.apiKey) return;
  // Estado carregando (A95): visível enquanto a esteira busca os dados.
  setLive(false, "carregando tarefas da esteira…");
  document.querySelector("main").setAttribute("aria-busy", "true");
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
  } finally {
    document.querySelector("main").removeAttribute("aria-busy");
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
    const drawerBody = $("#drawer-body");
    drawerBody.replaceChildren();
    const kv = el("dl", "kv");
    const addKv = (term, valueNode) => { kv.append(el("dt", "", term)); const dd = el("dd"); dd.append(valueNode); kv.append(dd); };
    addKv("estado", el("span", `badge ${job.status}`, STATUS_LABEL[job.status] || job.status));
    addKv("prioridade", document.createTextNode(String(job.priority)));
    addKv("tentativas", document.createTextNode(`${job.attempts} / ${job.max_attempts}`));
    addKv("criada", document.createTextNode(job.created_at));
    addKv("próxima tentativa", document.createTextNode(job.next_retry_at || "—"));
    addKv("duração", document.createTextNode(formatMs(job.duration_ms)));
    addKv("último erro", document.createTextNode(job.last_error || "—"));
    addKv("chave de idempotência", document.createTextNode(job.idempotency_key || "—"));
    const timeline = el("ul", "timeline");
    if (events.length === 0) timeline.append(el("li", "", "Nenhum evento registrado."));
    for (const event of events) {
      const li = el("li");
      li.append(el("span", "event-name", event.event), el("span", "event-time", event.created_at), el("span", "event-detail", event.detail || ""));
      timeline.append(li);
    }
    drawerBody.append(el("h3", "", "Estado"), kv, el("h3", "", "Payload"),
      el("pre", "", JSON.stringify(job.payload, null, 2)), el("h3", "", "Resultado"),
      el("pre", "", job.result === null ? "(sem resultado)" : JSON.stringify(job.result, null, 2)),
      el("h3", "", "Eventos (auditoria)"), timeline);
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
