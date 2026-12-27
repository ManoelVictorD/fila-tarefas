# Privacidade — fila-tarefas

- **Telemetria de terceiros: nenhuma.** Sem analytics, pixel ou fonte
  externa rastreável na demonstração.
- **Dado local fica local.** O que a interface guarda no navegador
  (localStorage/IndexedDB, quando usa) serve só ao funcionamento no
  próprio dispositivo, com expiração e caminho de apagar/exportar na
  própria interface quando há dado do usuário.
- **Minimização:** só o campo necessário à tarefa; nada de CPF, senha
  ou dado sensível em log, URL ou armazenamento em claro.
- **Base legal e finalidade:** execução da tarefa pedida pelo usuário;
  nenhum compartilhamento com terceiros além do serviço que o próprio
  usuário configurar explicitamente.
- **Direitos:** apagar os dados locais do navegador encerra o
  tratamento local; dúvidas pelo canal do SECURITY.md.

## Programa de governança em privacidade (LGPD, art. 50, 2026-12-27)

Dados do fluxo: payload da tarefa que quem integra enfileira, resultado
da execução, chave de API de quem chama e trilha de auditoria com
estados e tempos, guardados em SQLite local. Regras de boas práticas:
log estruturado sem payload e sem dado sensível, painel sem expor
segredo de cabeçalho da tarefa e retenção da DLQ para investigação,
não para arquivo eterno.

Salvaguardas da avaliação de riscos: o risco maior é payload com dado
pessoal de terceiro parar na DLQ esquecido, tratado com teto de
tamanho, auditoria de acesso ao painel e orientação de não enfileirar
dado que a tarefa não precisa. O segundo é o http-call virar vetor
para dentro da rede, tratado com guarda SSRF e, nesta passada,
limitação adaptativa por destino que também reduz rajada contra
terceiro. Chave de API fica fora do log e do resultado.

Plano de incidente: chave vazada se revoga e se troca, tarefas da
janela são auditadas pela trilha e payload sensível encontrado na DLQ
é apagado com registro do apagamento. Efetividade demonstrável: log
sem payload provado por teste, trilha por tarefa e revisão do
programa a cada rotação de especialistas.
