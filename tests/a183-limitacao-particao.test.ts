// A183: limitacao adaptativa por destino do http-call (ESP-10) e
// particao de equivalencia do backoff de retentativa (ISTQB CTFL
// 4.2.1, ESP-14). Particoes do backoff, sem sobreposicao, incluindo
// invalidas: 1 primeira tentativa na base, 2 crescimento exponencial,
// 3 teto maximo, 4 tentativa zero ou negativa presa na base,
// 5 jitter dentro da faixa declarada. Cobertura declarada: 5 de 5,
// mais o comportamento do limitador por hospedeiro.
import { describe, expect, it } from "vitest";
import { LimitacaoPorDestino } from "../src/limitacaoAdaptativa.js";
import { computeBackoffMs } from "../src/services/worker.js";

describe("limitacao adaptativa por destino (ESP-10)", () => {
  it("recusa de um destino nao barra outro destino", () => {
    const lim = new LimitacaoPorDestino({ sorteio: () => 0.5 });
    expect(lim.permitirChamada("api.exemplo.com")).toBe(true);
    lim.registrarRecusado("api.exemplo.com");
    expect(lim.permitirChamada("api.exemplo.com")).toBe(false);
    expect(lim.permitirChamada("outro.exemplo.com")).toBe(true);
  });

  it("aceitos mantem a probabilidade alta e a janela zera", () => {
    let t = 0;
    const lim = new LimitacaoPorDestino({ agora: () => t, sorteio: () => 0.99 });
    for (let i = 0; i < 10; i += 1) {
      expect(lim.permitirChamada("api.exemplo.com")).toBe(true);
      lim.registrarAceito("api.exemplo.com");
    }
    lim.permitirChamada("api.exemplo.com");
    lim.registrarRecusado("api.exemplo.com");
    t = 60_000;
    expect(lim.probabilidadeAceitar("api.exemplo.com")).toBe(1);
  });
});

describe("particao de equivalencia do backoff (ESP-14)", () => {
  const base = 1000;
  const teto = 60_000;
  it("particao 1: primeira tentativa fica perto da base", () => {
    const v = computeBackoffMs(1, base, teto);
    expect(v).toBeGreaterThanOrEqual(800);
    expect(v).toBeLessThanOrEqual(1200);
  });
  it("particao 2: tentativa seguinte dobra a faixa", () => {
    const v = computeBackoffMs(3, base, teto);
    expect(v).toBeGreaterThanOrEqual(3200);
    expect(v).toBeLessThanOrEqual(4800);
  });
  it("particao 3: tentativa alta para no teto com jitter", () => {
    const v = computeBackoffMs(30, base, teto);
    expect(v).toBeGreaterThanOrEqual(48_000);
    expect(v).toBeLessThanOrEqual(72_000);
  });
  it("particao 4: tentativa zero ou negativa nao desce da base", () => {
    for (const tentativa of [0, -3]) {
      const v = computeBackoffMs(tentativa, base, teto);
      expect(v).toBeGreaterThanOrEqual(800);
      expect(v).toBeLessThanOrEqual(1200);
    }
  });
  it("particao 5: jitter sempre dentro de 20 por cento", () => {
    for (let i = 0; i < 200; i += 1) {
      const v = computeBackoffMs(2, base, teto);
      expect(v).toBeGreaterThanOrEqual(1600);
      expect(v).toBeLessThanOrEqual(2400);
    }
  });
});
