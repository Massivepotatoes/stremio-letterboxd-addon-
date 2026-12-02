const { addonBuilder, getRouter } = require("stremio-addon-sdk");

const LETTERBOXD_USER = (process.env.LETTERBOXD_USER || "sxyzr").trim().toLowerCase();
const CACHE_TTL_MS = 15 * 60 * 1000;

let cachedMetas = [];
let lastFetchTime = 0;

const manifest = {
  id: "com.sxizor.letterboxd.watchlist",
  version: "1.0.1",
  name: "Letterboxd Watchlist",
  description: "Syncs your public Letterboxd watchlist directly onto your Stremio home screen",
  resources: ["catalog"],
  types: ["movie"],
  idPrefixes: ["tt"],
  catalogs: [
    {
      type: "movie",
      id: "letterboxd-watchlist",
      name: "Letterboxd Watchlist"
    }
  ]
};

const builder = new addonBuilder(manifest);

async function resolveImdbMeta(title, year) {
  try {
    const query = encodeURIComponent(title);
    const res = await fetch(`https://v3-cinemeta.strem.io/catalog/movie/top/search=${query}.json`);
    if (!res.ok) return null;
    const data = await res.json();
    if (!Array.isArray(data.metas) || data.metas.length === 0) return null;

    const match =
      (year && data.metas.find((m) => String(m.releaseInfo || "").startsWith(String(year)))) ||
      data.metas[0];

    if (!match || !match.id?.startsWith("tt")) return null;

    return {
      id: match.id,
      type: "movie",
      name: match.name || title,
      poster: match.poster || `https://images.metahub.space/poster/medium/${match.id}/img`,
      releaseInfo: match.releaseInfo || year || undefined,
      imdbRating: match.imdbRating || undefined
    };
  } catch {
    return null;
  }
}

async function fetchLetterboxdWatchlist() {
  if (cachedMetas.length > 0 && Date.now() - lastFetchTime < CACHE_TTL_MS) {
    return cachedMetas;
  }

  const films = [];
  const seen = new Set();

  const rssRes = await fetch(`https://letterboxd.com/${LETTERBOXD_USER}/watchlist/rss/`, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; StremioAddon/1.0)" }
  });

  if (rssRes.ok) {
    const xml = await rssRes.text();
    const items = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
    for (const item of items) {
      const titleMatch =
        item.match(/<letterboxd:filmTitle><!\[CDATA\[([\s\S]*?)\]\]><\/letterboxd:filmTitle>/) ||
        item.match(/<letterboxd:filmTitle>([^<]+)<\/letterboxd:filmTitle>/);
      const yearMatch = item.match(/<letterboxd:filmYear>(\d{4})<\/letterboxd:filmYear>/);
      if (!titleMatch) continue;

      const title = titleMatch[1].trim();
      const year = yearMatch ? yearMatch[1] : null;
      const key = `${title}-${year}`;
      if (seen.has(key)) continue;
      seen.add(key);
      films.push({ title, year });
    }
  }

  const resolved = await Promise.all(films.map((f) => resolveImdbMeta(f.title, f.year)));
  const validMetas = resolved.filter(Boolean);
  if (validMetas.length > 0) {
    cachedMetas = validMetas;
    lastFetchTime = Date.now();
  }
  return cachedMetas;
}

builder.defineCatalogHandler(async ({ type, id }) => {
  if (type === "movie" && id === "letterboxd-watchlist") {
    const metas = await fetchLetterboxdWatchlist();
    return { metas };
  }
  return { metas: [] };
});

const addonRouter = getRouter(builder.getInterface());

module.exports = (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "*");
  addonRouter(req, res, () => {
    res.statusCode = 404;
    res.end("Not Found");
  });
};
