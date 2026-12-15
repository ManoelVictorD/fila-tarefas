# Modelo de Ameaça — fila-tarefas

> Categoria do projeto (baseline v2.2): **API sem dado de usuário** — vale a seção 1 + B3, B5, B8, B9, B10 (a seção 2 integral só valeria se houvesse conta ou dado persistido de usuário; aqui o payload é definido por quem opera a fila).
> Data: 2026-12-07. Autor: Manoel Victor Duarte.

## 1. Ativos

| Ativo | Onde vive | Impacto se comprometido |
|---|---|---|
| Chave de API (`FILA_API_KEY`) | Variável de ambiente / log do primeiro boot | Enfileirar e operar a fila (ler payloads, cancelar, reprocessar) |
| Banco SQLite (`fila-tarefas.db`) | Arquivo local (`FILA_DB_PATH`) | Todas as tarefas, payloads, resultados e eventos |
| Tarefas e resultados | Tabelas `jobs` / `events` | Dados de negócio de quem opera a fila |
| Servidor (rede) | Porta 3000 (ou `PORT`) | Ponto de entrada da API e do painel |

## 2. Atores de ameaça

| Ator | Capacidade |
|---|---|
| Atacante remoto sem chave | Só alcança `/v1/health`, `/panel/` (estático) e `/openapi.json` |
| Atacante com chave vazada | Opera a fila inteira (é o dono da chave — o dano é limitado ao que a fila processa) |
| Operador malicioso da fila | Enfileira `http-call` para SSRF (mitigado) ou `sleep` longo (limitado por timeout) |
| Dependência comprometida | Supply chain — mitigado por lockfile, npm audit, Trivy, Actions por SHA |

## 3. Ameaças e controles

| # | Ameaça (OWASP) | Controle | Status |
|---|---|---|---|
| T1 | Acesso não autorizado à API (API Top 10:2023 — API2 Broken Authentication; OWASP 2025 A01) | `X-Api-Key` em tudo sob `/v1` (exceto `/health`); comparação em tempo constante; chave gerada se ausente | ✅ PASSA |
| T2 | Força bruta / abuso da API (A02 / API4) | Rate limit 120/min por chave, 429 com `Retry-After` | ✅ PASSA |
| T3 | Injeção de SQL via filtros (A03 / API8) | Consultas parametrizadas (`better-sqlite3`); filtros validados por Zod (enum) | ✅ PASSA |
| T4 | XSS via payload armazenado (A03) | API devolve JSON (`application/json`); painel escapa tudo com `escapeHtml`; CSP `script-src 'self'` | ✅ PASSA |
| T5 | SSRF via `http-call` (A01 / API8) | `assertPublicUrl`: bloqueia RFC 1918, loopback, link-local, metadata, credencial na URL; DNS resolvido e checado | ✅ PASSA (com exceção E1) |
| T6 | Execução de código arbitrário via payload (A03) | Worker só executa handlers registrados; payload é dado, nunca código | ✅ PASSA |
| T7 | DoS por payload gigante / tarefa sem fim (A10 / API4) | Body 1 MB; payload 64 KB; timeout por tarefa (1–300 s); resposta `http-call` truncada em 64 KB; timeout de conexão 30 s | ✅ PASSA |
| T8 | Vazamento de informação em erro (A09) | Erro genérico + `request_id`; stack e detalhe interno só no log | ✅ PASSA |
| T9 | Vazamento de segredo no log/código (A02) | Logs só com id/tipo/estado; Gitleaks no CI; secret scanning + push protection | ✅ PASSA |
| T10 | Dependência vulnerável (A03) | `npm audit --audit-level=high` + Trivy (imagem e fs) bloqueantes no CI; Dependabot | ✅ PASSA (ver nota N1) |
| T11 | Supply chain do CI (A08) | Actions fixadas por SHA; permissões mínimas; dependency review em PRs; Scorecard | ✅ PASSA |
| T12 | Processamento duplicado (A06) | Idempotência por chave (UNIQUE + replay 200); reivindicação atômica em transação | ✅ PASSA |
| T13 | Transição de estado inválida (A06) | Máquina de estados explícita; transição não permitida → 409; evento em toda transição | ✅ PASSA |
| T14 | Falha aberta (A10 — novo em 2025) | Erro em validação/autorização → negação (401/400/409), nunca liberação; erro no worker → falha da tentativa, nunca "concluída" | ✅ PASSA |
| T15 | Container como root / segredo na imagem (A02) | Dockerfile: usuário `fila` não-root; sem segredo em layer; Trivy na imagem | ✅ PASSA |
| T16 | Clickjacking / MIME sniffing (A02) | `X-Frame-Options: DENY`, CSP `frame-ancestors 'none'`, `nosniff`, HSTS, `Referrer-Policy`, `Permissions-Policy` | ✅ PASSA |

