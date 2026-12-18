import fastifyStatic from "@fastify/static";
import fastifySwagger from "@fastify/swagger";
import Fastify, { type FastifyInstance } from "fastify";
import {
  hasZodFastifySchemaValidationErrors,
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from "fastify-type-provider-zod";
import { timingSafeEqual } from "node:crypto";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig, type AppConfig } from "./config.js";
import { FilaDb } from "./db.js";
import { ApiError } from "./errors.js";
import { apiRoutes } from "./routes/api.js";
import { Worker } from "./services/worker.js";

export interface BuildAppOptions {
  config?: AppConfig;
  /** Banco em memória quando true (testes); senão usa config.dbPath. */
  inMemoryDb?: boolean;
  fetchImpl?: typeof fetch;
  /** Desativa o rate limit (testes de API que fazem muitas chamadas). */
  disableRateLimit?: boolean;
  /** Desativa o loop contínuo do worker (testes controlam manualmente). */
  manualWorker?: boolean;
}

export interface BuiltApp {
  app: FastifyInstance;
  config: AppConfig;
  db: FilaDb;
  worker: Worker;
}

const __dirname = dirname(fileURLToPath(import.meta.url));

/** Rate limit simples em memória (janela fixa por chave de API). */
function createRateLimiter(max: number, windowMs: number) {
  const hits = new Map<string, { count: number; windowStart: number }>();
  return (key: string): boolean => {
    const now = Date.now();
    const entry = hits.get(key);
    if (entry === undefined || now - entry.windowStart >= windowMs) {
      hits.set(key, { count: 1, windowStart: now });
      return true;
    }
    entry.count += 1;
    return entry.count <= max;
  };
}

/** Comparação em tempo constante (evita timing attack na chave). */
function keysEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

const SECURITY_HEADERS: Record<string, string> = {
  // A7 — headers de segurança em toda resposta.
  "content-security-policy":
    "default-src 'self'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'; " +
    "object-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; " +
    "connect-src 'self'; font-src 'self'",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
  "cross-origin-opener-policy": "same-origin",
};

