# Política de Segurança — fila-tarefas

## Como reportar uma vulnerabilidade

**Não abra uma issue pública.** Envie um e-mail para **victorduarterabelo@gmail.com** com o assunto `[SECURITY] fila-tarefas — <resumo>`, descrevendo o problema, como reproduzir e o impacto estimado.

- **Prazo de resposta:** até 5 dias úteis para o primeiro retorno; correção de vulnerabilidade crítica (P0) em até 24 h após a confirmação.
- **O que não reportar como vulnerabilidade:** a chave de API gerada automaticamente no boot (é o comportamento documentado — fixe `FILA_API_KEY` em produção); a limitação TOCTOU de DNS do `http-call` (já documentada no THREAT-MODEL como risco aceito).

## O que o projeto faz com dados

- **Dados armazenados:** tarefas enfileiradas (tipo, payload JSON, prioridade, tentativas, erros, resultado) e eventos de auditoria — tudo no SQLite local (`FILA_DB_PATH`). Nada é enviado para nenhum servidor externo.
- **O `http-call` busca URLs fornecidas pelo usuário** — com proteção SSRF (só destino público). O conteúdo buscado é truncado em 64 KB e gravado como `result` da tarefa.
- **Logs:** só id, tipo e estado da tarefa. Nunca payload, nunca chave de API, nunca dado pessoal.
- **Sem dado pessoal por desenho:** o payload é definido por quem enfileira. Não coloque dado pessoal (CPF, e-mail, senha) no payload — o log de erro e o painel exibiriam parte dele. Se precisar processar dado pessoal, anonimize antes de enfileirar (LGPD — minimização).
- **Sem telemetria, sem analytics, sem cookies.** O painel guarda a chave de API só em `sessionStorage`.

## Superfície de ataque (resumo)

| Superfície | Proteção |
|---|---|
| API REST (`/v1/*`) | Chave de API + rate limit + validação Zod + limite de payload |
| Worker (handlers) | Só handlers registrados; timeout por tarefa; sem execução de código do payload |
| `http-call` | Proteção SSRF (IP público apenas) + timeout + resposta truncada |
| Painel (`/panel/`) | CSP restritiva, sem dependência externa, sem `unsafe-inline` |
| Banco (SQLite) | Consultas parametrizadas; arquivo local, fora da raiz web |
| CI / supply chain | Gitleaks, npm audit, Trivy, Semgrep + SARIF, dependency review, Actions por SHA, Scorecard |

O modelo de ameaça completo — incluindo riscos aceitos e exceções — está em [THREAT-MODEL.md](THREAT-MODEL.md).

## Plano de resposta a incidente

O plano completo está em [INCIDENT-RESPONSE.md](INCIDENT-RESPONSE.md) — triagem, contenção por cenário (chave vazada, banco exposto, SSRF via `http-call`, imagem vulnerável, painel alterado), comunicação e post-mortem. Resumo:

1. **Quem age:** o mantenedor (Manoel Victor Duarte).
2. **Conter:** revogar/rodar a `FILA_API_KEY` (trocar a variável de ambiente e reiniciar); se o banco foi exposto, isolar o host e preservar o arquivo para análise.
3. **Prazo:** P0 (vazamento de chave, execução indevida) em até 24 h; demais em até 5 dias úteis.
4. **Comunicar:** quem usa o projeto é avisado pela issue de segurança do repositório (após a correção) e pelo e-mail do reporte.
5. **Registrar:** post-mortem curto no THREAT-MODEL (o que aconteceu, o que foi corrigido, o que mudou no checklist).
