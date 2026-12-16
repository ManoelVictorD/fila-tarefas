import { defineConfig } from "vitest/config";

// Config só para mutação (Stryker): timeout maior porque cada mutante
// roda a suíte sob instrumentação; o CI normal segue no vitest.config.ts.
export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts", "src/**/*.test.ts"],
    testTimeout: 180_000,
    hookTimeout: 180_000,
    poolOptions: { forks: { singleFork: true } },
  },
});
