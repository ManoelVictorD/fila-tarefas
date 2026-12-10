// fuzz-schemas.ts — fuzzing dos schemas Zod da API (A46, baseline v2.9).
//
// Entrada NÃO CONFIÁVEL: qualquer corpo JSON que chega às rotas da API.
// A propriedade prova que `safeParse` nunca lança exceção, para QUALQUER
// valor JSON, em todos os schemas — e que um job aceito respeita os limites
// documentados em `src/schemas.ts` (payload de no máximo 64 KB, prioridade
// 0–10, tentativas 1–10, timeout 1 s–300 s).
// Erros de validação documentados: entrada fora do formato devolve
// `success === false` — nunca exceção.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  enqueueJobSchema,
  jobIdParamSchema,
  listEventsQuerySchema,
  listJobsQuerySchema,
  MAX_JOB_PAYLOAD_BYTES,
} from "../src/schemas";

const RUNS = Number(
  (
    globalThis as {
      process?: { env?: Record<string, string | undefined> };
    }
  ).process?.env?.["FUZZ_RUNS"] ?? 1000,
);

const SCHEMAS = [
  ["enqueueJob", enqueueJobSchema],
  ["listJobsQuery", listJobsQuerySchema],
  ["listEventsQuery", listEventsQuerySchema],
  ["jobIdParam", jobIdParamSchema],
] as const;

describe("fuzzing dos schemas da API (A46)", () => {
  for (const [name, schema] of SCHEMAS) {
    it(`safeParse de ${name} nunca lança exceção`, () => {
      fc.assert(
        fc.property(fc.jsonValue(), (raw) => {
          const parsed = schema.safeParse(raw);
          expect(typeof parsed.success).toBe("boolean");
        }),
        { numRuns: RUNS },
      );
    });
  }

  it("job aceito respeita os limites documentados", () => {
    fc.assert(
      fc.property(fc.jsonValue(), (raw) => {
        const parsed = enqueueJobSchema.safeParse(raw);
        if (!parsed.success) return;
        const job = parsed.data;
        expect(job.type).toMatch(/^[a-z][a-z0-9-]*$/);
        expect(
          Buffer.byteLength(JSON.stringify(job.payload), "utf8"),
        ).toBeLessThanOrEqual(MAX_JOB_PAYLOAD_BYTES);
        expect(Number.isInteger(job.priority)).toBe(true);
        expect(job.priority).toBeGreaterThanOrEqual(0);
        expect(job.priority).toBeLessThanOrEqual(10);
        expect(Number.isInteger(job.max_attempts)).toBe(true);
        expect(job.max_attempts).toBeGreaterThanOrEqual(1);
        expect(job.max_attempts).toBeLessThanOrEqual(10);
        expect(Number.isInteger(job.timeout_ms)).toBe(true);
        expect(job.timeout_ms).toBeGreaterThanOrEqual(1000);
        expect(job.timeout_ms).toBeLessThanOrEqual(300_000);
        expect(Number.isInteger(job.delay_seconds)).toBe(true);
        expect(job.delay_seconds).toBeGreaterThanOrEqual(0);
        expect(job.delay_seconds).toBeLessThanOrEqual(86_400);
      }),
      { numRuns: RUNS },
    );
  });
});
