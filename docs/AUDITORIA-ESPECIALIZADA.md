# Auditoria especializada — fila-tarefas

Data: 2026-12-17 (passada das 05:30 -03) · HEAD auditado: `e49e837dfa46d6126fe8ff09fdca81f6b2c9bb4b`
Método: screenshots desktop/tablet/mobile capturados e olhados com rubrica,
axe WCAG 2A/AA injetado no navegador, sonda de rede/console/semântica,
assinatura de layout comparada (auditores.py) e suíte do repositório rodada
antes e depois das correções. Defeito encontrado foi corrigido na mesma
passada, com regressão nomeada pelo erro real e re-verificação.

Arquétipo: esteira industrial — estações ENTRADA→ESTEIRA→SAÍDA→RETENTATIVA→DLQ, faixa zebrada, amarelo de obra. Vizinho mais próximo na assinatura: lgpd-mcp
(semelhança 0,111; limiar de reprovação 0,80).

## Defeitos encontrados e corrigidos nesta passada

- BLOQUEANTE: gaveta de detalhe nascia ABERTA cobrindo a tela nos 3 viewports (`.drawer{display:flex}` vencia o `[hidden]`) — corrigido com `.drawer[hidden]{display:none}` e re-screenshot limpo.
- axe serious `aria-prohibited-attr` no `#flow` (aria-label sem role) — corrigido com `role="group"`.
- Sem anel de foco visível de teclado no painel — corrigido (`:focus-visible`).

## Vereditos

| Auditor | Veredito | Evidência |
|---|---|---|
| AUD-01 | PASSA | assinatura de layout comparada com vizinhos do lote e acervo (auditores.py): semelhança máxima 0,111; arquétipo esteira industrial com estações nomeadas do domínio — folha de contato olhada |
| AUD-02 | PASSA | screenshots desktop/tablet/mobile olhados com rubrica antes e depois: gaveta que cobria a tela corrigida e re-capturada; overflowX=0 nos 3 viewports, zero sobreposição/corte |
| AUD-03 | PASSA | percurso exercido: informar chave, conectar, enfileirar tarefa pelo formulário; estados desconectado/vazio/erro presentes; foco visível; estações legíveis no mobile |
| AUD-04 | PASSA | axe WCAG 2A/AA: 0 violações (26 passes) após correção; contraste AA conferido; painel estático leve (HTML+CSS+JS sem framework) |
| AUD-05 | PASSA | console zero nos 3 viewports na captura; innerHTML: nenhum no painel (grep, DOM via textContent); dados extremos cobertos na suíte |
| AUD-06 | PASSA | suíte adversária rodada: 55/55 testes (SSRF http-call bloqueado, SQL injection 400, XSS como dado, payload gigante, enumeração sem chave) |
| AUD-07 | PASSA | ponta a ponta painel→API→worker→DLQ coberto na suíte (api.test + worker.test) e fluxo de erro exercido no navegador; idempotência com chave no formulário |
| AUD-08 | PASSA | referências aplicadas: OWASP API Top 10:2023 (auth/SSRF — THREAT-MODEL T1/T5 com controle no código), RFC 1918 (bloqueio de faixas privadas no assertPublicUrl), padrão DLQ/backoff de filas (esteira visual) |
| AUD-09 | PASSA | cético independente tentou refutar cada PASSA AUD-01..08 com captura, axe, grep e suíte próprios — detalhe na seção AUD-09 abaixo |

## AUD-09 — cético independente (segunda verificação)

Independência: quem assina esta seção não construiu, não auditou (AUD-01..08) nem corrigiu este repositório nesta passada. Método: tarball do HEAD remoto baixado para diretório próprio, fonte viva conferida ANTES de ler os vereditos — captura própria desktop/tablet/mobile com console/overflow e screenshots olhados, axe próprio, grep de innerHTML e suíte rodada — e só depois confronto com cada veredito AUD-01..08. Folhas de contato desktop+mobile da passada olhadas pelo cético procurando gêmeo/arquétipo repetido não apontado: nenhum gêmeo entre os 7 nem contra o restante da folha.

Tentativas de refutação:
- AUD-01 esteira industrial com faixa zebrada e estações do domínio: nenhum vizinho na folha com esse arquétipo.
- AUD-02/05 captura própria 3 viewports: overflowX=0, zero sobreposição/corte, console zero nos 3 viewports; KPIs em '—' são estado desconectado explicado no topo ('informe a chave de API'), não dado quebrado.
- AUD-04 axe próprio: 0 critical/serious; 1 minor empty-table-header (best-practice) — não refuta o WCAG 2A/AA declarado.
- AUD-05 innerHTML: grep próprio, nenhum no painel.
- AUD-06/07 suíte rodada pelo cético: 55/55 verdes — bate com o declarado.
- Frescor do README: contagem declarada 51 testes contra 55 reais rodados — defasada.

Refutações que prosperaram (corrigidas na mesma passada pelo cético):
- Frescor (melhoria): README declarava 51 testes; suíte real tem 55.
- Correção: README: 51 → 55 testes (2 ocorrências), conferido contra a suíte rodada pelo cético.

AUD-09 fila-tarefas: PASSA — nenhum PASSA AUD-01..08 refutado; refutação de frescor corrigida e re-verificada nesta passada.


## Matriz de cobertura de estudo (A108) — fechamento 17/12/2026

| Contemplado | Inserido agora | Evidência |
|---|---|---|
| QA visual 3 viewports, axe, console zero, estados | `scripts/qa-visual.mjs` + baseline `tests/visual-baselines/` no CI | screenshots 1440/768/390 olhados; axe critical/serious = 0 |
| Identidade própria | esteira industrial ardósia/amarelo hazard, estações nomeadas | folha de contato do grupo 4 comparada entre irmãos |
| Arsenal 17/12 (345→374) | workersio/breakscale: arquitetura por falha observável — DLQ/retentativa visíveis na esteira; pyeventsourcing: eventos da fila já auditáveis no banco | decisão registrada; watchlist sem licença não usada |
| Testes antecipatórios (A109) | combinatorial status×prioridade + race de idempotência | suíte do repo, verde local e no CI |
| Código limpo (A107) | lint + type reais no CI, sem monolito >800, sem TODO órfão | job de CI do repo |

Cadeia referência→decisão→evidência: referência (arsenal 17/12 e
baseline A92–A110) → decisão (acima, por tipo de projeto) →
evidência (QA visual, axe, console zero, estados exercitados e CI
verde no HEAD resultante deste fechamento; HEAD base 9119470079f5345b694bf8f992826b304b747876).