export function buildApp(options: BuildAppOptions = {}): BuiltApp {
  const config = options.config ?? loadConfig();
  if (!options.inMemoryDb) ensureDataDir(config.dbPath);
  const db = new FilaDb(options.inMemoryDb ? ":memory:" : config.dbPath);
  const worker = new Worker({
    db,
    config,
    fetchImpl: options.fetchImpl,
    manual: options.manualWorker ?? false,
  });

  const app = Fastify({
    logger: process.env.LOG_JSON === '1' ? { redact: ['req.headers.authorization', 'req.headers["x-api-key"]'] } : false, // ESP-20 log JSON opt-in sem PII/segredo
    genReqId: (req) => { const h = req.headers['x-request-id']; return typeof h === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(h) ? h : Math.random().toString(36).slice(2, 10); },
    // A20 — limite de payload (1 MB por body) + timeout de conexão.
    bodyLimit: 1024 * 1024,
    connectionTimeout: 30_000,
  }).withTypeProvider<ZodTypeProvider>();

  // Observabilidade (ESP-05/20): request-id em toda resposta + métricas RED básicas.
  const metricas = { requisicoes: 0, erros5xx: 0 };
  app.addHook('onRequest', async (request, reply) => {
    metricas.requisicoes += 1;
    void reply.header('x-request-id', request.id);
  });
  app.addHook('onResponse', async (_request, reply) => {
    if (reply.statusCode >= 500) metricas.erros5xx += 1;
  });

  // Compressão gzip (ESP-05/15) sem dependência nova: só corpo textual
  // >1 KB, quando o cliente aceita e ainda não há content-encoding.
  app.addHook('onSend', async (request, reply, payload) => {
    const aceita = String(request.headers['accept-encoding'] ?? '').includes('gzip');
    const tipo = String(reply.getHeader('content-type') ?? '');
    if (aceita && typeof payload === 'string' && payload.length > 1024 &&
        /(json|text|javascript|css)/.test(tipo) && !reply.getHeader('content-encoding')) {
      const { gzipSync } = await import('node:zlib');
      void reply.header('content-encoding', 'gzip');
      void reply.header('vary', 'Accept-Encoding');
      reply.removeHeader('content-length');
      return gzipSync(payload);
    }
    return payload;
  });

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  // Corpo vazio com content-type JSON (ex.: POST sem body) = {} — nunca 500 (A10).
  app.addContentTypeParser(
    "application/json",
    { parseAs: "string" },
    (request, body, done) => {
      if (body === "" || body === null || body === undefined) {
        done(null, {});
        return;
      }
      try {
        done(null, JSON.parse(body as string));
      } catch (error) {
        done(error as Error, undefined);
      }
    },
  );

  // OpenAPI 3.1 gerado a partir dos esquemas Zod das rotas.
  void app.register(fastifySwagger, {
    openapi: {
      openapi: "3.1.0",
      info: {
        title: "fila-tarefas",
        version: "1.0.0",
        description:
          "Fila de tarefas em segundo plano + painel: enfileire, acompanhe, retente com backoff e reprocesse a DLQ — tudo num binário só, com SQLite. Sem Redis, sem SaaS pago.",
      },
      servers: [{ url: `http://localhost:${config.port}`, description: "Local" }],
      components: {
        securitySchemes: {
          apiKey: {
            type: "apiKey",
            name: "X-Api-Key",
            in: "header",
            description: "Chave de API da fila (gerada no primeiro boot ou via FILA_API_KEY).",
          },
        },
      },
      security: [{ apiKey: [] }],
    },
    transform: jsonSchemaTransform,
  });

  // Painel web (estático, sem build, sem dependência externa).
  void app.register(fastifyStatic, {
    root: join(__dirname, "panel"),
    prefix: "/panel/",
    decorateReply: false,
  });

  app.get("/", async (_request, reply) => reply.redirect("/panel/"));

  app.get("/openapi.json", async () => app.swagger());

  // ---- headers de segurança + no-store em API e painel ----------------------
  app.addHook("onSend", async (_request, reply, payload) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      void reply.header(name, value);
    }
    void reply.header("cache-control", "no-store");
    return payload;
  });

  // ---- rate limit ANTES da auth (auditoria 12/12): chave errada também
  // conta no limite — força bruta da chave não fica sem teto. Chave do
  // limite: IP (não a chave apresentada, que o atacante rotaciona).
  const allowRequest = options.disableRateLimit
    ? () => true
    : createRateLimiter(config.rateLimitMax, config.rateLimitWindowMs);
  app.addHook("onRequest", async (request, reply) => {
    if (!request.url.startsWith("/v1/")) return;
    if (request.url === "/v1/health" || request.url.startsWith("/v1/health?")) return;
    const key = request.ip;
    if (!allowRequest(key)) {
      void reply.header("retry-after", String(Math.ceil(config.rateLimitWindowMs / 1000)));
      throw ApiError.tooManyRequests();
    }
  });

  // ---- autenticação: X-Api-Key em tudo sob /v1 (exceto /health) --------------
  app.addHook("onRequest", async (request, _reply) => {
    if (!request.url.startsWith("/v1/")) return;
    if (request.url === "/v1/health" || request.url.startsWith("/v1/health?")) return;
    const apiKey = request.headers["x-api-key"];
    if (typeof apiKey !== "string" || !keysEqual(apiKey, config.apiKey)) {
      throw ApiError.unauthorized();
    }
  });

  // ---- handler de erro global (A8): genérico para o cliente ------------------
  app.setErrorHandler((error, request, reply) => {
    const requestId = request.id;
    if (error instanceof ApiError) {
      void reply.status(error.statusCode).send({
        error: { code: error.code, message: error.message, request_id: requestId },
      });
      return;
    }
    if (hasZodFastifySchemaValidationErrors(error)) {
      void reply.status(400).send({
        error: {
          code: "validation_error",
          message: "Entrada inválida",
          request_id: requestId,
          details: error.validation.map((issue) => ({
            field: issue.instancePath.replace(/^\//, "") || issue.params?.missingProperty,
            message: issue.message,
          })),
        },
      });
      return;
    }
    // Erros do parser de conteúdo (A20): payload grande ou JSON inválido.
    const parserCode = (error as { code?: unknown }).code;
    if (parserCode === "FST_ERR_CTP_BODY_TOO_LARGE") {
      void reply.status(413).send({
        error: {
          code: "payload_too_large",
          message: "Payload excede o limite de 1 MB",
          request_id: requestId,
        },
      });
      return;
    }
    if (parserCode === "FST_ERR_CTP_INVALID_JSON_BODY" || error instanceof SyntaxError) {
      void reply.status(400).send({
        error: { code: "invalid_json", message: "Corpo JSON inválido", request_id: requestId },
      });
      return;
    }
    // Erro inesperado: detalhe só no log interno, nunca na resposta.
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        level: "error",
        msg: "erro interno não tratado",
        requestId,
        route: request.url,
        errorName: error instanceof Error ? error.name : "unknown",
      }),
    );
    void reply.status(500).send({
      error: {
        code: "internal_error",
        message: "Erro interno. Tente novamente.",
        request_id: requestId,
      },
    });
  });

  app.get('/v1/metrics', async () => ({ ...metricas, uptime_s: Math.round(process.uptime()) }));

  void app.register(apiRoutes, { config, db, worker });

  return { app, config, db, worker };
}

