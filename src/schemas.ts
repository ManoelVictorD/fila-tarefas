import { z } from "zod";
import { JOB_STATUSES } from "./db.js";

/** Limites de entrada (A9 + A20): nada sem teto. */
export const MAX_JOB_PAYLOAD_BYTES = 64 * 1024;
export const MAX_IDEMPOTENCY_KEY_LENGTH = 128;
export const MAX_TYPE_LENGTH = 64;

const jobTypeSchema = z
  .string()
  .min(1, "type é obrigatório")
  .max(MAX_TYPE_LENGTH, "type excede o tamanho máximo")
  .regex(/^[a-z][a-z0-9-]*$/, "type deve ser minúsculo, com letras, números e hífen");

export const enqueueJobSchema = z
  .object({
    type: jobTypeSchema,
    payload: z
      .record(z.string(), z.unknown())
      .refine(
        (payload) => Buffer.byteLength(JSON.stringify(payload), "utf8") <= MAX_JOB_PAYLOAD_BYTES,
        `payload excede ${MAX_JOB_PAYLOAD_BYTES / 1024} KB`,
      )
      .default({}),
    priority: z.int().min(0).max(10).default(5),
    delay_seconds: z.int().min(0).max(86_400).default(0),
    max_attempts: z.int().min(1).max(10).default(3),
    timeout_ms: z.int().min(1000).max(300_000).default(30_000),
    idempotency_key: z
      .string()
      .min(1)
      .max(MAX_IDEMPOTENCY_KEY_LENGTH)
      .regex(/^[A-Za-z0-9._-]+$/, "idempotency_key aceita letras, números, ponto, hífen e sublinhado")
      .optional(),
  })
  .strict();

export const listJobsQuerySchema = z.object({
  status: z.enum(JOB_STATUSES).optional(),
  type: jobTypeSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});

export const listEventsQuerySchema = z.object({
  job_id: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export const jobIdParamSchema = z.object({
  id: z.string().uuid("id deve ser um UUID válido"),
});

export type EnqueueJobInput = z.infer<typeof enqueueJobSchema>;
