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
| AUD-09 | NÃO PASSA — aguardando cético independente | segunda verificação por agente diferente do construtor ainda não executada nesta passada; quem corrigiu não se autoaprova |
