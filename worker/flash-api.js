// Flash Radar — Cloudflare Worker (tempo real)
//
// O feed do UOL Flash só aceita pedidos vindos de www.uol.com.br, então o navegador
// não consegue lê-lo de outro site. Este Worker busca o feed no servidor e devolve
// os posts mais recentes já normalizados, com CORS liberado só para o Flash Radar.
//
// Não é um proxy aberto: só chama os endpoints fixos do Flash abaixo.
//
//   GET /posts  →  { atualizado, posts: [...] }   (mesmo formato de site/posts.json)

const ORIGENS_PERMITIDAS = [
  "https://micaelllevi.github.io",
  "http://localhost:8080",
  "http://127.0.0.1:8080",
];
const CACHE_SEGUNDOS = 15; // vários visitantes ao mesmo tempo = 1 consulta ao UOL a cada 15 s
const PAGINAS = 2; // 18 posts mais recentes

const FEED = "https://recommend.flash.uol.com.br/recommend_cards";
const JUPITER = "https://c.jsuol.com.br/assets/jupiter-feed";
const JUPITER_PARAMS = { configPath: "flash/flash", forcedFormat: "NORMAL", forcedUserAgent: "WEB", forcedDomain: "www.uol.com.br", v: "1.6.11" };
const HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36",
  Referer: "https://www.uol.com.br/flash/",
  Origin: "https://www.uol.com.br",
  Accept: "application/json",
};

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const origem = request.headers.get("Origin");
    const cors = ORIGENS_PERMITIDAS.includes(origem)
      ? { "Access-Control-Allow-Origin": origem, Vary: "Origin" }
      : {};

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: { ...cors, "Access-Control-Allow-Methods": "GET", "Access-Control-Max-Age": "86400" } });
    }
    if (request.method !== "GET" || url.pathname !== "/posts") {
      return new Response("Flash Radar API — use GET /posts", { status: 404, headers: cors });
    }
    if (origem && !cors["Access-Control-Allow-Origin"]) {
      return new Response("origem não permitida", { status: 403 });
    }

    // Cache compartilhado do Cloudflare (não existe ao testar no Node).
    const cache = typeof caches !== "undefined" ? caches.default : null;
    const chave = new Request(`${url.origin}/posts`);
    let resposta = cache && (await cache.match(chave));
    if (!resposta) {
      try {
        const corpo = JSON.stringify(await coletar());
        resposta = new Response(corpo, {
          headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": `public, max-age=${CACHE_SEGUNDOS}` },
        });
        if (cache) ctx.waitUntil(cache.put(chave, resposta.clone()));
      } catch (e) {
        return new Response(JSON.stringify({ erro: String(e.message || e) }), {
          status: 502, headers: { ...cors, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
        });
      }
    }
    const final = new Response(resposta.body, resposta);
    for (const [k, v] of Object.entries(cors)) final.headers.set(k, v);
    return final;
  },
};

async function getJSON(url, params = {}) {
  const qs = new URLSearchParams(params).toString();
  const r = await fetch(qs ? `${url}?${qs}` : url, { headers: HEADERS, signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`${new URL(url).host}: HTTP ${r.status}`);
  return r.json();
}
const jupiter = (servico, ids) => getJSON(JUPITER, { loadFetchApi: servico, ids: ids.join(","), ...JUPITER_PARAMS });
const lotes = (lista, n) => Array.from({ length: Math.ceil(lista.length / n) }, (_, i) => lista.slice(i * n, i * n + n));

async function coletar() {
  const uolId = crypto.randomUUID(), sessionId = crypto.randomUUID();
  const ordem = [], itens = new Map();
  for (let p = 0; p < PAGINAS; p++) {
    const { items = [] } = await getJSON(FEED, { uol_id: uolId, media_ids: ordem.join(","), session_id: sessionId });
    for (const i of items) if (i?.id && !itens.has(i.id)) { itens.set(i.id, i); ordem.push(i.id); }
    if (!items.length) break;
  }
  if (!ordem.length) throw new Error("feed vazio");

  const idsPerfis = [...new Set([...itens.values()].flatMap((i) => i.profiles || []))];
  const videos = [...itens.values()].filter((i) => i.mediaId);

  // Detalhes (máx. 10 por chamada), perfis e duração dos vídeos, tudo em paralelo.
  const [detalhesLotes, perfisLotes, duracoes] = await Promise.all([
    Promise.all(lotes(ordem, 9).map((l) => jupiter("FlashMultimodalApiService", l).catch(() => ({})))),
    Promise.all(lotes(idsPerfis, 40).map((l) => jupiter("FlashProfileApiService", l).catch(() => ({})))),
    Promise.all(videos.map((v) =>
      getJSON(`https://api.mais.uol.com.br/apiuol/v3/media/detail/${v.mediaId}`).then((r) => [v.id, r.item?.duration || null]).catch(() => [v.id, null]))),
  ]);
  const detalhes = Object.assign({}, ...detalhesLotes);
  const perfis = {};
  for (const r of perfisLotes) for (const p of Array.isArray(r.items) ? r.items : Object.values(r)) if (p?.id) perfis[p.id] = p;
  const duracao = Object.fromEntries(duracoes);

  const posts = ordem.map((id) => {
    const i = itens.get(id), d = detalhes[id] || {};
    const cards = i.cards || [];
    const imagens = cards.map((c) => c.image?.src).filter(Boolean);
    if (!imagens.length && i.mediaId) imagens.push(`https://thumb.mais.uol.com.br/${i.mediaId}.jpg`);
    return {
      id,
      tipo: i.type || "post",
      titulo: (i.description || i.title || "").trim() || "(sem título)",
      publicado: d.dateTs ? new Date(d.dateTs).toISOString() : null,
      legenda: (d.caption || i.caption || "").trim(),
      imagens,
      videoId: i.mediaId || null,
      duracao: duracao[id] || null,
      url: d.url || `https://www.uol.com.br/flash?c=${id}`,
      materia: cards.map((c) => c.link).filter(Boolean).at(-1) || i.link || null,
      perfis: (i.profiles || []).map((p) => perfis[p]?.name).filter(Boolean),
      comentariosId: i.commentsId || null,
    };
  });
  return { atualizado: new Date().toISOString(), posts };
}
