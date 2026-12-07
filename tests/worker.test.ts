import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { computeBackoffMs } from "../src/services/worker.js";
import { buildTestApp, enqueue, getJson, sleep, type TestApp } from "./helpers.js";

describe("Worker — execução", () => {
  let app: TestApp;

  beforeEach(() => {
    app = buildTestApp();
  });

  afterEach(async () => {
    await app.app.close();
    app.db.close();
  });

  it("echo é concluída com o resultado", async () => {
    const created = await enqueue(app, { type: "echo", payload: { oi: "mundo" } });
    const id = (created.json() as { job: { id: string } }).job.id;
    const processed = await app.worker.processDueJobs();
    expect(processed).toBe(1);
    const { body } = await getJson(app, `/v1/jobs/${id}`);
    const job = (body as { job: Record<string, unknown> }).job;
    expect(job.status).toBe("completed");
    expect(job.result).toEqual({ echo: { oi: "mundo" } });
    expect(job.duration_ms).not.toBeNull();
    const events = (body as { events: { event: string }[] }).events;
    expect(events.map((e) => e.event)).toContain("succeeded");
  });

  it("sleep respeita o tempo e conclui", async () => {
    const created = await enqueue(app, { type: "sleep", payload: { ms: 50 } });
    const id = (created.json() as { job: { id: string } }).job.id;
    await app.worker.processDueJobs();
    const { body } = await getJson(app, `/v1/jobs/${id}`);
    const job = (body as { job: Record<string, unknown> }).job;
    expect(job.status).toBe("completed");
    expect((job.result as { slept_ms: number }).slept_ms).toBeGreaterThanOrEqual(40);
  });

  it("tarefa com delay futuro não é reivindicada antes da hora", async () => {
    await enqueue(app, { type: "echo", payload: {}, delay_seconds: 3600 });
    const processed = await app.worker.processDueJobs();
    expect(processed).toBe(0);
    const { body } = await getJson(app, "/v1/jobs?status=pending");
    expect((body as { total: number }).total).toBe(1);
  });

  it("prioridade maior é executada primeiro", async () => {
    const low = await enqueue(app, { type: "echo", payload: { qual: "baixa" }, priority: 1 });
    const high = await enqueue(app, { type: "echo", payload: { qual: "alta" }, priority: 9 });
    const lowId = (low.json() as { job: { id: string } }).job.id;
    const highId = (high.json() as { job: { id: string } }).job.id;
    // Reivindica uma por vez: a de prioridade 9 sai primeiro.
    const first = app.db.claimNext(Date.now());
    expect(first?.id).toBe(highId);
    const second = app.db.claimNext(Date.now());
    expect(second?.id).toBe(lowId);
  });

  it("timeout: sleep maior que timeout_ms falha a tentativa", async () => {
    const created = await enqueue(app, {
      type: "sleep",
      payload: { ms: 60_000 },
      timeout_ms: 1000,
      max_attempts: 1,
    });
    const id = (created.json() as { job: { id: string } }).job.id;
    await app.worker.processDueJobs();
    const { body } = await getJson(app, `/v1/jobs/${id}`);
    const job = (body as { job: Record<string, unknown> }).job;
    expect(job.status).toBe("dead");
    expect(String(job.last_error)).toContain("tempo esgotado");
  });
});

describe("Worker — retentativa e DLQ", () => {
  let app: TestApp;

  beforeEach(() => {
    // Backoff de 2 s: a janela "antes da retentativa" fica determinística
    // (bem maior que o overhead das chamadas HTTP do teste).
    app = buildTestApp({ backoffBaseMs: 2000, backoffMaxMs: 2000 });
  });

  afterEach(async () => {
    await app.app.close();
    app.db.close();
  });

  it("fail-always: falha, agenda retentativa, e após max_attempts vai para a DLQ", async () => {
    const created = await enqueue(app, { type: "fail-always", payload: {}, max_attempts: 3 });
    const id = (created.json() as { job: { id: string } }).job.id;

    // Tentativa 1 → failed, com próxima tentativa no futuro.
    await app.worker.processDueJobs();
    let detail = await getJson(app, `/v1/jobs/${id}`);
    let job = (detail.body as { job: Record<string, unknown> }).job;
    expect(job.status).toBe("failed");
    expect(job.attempts).toBe(1);
    expect(job.next_retry_at).not.toBeNull();

    // Antes do backoff, nada é reivindicado.
    expect(await app.worker.processDueJobs()).toBe(0);

    // Tentativa 2.
    await sleep(2600);
    await app.worker.processDueJobs();
    detail = await getJson(app, `/v1/jobs/${id}`);
    job = (detail.body as { job: Record<string, unknown> }).job;
    expect(job.status).toBe("failed");
    expect(job.attempts).toBe(2);

    // Tentativa 3 → DLQ.
    await sleep(2600);
    await app.worker.processDueJobs();
    detail = await getJson(app, `/v1/jobs/${id}`);
    job = (detail.body as { job: Record<string, unknown> }).job;
    expect(job.status).toBe("dead");
    expect(job.attempts).toBe(3);

    const dlq = await getJson(app, "/v1/dlq");
    expect((dlq.body as { total: number }).total).toBe(1);
    const events = (detail.body as { events: { event: string }[] }).events;
    expect(events.map((e) => e.event)).toContain("dead");
  });

  it("reprocessamento manual: DLQ → pending com tentativas zeradas", async () => {
    const created = await enqueue(app, { type: "fail-always", payload: {}, max_attempts: 1 });
    const id = (created.json() as { job: { id: string } }).job.id;
    await app.worker.processDueJobs();
    let detail = await getJson(app, `/v1/jobs/${id}`);
    expect((detail.body as { job: { status: string } }).job.status).toBe("dead");

    const retry = await app.app.inject({
      method: "POST",
      url: `/v1/jobs/${id}/retry`,
      headers: app.authHeaders,
    });
    expect(retry.statusCode).toBe(200);
    const retried = (retry.json() as { job: Record<string, unknown> }).job;
    expect(retried.status).toBe("pending");
    expect(retried.attempts).toBe(0);

    detail = await getJson(app, `/v1/jobs/${id}`);
    const events = (detail.body as { events: { event: string }[] }).events;
    expect(events.map((e) => e.event)).toContain("requeued");
  });
});

describe("Backoff", () => {
  it("dobra a cada tentativa e respeita o teto", () => {
    const base = 5000;
    const max = 60_000;
    const first = computeBackoffMs(1, base, max);
    const second = computeBackoffMs(2, base, max);
    const tenth = computeBackoffMs(10, base, max);
    expect(first).toBeGreaterThanOrEqual(4000);
    expect(first).toBeLessThanOrEqual(6000);
    expect(second).toBeGreaterThanOrEqual(8000);
    expect(second).toBeLessThanOrEqual(12_000);
    expect(tenth).toBeLessThanOrEqual(max * 1.2);
    expect(tenth).toBeGreaterThanOrEqual(max * 0.8);
  });
});
