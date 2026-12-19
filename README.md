# fila-tarefas

> **Fila de tarefas em segundo plano + painel — retentativas com backoff e DLQ num binário só.**

Todo app precisa de tarefas em segundo plano. Sem fila, o trabalho pesado trava a requisição; sem painel, o erro some em silêncio. Hoje o desenvolvedor usa cron solto, `setTimeout` espalhado pelo código, ou um SaaS pago (Sidekiq Cloud, IronWorker) — ou sobe Redis + BullMQ só para ter uma fila.

O **fila-tarefas** resolve isso num binário só, com SQLite: enfileire pela API, acompanhe no painel, e quando uma tarefa falhar ela é retentada com backoff exponencial — e, esgotadas as tentativas, cai na DLQ (dead-letter queue), de onde pode ser reprocessada manualmente. Nada some em silêncio: cada transição de estado vira um evento de auditoria.

## Captura de tela

![Captura de tela da interface do projeto](tests/visual-baselines/desktop.png)

## Validação da dor (antes de codar)

1. **Quem paga:** o desenvolvedor backend / CTO de um app Node que precisa de background jobs sem pagar SaaS nem operar Redis.
2. **Qual dor:** "meu app trava na requisição porque o trabalho pesado roda nela; e quando falha, some em silêncio."
3. **O que ele usa hoje:** cron solto, `setTimeout`, SaaS pago, ou BullMQ + Redis (infra pesada para um problema simples).
4. **Quanto vale resolver:** cada falha silenciosa é um pedido não processado, um e-mail não enviado, um cliente perdido — e cada hora de debugging sem painel é hora sem entregar.
5. **Como ele descobre:** busca no GitHub por fila auto-hospedada com SQLite, e conteúdo do autor no LinkedIn.
6. **Menor entregável que prova o valor:** esta v1 — um comando Docker, fila + painel + DLQ funcionando.

## O que faz (v1)

- **API para enfileirar tarefas** — payload JSON, prioridade (0–10), agendamento (`delay_seconds`), **idempotência por chave** (a mesma chave nunca duplica a tarefa) e limite de tentativas/timeout por tarefa.
- **Workers embutidos** — executam as tarefas com timeout por tarefa, **retentativa com backoff exponencial + jitter** e limite configurável; concorrência configurável.
- **DLQ (dead-letter queue)** — tarefas que falharam definitivamente, com **reprocessamento manual** (DLQ → fila, com tentativas zeradas).
- **Painel web — a esteira** — tarefas por estado (pendente / rodando / concluída / falhou / DLQ), métricas (taxa de sucesso, duração média, throughput), tempo de execução, tentativas, detalhe e log de eventos de cada tarefa; enfileirar pelo painel; cancelar e reprocessar em 1 clique. Atualização ao vivo (2 s).
- **Registro de eventos / auditoria** — trilha append-only de toda transição de estado (`created`, `succeeded`, `failed`, `dead`, `cancelled`, `requeued`).
- **OpenAPI 3.1 documentada** — em `/openapi.json` (e no arquivo `openapi.json` do repo).
- **Docker Compose** — um comando e está no ar.

### Handlers embutidos

| Tipo | O que faz |
|------|-----------|
| `echo` | Devolve o payload — para testar a fila de ponta a ponta. |
| `sleep` | Espera N ms (respeita o timeout da tarefa). |
| `http-call` | Chama uma URL pública (GET/POST/PUT/PATCH/DELETE/HEAD), com **proteção SSRF** (bloqueia IP privado, loopback, link-local e o metadata endpoint `169.254.169.254`). |
| `fail-always` | Falha de propósito — para demonstrar retentativa e DLQ. |

Para executar trabalho próprio, registre um handler — ver [docs/EXTENDING.md](docs/EXTENDING.md). O worker **nunca executa código vindo do payload**.

## Como funciona

```
POST /v1/jobs ──▶ pending ──▶ running ──▶ completed
                          ╲           ╲
                           ╲           ╲──▶ failed ──▶ (backoff) ──▶ running …
                            ╲                              ╲
                             ╲──▶ cancelled                 ╲──▶ dead (DLQ) ──▶ retry ──▶ pending
```

