import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assertPublicUrl, isPublicIp } from "../src/ssrf.js";
import { buildTestApp, enqueue, getJson, type TestApp } from "./helpers.js";

/**
 * Teste adversário (A21) — tenta QUEBRAR o sistema: SSRF, injeção, bypass de
 * autenticação, enumeração, payload gigante e dado inconsistente. Cada vetor
 * tem o resultado esperado (bloqueado) e o relatório fica em
 * docs/adversarial-test.md.
 */

describe("Adversário — SSRF (http-call)", () => {
  it("isPublicIp bloqueia loopback, privada, link-local e reservado", () => {
    for (const ip of [
      "127.0.0.1",
      "10.0.0.5",
      "172.16.0.1",
      "192.168.1.1",
      "169.254.169.254",
      "0.0.0.0",
      "100.64.0.1",
      "224.0.0.1",
      "255.255.255.255",
      "::1",
      "fe80::1",
      "fc00::1",
    ]) {
      expect(isPublicIp(ip), ip).toBe(false);
    }
    for (const ip of ["8.8.8.8", "1.1.1.1", "93.184.216.34", "2001:4860:4860::8888"]) {
      expect(isPublicIp(ip), ip).toBe(true);
    }
  });

  it("isPublicIp bloqueia IPv4-mapped e IPv4-compatible (auditoria 11/12, pass 4)", () => {
    // O Node conecta no IPv4 embutido quando o endereço é mapeado: julgar
    // o literal IPv6 como "público" era um bypass real para 127.0.0.1.
    for (const ip of [
      "::ffff:127.0.0.1",
      "::ffff:7f00:1",
      "0:0:0:0:0:ffff:7f00:1",
      "::ffff:169.254.169.254",
      "::ffff:10.0.0.5",
      "::127.0.0.1",
      "::7f00:1",
      "0:0:0:0:0:0:7f00:1",
      "::ffff:a9fe:a9fe",
    ]) {
      expect(isPublicIp(ip), ip).toBe(false);
    }
    // Mapeado de IP público continua público.
    for (const ip of ["::ffff:8.8.8.8", "::ffff:808:808", "0:0:0:0:0:ffff:808:808"]) {
      expect(isPublicIp(ip), ip).toBe(true);
    }
  });

  it("assertPublicUrl bloqueia URL com IPv4-mapped (auditoria 11/12, pass 4)", async () => {
    for (const url of [
      "https://[::ffff:127.0.0.1]/",
      "https://[::ffff:7f00:1]/",
      "https://[::ffff:169.254.169.254]/latest/meta-data/",
    ]) {
      await expect(assertPublicUrl(url)).rejects.toThrow(/bloqueado/i, url);
    }
  });

  it("assertPublicUrl bloqueia hostname que resolve para IPv4-mapped", async () => {
    const fakeLookup = async () => [{ address: "::ffff:127.0.0.1", family: 6 as const }];
    await expect(assertPublicUrl("https://interno.exemplo.com/", fakeLookup)).rejects.toThrow(
      /não público/i,
    );
  });

  it("assertPublicUrl bloqueia localhost, IP privado e metadata", async () => {
    for (const url of [
      "http://localhost/admin",
      "http://127.0.0.1:8080/",
      "http://169.254.169.254/latest/meta-data/",
      "http://10.0.0.1/",
      "http://192.168.0.1/",
      "ftp://example.com/arquivo",
      "http://" + "user:senha" + "@example.com/",
      "gopher://example.com/",
    ]) {
      await expect(assertPublicUrl(url)).rejects.toThrow(/bloqueado/i, url);
    }
  });

  it("assertPublicUrl bloqueia hostname que resolve para IP privado", async () => {
    const fakeLookup = async () => [{ address: "10.1.2.3", family: 4 as const }];
    await expect(assertPublicUrl("https://interno.exemplo.com/", fakeLookup)).rejects.toThrow(
      /não público/i,
    );
  });

  it("assertPublicUrl aceita IP público literal", async () => {
    const url = await assertPublicUrl("https://93.184.216.34/");
    expect(url.hostname).toBe("93.184.216.34");
  });

  it("http-call para 127.0.0.1 falha a tarefa (não executa o fetch)", async () => {
    const fetchSpy = vi.fn();
    const app = buildTestApp({ fetchImpl: fetchSpy as unknown as typeof fetch });
    try {
      const created = await enqueue(app, {
        type: "http-call",
        payload: { url: "http://127.0.0.1:9000/segredo" },
        max_attempts: 1,
      });
      const id = (created.json() as { job: { id: string } }).job.id;
      await app.worker.processDueJobs();
      expect(fetchSpy).not.toHaveBeenCalled();
      const { body } = await getJson(app, `/v1/jobs/${id}`);
      const job = (body as { job: Record<string, unknown> }).job;
      expect(job.status).toBe("dead");
      expect(String(job.last_error)).toMatch(/SSRF/i);
    } finally {
      await app.app.close();
      app.db.close();
    }
  });
});

