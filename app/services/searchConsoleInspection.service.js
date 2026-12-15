const BlogPost = require("../models/blogpost.model");
const SiteSettings = require("../models/siteSettings.model");
const { SITE_URL } = require("../config/urls");
const { hasCredential } = require("./google/serviceAccount");
const { inspectUrl, QuotaError } = require("./google/urlInspection");

/**
 * Conferência automática de indexação (API de Inspeção de URL).
 * Funções puras (mapState, applyOutcome, pickBatch, naoIndexadosHaMaisDe, suggestLinks)
 * + runBatch, que fala com o banco e recebe a chamada à API por injeção (testável sem rede).
 */
const DAY = 24 * 60 * 60 * 1000;
const NOT_INDEXED = ["detectado", "rastreado", "outro"];
const PASS_GAP_MS = 20 * 60 * 60 * 1000; // não repete a checagem de um post em menos de 20 h

const intEnv = (name, def, min, max, env = process.env) => {
  const n = parseInt(env[name], 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};

/** Interruptor explícito da conferência automática: só liga com GSC_INSPECTION_ATIVO=1 (a credencial sozinha não liga). */
const isEnabled = (env = process.env) => env.GSC_INSPECTION_ATIVO === "1";

function config(env = process.env) {
  return {
    limit: intEnv("GSC_INSPECTION_LIMIT", 200, 1, 1000, env), // bem abaixo dos 2.000/dia da API
    budgetMs: intEnv("GSC_INSPECTION_BUDGET_MS", 45_000, 1000, 55_000, env), // Vercel Hobby: 60 s
    pauseMs: intEnv("GSC_INSPECTION_PAUSE_MS", 250, 0, 5000, env),
    recheckDays: intEnv("GSC_RECHECK_DAYS", 21, 14, 30, env), // indexados antigos
  };
}

/**
 * Resposta indexStatusResult → { estado, coverageState, verdict, indexingState, lastCrawlTime, mensagem }.
 * estado: indexado | detectado | rastreado | erro | outro. Casa o texto em inglês e em pt-BR
 * (a chamada pede pt-BR, mas o texto bruto sempre é guardado).
 */
function mapState(status) {
  if (!status || typeof status !== "object") {
    return { estado: "erro", coverageState: "", verdict: "", indexingState: "", lastCrawlTime: null, mensagem: "Resposta sem indexStatusResult" };
  }
  const coverageState = String(status.coverageState || "");
  const verdict = String(status.verdict || "");
  const indexingState = String(status.indexingState || "");
  const fetchState = String(status.pageFetchState || "");
  const crawl = status.lastCrawlTime ? new Date(status.lastCrawlTime) : null;
  const base = { coverageState, verdict, indexingState, lastCrawlTime: crawl && !isNaN(crawl) ? crawl : null };

  const blocked = /^BLOCKED_BY_/.test(indexingState) || status.robotsTxtState === "DISALLOWED" || fetchState === "BLOCKED_ROBOTS_TXT";
  const broken = ["NOT_FOUND", "SOFT_404", "BLOCKED_4XX", "ACCESS_DENIED", "ACCESS_FORBIDDEN", "SERVER_ERROR", "REDIRECT_ERROR", "INVALID_URL"].includes(fetchState);
  if (blocked || (broken && verdict !== "PASS")) {
    return { ...base, estado: "erro", mensagem: coverageState || indexingState || fetchState || "Bloqueado ou inacessível" };
  }
  if (verdict === "PASS") return { ...base, estado: "indexado", mensagem: "" };
  if (/discovered|detectad/i.test(coverageState)) return { ...base, estado: "detectado", mensagem: "" };
  if (/crawled|rastread/i.test(coverageState)) return { ...base, estado: "rastreado", mensagem: "" };
  return { ...base, estado: "outro", mensagem: coverageState || verdict || "Estado inesperado" };
}

/**
 * Resultado da checagem + estado anterior do post → campos a gravar ($set).
 * - indexado: confere sozinho (origem "auto") se ainda não estava conferido; limpa primeiraVezNaoIndexadoEm.
 * - não indexado: guarda o primeiro dia; se estava conferido AUTOMATICAMENTE, reabre. Conferência manual fica.
 * - erro: nunca confere nem apaga o último estado válido; só registra a tentativa e a mensagem.
 */
function applyOutcome(prev, outcome, now) {
  const sc = prev?.searchConsole || {};
  const set = { "searchConsole.ultimaTentativaEm": now };
  if (outcome.estado === "erro") {
    set["searchConsole.erro"] = { mensagem: String(outcome.mensagem || "Erro").slice(0, 300), em: now };
    return set;
  }
  Object.assign(set, {
    "searchConsole.estado": outcome.estado,
    "searchConsole.coverageState": outcome.coverageState,
    "searchConsole.lastCrawlTime": outcome.lastCrawlTime,
    "searchConsole.ultimaChecagemEm": now,
    "searchConsole.erro": null,
  });
  if (outcome.estado === "indexado") {
    set["searchConsole.primeiraVezNaoIndexadoEm"] = null;
    if (!prev?.searchConsoleConferidoEm) {
      set.searchConsoleConferidoEm = now;
      set["searchConsole.conferidoOrigem"] = "auto";
    }
  } else {
    set["searchConsole.primeiraVezNaoIndexadoEm"] = sc.primeiraVezNaoIndexadoEm || now;
    if (prev?.searchConsoleConferidoEm && sc.conferidoOrigem === "auto") {
      set.searchConsoleConferidoEm = null;
      set["searchConsole.conferidoOrigem"] = null;
    }
  }
  return set;
}

/**
 * Seleciona o lote. Prioridade: nunca checados > não indexados > indexados mais antigos
 * (estes só depois de recheckDays). `cursor.passStartedAt` marca a rodada: quem já foi
 * tentado nela fica de fora até a próxima, então erro ou cota no meio do caminho
 * retoma de onde parou no dia seguinte, sem repetir sempre os mesmos.
 */
function pickBatch(posts, { now, limit, recheckDays = 21, cursor = {} }) {
  const passStart = cursor.passStartedAt ? new Date(cursor.passStartedAt).getTime() : 0;
  const t = (d) => (d ? new Date(d).getTime() : 0);
  const rank = (p) => {
    const sc = p.searchConsole || {};
    if (!sc.ultimaChecagemEm) return 0;
    return NOT_INDEXED.includes(sc.estado) ? 1 : 2;
  };
  const eligible = posts.filter((p) => {
    const sc = p.searchConsole || {};
    if (t(sc.ultimaTentativaEm) && t(sc.ultimaTentativaEm) >= passStart && passStart) return false;
    if (t(sc.ultimaTentativaEm) && now.getTime() - t(sc.ultimaTentativaEm) < PASS_GAP_MS) return false;
    if (rank(p) === 2 && now.getTime() - t(sc.ultimaChecagemEm) < recheckDays * DAY) return false;
    return true;
  });
  eligible.sort((a, b) => {
    const r = rank(a) - rank(b);
    if (r) return r;
    const ta = t((a.searchConsole || {}).ultimaTentativaEm) || t(a.publishedAt);
    const tb = t((b.searchConsole || {}).ultimaTentativaEm) || t(b.publishedAt);
    return ta - tb || String(a._id).localeCompare(String(b._id));
  });
  return eligible.slice(0, limit);
}

/** Posts não indexados (detectado/rastreado/outro) desde antes de `days` dias */
function naoIndexadosHaMaisDe(posts, now, days = 7) {
  return posts.filter((p) => {
    const sc = p.searchConsole || {};
    return NOT_INDEXED.includes(sc.estado) && sc.primeiraVezNaoIndexadoEm && now.getTime() - new Date(sc.primeiraVezNaoIndexadoEm).getTime() > days * DAY;
  });
}

/**
 * 3 a 5 sugestões de link interno PARA o post `target`: posts publicados (nunca ele
 * mesmo, rascunho, agendado ou lixeira) que ainda não linkam para ele. Pontua mesmo
 * tema (cluster), mesma categoria, tags em comum e leituras sugeridas. Só sugestão.
 */
function suggestLinks(target, candidates, max = 5) {
  const tid = String(target._id);
  const tags = new Set(target.tags || []);
  const related = new Set((target.relatedPosts || []).map(String));
  const scored = [];
  for (const c of candidates) {
    if (String(c._id) === tid || c.status !== "published" || c.deletedAt || !c.slug) continue;
    if (c.content && String(c.content).includes(`/blog/${target.slug}`)) continue;
    let score = 0;
    if (target.cluster && c.cluster === target.cluster) score += 3;
    if (c.category && c.category === target.category) score += 1;
    score += (c.tags || []).filter((x) => tags.has(x)).length;
    if (related.has(String(c._id)) || (c.relatedPosts || []).some((r) => String(r) === tid)) score += 2;
    if (score > 0) scored.push({ c, score });
  }
  scored.sort((a, b) => b.score - a.score || new Date(b.c.publishedAt || 0) - new Date(a.c.publishedAt || 0));
  return scored.slice(0, max).map(({ c }) => ({ origem: { _id: c._id, title: c.title, slug: c.slug }, ancora: target.title }));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function loadCursor() {
  const s = await SiteSettings.findOne({ key: "site" }).select("searchConsoleCursor").lean();
  return s?.searchConsoleCursor || {};
}
const saveCursor = (cursor) => SiteSettings.updateOne({ key: "site" }, { $set: { searchConsoleCursor: cursor } }, { upsert: true });

/**
 * Roda um lote. Tudo injetável: inspect (chamada à API), clock (relógio), sleep.
 * Para quando: acaba o teto, acaba o orçamento de tempo (com folga para mais uma chamada),
 * cota 429 (parada limpa, `cotaEsgotada`) ou não há mais ninguém a checar.
 */
async function runBatch({ inspect = inspectUrl, clock = () => Date.now(), pause = sleep, env = process.env, limit, budgetMs, deadline } = {}) {
  const cfg = config(env);
  const startedAt = clock();
  const now = new Date(startedAt);
  const summary = { status: "ok", checked: 0, indexed: 0, notIndexed: 0, errors: [], cotaEsgotada: false, restantes: 0 };

  // Desligado por padrão: sem GSC_INSPECTION_ATIVO=1 nada é chamado, mesmo com a credencial do GA4 presente
  if (!isEnabled(env)) return { ...summary, status: "desligado" };
  if (!hasCredential(env)) return { ...summary, status: "sem-credencial" };

  const max = limit ?? cfg.limit;
  const stopAt = deadline ?? startedAt + (budgetMs ?? cfg.budgetMs);
  const CALL_ROOM_MS = 13_000; // uma chamada pode levar até o timeout de 12 s

  let cursor = await loadCursor();
  const posts = await BlogPost.find({ status: "published", deletedAt: null, slug: { $exists: true, $ne: "" } })
    .select("_id slug publishedAt searchConsole searchConsoleConferidoEm")
    .lean();

  let batch = pickBatch(posts, { now, limit: max, recheckDays: cfg.recheckDays, cursor });
  if (!batch.length && (!cursor.passStartedAt || startedAt - new Date(cursor.passStartedAt).getTime() > PASS_GAP_MS)) {
    cursor = { ...cursor, passStartedAt: now }; // rodada nova
    batch = pickBatch(posts, { now, limit: max, recheckDays: cfg.recheckDays, cursor });
  }
  if (!cursor.passStartedAt) cursor = { ...cursor, passStartedAt: now };

  let stopped = "";
  for (const post of batch) {
    if (clock() + CALL_ROOM_MS > stopAt) {
      stopped = "tempo";
      break;
    }
    const stamp = new Date(clock());
    let outcome;
    try {
      outcome = mapState(await inspect(`${SITE_URL}/blog/${post.slug}`));
    } catch (err) {
      if (err instanceof QuotaError) {
        summary.cotaEsgotada = true;
        stopped = "cota";
        break;
      }
      outcome = { estado: "erro", mensagem: err.name === "TimeoutError" || err.name === "AbortError" ? "Tempo esgotado na chamada" : err.message };
    }
    const set = applyOutcome(post, outcome, stamp);
    await BlogPost.updateOne({ _id: post._id }, { $set: set }, { timestamps: false });
    summary.checked++;
    if (outcome.estado === "indexado") summary.indexed++;
    else if (outcome.estado === "erro") summary.errors.push(`${post.slug}: ${outcome.mensagem}`);
    else summary.notIndexed++;
    if (cfg.pauseMs) await pause(cfg.pauseMs);
  }

  summary.restantes = Math.max(0, pickBatch(
    (await BlogPost.find({ status: "published", deletedAt: null }).select("_id publishedAt searchConsole").lean()),
    { now: new Date(clock()), limit: 100000, recheckDays: cfg.recheckDays, cursor }
  ).length);
  if (stopped === "cota") summary.status = "cota";
  else if (stopped === "tempo") summary.status = "parcial";

  await saveCursor({
    passStartedAt: cursor.passStartedAt,
    ultimaExecucaoEm: new Date(clock()),
    ultimoResumo: { checked: summary.checked, indexed: summary.indexed, notIndexed: summary.notIndexed, errors: summary.errors.length, status: summary.status },
    cotaEsgotadaEm: summary.cotaEsgotada ? new Date(clock()) : cursor.cotaEsgotadaEm || null,
  });
  return summary;
}

module.exports = { isEnabled, config, mapState, applyOutcome, pickBatch, naoIndexadosHaMaisDe, suggestLinks, runBatch, loadCursor, NOT_INDEXED };