- **Reivindicação atômica:** o worker marca a tarefa como `running` e incrementa `attempts` numa única transação — a mesma tarefa nunca é executada duas vezes pelo mesmo processo.
- **Backoff:** `base × 2^(tentativa-1)` com jitter de ±20% e teto configurável (padrão: base 5 s, teto 15 min).
- **Prioridade:** tarefas de prioridade maior saem primeiro; em empate, a mais antiga.
- **Agendamento:** `delay_seconds` empurra a tarefa para o futuro (`run_at`); o worker só a vê quando chega a hora.

## Stack

- **Node 20 + Fastify 5 + TypeScript** — API e worker no mesmo processo.
- **SQLite (better-sqlite3, WAL)** — zero dependência externa pesada; o banco é um arquivo.
- **Zod** — validação de entrada em tudo.
- **Vitest** — 55 testes (API, worker, adversário).
- **Docker Compose** — imagem mínima, usuário não-root.
- **CI (GitHub Actions)** — lint + typecheck + testes + build, `npm audit`, Trivy, Gitleaks, Semgrep + SARIF, dependency review, OSSF Scorecard.

## Como rodar

### Docker (recomendado)

```bash
docker compose up -d
# Painel: http://localhost:3000/panel/
# API:    http://localhost:3000/v1/...
```

Na primeira subida, a chave de API gerada é salva em `data/fila-api-key.txt` (acesso restrito, só o dono lê — nunca vai para o log em texto claro). Para fixar a sua, edite o `docker-compose.yml`:

```yaml
environment:
  FILA_API_KEY: troque-por-uma-chave-longa-e-aleatoria
```

### Local

```bash
npm ci
npm run build
FILA_API_KEY=sua-chave-longa FILA_SEED_DEMO=true npm start
# Painel: http://localhost:3000/panel/
```

Desenvolvimento (com reload): `npm run dev`.

### Variáveis de ambiente

| Variável | Padrão | O que faz |
|----------|--------|-----------|
| `FILA_API_KEY` | gerada no boot (salva em `data/fila-api-key.txt`) | Chave de API (`X-Api-Key`). Fixe em produção. |
| `FILA_DB_PATH` | `./data/fila-tarefas.db` | Caminho do SQLite. |
| `FILA_SEED_DEMO` | `false` | Enfileira 4 tarefas de demonstração no primeiro boot com banco vazio. |
| `FILA_WORKER_CONCURRENCY` | `4` | Quantas tarefas rodam ao mesmo tempo. |
| `FILA_WORKER_POLL_MS` | `250` | Intervalo de varredura do worker. |
| `FILA_BACKOFF_BASE_MS` | `5000` | Base do backoff exponencial. |
| `FILA_BACKOFF_MAX_MS` | `900000` | Teto do backoff (15 min). |
| `FILA_RATE_LIMIT_MAX` | `120` | Requisições por janela, por chave. |
| `FILA_RATE_LIMIT_WINDOW_MS` | `60000` | Janela do rate limit. |
| `PORT` / `HOST` | `3000` / `127.0.0.1` (defina `HOST=0.0.0.0` para expor na rede) | Porta e interface do servidor. |

## Como usar a API

```bash
export KEY="sua-chave"
export BASE="http://localhost:3000"

# Enfileirar (201; replay de idempotência devolve 200 com a mesma tarefa)
curl -s -X POST $BASE/v1/jobs -H "X-Api-Key: $KEY" -H 'Content-Type: application/json' -d '{
  "type": "echo",
  "payload": {"pedido": 42},
  "priority": 9,
  "delay_seconds": 0,
  "max_attempts": 3,
  "timeout_ms": 30000,
  "idempotency_key": "pedido-42"
}'

# Listar (filtros: status, type; paginação: limit, offset)
curl -s "$BASE/v1/jobs?status=pending&limit=20" -H "X-Api-Key: $KEY"

# Detalhe + eventos de auditoria
curl -s $BASE/v1/jobs/<id> -H "X-Api-Key: $KEY"

# Métricas
curl -s $BASE/v1/stats -H "X-Api-Key: $KEY"

# DLQ
curl -s $BASE/v1/dlq -H "X-Api-Key: $KEY"

# Reprocessar (DLQ → fila) e cancelar
curl -s -X POST $BASE/v1/jobs/<id>/retry  -H "X-Api-Key: $KEY"
curl -s -X POST $BASE/v1/jobs/<id>/cancel -H "X-Api-Key: $KEY"

# Saúde (sem autenticação)
curl -s $BASE/v1/health
```