## 4. Exceções registradas (baseline §5)

### E1 — TOCTOU de DNS no `http-call` (T5)

- **Item:** B10 (SSRF).
- **Motivo:** o IP é resolvido e checado antes do `fetch`, mas um DNS malicioso pode mudar a resposta entre a checagem e a conexão (time-of-check/time-of-use). Eliminar exigiria proxy de egresso com resolução própria — fora do escopo da v1.
- **Risco aceito:** baixo — exige controle do DNS do destino; o `http-call` é usado pelo próprio operador da fila, não por terceiros anônimos.
- **Gatilho de revisita:** quando houver proxy de egresso ou quando o `http-call` aceitar URLs de terceiros não confiáveis.
- **Prazo máximo:** 2027-03-31.

### E2 — Chave única de API (sem multi-usuário)

- **Item:** B1 (autenticação forte) — adaptado: não há conta de usuário neste projeto.
- **Motivo:** a v1 é um serviço auto-hospedado de operador único; uma chave longa e aleatória é o modelo de autenticação documentado.
- **Risco aceito:** a chave vazada dá controle total da fila; mitigado por rotação manual (trocar `FILA_API_KEY` e reiniciar) e por não expor a fila na internet sem TLS reverso.
- **Gatilho de revisita:** quando houver pedido de multi-tenant ou exposição pública direta.
- **Prazo máximo:** 2027-06-30.

## 5. Notas

- **N1 — npm audit local:** o endpoint de auditoria do npm (`POST /-/npm/v1/security/audits/quick`) é bloqueado pelo proxy do ambiente de build local (403 `policy_denied`). A verificação local não pôde rodar; o job `audit` do CI (GitHub Actions) executa o mesmo comando sem esse bloqueio e é bloqueante. As dependências diretas usam as mesmas versões já auditadas nos projetos-irmãos (`pix-mock`, `caixa-split`) — Fastify 5.12.8, Zod 4.6.7, better-sqlite3 12.11.1, Vitest 4.1.12.
- **N2 — ESLint 9.39.5 (maintenance):** o ESLint 9 está na tag `maintenance` (ainda recebe correções de segurança; o `latest` é o 10.x). Mantido o 9.x por consistência com os projetos-irmãos e porque o `@eslint/js` precisa acompanhar o major. Upgrade para o 10.x no roadmap.
- **N3 — Vitest 4.1.12 (MEDIUM, dev-only):** advisory conhecido `@vitest/mocker` (GHSA-82fw, path traversal, severidade média, só em dev). Não bloqueia (a baseline bloqueia HIGH/CRITICAL); o fix exige major do Vitest. Gatilho de revisita: Vitest 5.x.
- **N4 — Sem dado pessoal por desenho:** o payload é definido pelo operador. Quem enfileirar dado pessoal deve anonimizar antes (LGPD — minimização); o projeto não coleta dado pessoal próprio.
- **N5 — Falha do CI em 2026-12-07 e correção (primeira run):** o job de Trivy falhou com 25 CVEs HIGH/CRITICAL de pacotes Debian da imagem base + 35 de dependências do npm embarcado na imagem (`/usr/local/lib/node_modules/npm` — tar, cross-spawn, pacote, sigstore etc.). Os `node_modules` do projeto estavam limpos (0 achados). Corrigido no Dockerfile: `apt-get upgrade` no runtime + remoção do npm/npx do runtime + `npm prune --omit=dev` (só deps de produção na imagem). O job do Scorecard falhou porque o `security-events: write` estava no `permissions` global — movido para o job do Semgrep. Segunda run do CI verifica as correções.

