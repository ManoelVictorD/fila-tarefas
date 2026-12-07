import { buildApp, type BuiltApp } from "../src/server.js";

export const TEST_API_KEY = "test-key-fila-tarefas";

export interface TestApp extends BuiltApp {
  authHeaders: Record<string, string>;
}

/** App de teste: banco em memória, worker manual, rate limit desligado. */
export function buildTestApp(overrides: {
  rateLimitMax?: number;
  backoffBaseMs?: number;
  backoffMaxMs?: number;
  disableRateLimit?: boolean;
  fetchImpl?: typeof fetch;
} = {}): TestApp {
  const built = buildApp({
    inMemoryDb: true,
    disableRateLimit: overrides.disableRateLimit ?? true,
    manualWorker: true,
    fetchImpl: overrides.fetchImpl,
    config: {
      port: 0,
      host: "127.0.0.1",
      apiKey: TEST_API_KEY,
      apiKeyGenerated: false,
      dbPath: ":memory:",
      workerConcurrency: 4,
      workerPollMs: 10,
      backoffBaseMs: overrides.backoffBaseMs ?? 10,
      backoffMaxMs: overrides.backoffMaxMs ?? 100,
      rateLimitMax: overrides.rateLimitMax ?? 120,
      rateLimitWindowMs: 60_000,
      seedDemo: false,
    },
  });
  return {
    ...built,
    authHeaders: { "x-api-key": TEST_API_KEY, "content-type": "application/json" },
  };
}

export async function enqueue(
  app: TestApp,
  body: Record<string, unknown>,
  headers?: Record<string, string>,
): Promise<Response> {
  return app.app.inject({
    method: "POST",
    url: "/v1/jobs",
    headers: headers ?? app.authHeaders,
    payload: body,
  });
}

export async function getJson(
  app: TestApp,
  url: string,
  headers?: Record<string, string>,
): Promise<{ status: number; body: unknown }> {
  const response = await app.app.inject({
    method: "GET",
    url,
    headers: headers ?? app.authHeaders,
  });
  return { status: response.statusCode, body: response.json() as unknown };
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
