const { addonBuilder, getRouter } = require("stremio-addon-sdk");

const LETTERBOXD_USER = (process.env.LETTERBOXD_USER || "sxyzr").trim().toLowerCase();
const CACHE_TTL_MS = 15 * 60 * 1000;

let cachedMetas = [];
let lastFetchTime = 0;

const manifest = {
  id: "com.sxizor.letterboxd.watchlist",
  version: "1.0.2",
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

async function fetchWatchlistHtml(pageUrl) {
  try {
    const proxyRes = await fetch(`https://api.allorigins.win/raw?url=${encodeURIComponent(pageUrl)}`);
    if (proxyRes.ok) {
      const text = await proxyRes.text();
      if (text.includes("data-film-slug")) return text;
    }
  } catch {}

  try {
    const proxyRes2 = await fetch(`https://corsproxy.io/?${encodeURIComponent(pageUrl)}`);
    if (proxyRes2.ok) {
      const text = await proxyRes2.text();
      if (text.includes("data-film-slug")) return text;
    }
  } catch {}

  return "";
}

async function fetchLetterboxdWatchlist() {
  if (cachedMetas.length > 0 && Date.now() - lastFetchTime < CACHE_TTL_MS) {
    return cachedMetas;
  }

  const films = [];
  const seenSlugs = new Set();

  for (let page = 1; page <= 3; page++) {
    const targetUrl =
      page === 1
        ? `https://letterboxd.com/${LETTERBOXD_USER}/watchlist/`
        : `https://letterboxd.com/${LETTERBOXD_USER}/watchlist/page/${page}/`;

    const html = await fetchWatchlistHtml(targetUrl);
    if (!html) break;

    const posterBlocks = html.match(/<[^>]+data-film-slug="[^"]+"[^>]*>/g) || [];
    if (posterBlocks.length === 0) break;

    for (const tag of posterBlocks) {
      const slugMatch = tag.match(/data-film-slug="([^"]+)"/);
      const nameMatch =
        tag.match(/data-film-name="([^"]+)"/) ||
        tag.match(/alt="([^"]+)"/);

      if (!slugMatch) continue;
      const slug = slugMatch[1];
      if (seenSlugs.has(slug)) continue;
      seenSlugs.add(slug);

      const rawTitle = nameMatch
        ? nameMatch[1]
            .replace(/&amp;/g, "&")
            .replace(/&#039;/g, "'")
            .replace(/&quot;/g, '"')
            .trim()
        : slug
            .replace(/-\d{4}$/, "")
            .split("-")
            .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
            .join(" ");

      const yearMatch = slug.match(/-(\d{4})$/);
      const year = yearMatch ? yearMatch[1] : null;

      films.push({ title: rawTitle, year });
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
                 
