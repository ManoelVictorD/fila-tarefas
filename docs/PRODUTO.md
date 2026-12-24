# Produto: fila-tarefas

Fila de tarefas em segundo plano + painel: retentativas com backoff, DLQ e auditoria num binário só. Sem Redis, sem SaaS pago.

## Persona
Quem sente a dor que este projeto resolve, no contexto de uso real
descrito no README. Sem persona inventada além do uso documentado.

## Métrica de sucesso
A tarefa principal conclui sem erro e sem vazamento: suíte verde,
console limpo, demonstração abrindo e fluxo principal executável de
ponta a ponta por um usuário novo seguindo o "Como usar".

## Critérios de aceite
- Fluxo principal funciona como documentado, com estados de erro claros.
- Nenhum dado sai do dispositivo/serviço sem necessidade declarada
  (ver PRIVACY.md quando aplicável).
- Acessível por teclado, com foco visível e movimento reduzido.
- Regressão coberta por teste automatizado no CI.

## Arvore de oportunidade e solucao (OST) e North Star (ESP-01, 2026-12-24)

North Star (definicao registrada, sem telemetria afirmada; nenhuma coleta nova e prometida nem medida aqui): tarefas em segundo plano concluidas ou visiveis na DLQ com trilha de auditoria, sem falha silenciosa e sem operar Redis nem pagar SaaS.

Oportunidades (dor real, antes de solucao):
1. Trabalho pesado roda na requisicao e trava a resposta do app para o usuario final.
2. Tarefa falha em silencio: e-mail nao enviado, pedido nao processado e ninguem sabe ate o cliente reclamar.
3. Para ter fila, o desenvolvedor sobe Redis mais BullMQ ou paga SaaS, infra pesada para problema simples.
4. Sem painel, depurar falha e garimpar log; retentativa manual vira script descartavel sem auditoria.

Solucoes comparadas para essas oportunidades:
- Binario unico Node com SQLite, API de enfileirar com idempotencia, workers com backoff exponencial e jitter, DLQ com reprocessamento manual e painel com auditoria: adotada. Motivo: resolve fila, retentativa, DLQ e visibilidade sem dependencia externa pesada.
- Adotar BullMQ com Redis como dependencia obrigatoria: descartada. Motivo: e exatamente a infra que o publico quer evitar; quem ja tem Redis nao precisa deste produto.
- Cron solto e setTimeout documentados como padrao recomendado: descartada. Motivo: sem idempotencia, sem DLQ e sem auditoria, mantem a falha silenciosa.
- Fila distribuida multi-instancia com coordenacao externa: adiada. Motivo: SQLite de arquivo unico e a promessa; distribuido so com demanda provada e desenho novo.

Teste de suposicao: Hipotese: se pelo menos 8 em cada 10 desenvolvedores de teste subirem com Docker Compose e reprocessarem uma tarefa da DLQ pelo painel sem ler codigo, a v1 prova valor; abaixo disso, simplificar subida e painel antes de handler novo. Limiar e hipotese, sem amostra medida.

## Kano (ESP-01, 2026-12-24)

Classificacao como hipotese de produto, sem amostra de usuarios e sem nenhum coeficiente inventado (nada de satisfacao ou insatisfacao numerica sem pesquisa). Regras: funcionalidade Obrigatória incompleta reprova o lancamento; item Indiferente ou Reversa so entra com justificativa registrada na tabela, nunca por inercia.

| Funcionalidade real ou candidata | Classe Kano | Justificativa |
|---|---|---|
| Idempotencia por chave: mesma chave nunca duplica a tarefa | Obrigatória | Duplicar cobranca ou e-mail e o erro imperdoavel de fila. |
| Retentativa com backoff exponencial, jitter e teto configuravel | Obrigatória | Sem isso, falha transitoria vira perda definitiva. |
| DLQ com reprocessamento manual e tentativas zeradas | Obrigatória | Tarefa morta precisa de caminho de volta visivel. |
| Worker nunca executa codigo vindo do payload | Obrigatória | Executar payload seria falha de seguranca catastrofica. |
| Painel com tarefas por estado, metricas e log de eventos por tarefa | Unidimensional | Quanto mais visibilidade, menos tempo de depuracao. |
| Prioridade e agendamento com delay_seconds | Unidimensional | Ordena o trabalho conforme urgencia real. |
| Docker Compose de um comando com chave gerada em arquivo restrito | Atrativa | Subir em minutos sem Redis surpreende quem esperava infra. |
| Handler http-call com protecao SSRF embutida | Atrativa | Chamar URL publica sem abrir buraco para metadata endpoint encanta e protege. |
| Temas visuais do painel | Indiferente | Nao muda confiabilidade da fila; so com justificativa de acessibilidade. |
| Telemetria de uso enviada ao autor por padrao | Reversa | Desenvolvedor auto-hospeda justamente para nao enviar dado; so com justificativa e opt-in, fora do padrao. |

## CD3: custo de atraso dividido pela duracao (ESP-01, 2026-12-24)

Custo de atraso por semana em ordem de grandeza declarada como estimativa de trabalho (pontos relativos de dor, retrabalho ou risco por semana de espera; nao e receita medida nem promessa). Duracao e o tempo ate resultado utilizavel, em semanas. Razao e custo dividido pela duracao. Fila ordenada da maior razao para a menor:

| Ordem | Item candidato | Custo de atraso por semana (estimativa) | Duracao ate resultado utilizavel (semanas) | Razao CD3 |
|---|---|---|---|---|
| 1 | Recuperacao de tarefa presa em running apos queda do processo, com teste | 90 | 2 | 45,0 |
| 2 | Exportacao da trilha de auditoria para arquivo | 30 | 1 | 30,0 |
| 3 | Alerta quando a DLQ passar de limiar configurado | 60 | 2 | 30,0 |
| 4 | Handler de e-mail SMTP documentado como exemplo oficial | 40 | 2 | 20,0 |
| 5 | Limite de concorrencia por tipo de tarefa | 50 | 3 | 16,7 |

## Pre-mortem (ESP-01, 2026-12-24)

Premissa: daqui a um ano este produto fracassou de forma espetacular e virou exemplo do que nao fazer. Causas plausiveis e especificas, cada uma convertida em mitigacao, sinal precoce ou decisao com dono:

1. Causa: Processo cai com tarefa em running e ela fica presa para sempre. Resposta: Mitigacao: reivindicacao atomica e recuperacao na subida com evento de auditoria; sinal precoce: tarefa running antiga no painel; dono: mantenedor.
2. Causa: Usuario expoe o painel na internet com a chave padrao ou fraca. Resposta: Mitigacao: chave gerada em arquivo so do dono, nunca no log; aviso de exposicao; dono: mantenedor.
3. Causa: http-call e abusado para SSRF contra servico interno apesar da protecao. Resposta: Mitigacao: bloqueio de IP privado, loopback, link-local e metadata, com teste adversario; dono: mantenedor.
4. Causa: SQLite vira gargalo e o usuario culpa a fila por lentidao do app inteiro. Resposta: Decisao: limite declarado de arquivo unico e metricas de throughput no painel; dono: mantenedor.
5. Causa: Reprocessamento em massa da DLQ derruba o servico de destino de novo. Resposta: Sinal precoce: DLQ crescendo apos reprocesso; mitigacao: backoff tambem no retorno; dono: mantenedor.
