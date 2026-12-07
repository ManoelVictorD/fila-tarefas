# Estendendo o fila-tarefas — handlers próprios

O worker só executa **handlers registrados**. O payload da tarefa é dado, nunca código: não há `eval`, `Function()` nem `child_process` no caminho de execução.

## Registrar um handler

```ts
import { buildApp } from "./server.js";

const { app, worker, db } = buildApp();

// Exemplo: enviar e-mail via provedor (o segredo vive em variável de ambiente).
worker.registerHandler("enviar-email", async (payload, signal) => {
  const to = String(payload.to ?? "");
  const subject = String(payload.subject ?? "");
  if (!to.includes("@") || subject === "") {
    throw new Error("payload de enviar-email inválido");
  }
  // ... chama o provedor com fetch + signal (timeout da tarefa cancela) ...
  return { enviado_para: to };
});

await app.listen({ host: "0.0.0.0", port: 3000 });
```

Regras para um handler:

1. **Valide o payload** (Zod ou checagem explícita) antes de usar — nunca confie no conteúdo.
2. **Respeite o `AbortSignal`** — passe `signal` para `fetch`/esperas, para o timeout da tarefa cancelar o trabalho.
3. **Retorne um objeto JSON pequeno** (≤ 64 KB) — ele é gravado como `result` da tarefa.
4. **Lance `Error` com mensagem clara** quando falhar — a mensagem vira `last_error` (truncada em 500 caracteres) e alimenta a retentativa/DLQ.
5. **Nunca logue o payload nem segredos** — o log do worker registra só id, tipo e estado.
6. **Sem segredo no código** — credenciais de provedores vivem em variáveis de ambiente.

## Tipos de tarefa e a API

O tipo precisa existir como handler registrado: `POST /v1/jobs` com um `type` desconhecido é rejeitado com 400 na borda (falha rápida, sem enfileirar). O painel mostra os 4 handlers embutidos no formulário; handlers próprios aparecem na API e no painel assim que registrados (o `<select>` do painel pode ser estendido em `src/panel/app.js`, no objeto `presets`).
