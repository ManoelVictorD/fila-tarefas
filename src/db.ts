import Database from "better-sqlite3";
import { randomUUID } from "node:crypto";

/**
 * Camada de dados (SQLite via better-sqlite3, modo WAL).
 *
 * Máquina de estados explícita (A22):
 *   pending → running → completed
 *   pending → running → failed → pending (retentativa, até max_attempts)
 *   pending → running → failed → dead (DLQ, sem mais retentativa automática)
 *   pending|failed → cancelled
 *   dead|failed|cancelled → pending (reprocessamento manual)
 *
 * Toda transição é registrada na tabela `events` (append-only — não há
 * código que edite ou apague eventos; B6 adaptado ao SQLite local).
 */

export type JobStatus = "pending" | "running" | "completed" | "failed" | "dead" | "cancelled";

export const JOB_STATUSES: JobStatus[] = [
  "pending",
  "running",
  "completed",
  "failed",
  "dead",
  "cancelled",
];

export interface JobRow {
  id: string;
  type: string;
  payload: string; // JSON serializado
  priority: number;
  status: JobStatus;
  attempts: number;
  max_attempts: number;
  timeout_ms: number;
  idempotency_key: string | null;
  run_at: number; // epoch ms — quando a tarefa fica elegível
  next_retry_at: number | null;
  created_at: number;
  started_at: number | null;
  finished_at: number | null;
  last_error: string | null;
  result: string | null; // JSON serializado
  duration_ms: number | null;
}

export interface EventRow {
  id: number;
  job_id: string;
  event: string;
  detail: string | null;
  created_at: number;
}

export interface NewJob {
  type: string;
  payload: Record<string, unknown>;
  priority: number;
  maxAttempts: number;
  timeoutMs: number;
  idempotencyKey: string | null;
  runAt: number;
}

export interface JobFilters {
  status?: JobStatus;
  type?: string;
  limit: number;
  offset: number;
}

export interface JobStats {
  byStatus: Record<JobStatus, number>;
  total: number;
  avgDurationMs: number | null;
  successRate: number | null;
  completedLastHour: number;
  failedLastHour: number;
  oldestPendingAgeMs: number | null;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  payload TEXT NOT NULL,
  priority INTEGER NOT NULL DEFAULT 5 CHECK (priority BETWEEN 0 AND 10),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','running','completed','failed','dead','cancelled')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts INTEGER NOT NULL DEFAULT 3 CHECK (max_attempts BETWEEN 1 AND 10),
  timeout_ms INTEGER NOT NULL DEFAULT 30000 CHECK (timeout_ms BETWEEN 1000 AND 300000),
  idempotency_key TEXT UNIQUE,
  run_at INTEGER NOT NULL,
  next_retry_at INTEGER,
  created_at INTEGER NOT NULL,
  started_at INTEGER,
  finished_at INTEGER,
  last_error TEXT,
  result TEXT,
  duration_ms INTEGER
);
CREATE INDEX IF NOT EXISTS idx_jobs_claim
  ON jobs(status, run_at, priority DESC, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status);
