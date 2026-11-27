#!/usr/bin/env node
// Coleta os posts mais recentes do UOL Flash e atualiza o arquivo histórico.
//
//   node scripts/coletar.mjs [--paginas 16]
//
// Lê/grava  data/posts.json  (histórico completo, versionado no git)
// Gera      site/posts.json  (os mais recentes, lido pela página)
//
// API não oficial: recommend.flash.uol.com.br (feed cronológico, paginado por
// media_ids) + c.jsuol.com.br/assets/jupiter-feed (data, legenda e perfis).

import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ARQUIVO = join(ROOT, "data", "posts.json");
const SAIDA = join(ROOT, "site", "posts.json");
const LIMITE_ARQUIVO = 5000; // posts guardados no histórico
const LIMITE_SITE = 600; // posts publicados na página

const FEED = "https://recommend.flash.uol.com.br/recommend_cards";
const JUPITER = "https://c.jsuol.com.br/assets/jupiter-feed";
const JUPITER_PARAMS = { configPath: "flash/flash", forcedFormat: "NORMAL", forcedUserAgent: "WEB", forcedDomain: "www.uol.com.br", v: "1.6.11" };
const HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36",
  Referer: "https://www.uol.com.br/flash/",
  Origin: "https://www.uol.com.br",
};

const args = process.argv.slice(2);
const argNum = (name, def) => { const i = args.indexOf(name); return i >= 0 ? Number(args[i + 1]) : def; };
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

