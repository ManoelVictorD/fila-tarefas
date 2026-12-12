import type { FilaDb, JobRow } from "../db.js";
import type { AppConfig } from "../config.js";
import { createHandlers, errorMessage, type JobHandler } from "../handlers.js";

/**
 * Worker — reivindica tarefas elegíveis e as executa.
 *
 * - Concorrência fixa (padrão 4) com varredura a cada `workerPollMs`.
 * - Timeout por tarefa: o AbortSignal cancela o handler; o `Promise.race`
 *   garante que a tarefa nunca fique presa além de `timeout_ms`.
 * - Retentativa com backoff exponencial + jitter (±20%), teto configurável.
 * - Esgotadas as tentativas → DLQ (status `dead`), com reprocessamento manual.
 * - O worker nunca executa código vindo do payload: só handlers registrados.
 */

export interface WorkerOptions {
  db: FilaDb;
  config: AppConfig;
  fetchImpl?: typeof fetch;
  /** Handlers extras (testes / extensão). */
  extraHandlers?: Map<string, JobHandler>;
  /** Desativa o loop contínuo (testes chamam processDueJobs manualmente). */
  manual?: boolean;
}

export function computeBackoffMs(attempt: number, baseMs: number, maxMs: number): number {
  const exponential = baseMs * 2 ** Math.max(0, attempt - 1);
  const capped = Math.min(exponential, maxMs);
  const jitter = 0.8 + Math.random() * 0.4;
  return Math.round(capped * jitter);
}

function log(level: "info" | "warn" | "error", msg: string, fields: Record<string, unknown> = {}): void {
  // Log estruturado, sem payload e sem dado sensível (A11).
  const line = JSON.stringify({ ts: new Date().toISOString(), level, msg, ...fields });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.info(line);
}

export class Worker {
  private db: FilaDb;
  private config: AppConfig;
  private handlers: Map<string, JobHandler>;
  private timer: NodeJS.Timeout | null = null;
  private running = 0;
  private stopped = false;

  constructor(options: WorkerOptions) {
    this.db = options.db;
    this.config = options.config;
    this.handlers = createHandlers({ fetchImpl: options.fetchImpl ?? fetch });
    if (options.extraHandlers !== undefined) {
      for (const [name, handler] of options.extraHandlers) this.handlers.set(name, handler);
    }
    // Boot: jobs running de um processo anterior são órfãos.
    this.db.recoverOrphanedRunning(Date.now());
    if (!options.manual) this.startLoop();
  }

  registerHandler(name: string, handler: JobHandler): void {
    this.handlers.set(name, handler);
  }

  hasHandler(type: string): boolean {
    return this.handlers.has(type);
  }

  startLoop(): void {
    if (this.timer !== null) return;
    this.stopped = false;
    const tick = () => {
      if (this.stopped) return;
      void this.processDueJobs().catch((error: unknown) => {
        log("error", "erro no ciclo do worker", { error: errorMessage(error) });
      });
      this.timer = setTimeout(tick, this.config.workerPollMs);
    };
    this.timer = setTimeout(tick, this.config.workerPollMs);
  }

  stop(): void {
    this.stopped = true;
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  /**
   * Uma passada: reivindica até `workerConcurrency` tarefas elegíveis e as
   * executa em paralelo. Retorna quantas foram processadas.
   */
  async processDueJobs(): Promise<number> {
    let processed = 0;
    const executions: Promise<void>[] = [];
    while (this.running < this.config.workerConcurrency) {
      const job = this.db.claimNext(Date.now());
      if (job === null) break;
      this.running += 1;
      processed += 1;
      executions.push(
        this.execute(job).finally(() => {
          this.running -= 1;
        }),
      );
    }
    await Promise.all(executions);
    return processed;
  }

  private async execute(job: JobRow): Promise<void> {
    const handler = this.handlers.get(job.type);
    if (handler === undefined) {
      // Tipo desconhecido: falha definitiva da tentativa (não é erro do worker).
      this.failAttempt(job, `tipo de tarefa desconhecido: ${job.type}`);
      return;
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), job.timeout_ms);
    let payload: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(job.payload);
      payload =
        typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>)
          : {};
    } catch {
      this.failAttempt(job, "payload inválido (não é JSON)");
      clearTimeout(timeout);
      return;
    }
    try {
      const result = await Promise.race([
        handler(payload, controller.signal),
        new Promise<never>((_resolve, reject) => {
          controller.signal.addEventListener(
            "abort",
            () => reject(new Error(`tempo esgotado (${job.timeout_ms}ms)`)),
            { once: true },
          );
        }),
      ]);
      clearTimeout(timeout);
      this.db.completeJob(job.id, result, Date.now());
      log("info", "tarefa concluída", { jobId: job.id, type: job.type, attempts: job.attempts });
    } catch (error: unknown) {
      clearTimeout(timeout);
      const message = errorMessage(error);
      this.failAttempt(job, message);
    }
  }

  private failAttempt(job: JobRow, message: string): void {
    const now = Date.now();
    // attempts já inclui a tentativa atual (incrementado no claimNext).
    const attempts = job.attempts;
    if (attempts >= job.max_attempts) {
      this.db.failJob(job.id, message, null, now);
      log("warn", "tarefa foi para a DLQ", {
        jobId: job.id,
        type: job.type,
        attempts,
        error: message,
      });
    } else {
      const nextRetryAt = now + computeBackoffMs(attempts, this.config.backoffBaseMs, this.config.backoffMaxMs);
      this.db.failJob(job.id, message, nextRetryAt, now);
      log("warn", "tarefa falhou — retentativa agendada", {
        jobId: job.id,
        type: job.type,
        attempts,
        nextRetryAt: new Date(nextRetryAt).toISOString(),
        error: message,
      });
    }
  }
}
