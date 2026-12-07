import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import type { AppConfig } from "../config.js";
import type { FilaDb, JobRow } from "../db.js";
import { ApiError } from "../errors.js";
import {
  enqueueJobSchema,
  jobIdParamSchema,
  listEventsQuerySchema,
  listJobsQuerySchema,
} from "../schemas.js";
import type { Worker } from "../services/worker.js";

export interface ApiContext {
  config: AppConfig;
  db: FilaDb;
  worker: Worker;
}

function publicJob(job: JobRow): Record<string, unknown> {
  let payload: unknown = null;
  let result: unknown = null;
  try {
    payload = JSON.parse(job.payload);
  } catch {
    payload = null;
  }
  try {
    result = job.result === null ? null : JSON.parse(job.result);
  } catch {
    result = null;
  }
  return {
    id: job.id,
    type: job.type,
    payload,
    priority: job.priority,
    status: job.status,
    attempts: job.attempts,
    max_attempts: job.max_attempts,
    timeout_ms: job.timeout_ms,
    idempotency_key: job.idempotency_key,
    run_at: new Date(job.run_at).toISOString(),
    next_retry_at: job.next_retry_at === null ? null : new Date(job.next_retry_at).toISOString(),
    created_at: new Date(job.created_at).toISOString(),
    started_at: job.started_at === null ? null : new Date(job.started_at).toISOString(),
    finished_at: job.finished_at === null ? null : new Date(job.finished_at).toISOString(),
    last_error: job.last_error,
    result,
    duration_ms: job.duration_ms,
  };
}