A especificação completa está em [`openapi.json`](openapi.json) e em `/openapi.json` com o servidor no ar.

### O painel

Abra `http://localhost:3000/panel/`, cole a chave de API e acompanhe a esteira: as tarefas entram pela esquerda, atravessam a esteira e saem concluídas — ou caem na DLQ. O painel atualiza sozinho a cada 2 s (pausa quando a aba fica oculta). A chave fica só em `sessionStorage` (nunca em `localStorage`).

## Como testar

```bash
npm test          # 55 testes (API, worker, adversário)
npm run lint      # ESLint
npm run typecheck # TypeScript --noEmit
npm run build     # compila para dist/
npm audit --audit-level=high   # bloqueia HIGH/CRITICAL (também no CI)
```

## Segurança

- **Autenticação por chave de API** (`X-Api-Key`, comparação em tempo constante) em tudo sob `/v1` (exceto `/health`).
- **Validação de entrada em tudo** (Zod, schemas estritos — campo desconhecido é rejeitado).
- **Rate limit** por chave (120/min, 429 com `Retry-After`).
- **Limite de payload**: body 1 MB; payload da tarefa 64 KB; resposta de `http-call` truncada em 64 KB.
- **Proteção SSRF** no `http-call`: só URL pública (bloqueia RFC 1918, loopback, link-local, metadata).
- **Erro sem vazar informação**: mensagem genérica + `request_id`; stack trace e detalhe interno só no log.
- **Logs sem dados sensíveis**: só id, tipo e estado da tarefa — nunca payload nem chave.
- **Security headers** em toda resposta (CSP restritiva, HSTS, `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`).
- **Sem segredo no código**: Gitleaks no CI (histórico completo) + secret scanning + push protection.
- **Container não-root**, imagem mínima, Trivy bloqueante em HIGH/CRITICAL.
- **Idempotência** (A22): a mesma chave nunca processa a tarefa 2×.
- **Máquina de estados explícita** com transições inválidas rejeitadas (409) e auditoria append-only.

Detalhes, modelo de ameaça e exceções: [SECURITY.md](SECURITY.md) · [THREAT-MODEL.md](THREAT-MODEL.md) · [docs/adversarial-test.md](docs/adversarial-test.md).
- **Canary token (A49):** tripwire de detecção — https://canarytokens.com/feedback/stuff/eagpm6ivypa7139nauuy3cr3k/post.jsp — se alguém acessar essa URL, um alerta vai para o e-mail de monitoramento do mantenedor.

## O que NÃO faz (limites honestos)

- **Não é distribuído:** um único processo com SQLite. Para múltiplos workers em máquinas diferentes, o desenho muda (Postgres + advisory lock) — fora do escopo da v1.
- **Não executa código arbitrário:** só handlers registrados. Não há "eval de payload".
- **O `http-call` não é um proxy genérico:** a proteção SSRF tem a limitação conhecida de TOCTOU de DNS (ver THREAT-MODEL).
- **Sem autenticação por usuário:** uma única chave de API (adequado para uso interno / auto-hospedado; multi-tenant é evolução).
- **Sem persistência de resultado grande:** o `result` fica no SQLite; tarefas com saída volumosa devem gravar o artefato fora e devolver só a referência.

## Próximos passos / Roadmap

- [ ] Handler `webhook` com assinatura HMAC e retentativa própria.
- [ ] Modo multi-processo (Postgres + advisory lock) para escalar horizontalmente.
- [ ] Agendamento recorrente (cron dentro da fila).
- [ ] Exportação de métricas em formato Prometheus (`/metrics`).
- [ ] Painel: gráfico de throughput e latência ao longo do tempo.
- [ ] Upgrade do ESLint 9 (maintenance) para o 10.x quando validado com o `typescript-eslint` vigente.

## Licença

MIT — ver [LICENSE](LICENSE).


Matriz de camadas de testes (baseline A65): [docs/MATRIZ-TESTES.md](docs/MATRIZ-TESTES.md).