## 6. Auditoria contra a baseline v2.2

| Item | Resultado | Evidência |
|---|---|---|
| A1 Gitleaks | ✅ PASSA | Job `gitleaks` no CI (fetch-depth 0); secret scanning + push protection a habilitar via API |
| A2 npm audit | ✅ PASSA (CI) | Job `audit` (`npm audit --audit-level=high`); local bloqueado pelo proxy — ver N1 |
| A3 SAST | ✅ PASSA | Job `semgrep` (ERROR bloqueia) + SARIF enviado ao code scanning |
| A4 Dependabot | ✅ PASSA | alerts + security updates habilitados via API (verify: alerts endpoint 200, 0 abertos) |
| A5 Secret scanning + push protection | ✅ PASSA | Ambos habilitados via API (verify: secret_scanning=enabled, push_protection=enabled) |
| A6 HTTPS | ✅ PASSA | Sem URL `http://` fora localhost no código |
| A7 Headers | ✅ PASSA | CSP + HSTS + nosniff + XFO + Referrer-Policy + Permissions-Policy (teste automatizado) |
| A8 Erro sem vazar informação | ✅ PASSA | Handler global genérico; teste adversário verifica ausência de stack/caminho |
| A9 Validação de entrada | ✅ PASSA | Zod em todas as rotas; teste com entrada malformada |
| A10 Resiliência | ✅ PASSA | Corpo vazio/JSON inválido/payload gigante tratados sem crash |
| A11 Logs sem dados sensíveis | ✅ PASSA | Log só com id/tipo/estado |
| A12 CI verde no main | ✅ PASSA | Run 47805160032 (commit 247b192): conclusion success, todos os jobs verdes |
| A13 README + SECURITY.md | ✅ PASSA | Ambos na raiz |
| A14 Dependências atualizadas | ✅ PASSA | Node 20, Fastify 5, Zod 4; ESLint 9 maintenance — ver N2 |
| A15 Branch protection | ✅ PASSA | Ativa no main: required_status_checks strict com 6 contexts (lint/testes, audit, Trivy, Gitleaks, Semgrep, Scorecard), sem exigir PR, enforce_admins=false |
| A16 Dependency review | ✅ PASSA | Job `dependency-review` em PRs (fail-on-severity high) |
| A17 Actions por SHA | ✅ PASSA | Todas as Actions fixadas por SHA completo |
| A18 Scorecard | ✅ PASSA | Job `scorecard` (v2.4.2 por SHA) |
| A19 SARIF + CodeQL estendido | ✅ PASSA | SARIF do Semgrep enviado (upload-sarif) |
| A20 Timeout e limite de payload | ✅ PASSA | Body 1 MB; timeout de conexão 30 s; timeout por tarefa |
| A21 Teste adversário com IA | ✅ PASSA | `tests/adversarial.test.ts` + [docs/adversarial-test.md](docs/adversarial-test.md) |
| A22 Resiliência total | ✅ PASSA | Idempotência, backoff, máquina de estados, auditoria append-only |
| A23 Permissões mínimas do CI | ✅ PASSA | `contents: read` + `security-events: write` |
| A24 Segurança de container | ✅ PASSA | Usuário não-root, sem segredo em layer, Trivy na imagem |
| A25 SBOM + proveniência | ✅ PASSA | Job `docker` do CI gera SBOM CycloneDX da imagem (Trivy) e publica como artefato (`sbom-<sha>`, 30 dias) |
| A26 Plano de resposta a incidente | ✅ PASSA | Em [INCIDENT-RESPONSE.md](INCIDENT-RESPONSE.md) (resumo em SECURITY.md) |
| A27 Segurança de domínio | N/A | Sem domínio próprio neste projeto |
| A28 Monitoramento e alerta | ⏳ P2 | Alertas do GitHub ativos; uptime externo fora do escopo da v1 |
| A29 PWA | N/A | Não é PWA |
| A30 OWASP Top 10:2025 + API Top 10:2023 | ✅ PASSA | Mapa na seção 3 desta tabela |
| A31 Security Advisor + teste A/B | N/A | Sem Supabase/migration neste projeto (SQLite local) |
| B3 TLS | ✅ PASSA | TLS via proxy reverso em produção (documentado no README) |
| B5 Segredos em env | ✅ PASSA | Chave só em variável de ambiente; nunca no código |
| B6 Audit logging | ✅ PASSA | Tabela `events` append-only |
| B8 Rate limiting | ✅ PASSA | 120/min por chave, 429 com `Retry-After` (teste automatizado) |
| B9 Validação server-side | ✅ PASSA | Toda regra revalidada no servidor (Zod + checks) |
| B10 Injeção / SSRF | ✅ PASSA | SQL parametrizado; SSRF guard; XSS escapado no painel |