async function getJSON(url, params) {
  const full = `${url}?${new URLSearchParams(params)}`;
  for (let tentativa = 1; ; tentativa++) {
    try {
      const r = await fetch(full, { headers: HEADERS, signal: AbortSignal.timeout(20_000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } catch (e) {
      if (tentativa >= 4) throw new Error(`${url}: ${e.message}`);
      await new Promise((ok) => setTimeout(ok, 1500 * tentativa));
    }
  }
}
const jupiter = (servico, ids) => getJSON(JUPITER, { loadFetchApi: servico, ids: ids.join(","), ...JUPITER_PARAMS });
const lotes = (lista, n) => Array.from({ length: Math.ceil(lista.length / n) }, (_, i) => lista.slice(i * n, i * n + n));

// ---------- histórico ----------
const arquivo = existsSync(ARQUIVO) ? JSON.parse(readFileSync(ARQUIVO, "utf8")) : { posts: [] };
const conhecidos = new Map(arquivo.posts.map((p) => [p.id, p]));
const primeiraVez = conhecidos.size === 0;
// O servidor recusa URLs > ~4 KB, o que limita media_ids a ~150 posts (16 páginas).
const MAX_IDS = 140;
const maxPaginas = argNum("--paginas", 16);

// ---------- feed (cronológico; para quando alcança o que já conhecemos) ----------
const uolId = randomUUID(), sessionId = randomUUID();
const ordem = [], itens = new Map();
for (let pagina = 1; pagina <= maxPaginas && ordem.length <= MAX_IDS; pagina++) {
  const { items = [] } = await getJSON(FEED, { uol_id: uolId, media_ids: ordem.join(","), session_id: sessionId });
  const inéditos = items.filter((i) => i?.id && !itens.has(i.id));
  if (!inéditos.length) break;
  for (const i of inéditos) { itens.set(i.id, i); ordem.push(i.id); }
  const cronologicos = inéditos.filter((i) => i.recommendationCategory !== "fixed_highlighted");
  if (!primeiraVez && pagina >= 2 && cronologicos.length && cronologicos.every((i) => conhecidos.has(i.id))) break;
}
if (!ordem.length) throw new Error("O feed não retornou nenhum post.");
log(`feed: ${ordem.length} posts lidos`);

// ---------- detalhes e perfis ----------
// A API devolve no máximo 10 por chamada. Aproveita para completar posts antigos que ficaram sem data.
const pendentes = [...conhecidos.values()].filter((p) => !p.publicado && !itens.has(p.id)).slice(0, 90).map((p) => p.id);
const detalhes = {};
for (const lote of lotes([...ordem, ...pendentes], 9)) {
  try { Object.assign(detalhes, await jupiter("FlashMultimodalApiService", lote)); }
  catch (e) { log("aviso: detalhes indisponíveis —", e.message); }
}
const perfis = {};
const idsPerfis = [...new Set([...itens.values()].flatMap((i) => i.profiles || []))];
for (const lote of lotes(idsPerfis, 40)) {
  try {
    const r = await jupiter("FlashProfileApiService", lote);
    for (const p of Array.isArray(r.items) ? r.items : Object.values(r)) if (p?.id) perfis[p.id] = p;
  } catch (e) { log("aviso: perfis indisponíveis —", e.message); }
}

// ---------- normalizar e mesclar ----------
const agora = new Date().toISOString();
let novos = 0;
for (const id of ordem) {
  const i = itens.get(id), d = detalhes[id] || {};
  const cards = i.cards || [];
  const antigo = conhecidos.get(id);
  const post = {
    id,
    tipo: i.type || "post",
    titulo: (i.description || i.title || "").trim() || "(sem título)",
    publicado: d.dateTs ? new Date(d.dateTs).toISOString() : antigo?.publicado || null,
    legenda: (d.caption || i.caption || "").trim(),
    imagens: cards.map((c) => c.image?.src).filter(Boolean),
    videoId: i.mediaId || null,
    duracao: antigo?.duracao || null,
    url: d.url || `https://www.uol.com.br/flash?c=${id}`,
    materia: cards.map((c) => c.link).filter(Boolean).at(-1) || i.link || null,
    perfis: (i.profiles || []).map((p) => perfis[p]?.name).filter(Boolean),
    comentariosId: i.commentsId || null,
    coletado: antigo?.coletado || agora,
  };
  // Vídeos não trazem imagem no feed: usa a miniatura do player do UOL.
  if (!post.imagens.length && post.videoId) post.imagens = [`https://thumb.mais.uol.com.br/${post.videoId}.jpg`];
  // Na primeira coleta tudo é "visto agora"; usa a data de publicação para não marcar o arquivo inteiro como novo.
  if (primeiraVez && post.publicado) post.coletado = post.publicado;
  if (!post.perfis.length && antigo?.perfis?.length) post.perfis = antigo.perfis;
  if (!antigo) novos++;
  conhecidos.set(id, post);
}

for (const id of pendentes) {
  const d = detalhes[id];
  if (!d?.dateTs) continue;
  const p = conhecidos.get(id);
  p.publicado = new Date(d.dateTs).toISOString();
  p.legenda ||= (d.caption || "").trim();
}

// Duração dos vídeos (só dos que ainda não têm; poucas chamadas por coleta).
const semDuracao = [...conhecidos.values()].filter((p) => p.videoId && !p.duracao).slice(0, 40);
await Promise.all(semDuracao.map(async (p) => {
  try {
    const r = await getJSON(`https://api.mais.uol.com.br/apiuol/v3/media/detail/${p.videoId}`, {});
    p.duracao = r.item?.duration || null;
  } catch {}
}));

const ordenar = (a, b) => (b.publicado || b.coletado).localeCompare(a.publicado || a.coletado);
const todos = [...conhecidos.values()].sort(ordenar).slice(0, LIMITE_ARQUIVO);

mkdirSync(dirname(ARQUIVO), { recursive: true });
writeFileSync(ARQUIVO, JSON.stringify({ posts: todos }, null, 1) + "\n");

mkdirSync(dirname(SAIDA), { recursive: true });
writeFileSync(SAIDA, JSON.stringify({
  atualizado: agora,
  total: todos.length,
  novosNestaColeta: novos,
  posts: todos.slice(0, LIMITE_SITE),
}));

log(`${novos} post(s) novo(s) · ${todos.length} no histórico`);