export function seedDemoJobs(db: FilaDb): void {
  if (db.countJobs() > 0) return;
  const now = Date.now();
  const demos = [
    {
      type: "echo",
      payload: { mensagem: "Olá da esteira — tarefa de demonstração" },
      priority: 5,
      maxAttempts: 3,
      timeoutMs: 30_000,
      idempotencyKey: "demo-echo-1",
      runAt: now,
    },
    {
      type: "sleep",
      payload: { ms: 3000 },
      priority: 8,
      maxAttempts: 3,
      timeoutMs: 30_000,
      idempotencyKey: "demo-sleep-1",
      runAt: now,
    },
    {
      type: "echo",
      payload: { relatorio: "gerar resumo diário", formato: "pdf" },
      priority: 3,
      maxAttempts: 3,
      timeoutMs: 30_000,
      idempotencyKey: "demo-echo-2",
      runAt: now + 10_000,
    },
    {
      type: "fail-always",
      payload: { motivo: "demonstra retentativa e DLQ" },
      priority: 5,
      maxAttempts: 3,
      timeoutMs: 30_000,
      idempotencyKey: "demo-fail-1",
      runAt: now,
    },
  ];
  for (const demo of demos) db.insertJob(demo, now);
}

async function main(): Promise<void> {
  const { app, config, db, worker } = buildApp();
  if (config.seedDemo) seedDemoJobs(db);
  if (config.apiKeyGenerated) {
    // A chave gerada NUNCA vai para o log em texto claro (CodeQL
    // js/clear-text-logging): ela é salva num arquivo com acesso
    // restrito (0600) ao lado do banco, e o log registra só o caminho.
    // Defina FILA_API_KEY no ambiente para usar uma chave conhecida.
    const keyFile = join(dirname(config.dbPath), "fila-api-key.txt");
    mkdirSync(dirname(keyFile), { recursive: true });
    writeFileSync(keyFile, `${config.apiKey}\n`, { mode: 0o600 });
    chmodSync(keyFile, 0o600);
    console.info(
      JSON.stringify({
        ts: new Date().toISOString(),
        level: "warn",
        msg: "FILA_API_KEY não definida — chave gerada para esta execução (válida só neste boot), salva em arquivo com acesso restrito",
        keyFile,
      }),
    );
  }
  try {
    await app.listen({ host: config.host, port: config.port });
    console.info(
      JSON.stringify({
        ts: new Date().toISOString(),
        level: "info",
        msg: "fila-tarefas no ar",
        url: `http://${config.host}:${config.port}`,
        panel: `http://${config.host}:${config.port}/panel/`,
      }),
    );
  } catch (error) {
    worker.stop();
    db.close();
    throw error;
  }
}

const isMain = process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : "falha ao iniciar");
    process.exit(1);
  });
}

export function ensureDataDir(dbPath: string): void {
  if (dbPath === ":memory:") return;
  const dir = dirname(dbPath);
  if (dir !== "." && dir !== "") mkdirSync(dir, { recursive: true });
}