CREATE INDEX IF NOT EXISTS idx_jobs_type ON jobs(type);
CREATE INDEX IF NOT EXISTS idx_jobs_created ON jobs(created_at DESC);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id TEXT NOT NULL,
  event TEXT NOT NULL,
  detail TEXT,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (job_id) REFERENCES jobs(id)
);
CREATE INDEX IF NOT EXISTS idx_events_job ON events(job_id, created_at ASC);
`;

export class FilaDb {
  private db: Database.Database;

  constructor(path: string) {
    this.db = new Database(path);
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("foreign_keys = ON");
    // busy_timeout evita "database is locked" quando o worker e a API
    // escrevem no mesmo instante (um único processo, mas dois caminhos).
    this.db.pragma("busy_timeout = 5000");
    this.db.exec(SCHEMA);
  }

  close(): void {
    this.db.close();
  }

  /** Insere uma tarefa. Retorna a tarefa criada. */
  insertJob(job: NewJob, now: number = Date.now()): JobRow {
    const id = randomUUID();
    const stmt = this.db.prepare(`
      INSERT INTO jobs (id, type, payload, priority, status, attempts, max_attempts,
        timeout_ms, idempotency_key, run_at, created_at)
      VALUES (@id, @type, @payload, @priority, 'pending', 0, @maxAttempts,
        @timeoutMs, @idempotencyKey, @runAt, @createdAt)
    `);
    stmt.run({
      id,
      type: job.type,
      payload: JSON.stringify(job.payload),
      priority: job.priority,
      maxAttempts: job.maxAttempts,
      timeoutMs: job.timeoutMs,
      idempotencyKey: job.idempotencyKey,
      runAt: job.runAt,
      createdAt: now,
    });
    this.insertEvent(id, "created", `tipo=${job.type} prioridade=${job.priority}`, now);
    const row = this.getJob(id);
    if (row === null) throw new Error("Falha interna ao criar a tarefa");
    return row;
  }

  findByIdempotencyKey(key: string): JobRow | null {
    return (
      (this.db.prepare("SELECT * FROM jobs WHERE idempotency_key = ?").get(key) as JobRow | undefined) ??
      null
    );
  }

  getJob(id: string): JobRow | null {
    return (this.db.prepare("SELECT * FROM jobs WHERE id = ?").get(id) as JobRow | undefined) ?? null;
  }

  listJobs(filters: JobFilters): { jobs: JobRow[]; total: number } {
    const conditions: string[] = [];
    const params: Record<string, unknown> = {};
    if (filters.status !== undefined) {
      conditions.push("status = @status");
      params.status = filters.status;
    }
    if (filters.type !== undefined) {
      conditions.push("type = @type");
      params.type = filters.type;
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const totalRow = this.db
      .prepare(`SELECT COUNT(*) AS n FROM jobs ${where}`)
      .get(params) as { n: number };
    const jobs = this.db
      .prepare(
        `SELECT * FROM jobs ${where} ORDER BY created_at DESC, id DESC LIMIT @limit OFFSET @offset`,
      )
      .all({ ...params, limit: filters.limit, offset: filters.offset }) as JobRow[];
    return { jobs, total: totalRow.n };
  }

  listEvents(jobId: string | null, limit: number): EventRow[] {
    if (jobId === null) {
      return this.db
        .prepare("SELECT * FROM events ORDER BY created_at DESC, id DESC LIMIT ?")
        .all(limit) as EventRow[];
    }
    return this.db
      .prepare("SELECT * FROM events WHERE job_id = ? ORDER BY created_at ASC, id ASC LIMIT ?")
      .all(jobId, limit) as EventRow[];
  }

  getStats(now: number = Date.now()): JobStats {
    const byStatus = Object.fromEntries(JOB_STATUSES.map((s) => [s, 0])) as Record<JobStatus, number>;
    const rows = this.db.prepare("SELECT status, COUNT(*) AS n FROM jobs GROUP BY status").all() as {
      status: JobStatus;
      n: number;
    }[];
    for (const row of rows) byStatus[row.status] = row.n;
    const total = rows.reduce((acc, row) => acc + row.n, 0);

    const avgRow = this.db
      .prepare("SELECT AVG(duration_ms) AS avg FROM jobs WHERE status = 'completed' AND duration_ms IS NOT NULL")
      .get() as { avg: number | null };
    const completed = byStatus.completed;
    const failedTerminal = byStatus.failed + byStatus.dead;
    const successRate =
      completed + failedTerminal > 0 ? completed / (completed + failedTerminal) : null;

    const hourAgo = now - 3_600_000;
    const lastHour = this.db
      .prepare(
        `SELECT
          SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed,
          SUM(CASE WHEN status IN ('failed','dead') THEN 1 ELSE 0 END) AS failed
         FROM jobs WHERE finished_at >= ?`,
      )
      .get(hourAgo) as { completed: number | null; failed: number | null };

    const oldest = this.db
      .prepare("SELECT MIN(created_at) AS oldest FROM jobs WHERE status = 'pending'")
      .get() as { oldest: number | null };

    return {
      byStatus,
      total,
      avgDurationMs: avgRow.avg === null ? null : Math.round(avgRow.avg),
      successRate: successRate === null ? null : Math.round(successRate * 10000) / 10000,
      completedLastHour: lastHour.completed ?? 0,
      failedLastHour: lastHour.failed ?? 0,
      oldestPendingAgeMs: oldest.oldest === null ? null : now - oldest.oldest,
    };
  }

  /**
   * Recupera jobs 'running' órfãos (crash/restart no meio da execução):
   * voltam para 'failed' elegível à retentativa (auditoria 12/12).
   */
  recoverOrphanedRunning(now: number, staleMs = 0): number {
    const result = this.db
      .prepare(
        `UPDATE jobs SET status = 'failed', run_at = ?, next_retry_at = ?,
         last_error = 'recuperado após reinício (estava running)'
         WHERE status = 'running' AND (started_at IS NULL OR started_at <= ?)`,
      )
      .run(now, now, now - staleMs);
    return result.changes;
  }

  /** Reivindica a próxima tarefa elegível (atômica: SELECT + UPDATE em transação). */
  claimNext(now: number): JobRow | null {
    const claim = this.db.transaction(() => {
      const candidate = this.db
        .prepare(
          `SELECT * FROM jobs
           WHERE status IN ('pending', 'failed') AND run_at <= ?
           ORDER BY priority DESC, created_at ASC, id ASC
           LIMIT 1`,
        )
        .get(now) as JobRow | undefined;
      if (candidate === undefined) return null;
      const changed = this.db
        .prepare(
          `UPDATE jobs SET status = 'running', started_at = ?, next_retry_at = NULL,
           attempts = attempts + 1
           WHERE id = ? AND status IN ('pending', 'failed')`,
        )
        .run(now, candidate.id);
      if (changed.changes !== 1) return null;
      return this.getJob(candidate.id);
    });
    return claim();
  }

  /** Marca a tarefa como concluída (transação + evento). */
  completeJob(id: string, result: Record<string, unknown>, now: number): void {
    const run = this.db.transaction(() => {
      const job = this.getJob(id);
      if (job === null || job.status !== "running") return;
      const startedAt = job.started_at ?? now;
      this.db
        .prepare(
          `UPDATE jobs SET status = 'completed', finished_at = ?, result = ?, duration_ms = ?
           WHERE id = ?`,
        )
        .run(now, JSON.stringify(result), now - startedAt, id);
      this.insertEvent(id, "succeeded", `duração=${now - startedAt}ms`, now);
    });
    run();
  }

  /** Marca a tarefa como falha com retentativa OU como morta (DLQ). */
  failJob(id: string, errorMessage: string, nextRetryAt: number | null, now: number): void {
    const run = this.db.transaction(() => {
      const job = this.getJob(id);
      if (job === null || job.status !== "running") return;
      const startedAt = job.started_at ?? now;
      if (nextRetryAt === null) {
        // Tentativas esgotadas → DLQ.
        this.db
          .prepare(
            `UPDATE jobs SET status = 'dead', finished_at = ?, last_error = ?, duration_ms = ?
             WHERE id = ?`,
          )
          .run(now, errorMessage, now - startedAt, id);
        this.insertEvent(id, "dead", `DLQ após ${job.attempts} tentativa(s): ${errorMessage}`, now);
      } else {
        this.db
          .prepare(
            `UPDATE jobs SET status = 'failed', finished_at = ?, last_error = ?,
             run_at = ?, next_retry_at = ?, duration_ms = ?
             WHERE id = ?`,
          )
          .run(now, errorMessage, nextRetryAt, nextRetryAt, now - startedAt, id);
        this.insertEvent(
          id,
          "failed",
          `tentativa ${job.attempts}/${job.max_attempts} — próxima em ${new Date(nextRetryAt).toISOString()}: ${errorMessage}`,
          now,
        );
      }
    });
    run();
  }

  /** Transição manual: cancela (só pending/failed) ou reprocessa (dead/failed/cancelled). */
  transition(id: string, target: "cancelled" | "pending", now: number): JobRow | null {
    const run = this.db.transaction(() => {
      const job = this.getJob(id);
      if (job === null) return null;
      const allowed =
        target === "cancelled"
          ? job.status === "pending" || job.status === "failed"
          : job.status === "dead" || job.status === "failed" || job.status === "cancelled";
      if (!allowed) return null; // transição inválida — a rota responde 409
      if (target === "pending") {
        this.db
          .prepare(
            `UPDATE jobs SET status = 'pending', attempts = 0, last_error = NULL,
             run_at = ?, next_retry_at = NULL, started_at = NULL, finished_at = NULL,
             duration_ms = NULL, result = NULL WHERE id = ?`,
          )
          .run(now, id);
        this.insertEvent(id, "requeued", "reprocessamento manual (DLQ/falha → fila)", now);
      } else {
        this.db
          .prepare(`UPDATE jobs SET status = 'cancelled', finished_at = ? WHERE id = ?`)
          .run(now, id);
        this.insertEvent(id, "cancelled", "cancelamento manual", now);
      }
      return this.getJob(id);
    });
    return run();
  }

  insertEvent(jobId: string, event: string, detail: string | null, now: number = Date.now()): void {
    this.db
      .prepare("INSERT INTO events (job_id, event, detail, created_at) VALUES (?, ?, ?, ?)")
      .run(jobId, event, detail, now);
  }

  countJobs(): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM jobs").get() as { n: number }).n;
  }
}
