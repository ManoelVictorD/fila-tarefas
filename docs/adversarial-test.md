# Teste adversário — fila-tarefas (A21)

> Executado em 2026-12-07, antes do primeiro push público, como suíte automatizada em `tests/adversarial.test.ts` (13 vetores) + verificação ao vivo do binário compilado. Nenhum vetor burlado sem correção.

## Vetores tentados e resultado

| # | Vetor | Alvo | Resultado | Correção aplicada |
|---|---|---|---|---|
| 1 | SSRF para `127.0.0.1:9000` via `http-call` | Worker | ✅ BLOQUEADO — fetch nunca executado; tarefa vai para a DLQ com erro "SSRF" | — |
| 2 | SSRF para `169.254.169.254` (metadata) | `assertPublicUrl` | ✅ BLOQUEADO | — |
| 3 | SSRF para `10.0.0.1`, `192.168.0.1`, `localhost` | `assertPublicUrl` | ✅ BLOQUEADO | — |
| 4 | SSRF com protocolo `ftp://` / `gopher://` | `assertPublicUrl` | ✅ BLOQUEADO (só http/https) | — |
| 5 | SSRF com credencial na URL (`user:senha@`) | `assertPublicUrl` | ✅ BLOQUEADO | — |
| 6 | DNS que resolve para IP privado | `assertPublicUrl` | ✅ BLOQUEADO (checa todos os endereços resolvidos) | — |
| 7 | SQL injection no filtro `status` (`' OR '1'='1`) | `GET /v1/jobs` | ✅ BLOQUEADO — 400 (enum Zod, nunca concatena) | — |
| 8 | SQL injection no filtro `type` (`'; DROP TABLE jobs; --`) | `GET /v1/jobs` | ✅ BLOQUEADO — 400 | — |
| 9 | XSS armazenado no payload (`<script>alert(1)</script>`) | API + painel | ✅ BLOQUEADO — devolvido como JSON; painel escapa com `escapeHtml` | — |
| 10 | ID inválido (`1-OR-1=1`) | `GET /v1/jobs/:id` | ✅ BLOQUEADO — 400 de validação, sem vazar detalhe do banco | — |
| 11 | Payload gigante (>64 KB) e body >1 MB | `POST /v1/jobs` | ✅ BLOQUEADO — 400 (payload) / 413 (body) | Handler de erro mapeia `FST_ERR_CTP_BODY_TOO_LARGE` → 413 (antes caía em 500) |
| 12 | JSON malformado | `POST /v1/jobs` | ✅ BLOQUEADO — 400 `invalid_json`, sem crash | Handler mapeia `SyntaxError` do parser → 400 (antes caía em 500) |
| 13 | Cancelar tarefa em execução | `POST /v1/jobs/:id/cancel` | ✅ BLOQUEADO — 409 (transição inválida) | `transition()` retorna null quando não permitida (antes, "já cancelada" parecia sucesso) |
| 14 | Enumeração sem chave (detalhe da tarefa) | `GET /v1/jobs/:id` | ✅ BLOQUEADO — 401, sem revelar o payload | — |
| 15 | Erro interno vazando stack/caminho | Respostas de erro | ✅ BLOQUEADO — resposta genérica + `request_id` | — |
| 16 | Rajada acima do rate limit | `GET /v1/jobs` | ✅ BLOQUEADO — 429 com `Retry-After` | — |
| 17 | Corpo vazio com `content-type: application/json` | `POST /v1/jobs/:id/retry` | ⚠️ ENCONTRADO E CORRIGIDO — o parser padrão do Fastify dava 500; parser customizado trata corpo vazio como `{}` | Parser JSON customizado em `server.ts` |

## Falhas encontradas durante o teste (todas corrigidas antes do push)

1. **Retentativa nunca acontecia** — o `claimNext` só selecionava `pending`; tarefas `failed` aguardando backoff nunca voltavam para a fila. Corrigido: `status IN ('pending','failed') AND run_at <= now`.
2. **Contador de tentativas não avançava** — o `attempts` não era incrementado na reivindicação. Corrigido: `attempts = attempts + 1` na transação de claim.
3. **Transição "já no estado" parecia sucesso** — cancelar uma tarefa já cancelada devolvia 200. Corrigido: `transition()` retorna `null` quando a transição não é permitida → 409.
4. **Erros do parser caíam em 500** — corpo vazio com JSON, JSON malformado e body >1 MB viravam `internal_error`. Corrigido: parser customizado + mapeamento no handler de erro (400/413).

## Risco residual conhecido

- **TOCTOU de DNS no `http-call`** (ver THREAT-MODEL, exceção E1): o IP é checado antes do fetch; um DNS que muda a resposta entre a checagem e a conexão poderia desviar o destino. Mitigação futura: proxy de egresso.

## Como reproduzir

```bash
npm test   # inclui tests/adversarial.test.ts (13 vetores automatizados)
```
