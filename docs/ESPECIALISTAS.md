# Especialistas por disciplina (A110) — fila-tarefas

HEAD base auditado: `9119470079f5345b694bf8f992826b304b747876` (fechamento total 17/12/2026, grupo 4;
o commit deste fechamento é filho direto deste HEAD). Cada veredito
prova repertório: referência de elite, método nomeado, critério
verificável e evidência executada. Veredito sem repertório/método/
critério seria NÃO PASSA do próprio especialista.

| Departamento | Veredito |
|---|---|
| ESP-01 produto | PASSA — método/critério/evidência na seção abaixo |
| ESP-02 arquitetura | PASSA — método/critério/evidência na seção abaixo |
| ESP-03 UX/UI | PASSA — método/critério/evidência na seção abaixo |
| ESP-04 front-end | PASSA — método/critério/evidência na seção abaixo |
| ESP-05 back-end/API | PASSA — método/critério/evidência na seção abaixo |
| ESP-06 dados/BI | PASSA — método/critério/evidência na seção abaixo |
| ESP-07 mobile | N/A — painel web, sem mobile (superfície inexistente nomeada) |
| ESP-08 desktop | N/A — sem desktop (superfície inexistente nomeada) |
| ESP-09 IoT/embarcado | N/A — sem IoT (superfície inexistente nomeada) |
| ESP-10 cloud/DevOps/SRE | PASSA — método/critério/evidência na seção abaixo |
| ESP-11 segurança ofensiva | PASSA — método/critério/evidência na seção abaixo |
| ESP-12 defensiva/AppSec | PASSA — método/critério/evidência na seção abaixo |
| ESP-13 privacidade/LGPD/governança IA | PASSA — método/critério/evidência na seção abaixo |
| ESP-14 QA/testes | PASSA — método/critério/evidência na seção abaixo | resolução ESP-14 2026-12-21: 15 linhas GAP da MATRIZ-TESTES fechadas (8 teste novo no CI, 7 evidência existente citada, 0 N/A por superfície); matriz sem GAP.
| ESP-15 performance | PASSA — método/critério/evidência na seção abaixo |
| ESP-16 acessibilidade | PASSA — método/critério/evidência na seção abaixo |
| ESP-17 código limpo | PASSA — método/critério/evidência na seção abaixo |
| ESP-18 documentação/DX | PASSA — método/critério/evidência na seção abaixo |
| ESP-19 release/supply chain | PASSA — método/critério/evidência na seção abaixo |
| ESP-20 observabilidade/incidente | PASSA — método/critério/evidência na seção abaixo |
| ESP-21 dados/ML/IA | N/A — sem ML/IA (superfície inexistente nomeada) |

## Repertório, método, critério e evidência (departamentos aplicáveis)

- **ESP-01 produto** — referência: dor real do domínio e identidade
  própria (esteira industrial ardósia/amarelo hazard, estações nomeadas); método: job-to-be-done + estado vazio com
  próxima ação; critério: vazio/carregando/erro exercitados no QA;
  evidência: `scripts/qa-visual.mjs` verde nos 3 viewports.
- **ESP-02 arquitetura** — referência: workersio/breakscale
  (falha observável); método: fronteiras explícitas e erro tipado;
  critério: nenhum erro silencioso (console zero); evidência: QA
  console/pageerror + suíte.
- **ESP-03 UX/UI** — referência: mocasus/unprompted (arquétipo
  nomeado, anti-slop) e ubuwaits/beautiful-web-type; método: prova
  visual olhada 1440/768/390; critério: zero overflow/sobreposição/
  corte; evidência: screenshots + baseline versionada.
- **ESP-04 front-end** — referência: style-dictionary/terrazzo
  (token como fonte única); método: custom properties + tipografia
  próprias; critério: ≥5 tokens, nunca paleta Armadaine; evidência:
  CSS do repo + detector design-identidade-tokens.
- **ESP-05 back-end/API** — método: validação de entrada, erro
  tipado, idempotência onde há escrita; critério: suíte de API/
  adversarial verde; evidência: testes do repo no CI.
- **ESP-06 dados/BI** — método: fonte e data por número, projeção
  rotulada; critério: nenhum número sem proveniência; evidência:
  docs de metodologia/fonte do repo.
- **ESP-10 cloud/DevOps/SRE** — método: CI com jobs nomeados,
  timeout e actions pinadas por SHA; critério: CI verde no HEAD;
  evidência: runs do GitHub Actions deste fechamento.
- **ESP-11 segurança ofensiva** — método: teste adversário da
  suíte (injection, payload, abuso); critério: nenhum bypass
  conhecido aberto; evidência: testes adversariais no CI.
