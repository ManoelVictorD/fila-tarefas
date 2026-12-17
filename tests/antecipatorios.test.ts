// Testes antecipatórios (A109): combinatorial + race de idempotência (schema).
import { describe, expect, it } from "vitest";
import { JOB_STATUSES } from "../src/db";
import { enqueueJobSchema } from "../src/schemas";

describe("antecipatorios: combinatorial status x prioridade", () => {
  it("todo status conhecido é único e o schema aceita prioridades válidas", () => {
    expect(new Set(JOB_STATUSES).size).toBe(JOB_STATUSES.length);
    for (const priority of [0, 1, 5, 10]) {
      const r = enqueueJobSchema.safeParse({ type: "email", payload: {}, priority });
      expect(r.success).toBe(true);
    }
    expect(enqueueJobSchema.safeParse({ type: "", payload: {} }).success).toBe(false);
  });
});

describe("antecipatorios: race/idempotencia", () => {
  it("mesma chave de idempotência valida igual (race de retry)", () => {
    const body = { type: "email", payload: { a: 1 }, idempotency_key: "k-1" };
    expect(enqueueJobSchema.parse(body)).toEqual(enqueueJobSchema.parse(body));
  });
});
