# Runbook de operação: fila-tarefas

Procedimento derivado do README, dos workflows em `.github/workflows/`,
de `docs/SLO.md` e de `docs/ROLLBACK.md` deste repositório. Este
arquivo fica na raiz porque `docs/` entra no orçamento de performance
medido de `scripts/performance-budget.mjs` e a folga atual não comporta
o roteiro lá dentro. O que não existe aqui não entra neste roteiro.

## Escopo

Fila de tarefas em segundo plano com painel, num processo só: API
Fastify, workers embutidos e SQLite em arquivo, com retentativa com
backoff exponencial e DLQ para reprocessamento manual. Sobe por Docker
Compose ou direto com Node; não há Redis nem serviço externo.

## Subida local

Docker, conforme o README:

```bash
docker compose up -d
```

Painel em `http://localhost:3000/panel/` e API em
`http://localhost:3000/v1/`. Na primeira subida a chave de API gerada
fica em `data/fila-api-key.txt`, com acesso restrito ao dono, e nunca
vai para o log em texto claro. Em produção fixe `FILA_API_KEY` no
ambiente em vez de depender da chave gerada.

Sem Docker:

```bash
npm ci
npm run build
npm start
```

Com `FILA_API_KEY` definida no ambiente. Desenvolvimento com reload:
`npm run dev`. As variáveis que importam na operação estão na tabela
do README: `FILA_DB_PATH` para o arquivo SQLite, `FILA_WORKER_CONCURRENCY`,
`FILA_BACKOFF_BASE_MS` e `FILA_BACKOFF_MAX_MS` para a retentativa, e
`PORT` e `HOST` para a escuta, que nasce só em `127.0.0.1`.

## Publicação

Não há deploy automático: o workflow de release dispara em tag
`v*.*.*` e publica os artefatos da release no GitHub; atualizar a
hospedagem é trocar a imagem ou o binário pela release nova e subir de
novo, mantendo o arquivo SQLite e a chave de API. Antes da tag, a
suíte precisa estar verde: `npm test`, `npm run lint`,
`npm run typecheck` e `npm run build`, conforme o README. Faça cópia
do arquivo de `FILA_DB_PATH` antes de atualizar.

## Saúde e verificação

- Sonda sem autenticação: `GET /v1/health`, conforme o README.
- Com a chave: `GET /v1/stats` para métricas e `GET /v1/dlq` para a
  fila de tarefas mortas; no painel, a esteira mostra pendente,
  rodando, concluída, falhou e DLQ, atualizando a cada 2 segundos.
- Alvo de `docs/SLO.md`: orçamento de erro mensal de 1% das
  verificações de uptime; o workflow `Monitoramento (uptime)` roda de
  hora em hora e falha só fecha com recuperação verificada.
- Depois de subir ou atualizar: enfileire uma tarefa `echo` de teste,
  veja ela atravessar a esteira até concluída e confira o evento de
  auditoria no detalhe. Tarefa `fail-always` serve para provar
  retentativa e DLQ em ambiente de teste, nunca em produção.

## Incidente

- Tarefa presa em `running`: confira o timeout dela e os eventos de
  auditoria no detalhe; a reivindicação é atômica, então tarefa
  duplicada pelo mesmo processo indica defeito, não operação normal.
- DLQ crescendo: liste `GET /v1/dlq`, leia o erro de cada tarefa e só
  reprocesse com `POST /v1/jobs/<id>/retry` depois de corrigir a
  causa; reprocessar sem corrigir só queima tentativas de novo.
- Cancelamento é `POST /v1/jobs/<id>/cancel`. Toda transição vira
  evento append-only; use essa trilha para reconstruir o incidente
  antes de mexer no banco.
- `http-call` recusando destino é a proteção SSRF agindo: destino
  privado, loopback ou metadata nunca é liberado por operação.
- Registre o observado, a versão em produção e o horário antes de
  corrigir. Correção entra pelo fluxo normal, com CI verde, nunca por
  edição direta no banco SQLite.
- Vulnerabilidade ou segredo exposto nunca vai para issue pública:
  siga o canal privado de `SECURITY.md` e `INCIDENT-RESPONSE.md`. Se a
  chave de API vazar, troque `FILA_API_KEY` e suba de novo.

## Rollback

Conforme `docs/ROLLBACK.md`:

1. Identifique a última release ou tag boa em GitHub Releases.
2. Restaure o artefato dela, imagem ou binário da release, sem tocar
   o dado do usuário: o arquivo SQLite e a chave ficam como estão.
3. Verifique depois da restauração: `GET /v1/health` respondendo,
   painel abrindo com a esteira, tarefa `echo` de teste concluindo e
   suíte verde no commit restaurado.
4. Registre causa e correção no `CHANGELOG.md` antes de nova release.
5. Exercite este roteiro a cada release maior.

## Contatos e papéis

- Mantenedor: conta `ManoelVictorD` no GitHub, dona deste repositório.
- Dúvida de uso e bug: templates de issue do repositório, sem dado
  pessoal nem segredo, conforme `SUPPORT.md`.
- Segurança: somente o relato privado descrito em `SECURITY.md`.
- Não há plantão, telefone nem e-mail de suporte publicados neste
  repositório; não prometa prazo que não esteja em `SUPPORT.md` ou em
  `docs/SLO.md`.