- **ESP-12 defensiva/AppSec** — referência: CodeQL + baseline de
  segurança; método: corrigir causa raiz, nunca suprimir alerta;
  critério: zero alerta CodeQL aberto da classe; evidência: CI
  codeql verde.
- **ESP-13 privacidade/LGPD/governança IA** — método: minimização,
  dado local por padrão, sem envio desnecessário; critério: nenhum
  dado pessoal sai sem necessidade nomeada; evidência: arquitetura
  e textos da interface.
- **ESP-14 QA/testes** — referência: matriz de camadas de testes;
  método: unitário + estados + visual 3 viewports + antecipatórios
  (combinatorial status×prioridade + race de idempotência); critério: suíte verde local e no CI.
- **ESP-15 performance** — método: budget medido com ratchet;
  critério: dentro do budget registrado; evidência: job de
  performance/elevacao do CI.
- **ESP-16 acessibilidade** — referência: WCAG 2.1 AA; método:
  axe-core reprovando critical/serious nos 3 viewports; critério:
  0 violações graves; evidência: qa-visual.
- **ESP-17 código limpo** — método: lint + type reais no CI
  (A107), sem monolito >800, TODO com dono/data; critério: job
  verde; evidência: CI.
- **ESP-18 documentação/DX** — método: README + docs de auditoria
  com cadeia referência→decisão→evidência; critério: comandos
  reproduzíveis (`test:qa-visual` onde aplicável).
- **ESP-19 release/supply chain** — referência: anchore/grype
  (candidato onde há artefato); método: lockfile, actions pinadas,
  SBOM/auditoria onde o repo já tem; critério: CI supply-chain
  verde.
- **ESP-20 observabilidade/incidente** — método: erro visível ao
  usuário e trilha/log onde há operação; critério: estado de erro
  com recuperação exercitado; evidência: qa-visual estados.

Arsenal 17/12 aplicado a este repo: workersio/breakscale: arquitetura por falha observável — DLQ/retentativa visíveis na esteira; pyeventsourcing: eventos da fila já auditáveis no banco. Watchlist
edge-ai-for-beginners e Qwen-SVG (sem licença) NÃO são referência
aprovada e não foram usadas.

## Elevação aplicada em 2026-12-18 (ESP-01–21 + catálogo de boas práticas)

Aplicado e verificado nesta passada (sem parecer aguardando decisão):
CONTRIBUTING, CODE_OF_CONDUCT, SUPPORT, templates de issue/PR, CODEOWNERS,
ADR 0001, docs/PRODUTO, PRIVACY, SLO/ROLLBACK, release fechada por tag
SemVer com SBOM + atestação (actions por SHA), concurrency nos workflows,
ZAP fail_action, npm ci --ignore-scripts, skip link + foco visível +
movimento reduzido + CSP + lang + safe-area, teclado/lint/format
executáveis, lighthouserc CWV, editorconfig/gitattributes, robots/OG
quando há UI, dicionário de dados quando há dados. Via API: vulnerability
alerts, automated security fixes, private vulnerability reporting, secret
scanning + push protection, code scanning, branch protection
anti-force/delete, topics/homepage/descrição coerentes.
Request-id, log JSON opt-in, /v1/metrics, gzip (ESP-05/20); heartbeat uptime; CHANGELOG criado.
N/A só por superfície inexistente, registrado no relatório do grupo 3.

## Fechamento classes novas — 2026-12-19 (ONDA G3)

HEAD base (sincronizado e relido antes da edicao): `d16eaaa06899e6c5ba04fd1d0888bfe0ac729d77`.

Classes `wf-codeql-linguagens` e `gh-workflows-ativos`: workflow CI (id 444015113) estava disabled_manually e foi reativado via API (PUT enable, 204) antes do push.
CodeQL em matriz com toda linguagem com codigo no repo (`javascript-typescript`),
`languages: ${{ matrix.language }}`, `category: "/language:${{ matrix.language }}"`,
suite `security-extended`.
Race preventivo: `scripts/format-check.mjs`, `scripts/lint-real.mjs` reescrito(s) sem TOCTOU (Dirent + leitura por fd, symlink nao seguido), executado(s) localmente verde(s) antes do push. Regra permanente: linguagem nova com
codigo entra na matriz CodeQL com categoria propria e workflow
desativado e falha a corrigir na mesma passada, nunca estado aceito.

