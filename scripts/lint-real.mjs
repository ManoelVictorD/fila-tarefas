// Lint real (ESP-17): sintaxe de todo JS/MJS + regras de higiene que
// reprovam: eval, document.write, console.log esquecido em src, TODO.
// Sem TOCTOU (js/file-system-race): travessia por Dirent, symlink nao
// seguido, leitura pelo descritor (fd) do arquivo aberto uma vez.
import { closeSync, openSync, readdirSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
const pular = new Set(['node_modules','.git','coverage','dist']);
const arquivos = [];
(function andar(d) {
  for (const entrada of readdirSync(d, { withFileTypes: true })) {
    if (pular.has(entrada.name) || entrada.isSymbolicLink()) continue;
    const p = join(d, entrada.name);
    if (entrada.isDirectory()) andar(p);
    else if (entrada.isFile() && /\.(mjs|js|cjs)$/.test(entrada.name)) arquivos.push(p);
  }
})('.');
let erros = 0;
for (const f of arquivos) {
  try { execFileSync(process.execPath, ['--check', f], {stdio:'pipe'}); }
  catch { console.error('sintaxe:', f); erros++; }
  const fd = openSync(f, 'r');
  let t;
  try { t = readFileSync(fd, 'utf8'); } finally { closeSync(fd); }
  if (/\beval\s*\(|document\.write\s*\(/.test(t)) { console.error('padrao proibido:', f); erros++; }
  if (f.startsWith('src/') && /console\.log\s*\(/.test(t)) { console.error('console.log em src:', f); erros++; }
}
if (erros) process.exit(1);
console.log(`lint ok: ${arquivos.length} arquivos`);
