#!/usr/bin/env node
// Performance budget (A86/F65): soma os bytes de src/, docs/, web/ e
// public/ (os que existirem) e reprova acima do budget medido em
// scripts/performance-budget.json. Node puro, sem dependencias.
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const configPath = join(root, "scripts", "performance-budget.json");
let config;
try {
  config = JSON.parse(readFileSync(configPath, "utf8"));
} catch (error) {
  console.error(`performance-budget: config ilegivel (${configPath}): ${error.message}`);
  process.exit(1);
}
const budget = config.budgetBytes;
const roots = Array.isArray(config.roots) && config.roots.length > 0
  ? config.roots : ["src", "docs", "web", "public"];
if (!Number.isFinite(budget) || budget <= 0) {
  console.error(`performance-budget: budgetBytes invalido: ${budget}`);
  process.exit(1);
}
function dirBytes(dir) {
  let total = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) total += dirBytes(path);
    else if (entry.isFile()) total += statSync(path).size;
  }
  return total;
}
let measured = 0;
const parts = [];
for (const name of roots) {
  const dir = join(root, name);
  if (!existsSync(dir)) continue;
  const bytes = dirBytes(dir);
  measured += bytes;
  parts.push(`${name}=${bytes}`);
}
console.log(
  `performance-budget: medido=${measured} bytes (${parts.join(", ") || "sem diretorios"}) budget=${budget} bytes`
);
if (measured > budget) {
  console.error(
    `performance-budget: REPROVADO, ${measured} > ${budget} bytes. ` +
    "Reduza o tamanho ou eleve o budget com medicao registrada (ratchet A86)."
  );
  process.exit(1);
}
console.log("performance-budget: OK");
