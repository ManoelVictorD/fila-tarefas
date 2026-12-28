import { z } from "zod";
import { assertPublicUrl, SsrfBlockedError } from "./ssrf.js";
import { LimitacaoPorDestino } from "./limitacaoAdaptativa.js";

/**
 * Handlers embutidos — o que o worker sabe executar.
 *
 * Um handler recebe o payload validado da tarefa e um AbortSignal (o timeout
 * da tarefa cancela o sinal). O retorno é serializado como `result` da tarefa.
 * Qualquer exceção vira falha da tentativa (retentativa com backoff, depois DLQ).
 *
 * Para executar trabalho próprio, registre um handler com `registerHandler`
 * (ver docs/EXTENDING.md) — nunca execute código arbitrário vindo do payload.
 */

export type JobHandler = (
  payload: Record<string, unknown>,
  signal: AbortSignal,
) => Promise<Record<string, unknown>>;

export interface HandlerContext {
  fetchImpl: typeof fetch;
}

const sleepPayloadSchema = z.object({ ms: z.int().min(0).max(300_000) }).strict();

const httpCallPayloadSchema = z
  .object({
    url: z.string().min(1).max(2048),
    method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"]).default("GET"),
    headers: z.record(z.string(), z.string()).optional(),
    body: z.string().max(64 * 1024).optional(),
  })
  .strict();

const MAX_HTTP_RESPONSE_BYTES = 64 * 1024;

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error("tarefa cancelada por timeout"));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("tarefa cancelada por timeout"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function sanitizeHeaders(headers: Record<string, string> | undefined): Record<string, string> {
  if (headers === undefined) return {};
  const blocked = new Set(["host", "connection", "content-length", "transfer-encoding"]);
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (blocked.has(name.toLowerCase())) continue;
    out[name] = value;
  }
  return out;
}

export function createHandlers(ctx: HandlerContext): Map<string, JobHandler> {
  const handlers = new Map<string, JobHandler>();
  const limitacao = new LimitacaoPorDestino();

  /** echo — devolve o payload; útil para testar a fila de ponta a ponta. */
  handlers.set("echo", async (payload) => ({ echo: payload }));

  /** sleep — espera N ms (respeita o timeout da tarefa). */
  handlers.set("sleep", async (payload, signal) => {
    const parsed = sleepPayloadSchema.safeParse(payload);
    if (!parsed.success) {
      throw new Error("payload de sleep inválido: esperado { ms: número de 0 a 300000 }");
    }
    const started = Date.now();
    await sleep(parsed.data.ms, signal);
    return { slept_ms: Date.now() - started };
  });

  /** http-call — chama uma URL pública (com proteção SSRF). */
  handlers.set("http-call", async (payload, signal) => {
    const parsed = httpCallPayloadSchema.safeParse(payload);
    if (!parsed.success) {
      throw new Error("payload de http-call inválido: esperado { url, method?, headers?, body? }");
    }
    const url = await assertPublicUrl(parsed.data.url);
    // Limitacao adaptativa (A183, ESP-10): destino recusando por
    // sobrecarga recebe recusa local, sem rede, e a fila aplica o
    // backoff existente em vez de insistir.
    if (!limitacao.permitirChamada(url.host)) {
      throw new Error(
        `http-call recusado localmente pela limitacao adaptativa para ${url.host}`,
      );
    }
    const response = await ctx.fetchImpl(url.toString(), {
      method: parsed.data.method,
      headers: sanitizeHeaders(parsed.data.headers),
      body: parsed.data.body,
      signal,
      redirect: "manual",
    });
    if (response.status === 429 || response.status === 503) {
      limitacao.registrarRecusado(url.host);
    } else {
      limitacao.registrarAceito(url.host);
    }
    // Lê o stream com teto (auditoria 12/12): destino que devolve GBs
    // não estoura a memória — aborta ao passar do limite.
    let text = "";
    let truncated = false;
    if (response.body !== null) {
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let bytes = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > MAX_HTTP_RESPONSE_BYTES) {
          truncated = true;
          text += decoder.decode(value.subarray(0, Math.max(0, value.byteLength - (bytes - MAX_HTTP_RESPONSE_BYTES))));
          await reader.cancel().catch(() => undefined); // Corpo ja truncado no teto: cancelar e so liberar o soquete, falha aqui nao muda o resultado truncado.
          break;
        }
        text += decoder.decode(value, { stream: true });
      }
      text += decoder.decode();
    }
    return {
      status: response.status,
      body_preview: truncated ? text.slice(0, MAX_HTTP_RESPONSE_BYTES) : text,
      body_truncated: truncated,
      content_type: response.headers.get("content-type") ?? null,
    };
  });

  /** fail-always — sempre falha; existe para demonstrar retentativa e DLQ. */
  handlers.set("fail-always", async () => {
    throw new Error("falha proposital (handler fail-always)");
  });

  return handlers;
}

/** Erro de validação de payload do handler — mensagem segura para o log. */
export function isSsrfError(error: unknown): error is SsrfBlockedError {
  return error instanceof SsrfBlockedError;
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    // Nunca vazar stack trace nem detalhe interno: só a mensagem, truncada.
    return error.message.slice(0, 500);
  }
  return "erro desconhecido na execução da tarefa";
}
