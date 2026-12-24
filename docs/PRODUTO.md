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

## Árvore de oportunidade e solução (OST) e North Star (ESP-01, 2026-12-24)

North Star (definição registrada, sem telemetria afirmada; nenhuma coleta nova é prometida nem medida aqui): tarefas em segundo plano concluídas ou visíveis na DLQ com trilha de auditoria, sem falha silenciosa e sem operar Redis nem pagar SaaS.

Oportunidades (dor real, antes de solução):
1. Trabalho pesado roda na requisição e trava a resposta do app para o usuário final.
2. Tarefa falha em silêncio: e-mail não enviado, pedido não processado e ninguém sabe até o cliente reclamar.
3. Para ter fila, o desenvolvedor sobe Redis mais BullMQ ou paga SaaS, infra pesada para problema simples.
4. Sem painel, depurar falha e garimpar log; retentativa manual vira script descartável sem auditoria.

Soluções comparadas para essas oportunidades:
- Binário único Node com SQLite, API de enfileirar com idempotência, workers com backoff exponencial e jitter, DLQ com reprocessamento manual e painel com auditoria: adotada. Motivo: resolve fila, retentativa, DLQ e visibilidade sem dependência externa pesada.
- Adotar BullMQ com Redis como dependência obrigatória: descartada. Motivo: é exatamente a infra que o público quer evitar; quem já tem Redis não precisa deste produto.
- Cron solto e setTimeout documentados como padrão recomendado: descartada. Motivo: sem idempotência, sem DLQ e sem auditoria, mantém a falha silenciosa.
- Fila distribuída multi-instância com coordenação externa: adiada. Motivo: SQLite de arquivo único é a promessa; distribuído só com demanda provada e desenho novo.

Teste de suposição: Hipótese: se pelo menos 8 em cada 10 desenvolvedores de teste subirem com Docker Compose e reprocessarem uma tarefa da DLQ pelo painel sem ler código, a v1 prova valor; abaixo disso, simplificar subida e painel antes de handler novo. Limiar é hipótese, sem amostra medida.

## Kano (ESP-01, 2026-12-24)

Classificação como hipótese de produto, sem amostra de usuários e sem nenhum coeficiente inventado (nada de satisfação ou insatisfação numérica sem pesquisa). Regras: funcionalidade Obrigatória incompleta reprova o lançamento; item Indiferente ou Reversa só entra com justificativa registrada na tabela, nunca por inércia.

| Funcionalidade real ou candidata | Classe Kano | Justificativa |
|---|---|---|
| Idempotência por chave: mesma chave nunca duplica a tarefa | Obrigatória | Duplicar cobrança ou e-mail é o erro imperdoável de fila. |
| Retentativa com backoff exponencial, jitter e teto configurável | Obrigatória | Sem isso, falha transitória vira perda definitiva. |
| DLQ com reprocessamento manual e tentativas zeradas | Obrigatória | Tarefa morta precisa de caminho de volta visível. |
| Worker nunca executa código vindo do payload | Obrigatória | Executar payload seria falha de segurança catastrófica. |
| Painel com tarefas por estado, métricas e log de eventos por tarefa | Unidimensional | Quanto mais visibilidade, menos tempo de depuração. |
| Prioridade e agendamento com delay_seconds | Unidimensional | Ordena o trabalho conforme urgência real. |
| Docker Compose de um comando com chave gerada em arquivo restrito | Atrativa | Subir em minutos sem Redis surpreende quem esperava infra. |
| Handler http-call com proteção SSRF embutida | Atrativa | Chamar URL pública sem abrir buraco para metadata endpoint encanta e protege. |
| Temas visuais do painel | Indiferente | Não muda confiabilidade da fila; só com justificativa de acessibilidade. |
| Telemetria de uso enviada ao autor por padrão | Reversa | Desenvolvedor auto-hospeda justamente para não enviar dado; só com justificativa e opt-in, fora do padrão. |

## CD3: custo de atraso dividido pela duração (ESP-01, 2026-12-24)

Custo de atraso por semana em ordem de grandeza declarada como estimativa de trabalho (pontos relativos de dor, retrabalho ou risco por semana de espera; não é receita medida nem promessa). Duração é o tempo até resultado utilizável, em semanas. Razão é custo dividido pela duração. Fila ordenada da maior razão para a menor:

| Ordem | Item candidato | Custo de atraso por semana (estimativa) | Duração até resultado utilizável (semanas) | Razão CD3 |
|---|---|---|---|---|
| 1 | Recuperação de tarefa presa em running após queda do processo, com teste | 90 | 2 | 45,0 |
| 2 | Exportação da trilha de auditoria para arquivo | 30 | 1 | 30,0 |
| 3 | Alerta quando a DLQ passar de limiar configurado | 60 | 2 | 30,0 |
| 4 | Handler de e-mail SMTP documentado como exemplo oficial | 40 | 2 | 20,0 |
| 5 | Limite de concorrência por tipo de tarefa | 50 | 3 | 16,7 |

## Pré-mortem (ESP-01, 2026-12-24)

Premissa: daqui a um ano este produto fracassou de forma espetacular e virou exemplo do que não fazer. Causas plausíveis e específicas, cada uma convertida em mitigação, sinal precoce ou decisão com dono:

1. Causa: Processo cai com tarefa em running e ela fica presa para sempre. Resposta: Mitigação: reivindicação atômica e recuperação na subida com evento de auditoria; sinal precoce: tarefa running antiga no painel; dono: mantenedor.
2. Causa: Usuário expoe o painel na internet com a chave padrão ou fraca. Resposta: Mitigação: chave gerada em arquivo só do dono, nunca no log; aviso de exposição; dono: mantenedor.
3. Causa: http-call e abusado para SSRF contra serviço interno apesar da proteção. Resposta: Mitigação: bloqueio de IP privado, loopback, link-local e metadata, com teste adversário; dono: mantenedor.
4. Causa: SQLite vira gargalo e o usuário culpa a fila por lentidão do app inteiro. Resposta: Decisão: limite declarado de arquivo único e métricas de throughput no painel; dono: mantenedor.
5. Causa: Reprocessamento em massa da DLQ derruba o serviço de destino de novo. Resposta: Sinal precoce: DLQ crescendo após reprocesso; mitigação: backoff também no retorno; dono: mantenedor.