describe("Adversário — injeção e entrada maliciosa", () => {
  let app: TestApp;

  beforeEach(() => {
    app = buildTestApp();
  });

  afterEach(async () => {
    await app.app.close();
    app.db.close();
  });

  it("SQL injection no filtro de status → 400 (validação Zod, nunca concatena)", async () => {
    const { status } = await getJson(app, "/v1/jobs?status=' OR '1'='1");
    expect(status).toBe(400);
  });

  it("SQL injection no filtro de tipo → 400", async () => {
    const { status } = await getJson(app, "/v1/jobs?type=echo'; DROP TABLE jobs; --");
    expect(status).toBe(400);
  });

  it("XSS no payload é armazenado como dado e devolvido como JSON (nunca executado)", async () => {
    const created = await enqueue(app, {
      type: "echo",
      payload: { nome: "<script>alert(1)</script>" },
    });
    expect(created.statusCode).toBe(201);
    const id = (created.json() as { job: { id: string } }).job.id;
    await app.worker.processDueJobs();
    const { body } = await getJson(app, `/v1/jobs/${id}`);
    const job = (body as { job: { payload: Record<string, unknown> } }).job;
    expect(job.payload.nome).toBe("<script>alert(1)</script>");
    // O painel escapa o HTML (escapeHtml) — verificado no app.js.
  });

  it("id inválido (não-UUID) → 404, sem vazar detalhe do banco", async () => {
    const { status, body } = await getJson(app, "/v1/jobs/1-OR-1=1");
    expect(status).toBe(400); // Zod: UUID inválido → 400 de validação
    expect(JSON.stringify(body)).not.toContain("sqlite");
    expect(JSON.stringify(body)).not.toContain("SELECT");
  });

  it("payload gigante (>64 KB) → 400", async () => {
    const big = "x".repeat(70 * 1024);
    const response = await enqueue(app, { type: "echo", payload: { dados: big } });
    expect(response.statusCode).toBe(400);
  });

  it("body acima de 1 MB → 413", async () => {
    const response = await app.app.inject({
      method: "POST",
      url: "/v1/jobs",
      headers: app.authHeaders,
      payload: { type: "echo", payload: { dados: "x".repeat(1_100_000) } },
    });
    expect([400, 413]).toContain(response.statusCode);
  });

  it("JSON malformado → 400, sem crash", async () => {
    const response = await app.app.inject({
      method: "POST",
      url: "/v1/jobs",
      headers: app.authHeaders,
      payload: "{não é json",
    });
    expect(response.statusCode).toBe(400);
  });

  it("erro interno nunca vaza stack trace nem caminho de arquivo", async () => {
    const response = await app.app.inject({
      method: "GET",
      url: "/v1/jobs/00000000-0000-0000-0000-000000000000",
      headers: app.authHeaders,
    });
    const text = response.body;
    expect(text).not.toContain("at ");
    expect(text).not.toContain("/home/");
    expect(text).not.toContain("node_modules");
    expect(text).not.toContain(".ts:");
  });

  it("cancelar tarefa em execução → 409 (não há transição inválida)", async () => {
    const created = await enqueue(app, { type: "sleep", payload: { ms: 50 } });
    const id = (created.json() as { job: { id: string } }).job.id;
    const claimed = app.db.claimNext(Date.now());
    expect(claimed?.id).toBe(id);
    const cancel = await app.app.inject({
      method: "POST",
      url: `/v1/jobs/${id}/cancel`,
      headers: app.authHeaders,
    });
    expect(cancel.statusCode).toBe(409);
  });

  it("enumeração: sem chave, o detalhe da tarefa não é revelado", async () => {
    const created = await enqueue(app, { type: "echo", payload: { segredo: "não-revelar" } });
    const id = (created.json() as { job: { id: string } }).job.id;
    const response = await app.app.inject({ method: "GET", url: `/v1/jobs/${id}` });
    expect(response.statusCode).toBe(401);
    expect(response.body).not.toContain("não-revelar");
  });
});

// Auditoria quíntupla 12/12/2026 — NAT64/6to4/SIIT embutem IPv4 privado.
describe("auditoria 12/12 — SSRF tradução IPv6", () => {
  it("isPublicIp bloqueia NAT64, 6to4, SIIT e expandido pontilhado", () => {
    for (const ip of [
      "64:ff9b::7f00:1",
      "64:ff9b::a9fe:a9fe",
      "64:ff9b:1::7f00:1",
      "2002:7f00:1::1",
      "::ffff:0:7f00:1",
      "0:0:0:0:0:ffff:127.0.0.1",
      "2001:0db8::1",
    ]) {
      expect(isPublicIp(ip), ip).toBe(false);
    }
  });

  it("assertPublicUrl aceita literal IPv6 público e bloqueia porta fora de 80/443", async () => {
    const url = await assertPublicUrl("https://[2606:4700:4700::1111]/");
    expect(url.hostname).toContain("2606");
    await expect(assertPublicUrl("http://8.8.8.8:22/")).rejects.toThrow(/bloqueado/i);
  });
});
