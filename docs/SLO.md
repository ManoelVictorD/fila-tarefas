# SLO e recuperação — fila-tarefas

- **Objetivo:** demonstração/serviço disponível e íntegro; orçamento
  de erro mensal de 1% das verificações de uptime (quando há uptime).
- **Detecção:** workflow de uptime/console do CI; falha abre alerta e
  só fecha com recuperação verificada, nunca por silêncio.
- **Recuperação:** rollback pela release anterior (docs/ROLLBACK.md);
  dado local do usuário não é tocado pela recuperação.
- **Revisão:** SLO e orçamento revistos a cada rotação de especialistas.

## Limitação adaptativa do cliente http-call (2026-12-27, A183)

Cliente coberto: handler http-call chamando URL pública de terceiro,
que pode ter cota e recusar por sobrecarga. Contagem por hospedeiro
de destino, janela declarada de 60 segundos, K igual a 2,
probabilidade de aceitar igual a max(0, (aceitos menos 2 vezes
recusados) dividido por tentados mais 1), com 429 e 503 contando como
recusa e qualquer outra resposta como aceite do destino. Destino
recusando tudo faz as tarefas seguintes daquele hospedeiro serem
recusadas localmente, sem pacote na rede, e entrarem no backoff da
fila; outro hospedeiro segue normal. A tarefa nunca some: esgotadas
as tentativas, ela cai na DLQ auditável.

## Quando chamar uma pessoa (ESP-20, 2026-12-28)

O critério de chamado humano junta urgência, ação possível e
impacto visível. Urgência é tarefa com prazo real parada na fila ou
executando em duplicidade contra o destino; ação possível é pausar o
worker, corrigir a configuração, drenar a DLQ com critério ou avisar
quem enfileirou; impacto visível é a esteira atrasando entrega ou
batendo repetido num hospedeiro que já recusou. Backoff normal,
recusa isolada de destino e conferência visual falhando ficam no
registro e na issue da rotina, sem chamar ninguém.
