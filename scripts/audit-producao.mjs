/**
 * npm audit das dependências de produção com uma lista curta de avisos aceitos (config/audit-aceitos.json).
 * Falha (sai 1) com aviso alto ou crítico fora da lista, ou com aceite vencido. Avisos moderados e baixos
 * não falham, como no `npm audit --audit-level=high` que este script substitui na CI.
 *
 * Uso: node scripts/audit-producao.mjs            (roda o npm audit --omit=dev --json)
 *      node scripts/audit-producao.mjs --stdin < saida.json  (lê um relatório pronto)
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const GRAVES = new Set(["high", "critical"]);

/** GHSA-xxxx de uma URL de aviso do GitHub. */
export const idDoAviso = (url = "") => url.match(/GHSA-[a-z0-9-]+/i)?.[0] ?? url;

/** Avisos diretos (não os "via pacote") do relatório do npm audit, um por pacote e GHSA. */
export function avisosDoRelatorio(relatorio) {
  const lista = [];
  for (const [pacote, v] of Object.entries(relatorio?.vulnerabilities ?? {})) {
    for (const via of v.via ?? []) {
      if (typeof via === "string") continue;
      lista.push({ pacote, id: idDoAviso(via.url), gravidade: via.severity, titulo: via.title ?? "" });
    }
  }
  return lista;
}

/**
 * Separa o que bloqueia. Um pacote com aviso grave conta como grave por inteiro: os avisos moderados
 * do mesmo pacote também precisam estar aceitos (o npm audit falha pelo pacote, não pelo aviso).
 */
export function avaliar(relatorio, config, hoje = new Date().toISOString().slice(0, 10)) {
  const vul = relatorio?.vulnerabilities ?? {};
  const aceitos = new Map();
  const vencidos = [];
  for (const a of config?.aceitos ?? []) {
    if (!a.motivo || !a.rever_em) throw new Error(`aceite de ${a.pacote}: "motivo" e "rever_em" são obrigatórios`);
    if (a.rever_em < hoje) vencidos.push(a);
    for (const id of a.avisos ?? []) aceitos.set(`${a.pacote}:${id}`, a);
  }
  const graves = Object.entries(vul).filter(([, v]) => GRAVES.has(v.severity)).map(([p]) => p);
  const avisos = avisosDoRelatorio(relatorio);
  const bloqueiam = [];
  const aceitosUsados = new Set();
  for (const av of avisos) {
    const pacoteGrave = graves.includes(av.pacote);
    if (!pacoteGrave && !GRAVES.has(av.gravidade)) continue;
    const aceite = aceitos.get(`${av.pacote}:${av.id}`);
    if (!aceite) bloqueiam.push({ ...av, motivo: "fora da lista de aceitos" });
    else if (vencidos.includes(aceite)) bloqueiam.push({ ...av, motivo: `aceite venceu em ${aceite.rever_em}` });
    else aceitosUsados.add(`${av.pacote}:${av.id}`);
  }
  const sobrando = [...aceitos.keys()].filter((k) => !aceitosUsados.has(k));
  return { bloqueiam, aceitosUsados: [...aceitosUsados], sobrando };
}

function main() {
  const config = JSON.parse(fs.readFileSync(path.join(RAIZ, "config", "audit-aceitos.json"), "utf8"));
  let texto;
  if (!process.stdin.isTTY && process.argv.includes("--stdin")) texto = fs.readFileSync(0, "utf8");
  else {
    const run = spawnSync("npm", ["audit", "--omit=dev", "--json"], { cwd: RAIZ, encoding: "utf8", shell: process.platform === "win32" });
    texto = run.stdout;
  }
  const r = avaliar(JSON.parse(texto), config);
  for (const k of r.aceitosUsados) console.log(`aceito: ${k}`);
  for (const k of r.sobrando) console.log(`aviso: ${k} está na lista mas não aparece mais no audit (pode sair da lista)`);
  if (r.bloqueiam.length) {
    for (const b of r.bloqueiam) console.error(`BLOQUEIA: ${b.pacote} ${b.id} (${b.gravidade}) ${b.titulo}: ${b.motivo}`);
    process.exit(1);
  }
  console.log("npm audit (produção): nenhum aviso alto ou crítico fora da lista de aceitos.");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main();
