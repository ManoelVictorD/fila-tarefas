import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildTestApp, enqueue, getJson, type TestApp } from "./helpers.js";

describe("API — saúde e autenticação", () => {
  let app: TestApp;

  beforeEach(() => {
    app = buildTestApp();
  });

  afterEach(async () => {
    await app.app.close();
    app.db.close();
  });

  it("GET /v1/health responde sem chave", async () => {
    const response = await app.app.inject({ method: "GET", url: "/v1/health" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ status: "ok" });
  });

  it("GET /v1/jobs sem chave → 401 genérico", async () => {
    const response = await app.app.inject({ method: "GET", url: "/v1/jobs" });
    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({
      error: expect.objectContaining({ code: "unauthorized" }),
    });
  });

  it("chave errada → 401, sem vazar qual parte está errada", async () => {
    const response = await app.app.inject({
      method: "GET",
      url: "/v1/jobs",
      headers: { "x-api-key": "chave-errada" },
    });
    expect(response.statusCode).toBe(401);
    expect(JSON.stringify(response.json())).not.toContain("test-key");
  });

  it("respostas carregam os headers de segurança (A7)", async () => {
    const response = await app.app.inject({ method: "GET", url: "/v1/health" });
    expect(response.headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(response.headers["x-frame-options"]).toBe("DENY");
    expect(response.headers["referrer-policy"]).toBe("no-referrer");
    expect(response.headers["cache-control"]).toBe("no-store");
  });

  it("painel é servido em /panel/ com CSP restritiva", async () => {
    const response = await app.app.inject({ method: "GET", url: "/panel/" });
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("text/html");
    expect(response.headers["content-security-policy"]).toContain("script-src 'self'");
  });

  it("OpenAPI está disponível em /openapi.json", async () => {
    const response = await app.app.inject({ method: "GET", url: "/openapi.json" });
    expect(response.statusCode).toBe(200);
    const spec = response.json() as { openapi: string; paths: Record<string, unknown> };
    expect(spec.openapi).toMatch(/^3\./);
    expect(spec.paths["/v1/jobs"]).toBeDefined();
    expect(spec.paths["/v1/dlq"]).toBeDefined();
    expect(spec.paths["/v1/stats"]).toBeDefined();
  });
});

describe("API — enfileirar", () => {
  let app: TestApp;

  beforeEach(() => {
    app = buildTestApp();
  });

  afterEach(async () => {
    await app.app.close();
    app.db.close();
  });

  it("enfileira echo com 201 e estado pending", async () => {
    const response = await enqueue(app, {
      type: "echo",
      payload: { mensagem: "olá" },
      priority: 7,
    });
    expect(response.statusCode).toBe(201);
    const body = response.json() as { job: Record<string, unknown>; replayed: boolean };
    expect(body.replayed).toBe(false);
    expect(body.job.status).toBe("pending");
    expect(body.job.priority).toBe(7);
    expect(body.job.type).toBe("echo");
  });

  it("idempotência: mesma chave devolve a mesma tarefa, sem duplicar", async () => {
    const first = await enqueue(app, {
      type: "echo",
      payload: { a: 1 },
      idempotency_key: "pedido-123",
    });
    const second = await enqueue(app, {
      type: "echo",
      payload: { a: 2 },
      idempotency_key: "pedido-123",
    });
    expect(first.statusCode).toBe(201);
    expect(second.statusCode).toBe(200);
    const firstBody = first.json() as { job: { id: string } };
    const secondBody = second.json() as { job: { id: string }; replayed: boolean };
    expect(secondBody.job.id).toBe(firstBody.job.id);
    expect(secondBody.replayed).toBe(true);
    const { body } = await getJson(app, "/v1/jobs?limit=100");
    expect((body as { total: number }).total).toBe(1);
  });

  it("tipo desconhecido é rejeitado na borda (400)", async () => {
    const response = await enqueue(app, { type: "executar-codigo", payload: {} });
    expect(response.statusCode).toBe(400);
    const { body } = await getJson(app, "/v1/jobs?limit=100");
    expect((body as { total: number }).total).toBe(0);
  });

  it("validação: prioridade fora de 0–10 → 400", async () => {
    const response = await enqueue(app, { type: "echo", payload: {}, priority: 99 });
    expect(response.statusCode).toBe(400);
  });

  it("validação: max_attempts 0 → 400", async () => {
    const response = await enqueue(app, { type: "echo", payload: {}, max_attempts: 0 });
    expect(response.statusCode).toBe(400);
  });

  it("validação: delay negativo → 400", async () => {
    const response = await enqueue(app, { type: "echo", payload: {}, delay_seconds: -5 });
    expect(response.statusCode).toBe(400);
  });

  it("validação: type com maiúscula/espaço → 400", async () => {
    const response = await enqueue(app, { type: "Echo Malicioso", payload: {} });
    expect(response.statusCode).toBe(400);
  });

  it("validação: campo desconhecido → 400 (strict)", async () => {
    const response = await enqueue(app, {
      type: "echo",
      payload: {},
      executar_agora: true,
    });
    expect(response.statusCode).toBe(400);
  });

  it("agendamento: delay_seconds empurra run_at para o futuro", async () => {
    const before = Date.now();
    const response = await enqueue(app, {
      type: "echo",
      payload: {},
      delay_seconds: 3600,
    });
    expect(response.statusCode).toBe(201);
    const body = response.json() as { job: { run_at: string } };
    const runAt = new Date(body.job.run_at).getTime();
    expect(runAt - before).toBeGreaterThanOrEqual(3_599_000);
    expect(runAt - before).toBeLessThanOrEqual(3_601_000);
  });
});

describe("API — listar, detalhar, cancelar, reprocessar, DLQ, stats", () => {
  let app: TestApp;

  beforeEach(() => {
    app = buildTestApp();
  });

  afterEach(async () => {
    await app.app.close();
    app.db.close();
  });

  it("lista com filtro por status e paginação", async () => {
    await enqueue(app, { type: "echo", payload: {} });
    await enqueue(app, { type: "sleep", payload: { ms: 10 } });
    const { status, body } = await getJson(app, "/v1/jobs?limit=1&offset=0");
    expect(status).toBe(200);
    const typed = body as { jobs: unknown[]; total: number; limit: number };
    expect(typed.jobs).toHaveLength(1);
    expect(typed.total).toBe(2);
    expect(typed.limit).toBe(1);
    const filtered = await getJson(app, "/v1/jobs?status=completed");
    expect((filtered.body as { total: number }).total).toBe(0);
  });

  it("detalhe de tarefa inexistente → 404 sem vazar detalhe", async () => {
    const { status, body } = await getJson(app, "/v1/jobs/00000000-0000-0000-0000-000000000000");
    expect(status).toBe(404);
    expect(JSON.stringify(body)).not.toContain("better-sqlite3");
    expect(JSON.stringify(body)).not.toContain("SELECT");
  });

  it("cancelar tarefa pendente → cancelled; cancelar de novo → 409", async () => {
    const created = await enqueue(app, { type: "echo", payload: {} });
    const id = (created.json() as { job: { id: string } }).job.id;
    const cancel = await app.app.inject({
      method: "POST",
      url: `/v1/jobs/${id}/cancel`,
      headers: app.authHeaders,
    });
    expect(cancel.statusCode).toBe(200);
    expect((cancel.json() as { job: { status: string } }).job.status).toBe("cancelled");
    const again = await app.app.inject({
      method: "POST",
      url: `/v1/jobs/${id}/cancel`,
      headers: app.authHeaders,
    });
    expect(again.statusCode).toBe(409);
  });

  it("reprocessar tarefa concluída → 409", async () => {
    const created = await enqueue(app, { type: "echo", payload: {} });
    const id = (created.json() as { job: { id: string } }).job.id;
    await app.worker.processDueJobs();
    const retry = await app.app.inject({
      method: "POST",
      url: `/v1/jobs/${id}/retry`,
      headers: app.authHeaders,
    });
    expect(retry.statusCode).toBe(409);
  });

  it("stats reflete os estados da fila", async () => {
    await enqueue(app, { type: "echo", payload: {} });
    const { body } = await getJson(app, "/v1/stats");
    const stats = body as {
      total: number;
      by_status: Record<string, number>;
      success_rate: number | null;
    };
    expect(stats.total).toBe(1);
    expect(stats.by_status.pending).toBe(1);
    expect(stats.success_rate).toBeNull();
  });

  it("eventos de auditoria registram created", async () => {
    const created = await enqueue(app, { type: "echo", payload: {} });
    const id = (created.json() as { job: { id: string } }).job.id;
    const { body } = await getJson(app, `/v1/events?job_id=${id}`);
    const events = (body as { events: { event: string }[] }).events;
    expect(events.some((event) => event.event === "created")).toBe(true);
  });

  it("DLQ vazia no início", async () => {
    const { body } = await getJson(app, "/v1/dlq");
    expect((body as { total: number }).total).toBe(0);
  });
});

describe("API — rate limit", () => {
  it("rajada acima do limite → 429 com Retry-After", async () => {
    const app = buildTestApp({ rateLimitMax: 3, disableRateLimit: false });
    try {
      for (let i = 0; i < 3; i++) {
        const response = await app.app.inject({
          method: "GET",
          url: "/v1/jobs",
          headers: app.authHeaders,
        });
        expect(response.statusCode).toBe(200);
      }
      const limited = await app.app.inject({
        method: "GET",
        url: "/v1/jobs",
        headers: app.authHeaders,
      });
      expect(limited.statusCode).toBe(429);
      expect(limited.headers["retry-after"]).toBeDefined();
      expect((limited.json() as { error: { code: string } }).error.code).toBe("rate_limited");
    } finally {
      await app.app.close();
      app.db.close();
    }
  });
});
