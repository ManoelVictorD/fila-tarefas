# Plano de Resposta a Incidente — fila-tarefas

> Data: 2026-12-07. Mantenedor: Manoel Victor Duarte.
> Documento complementar à [Política de Segurança](SECURITY.md) e ao
> [Modelo de Ameaça](THREAT-MODEL.md). Em caso de conflito, vale o que
> protege mais quem opera a fila.

## 1. Escopo

Este plano cobre incidentes no **fila-tarefas**: a API REST (`/v1/*`), o
worker que executa as tarefas enfileiradas (incluindo o handler
`http-call`), o painel web (`/panel/`), o banco SQLite (`fila-tarefas.db`)
e a imagem Docker publicada a partir deste repositório.

O fila-tarefas é um serviço auto-hospedado de operador único: não há conta
de usuário nem dado pessoal próprio do projeto. O payload das tarefas é
definido por quem opera a fila — se o operador enfileirar dado pessoal, a
comunicação da seção 6 precisa considerar a LGPD (ver seção 7).

## 2. Severidade

| Nível | Exemplos | Prazo de resposta |
|---|---|---|
| **Crítico** | Chave de API (`FILA_API_KEY`) vazada ou usada por terceiro; execução indevida de tarefa; acesso ao banco SQLite por quem não deveria; SSRF efetivo via `http-call` para rede interna ou metadados de nuvem | Até 24 h após a confirmação |
| **Alto** | Tentativa de exploração contida (sem sucesso confirmado); vulnerabilidade HIGH/CRITICAL em dependência usada em produção; painel servindo conteúdo alterado | Até 5 dias úteis |
| **Médio** | Anomalia sem impacto confirmado (picos de 401/429, tarefa com erro repetido, alerta de segurança do GitHub sem exploração) | Até 10 dias úteis |
| **Baixo** | Alerta informativo, dependência de desenvolvimento vulnerável, melhoria de monitoramento | Próxima janela de manutenção |

A severidade é definida pelo mantenedor na triagem (seção 4). Na dúvida
entre dois níveis, vale o mais alto.

## 3. Contatos e papéis

| Papel | Quem | Contato |
|---|---|---|
| Mantenedor / resposta | Manoel Victor Duarte | victorduarterabelo@gmail.com |
| Reporte externo de vulnerabilidade | Quem encontrou o problema | E-mail para victorduarterabelo@gmail.com, assunto `[SECURITY] fila-tarefas — <resumo>` (ver SECURITY.md) |

O mantenedor é o único responsável por decidir, conter, comunicar e
registrar. Não há escalonamento externo: se o incidente envolver dado
pessoal de terceiros, a seção 7 se aplica.

## 4. Triagem (primeiras horas)

1. **Não abra issue pública** enquanto o problema não estiver contido e
   corrigido — o reporte segue por e-mail (SECURITY.md).
2. **Confirme o fato:** reproduza com o menor escopo possível; registre
   data, hora, `request_id` (quando houver), rota afetada e o que foi
   observado. Erro genérico da API não vaza detalhe interno — o detalhe
   está no log do servidor.
3. **Classifique** a severidade (seção 2) e anote a decisão no post-mortem
   (seção 8).
4. **Preserve evidência antes de apagar qualquer coisa:** copie o banco
   SQLite (`FILA_DB_PATH`), os logs do servidor e a saída de
   `docker logs` para um diretório fora do host afetado. Não reinicie o
   serviço antes de preservar — o reinício apaga o estado em memória.
5. Se houver suspeita de dado pessoal exposto, acione a seção 7 em
   paralelo com a contenção.

## 5. Contenção, erradicação e recuperação

### 5.1 Chave de API comprometida ou suspeita

1. Gere uma chave nova e forte.
2. Troque a variável de ambiente `FILA_API_KEY` e reinicie o serviço.
3. Revise a tabela `events` (auditoria append-only) e os logs: quais
   tarefas foram criadas, lidas, canceladas ou reprocessadas com a chave
   antiga, e por qual origem.
4. Se alguma tarefa `http-call` suspeita foi executada, verifique o
   destino chamado e o resultado gravado antes de apagar qualquer registro.

### 5.2 Banco SQLite exposto ou alterado

1. Isole o host: pare o serviço (`docker compose down` ou pare o
   processo) para interromper o acesso.
2. Preserve o arquivo do banco e os logs (seção 4, passo 4) antes de
   qualquer restauração.