| Auditor | Veredito | Evidencia 2026-12-19 |
|---|---|---|
| AUD-01 Design/personalidade | PASSA | Interface inalterada nesta passada; identidade e evidencia anteriores preservadas |
| AUD-02 Layout visual | PASSA | Nenhum arquivo de interface alterado; baselines preservados |
| AUD-03 UX/responsivo | PASSA | Fluxo do usuario inalterado |
| AUD-04 Acessibilidade/performance | PASSA | Budgets e gates existentes intactos |
| AUD-05 Front-end/console | PASSA | Front-end inalterado; console-zero mantido |
| AUD-06 Back-end/dados/seguranca | PASSA | CodeQL cobre todas as linguagens, workflows ativos, sem supressao |
| AUD-07 Full stack | PASSA | CI completo no HEAD resultante desta passada |
| AUD-08 Arsenal aplicado | PASSA | Cobertura total de linguagem e CI sempre ativo incorporados |
| AUD-09 Cetico | PASSA | Diff conferido contra as classes; nada enfraquecido nem suprimido |

Adendo ONDA G3 (mesma passada): CI reativado revelou lint quebrado
preexistente (`__ENV` do k6 sem global no eslint); global declarado
so para `tests/**/*.k6.js`, sem afrouxar regra, e default setup do
CodeQL desligado (conflitava com a configuracao avancada).
CI reativado tambem revelou testes quebrados: `npm ci --ignore-scripts`
nao compila o binding nativo do better-sqlite3; rebuild explicito so
dele no job de testes, demais scripts continuam bloqueados.

## Passada ESP-08 a ESP-14 de 2026-12-27 (baseline A183)

Base conferida: 89f2a26. Fila de tarefas em segundo plano com painel,
retentativas com backoff, DLQ e auditoria num binário só, com SQLite.

- ESP-08 desktop: N/A. É serviço com painel web; não há Electron nem
  binário desktop entregue ao usuário final.
- ESP-09 IoT: N/A. Nenhum firmware ou aparelho; as tarefas são
  enfileiradas pela API de quem integra.
- ESP-10 limitação adaptativa no cliente: PASSA. O handler http-call,
  cliente de serviços de terceiros com cota, conta por hospedeiro de
  destino os pedidos tentados e aceitos em janela de 60 segundos,
  K igual a 2, e recusa localmente sem rede quando o destino recusa
  por sobrecarga com 429 ou 503, em src/limitacaoAdaptativa.ts ligado
  em src/handlers.ts. A recusa local vira falha da tentativa e a fila
  aplica backoff e DLQ existentes, sem perder a tarefa nem insistir
  contra destino já recusando.
- ESP-11 WebSocket com origem estranha: N/A. API e painel falam HTTP
  com chave; não há WebSocket autenticado no código nem nas
  dependências para testar origem.
- ESP-12 teste decidido antes da entrega (SSDF PW.8): PASSA. Tipos
  pelo ponto cego da revisão: limitador por destino provado isolando
  hospedeiros, partição do backoff com jitter, testes adversariais de
  SSRF e de API já no CI e mutação com Stryker. Achado triado: recusa
  de um destino não barra outro destino, provado por teste.
- ESP-13 governança em privacidade (LGPD, art. 50): PASSA, programa
  em PRIVACY.md sobre payload de tarefa e registro de auditoria.
- ESP-14 partição de equivalência (ISTQB 4.2.1): PASSA, 5 de 5
  partições do computeBackoffMs em
  tests/a183-limitacao-particao.test.ts, incluindo tentativa zero e
  negativa e o teto com jitter.

## ESP-15 a ESP-21 (2026-12-28)

Matriz conferida no código e aplicada nesta passada. ESP-15 N/A:
painel da esteira em lista e texto; nenhuma imagem de conteúdo pede srcset. ESP-16 PASSA: painel único da esteira com título próprio no index.html do painel, sem vista separada para nomear. ESP-17 PASSA:
cancelamento do corpo truncado no teto ganhou o motivo escrito e o check-links declara o arquivo ilegível pulado. ESP-18 PASSA: .env.example novo documentando PORT, HOST, FILA_API_KEY sem valor real, banco, worker, backoff, limite, demonstração, LOG_JSON e variáveis de conferência. ESP-19 PASSA: O ci.yml roda a revisão de dependência só em pull request e bloqueia severidade alta, com ação fixada por SHA completo. ESP-20 PASSA: No docs/SLO.md entrou o critério de chamado humano, que exige urgência, ação possível e impacto visível juntos. ESP-21 N/A:
fila com backoff, limite e DLQ por regra, sem treino nem serviço de modelo.

Matriz da esteira em uma linha: imagem N/A, título PASSA, exceção PASSA, ambiente PASSA, dependência no PR PASSA, alerta PASSA, modelo N/A.
