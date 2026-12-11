# Arquitetura — fila-tarefas

Fila de tarefas persistente em SQLite, com worker, retentativa com backoff,
DLQ e painel de monitoramento. Um único processo Node (Fastify) serve a API
e o worker; não há servidor externo nem conta — os dados ficam no arquivo
SQLite local (modo WAL).

## Camadas

```
┌──────────────────────────── painel (src/panel/) ────────────────────────────┐
│ HTML + CSS + JS estático: lista tarefas, filtra por status/tipo, cancela,  │
│ reprocessa (DLQ/falha → fila). Não executa nada: só chama a API.           │
└───────────────────────────────┬────────────────────────────────────────────┘
                                │ HTTP (API key, exceto /health)
┌───────────────────────────────▼────────────────────────────────────────────┐
│ server.ts — Fastify: parser JSON customizado (corpo vazio → {}), handler   │
│ de erro que mapeia 400/413, limite de body 1 MB, rate limit, CORS fechado. │
│ Registra as rotas e sobe o worker em background.                           │
├────────────────────────────────────────────────────────────────────────────┤
│ routes/api.ts — rotas REST /v1/jobs: criar, listar (filtro por status e   │
│ tipo), detalhar, cancelar, retentar/reprocessar.                           │
├────────────────────────────────────────────────────────────────────────────┤
│ handlers.ts — handlers dos tipos de tarefa, com registro por nome:        │
│ `sleep` (espera N ms, payload validado por Zod, respeita timeout) e        │
│ `http-call` (fetch de URL pública, com proteção SSRF). Qualquer exceção    │
│ vira falha da tentativa (retentativa com backoff, depois DLQ).             │
├────────────────────────────────────────────────────────────────────────────┤
│ services/worker.ts — loop de polling: reivindica a próxima tarefa          │
│ (`claimNext`, transacional), executa o handler, marca sucesso/falha.       │
│ Backoff exponencial + jitter (±20%) com teto configurável.                 │
├────────────────────────────────────────────────────────────────────────────┤
│ ssrf.ts — `assertPublicUrl` / `isPublicIp`: só permite destino público.    │
│ Bloqueia loopback, RFC 1918, link-local (169.254/16 — metadata), CGNAT,   │
│ TEST-NET, multicast, reservado, IPv6 local/ULA/link-local e IPv4-mapped / │
│ IPv4-compatible (`::ffff:127.0.0.1` — desembrulhado e julgado como IPv4).  │
├────────────────────────────────────────────────────────────────────────────┤
│ schemas.ts — validação Zod na borda (criação, filtros, payloads).          │
│ config.ts — limites e tempos (max_attempts, backoff, timeouts).            │
│ errors.ts — erro genérico + request_id (sem vazar stack/caminho).          │
├────────────────────────────────────────────────────────────────────────────┤
│ db.ts — SQLite (better-sqlite3, WAL): tabelas `jobs`, `events` (append-    │
│ only) e `api_keys`. Transações com rollback; `idempotency_key` UNIQUE.     │
└────────────────────────────────────────────────────────────────────────────┘
```

## Máquina de estados (A22)

```
pending → running → completed
pending → running → failed → pending   (retentativa, até max_attempts)
pending → running → failed → dead      (DLQ, sem mais retentativa automática)
pending | failed → cancelled
dead | failed | cancelled → pending    (reprocessamento manual)
```

Toda transição é registrada na tabela `events` (append-only — não há código
que edite ou apague eventos). `transition()` retorna `null` quando a
transição não é permitida (a API responde 409, nunca "sucesso" falso).

## Idempotência

`POST /v1/jobs` aceita `idempotency_key`: criar duas vezes com a mesma chave
devolve a mesma tarefa (a segunda criação não duplica). A unicidade é
garantida pelo banco (`idempotency_key TEXT UNIQUE`), não só pela aplicação.

## Retentativa e DLQ

- Falha de uma tentativa → `failed` com `run_at` = agora + backoff
  exponencial com jitter (±20%), até `max_attempts`.
- Tentativas esgotadas → `dead` (DLQ): sem mais retentativa automática.
- Da DLQ, o operador reprocessa manualmente (`dead → pending`).
- O `claimNext` só seleciona `pending` e `failed` com `run_at <= now`,
  e incrementa `attempts` na mesma transação da reivindicação.

## Segurança (resumo — ver THREAT-MODEL.md)

- API key por requisição (exceto `/health`); chave gerada com
  `randomBytes(32)`, gravada com permissão 0600 e comparada com
  `timingSafeEqual`.
- SSRF: `assertPublicUrl` antes de qualquer fetch do `http-call`
  (ver `docs/adversarial-test.md`, vetores 1–6 e 18–20).
- Validação Zod em toda entrada; SQL parametrizado (nunca concatena);
  payload com teto de 64 KB e body de 1 MB; rate limit com 429 +
  `Retry-After`.
- Risco residual conhecido: TOCTOU de DNS no `http-call` (exceção E1 no
  THREAT-MODEL) — mitigação futura: proxy de egresso.

## Testes

- `tests/adversarial.test.ts` — 20 vetores A21 (SSRF, injeção, payload
  gigante, JSON malformado, transições inválidas, enumeração, rate limit).
- `npm test` roda a suíte inteira (vitest); `npm run build` compila
  (`tsc`); o CI roda lint-test, audit, docker, gitleaks, semgrep, codeql,
  zizmor e dependency-review. Não há job ZAP porque o projeto não tem
  site publicado.
