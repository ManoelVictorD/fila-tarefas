import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts", "src/**/*.test.ts"],
    testTimeout: 15000,
    hookTimeout: 15000,
    coverage: {
      provider: "v8",
      reporter: ["text", "json-summary"],
      include: ["src/**/*.ts"],
      exclude: ["src/panel/**"],
      // Medido 16/12/2026 (onda 4): 75.43/68.3/83.65/79.68 com testes;
      // threshold ratchet abaixo do medido só pela exclusão de tests/helpers.
      thresholds: { statements: 70, branches: 62, functions: 80, lines: 74 },
    },
    poolOptions: {
      // better-sqlite3 é nativo e não é thread-safe entre workers;
      // rodar os testes em série dentro de um único processo.
      forks: { singleFork: true },
    },
  },
});
