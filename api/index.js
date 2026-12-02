const { addonBuilder, getRouter } = require("stremio-addon-sdk");

const LETTERBOXD_USER = (process.env.LETTERBOXD_USER || "").trim().toLowerCase();
const CACHE_TTL_MS = 15 * 60 * 1000;

let cachedMetas = [];
let lastFetchTime = 0;

const manifest = {
  id: "com.sxizor.letterboxd.watchlist",
  version: "1.0.0",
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
  if (!LETTERBOXD_USER) return [];

  if (cachedMetas.length > 0 && Date.now() - lastFetchTime < CACHE_TTL_MS) {
    return cachedMetas;
  }

  const films = [];
  const seenSlugs = new Set();

  for (let page = 1; page <= 4; page++) {
    const url =
      page === 1
        ? `https://letterboxd.com/${LETTERBOXD_USER}/watchlist/`
        : `https://letterboxd.com/${LETTERBOXD_USER}/watchlist/page/${page}/`;

    const res = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
      }
    });

    if (!res.ok) break;
    const html = await res.text();

    const posterBlocks = html.match(/<div[^>]+data-film-slug="[^"]+"[^>]*>[\s\S]*?<\/div>/g) || [];
    if (posterBlocks.length === 0) break;

    for (const block of posterBlocks) {
      const slugMatch = block.match(/data-film-slug="([^"]+)"/);
      const altMatch = block.match(/alt="([^"]+)"/);
      if (!slugMatch || !altMatch) continue;

      const slug = slugMatch[1];
      if (seenSlugs.has(slug)) continue;
      seenSlugs.add(slug);

      const rawName = altMatch[1]
        .replace(/&amp;/g, "&")
        .replace(/&#039;/g, "'")
        .replace(/&quot;/g, '"')
        .trim();

      const yearMatch = slug.match(/-(\d{4})$/);
      const year = yearMatch ? yearMatch[1] : null;

      films.push({ title: rawName, year });
    }
  }

  const resolved = await Promise.all(
    films.map((film) => resolveImdbMeta(film.title, film.year))
  );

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
      