3. Restaure a partir do backup mais recente íntegro; se não houver
   backup, avalie reconstruir a fila a partir dos registros de auditoria
   (`events`) e dos sistemas de origem.
4. Rode a chave de API (seção 5.1) — a exposição do banco pode ter
   exposto a chave registrada no log do primeiro boot.

### 5.3 Exploração via `http-call` (SSRF)

1. Pare o worker ou o serviço para interromper novas chamadas.
2. Liste as tarefas `http-call` recentes (tipo, destino, resultado) e
   identifique quais destinos internos foram alcançados.
3. Se um destino interno ou de metadados de nuvem foi alcançado, trate
   como **crítico**: rode as credenciais que estavam ao alcance daquele
   destino e revise os acessos feitos com elas.
4. Corrija a causa (regra de `assertPublicUrl`, resolução de DNS,
   timeout) e só então retome o serviço.

### 5.4 Imagem Docker ou dependência vulnerável

1. Identifique a CVE e o componente (imagem base, pacote npm, pacote
   Debian) pelo alerta do Trivy, do Dependabot ou do reporte.
2. Atualize o componente (nova versão da imagem base com digest pinado,
   `npm update` do pacote, `apt-get upgrade` no runtime) e regenere o
   SBOM (`sbom.cdx.json`, publicado como artefato do CI).
3. O CI bloqueia HIGH/CRITICAL: a correção só é considerada pronta
   quando a run do `main` volta a ficar verde.

### 5.5 Painel alterado ou servindo conteúdo estranho

1. Tire o painel do ar (pare o serviço) e compare os arquivos de
   `src/panel` com o `main` do repositório.
2. Se a alteração veio do código, corrija no repositório e publique uma
   nova imagem; se veio do host, trate como comprometimento do host
   (seção 5.2) e reconstrua o ambiente a partir de uma base limpa.

### 5.6 Recuperação

1. Suba o serviço com a correção aplicada e a chave rodada (quando
   aplicável).
2. Verifique a saúde: `GET /v1/health` responde 200; o painel carrega;
   uma tarefa de teste (`sleep` curto) completa com sucesso.
3. Confirme que a run do CI no `main` está verde antes de considerar o
   incidente encerrado.
4. Monitore os logs e a tabela `events` nas 24 h seguintes para
   recorrência.

## 6. Comunicação

| Público | Quando | Como |
|---|---|---|
| Quem reportou o problema | Na triagem e no encerramento | E-mail de resposta ao reporte |
| Quem opera/usar o projeto | Após a correção, antes de divulgar o detalhe técnico | Issue de segurança do repositório, com o que aconteceu, o que foi corrigido e o que cada operador precisa fazer (ex.: rodar a chave, atualizar a imagem) |
| Público geral | Somente se houver impacto além dos operadores conhecidos | Nota no README ou release do repositório |

Nunca divulgue detalhe de exploração (payload, rota exata, destino
interno) antes da correção estar publicada. Nunca inclua chave de API,
payload de tarefa ou dado pessoal em nenhuma comunicação.

## 7. Dado pessoal e LGPD

O projeto não coleta dado pessoal próprio, mas o operador pode enfileirar
dado pessoal no payload. Se o incidente expuser dado pessoal:

1. Identifique quais dados foram expostos e de quem (a partir dos
   registros preservados — nunca a partir de memória).
2. Avalie se há risco aos titulares: se houver, o operador responsável
   pelo tratamento deve comunicar os titulares afetados e avaliar a
   comunicação à ANPD, nos prazos da LGPD.
3. Registre a avaliação e a decisão no post-mortem, mesmo quando a
   conclusão for de que não houve exposição de dado pessoal.

## 8. Registro (post-mortem)

Todo incidente crítico ou alto gera um registro curto no THREAT-MODEL.md
(seção de notas), com:

- data e hora da detecção e do encerramento;
- o que aconteceu e qual foi a causa-raiz;
- o que foi feito (contenção, correção, comunicação);
- o que mudou no código, no CI ou neste plano para não se repetir.

Incidentes médios e baixos são registrados na issue de segurança do
repositório. O registro nunca contém segredo, chave ou dado pessoal.

## 9. Revisão deste plano

Este plano é revisado a cada incidente crítico ou alto e, no mínimo, a
cada 6 meses — ou quando mudar o modelo de ameaça (THREAT-MODEL.md), a
forma de autenticação (hoje: chave única `FILA_API_KEY`) ou a forma de
implantação (hoje: Docker Compose, SQLite local).
