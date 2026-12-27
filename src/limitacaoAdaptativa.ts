/**
 * Limitacao adaptativa no cliente http-call (baseline A183, ESP-10;
 * Google SRE Book, Handling Overload, Per-Customer Limits).
 *
 * O handler http-call chama servicos de terceiros que tem cota e
 * recusam por sobrecarga. Retentar todas as tarefas contra um destino
 * ja recusando piora a sobrecarga e queima a cota de quem integra. Por
 * hospedeiro de destino, o cliente conta pedidos tentados e aceitos
 * numa janela declarada de 60 segundos e recusa localmente, sem chegar
 * a rede, a fracao dada por
 * 1 - max(0, (aceitos - K x recusados) / (tentados + 1)), K igual a 2.
 * A recusa local vira falha da tentativa e a fila aplica o backoff e a
 * DLQ ja existentes, sem perder a tarefa.
 */
export interface OpcoesDestino {
  janelaMs?: number;
  k?: number;
  agora?: () => number;
  sorteio?: () => number;
}

interface Contadores {
  tentados: number;
  aceitos: number;
  inicioJanela: number;
}

export class LimitacaoPorDestino {
  private readonly porHospedeiro = new Map<string, Contadores>();
  private readonly janelaMs: number;
  private readonly k: number;
  private readonly agora: () => number;
  private readonly sorteio: () => number;

  constructor(opcoes: OpcoesDestino = {}) {
    this.janelaMs = opcoes.janelaMs ?? 60_000;
    this.k = opcoes.k ?? 2;
    this.agora = opcoes.agora ?? (() => Date.now());
    this.sorteio = opcoes.sorteio ?? (() => Math.random());
  }

  private contadores(hospedeiro: string): Contadores {
    const t = this.agora();
    let c = this.porHospedeiro.get(hospedeiro);
    if (!c || t - c.inicioJanela >= this.janelaMs) {
      c = { tentados: 0, aceitos: 0, inicioJanela: t };
      this.porHospedeiro.set(hospedeiro, c);
    }
    return c;
  }

  probabilidadeAceitar(hospedeiro: string): number {
    const c = this.contadores(hospedeiro);
    if (c.tentados === 0) return 1;
    const recusados = c.tentados - c.aceitos;
    const p = (c.aceitos - this.k * recusados) / (c.tentados + 1);
    return Math.min(1, Math.max(0, p));
  }

  permitirChamada(hospedeiro: string): boolean {
    const p = this.probabilidadeAceitar(hospedeiro);
    this.contadores(hospedeiro).tentados += 1;
    return this.sorteio() < p;
  }

  registrarAceito(hospedeiro: string): void {
    this.contadores(hospedeiro).aceitos += 1;
  }

  registrarRecusado(hospedeiro: string): void {
    this.contadores(hospedeiro);
  }
}