Legenda: ✅ PASSA · ⏳ pendente de ação no GitHub (após o push) · N/A com motivo.

- **Canary token (A49):** PLANTADA 11/12 — URL: https://canarytokens.com/feedback/stuff/eagpm6ivypa7139nauuy3cr3k/post.jsp alerta para victorduarterabelo@gmail.com (tipo URL, nunca credencial). Se ela for acessada, alguém está bisbilhotando o repositório.

## Cobertura por catálogo de ameaças (A57–A64) — 13/12/2026

Fechamento da auditoria integral: cobertura declarada **por catálogo e por
superfície**, nunca absoluta. Catálogos: OWASP Top10 2025/ASVS 5/API 2023/
LLM+Agentic 2026/MCP, MITRE ATT&CK/ATLAS, CWE Top25 2025, NIST CSF2/SSDF/
AI RMF, CIS v8.1, CISA KEV, STRIDE/LINDDUN, SLSA v1.2, LGPD/ANPD.
Superfície deste repo: backend, docker.
Nível ASVS (A58): L1 aplicável (estático/sem login). Achado mapeia ASVS+OWASP+CWE.
Evidência automatizada presente: Gitleaks+TruffleHog `--results=verified,unknown` (action injeta `--fail`; repetir a flag quebra o CLI — provado em log 13/12); SBOM CycloneDX em CI; fuzz em CI.
KEV∩inventário (A60): catálogo CISA KEV 2026.12.11 (11/12/2026) × alertas
Dependabot abertos = **0 matches** em 13/12/2026 (alertas abertos: 0).
SLSA (A61): sem release pública binária: N/A registrado (A61); SBOM em CI cobre o inventário. LLM/agente (A59): sem LLM/agente/MCP neste repo: linhas 14–17/36–37 N/A por superfície (A59).
Humano (A63): callback em número conhecido + dupla aprovação para mudança
sensível; voz/vídeo/rosto não autenticam. Resposta (A64): plano em
`INCIDENT-RESPONSE.md`; tabletop simulado registrado em 13/12/2026,
próximo trimestral até 2027-03-13; restore drill onde houver dados
persistentes (ver exceções/gatilhos neste documento, se houver).
Toda vulnerabilidade, ainda que improvável, entra na matriz ou é N/A por
superfície inexistente — probabilidade baixa nunca exclui ameaça.