export async function apiRoutes(app: FastifyInstance, ctx: ApiContext): Promise<void> {
  const { db, worker } = ctx;

  // ---- saúde (sem autenticação) -------------------------------------------
  app.withTypeProvider<ZodTypeProvider>().get(
    "/v1/health",
    {
      schema: {
        response: {
          200: z.object({
            status: z.literal("ok"),
            version: z.string(),
            uptime_seconds: z.number(),
            queue: z.object({ total: z.number() }),
          }),
        },
      },
    },
    async () => ({
      status: "ok" as const,
      version: "1.0.0",
      uptime_seconds: Math.round(process.uptime()),
      queue: { total: db.countJobs() },
    }),
  );

  // ---- enfileirar -----------------------------------------------------------
  app.withTypeProvider<ZodTypeProvider>().post(
    "/v1/jobs",
    {
      schema: {
        body: enqueueJobSchema,
        response: {
          200: z.object({ job: z.record(z.string(), z.unknown()), replayed: z.boolean() }),
          201: z.object({ job: z.record(z.string(), z.unknown()), replayed: z.boolean() }),
        },
      },
    },
    async (request, reply) => {
      const body = request.body;
      // Tipo desconhecido é rejeitado na borda (falha rápida, sem enfileirar).
      if (!worker.hasHandler(body.type)) {
        throw ApiError.badRequest(`tipo de tarefa desconhecido: ${body.type}`);
      }
      const now = Date.now();
      if (body.idempotency_key !== undefined) {
        const existing = db.findByIdempotencyKey(body.idempotency_key);
        if (existing !== null) {
          // Idempotência (A22): a mesma chave devolve a mesma tarefa, sem duplicar.
          reply.header("X-Idempotent-Replay", "true");
          return { job: publicJob(existing), replayed: true };
        }
      }
      const job = db.insertJob(
        {
          type: body.type,
          payload: body.payload,
          priority: body.priority,
          maxAttempts: body.max_attempts,
          timeoutMs: body.timeout_ms,
          idempotencyKey: body.idempotency_key ?? null,
          runAt: now + body.delay_seconds * 1000,
        },
        now,
      );
      reply.code(201);
      return { job: publicJob(job), replayed: false };
    },
  );

  // ---- listar tarefas -------------------------------------------------------
  app.withTypeProvider<ZodTypeProvider>().get(
    "/v1/jobs",
    {
      schema: {
        querystring: listJobsQuerySchema,
        response: {
          200: z.object({
            jobs: z.array(z.record(z.string(), z.unknown())),
            total: z.number(),
            limit: z.number(),
            offset: z.number(),
          }),
        },
      },
    },
    async (request) => {
      const { jobs, total } = db.listJobs(request.query);
      return {
        jobs: jobs.map(publicJob),
        total,
        limit: request.query.limit,
        offset: request.query.offset,
      };
    },
  );

  // ---- DLQ ------------------------------------------------------------------
  app.withTypeProvider<ZodTypeProvider>().get(
    "/v1/dlq",
    {
      schema: {
        querystring: z.object({
          limit: z.coerce.number().int().min(1).max(100).default(50),
          offset: z.coerce.number().int().min(0).max(100_000).default(0),
        }),
        response: {
          200: z.object({
            jobs: z.array(z.record(z.string(), z.unknown())),
            total: z.number(),
            limit: z.number(),
            offset: z.number(),
          }),
        },
      },
    },
    async (request) => {
      const { jobs, total } = db.listJobs({
        status: "dead",
        limit: request.query.limit,
        offset: request.query.offset,
      });
      return {
        jobs: jobs.map(publicJob),
        total,
        limit: request.query.limit,
        offset: request.query.offset,
      };
    },
  );

  // ---- métricas --------------------------------------------------------------
  app.withTypeProvider<ZodTypeProvider>().get(
    "/v1/stats",
    {
      schema: {
        response: {
          200: z.object({
            by_status: z.record(z.string(), z.number()),
            total: z.number(),
            avg_duration_ms: z.number().nullable(),
            success_rate: z.number().nullable(),
            completed_last_hour: z.number(),
            failed_last_hour: z.number(),
            oldest_pending_age_ms: z.number().nullable(),
          }),
        },
      },
    },
    async () => {
      const stats = db.getStats();
      return {
        by_status: stats.byStatus,
        total: stats.total,
        avg_duration_ms: stats.avgDurationMs,
        success_rate: stats.successRate,
        completed_last_hour: stats.completedLastHour,
        failed_last_hour: stats.failedLastHour,
        oldest_pending_age_ms: stats.oldestPendingAgeMs,
      };
    },
  );

  // ---- auditoria -------------------------------------------------------------
  app.withTypeProvider<ZodTypeProvider>().get(
    "/v1/events",
    {
      schema: {
        querystring: listEventsQuerySchema,
        response: {
          200: z.object({
            events: z.array(
              z.object({
                id: z.number(),
                job_id: z.string(),
                event: z.string(),
                detail: z.string().nullable(),
                created_at: z.string(),
              }),
            ),
          }),
        },
      },
    },
    async (request) => {
      const events = db.listEvents(request.query.job_id ?? null, request.query.limit);
      return {
        events: events.map((event) => ({
          id: event.id,
          job_id: event.job_id,
          event: event.event,
          detail: event.detail,
          created_at: new Date(event.created_at).toISOString(),
        })),
      };
    },
  );

  // ---- detalhe da tarefa ------------------------------------------------------
  app.withTypeProvider<ZodTypeProvider>().get(
    "/v1/jobs/:id",
    {
      schema: {
        params: jobIdParamSchema,
        response: {
          200: z.object({
            job: z.record(z.string(), z.unknown()),
            events: z.array(z.record(z.string(), z.unknown())),
          }),
        },
      },
    },
    async (request) => {
      const job = db.getJob(request.params.id);
      if (job === null) throw ApiError.notFound();
      const events = db.listEvents(job.id, 100);
      return {
        job: publicJob(job),
        events: events.map((event) => ({
          id: event.id,
          event: event.event,
          detail: event.detail,
          created_at: new Date(event.created_at).toISOString(),
        })),
      };
    },
  );

  // ---- cancelar ---------------------------------------------------------------
  app.withTypeProvider<ZodTypeProvider>().post(
    "/v1/jobs/:id/cancel",
    {
      schema: {
        params: jobIdParamSchema,
        response: { 200: z.object({ job: z.record(z.string(), z.unknown()) }) },
      },
    },
    async (request) => {
      const now = Date.now();
      const before = db.getJob(request.params.id);
      if (before === null) throw ApiError.notFound();
      const after = db.transition(before.id, "cancelled", now);
      if (after === null || after.status !== "cancelled") {
        throw ApiError.conflict(`não é possível cancelar uma tarefa ${before.status}`);
      }
      return { job: publicJob(after) };
    },
  );

  // ---- reprocessar (DLQ/falha → fila) -----------------------------------------
  app.withTypeProvider<ZodTypeProvider>().post(
    "/v1/jobs/:id/retry",
    {
      schema: {
        params: jobIdParamSchema,
        response: { 200: z.object({ job: z.record(z.string(), z.unknown()) }) },
      },
    },
    async (request) => {
      const now = Date.now();
      const before = db.getJob(request.params.id);
      if (before === null) throw ApiError.notFound();
      const after = db.transition(before.id, "pending", now);
      if (after === null || after.status !== "pending") {
        throw ApiError.conflict(`não é possível reprocessar uma tarefa ${before.status}`);
      }
      return { job: publicJob(after) };
    },
  );
}
