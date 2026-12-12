import { randomBytes } from "node:crypto";

/**
 * Configuração por variáveis de ambiente. Falha fechada: a chave de API é
 * gerada no primeiro boot e impressa UMA vez no log (nunca persistida em
 * arquivo, nunca no código). Em produção, fixe FILA_API_KEY no ambiente.
 */
export interface AppConfig {
  port: number;
  host: string;
  apiKey: string;
  apiKeyGenerated: boolean;
  dbPath: string;
  /** Concorrência do worker (quantas tarefas rodam ao mesmo tempo). */
  workerConcurrency: number;
  /** Intervalo de varredura do worker (ms). */
  workerPollMs: number;
  /** Backoff base da retentativa (ms); dobra a cada tentativa. */
  backoffBaseMs: number;
  /** Teto do backoff (ms). */
  backoffMaxMs: number;
  rateLimitMax: number;
  rateLimitWindowMs: number;
  /** Enfileira tarefas de demonstração no primeiro boot com banco vazio. */
  seedDemo: boolean;
}

function parseIntEnv(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (Number.isNaN(parsed) || parsed <= 0) {
    throw new Error(`Variável ${name} inválida: "${raw}" (esperado inteiro positivo)`);
  }
  return parsed;
}

function parseBoolEnv(env: NodeJS.ProcessEnv, name: string, fallback: boolean): boolean {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
  if (raw === "true" || raw === "1") return true;
  if (raw === "false" || raw === "0") return false;
  throw new Error(`Variável ${name} inválida: "${raw}" (esperado true/false)`);
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const apiKeyFromEnv = env.FILA_API_KEY?.trim();
  if (apiKeyFromEnv !== undefined && apiKeyFromEnv !== "" && apiKeyFromEnv.length < 32) {
    throw new Error("FILA_API_KEY fraca: use pelo menos 32 caracteres (auditoria 12/12).");
  }
  const apiKey =
    apiKeyFromEnv !== undefined && apiKeyFromEnv !== ""
      ? apiKeyFromEnv
      : randomBytes(24).toString("hex");
  return {
    port: parseIntEnv(env, "PORT", 3000),
    host: env.HOST ?? "127.0.0.1",
    apiKey,
    apiKeyGenerated: apiKeyFromEnv === undefined || apiKeyFromEnv === "",
    dbPath: env.FILA_DB_PATH ?? "./data/fila-tarefas.db",
    workerConcurrency: parseIntEnv(env, "FILA_WORKER_CONCURRENCY", 4),
    workerPollMs: parseIntEnv(env, "FILA_WORKER_POLL_MS", 250),
    backoffBaseMs: parseIntEnv(env, "FILA_BACKOFF_BASE_MS", 5000),
    backoffMaxMs: parseIntEnv(env, "FILA_BACKOFF_MAX_MS", 900_000),
    rateLimitMax: parseIntEnv(env, "FILA_RATE_LIMIT_MAX", 120),
    rateLimitWindowMs: parseIntEnv(env, "FILA_RATE_LIMIT_WINDOW_MS", 60_000),
    seedDemo: parseBoolEnv(env, "FILA_SEED_DEMO", false),
  };
}