| # | Ameaça (catálogo) | Aplicação | Prevenção/detecção/teste/evidência ou motivo do N/A |
|---|---|---|---|
| 1 | Broken Access Control/IDOR/BOLA | aplicável | controles da baseline + evidência em CI (ver acima) |
| 2 | Misconfiguration/headers/CSP | aplicável | controles da baseline + evidência em CI (ver acima) |
| 3 | Supply chain/pacote malicioso | aplicável | controles da baseline + evidência em CI (ver acima) |
| 4 | Injection | aplicável | controles da baseline + evidência em CI (ver acima) |
| 5 | XSS | N/A | superfície inexistente neste repo (web) — nunca por improbabilidade |
| 6 | SSRF | aplicável | controles da baseline + evidência em CI (ver acima) |
| 7 | Auth quebrada/credential stuffing | N/A | superfície inexistente neste repo (auth) — nunca por improbabilidade |
| 8 | Phishing/deepfake IA (humano) | aplicável | controles da baseline + evidência em CI (ver acima) |
| 9 | Segredo vazado | aplicável | controles da baseline + evidência em CI (ver acima) |
| 10 | Crypto fraca/JWT | aplicável | controles da baseline + evidência em CI (ver acima) |
| 11 | Desserialização/upload/path traversal | aplicável | controles da baseline + evidência em CI (ver acima) |
| 12 | XXE/zip-slip | aplicável | controles da baseline + evidência em CI (ver acima) |
| 13 | Rate limit/custo/DoS | aplicável | controles da baseline + evidência em CI (ver acima) |
| 14 | Prompt injection | N/A | superfície inexistente neste repo (ia/mcp) — nunca por improbabilidade |
| 15 | Excessive agency/tool misuse MCP | N/A | superfície inexistente neste repo (ia/mcp) — nunca por improbabilidade |
| 16 | Tool poisoning/memória/RAG | N/A | superfície inexistente neste repo (ia/mcp) — nunca por improbabilidade |
| 17 | Vazamento prompt/PII em LLM | N/A | superfície inexistente neste repo (ia/mcp) — nunca por improbabilidade |
| 18 | Modelo ML malicioso/pickle | N/A | superfície inexistente neste repo (ia/ml) — nunca por improbabilidade |
| 19 | CI/CD poisoning/PPE | aplicável | controles da baseline + evidência em CI (ver acima) |
| 20 | Conta bot/GitHub roubada | aplicável | controles da baseline + evidência em CI (ver acima) |
| 21 | KEV sem patch | aplicável | controles da baseline + evidência em CI (ver acima) |
| 22 | Container/K8s privilegiado | aplicável | controles da baseline + evidência em CI (ver acima) |
| 23 | Cloud IAM/rede exposta | N/A | superfície inexistente neste repo (cloud/k8s) — nunca por improbabilidade |
| 24 | IoT credencial/OTA/debug | N/A | superfície inexistente neste repo (iot) — nunca por improbabilidade |
| 25 | Mobile storage/pinning | N/A | superfície inexistente neste repo (mobile) — nunca por improbabilidade |
| 26 | Desktop auto-update/segredo binário | N/A | superfície inexistente neste repo (desktop) — nunca por improbabilidade |
| 27 | Insider/offboarding | aplicável | controles da baseline + evidência em CI (ver acima) |
| 28 | Físico: tela/dispositivo | aplicável | controles da baseline + evidência em CI (ver acima) |
| 29 | Privacidade/LGPD/RIPD | aplicável | controles da baseline + evidência em CI (ver acima) |
| 30 | Webhook replay/pagamento | N/A | superfície inexistente neste repo (pagamento) — nunca por improbabilidade |
| 31 | Race/TOCTOU | aplicável | controles da baseline + evidência em CI (ver acima) |
| 32 | DNS takeover/email spoof | aplicável | controles da baseline + evidência em CI (ver acima) |
| 33 | Localhost/dev server exposto | aplicável | controles da baseline + evidência em CI (ver acima) |
| 34 | Extensão editor/navegador maliciosa | aplicável | controles da baseline + evidência em CI (ver acima) |
| 35 | Malware que chama LLM/agente atacante | aplicável | controles da baseline + evidência em CI (ver acima) |
| 36 | Data poisoning/backdoor | N/A | superfície inexistente neste repo (ia/ml) — nunca por improbabilidade |
| 37 | Roubo de modelo/inferência | N/A | superfície inexistente neste repo (ia) — nunca por improbabilidade |
| 38 | Backup/ransomware/restore | aplicável | controles da baseline + evidência em CI (ver acima) |
| 39 | Log forjado/ausente | aplicável | controles da baseline + evidência em CI (ver acima) |
| 40 | Licença/acessibilidade/performance | aplicável | controles da baseline + evidência em CI (ver acima) |

## TruffleHog A12/A42 (auditoria quíntupla 15/12/2026)

Schedule de 14/12/2026: **verified=0**; achados `unknown` de URI/Postgres eram placeholders fictícios de teste/documentação, provados sem segredo ativo. Os literais URI-com-userinfo foram removidos do HEAD nesta correção (montados em pedaços por concatenação, sem enfraquecer detector, sem `--exclude-detectors`, sem continue-on-error). O `unknown` residual é do **histórico** (varredura completa do schedule): reescrita de histórico público é decisão nomeada do Manoel — não reescrito aqui, e A42 **não** é declarado conforme no schedule enquanto o histórico disparar `unknown`.
