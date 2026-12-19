import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist/**", "node_modules/**", "src/panel/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // k6 injeta __ENV no runtime; sem o global declarado o lint reprova
    // o teste de carga (falha revelada ao reativar o CI em 2026-12-19).
    files: ["tests/**/*.k6.js"],
    languageOptions: { globals: { __ENV: "readonly" } },
  },
  {
    files: ["src/**/*.ts", "tests/**/*.ts"],
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
      "no-console": ["warn", { allow: ["info", "warn", "error"] }],
    },
  },
);
