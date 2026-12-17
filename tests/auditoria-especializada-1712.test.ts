// Regressão AUD-02/AUD-04 (auditoria especializada 17/12/2026):
// a gaveta de detalhe nascia ABERTA cobrindo a tela (desktop, tablet e
// mobile) porque `.drawer { display:flex }` vencia o `[hidden]` do
// navegador; e #flow tinha aria-label sem role (axe serious).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync("src/panel/styles.css", "utf8");
const html = readFileSync("src/panel/index.html", "utf8");

describe("auditoria especializada 17/12 — gaveta e ARIA do painel", () => {
  it("gaveta fechada fica escondida: .drawer[hidden] vence o display:flex", () => {
    expect(css).toMatch(/\.drawer\[hidden\]\s*\{\s*display:\s*none/);
    expect(html).toContain('id="drawer"');
    expect(html).toMatch(/id="drawer"[^>]*hidden/);
  });

  it("#flow tem role válido para o aria-label (axe aria-prohibited-attr)", () => {
    expect(html).toMatch(/id="flow"[^>]*role="group"/);
  });

  it("foco de teclado visível no painel", () => {
    expect(css).toContain(":focus-visible");
  });
});
