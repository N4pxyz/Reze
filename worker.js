
const VERSION = "4.6.0";

const manifest = {
  id: "org.nuvio.reze.animetosho",
  version: VERSION,
  name: "Reze",
  description: "Reze - AnimeTosho, Nyaa.si & nekoBT",
  logo: "https://raw.githubusercontent.com/N4pxyz/Gambar/main/Reze.gif",
  resources: ["stream"],
  types: ["movie", "series"],
  catalogs: [],
  idPrefixes: ["tt", "tmdb", "kitsu", "anilist"]
};

const CACHE = new Map();
const CACHE_TTL = 5 * 60 * 1000;
const REQUEST_TIMEOUT = 9000;
const MAX_SEARCH_TITLES = 5;
const MAX_SEARCH_QUERIES = 6;
const MAX_STREAMS = 15;

const NEKOBT_BASE = "https://nekobt.to/api/v1/";
const NEKOBT_MAPPING_URL =
  "https://raw.githubusercontent.com/ThaUnknown/anime-lists-ts/refs/heads/main/data/nbt-mapping.json";

export default {
  async fetch(request, env = {}) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: corsHeaders()
      });
    }

    if (request.method !== "GET") {
      return jsonResponse({ error: "Method not allowed" }, 405);
    }

    if (url.pathname === "/manifest.json") {
      return jsonResponse(manifest);
    }

    const match = url.pathname.match(
      /^\/stream\/(movie|series)\/(.+)\.json$/
    );

    if (match) {
      try {
        const type = match[1];
        const rawId = decodeURIComponent(match[2]);

        const info = await getTitles(type, rawId);

        if (!info.titles.length) {
          return jsonResponse({ streams: [] });
        }

        const streams = await searchAllSources(
          info.titles,
          info.season,
          info.episode,
          type,
          info.year,
          info.nekoIds
        );

        return jsonResponse({ streams });
      } catch (error) {
        return jsonResponse({
          streams: [],
          error: error?.message || "Unexpected error"
        });
      }
    }

    return new Response("Reze Chann", {
      status: 200,
      headers: corsHeaders()
    });
  }
};

function corsHeaders() {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Cache-Control": "no-store"
  };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders(),
      "Content-Type": "application/json; charset=utf-8"
    }
  });
}

async function fetchWithTimeout(url, options = {}, timeout = REQUEST_TIMEOUT) {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort("Request timeout"),
    timeout
  );

  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal
    });
  } finally {
    clearTimeout(timer);
  }
}

async function cached(key, loader, ttl = CACHE_TTL) {
  const now = Date.now();
  const hit = CACHE.get(key);

  if (hit && hit.expires > now) {
    return hit.value;
  }

  const value = await loader();

  CACHE.set(key, {
    value,
    expires: now + ttl
  });

  if (CACHE.size > 150) {
    for (const [k, v] of CACHE) {
      if (v.expires <= now) CACHE.delete(k);
    }

    while (CACHE.size > 150) {
      CACHE.delete(CACHE.keys().next().value);
    }
  }

  return value;
}

function positiveInt(value, fallback) {
  const n = Number.parseInt(value, 10);

  return Number.isFinite(n) && n > 0
    ? n
    : fallback;
}

function parseStreamId(type, rawId) {
  const parts = String(rawId).split(":");
  const prefix = parts[0];
  let id = parts[1] || "";
  let season = 1;
  let episode = 1;

  if (prefix === "tmdb") {
    if (parts.length >= 4) {
      season = positiveInt(parts[2], 1);
      episode = positiveInt(parts[3], 1);
    } else if (parts.length === 3) {
      episode = positiveInt(parts[2], 1);
    }
  } else if (prefix === "kitsu" || prefix === "anilist") {
    if (parts.length >= 4) {
      season = positiveInt(parts[2], 1);
      episode = positiveInt(parts[3], 1);
    } else if (parts.length === 3) {
      episode = positiveInt(parts[2], 1);
    }
  } else if (/^tt\d+$/i.test(prefix)) {
    id = prefix;

    if (parts.length >= 3) {
      season = positiveInt(parts[1], 1);
      episode = positiveInt(parts[2], 1);
    } else if (parts.length === 2) {
      episode = positiveInt(parts[1], 1);
    }
  }

  if (
    !id &&
    prefix !== "tmdb" &&
    prefix !== "kitsu" &&
    prefix !== "anilist"
  ) {
    id = prefix;
  }

  if (type === "movie") {
    season = 1;
    episode = 1;
  }

  return {
    prefix,
    id,
    season,
    episode
  };
}

async function fetchAniList(query, variables) {
  try {
    const res = await fetchWithTimeout(
      "https://graphql.anilist.co",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Accept": "application/json"
        },
        body: JSON.stringify({
          query,
          variables
        })
      }
    );

    if (!res.ok) return null;

    return await res.json();
  } catch {
    return null;
  }
}

function addTitle(set, value) {
  if (typeof value !== "string") return;

  const title = value.trim();

  if (title.length >= 2 && title.length <= 120) {
    set.add(title);
  }
}

function extractAniListTitles(media, set) {
  if (!media) return;

  addTitle(set, media.title?.romaji);
  addTitle(set, media.title?.english);

  if (Array.isArray(media.synonyms)) {
    media.synonyms
      .slice(0, 8)
      .forEach(title => addTitle(set, title));
  }
}

async function getTitles(type, rawId) {
  const parsed = parseStreamId(type, rawId);
  const { prefix, id, season, episode } = parsed;

  const titles = new Set();
  let year = null;

  // Identifiers used by nekoBT mapping.
  const nekoIds = {
    tvdbId: null,
    tmdbId: prefix === "tmdb" ? id : null,
    imdbId: /^tt\d+$/i.test(prefix) ? prefix : null
  };

  if (prefix === "anilist") {
    const data = await fetchAniList(
      "query ($id: Int) { Media(id: $id, type: ANIME) { title { romaji english } synonyms startDate { year } } }",
      {
        id: Number.parseInt(id, 10)
      }
    );

    const media = data?.data?.Media;

    extractAniListTitles(media, titles);
    year = media?.startDate?.year || null;

    return {
      titles: [...titles],
      season,
      episode,
      year,
      nekoIds
    };
  }

  if (prefix === "kitsu") {
    try {
      const data = await cached(
        `kitsu:${id}`,
        async () => {
          const res = await fetchWithTimeout(
            `https://kitsu.io/api/edge/anime/${encodeURIComponent(id)}`
          );

          if (!res.ok) return null;

          return await res.json();
        }
      );

      const attrs = data?.data?.attributes;

      addTitle(titles, attrs?.titles?.en_jp);
      addTitle(titles, attrs?.titles?.en);
      addTitle(titles, attrs?.canonicalTitle);

      year = attrs?.startDate
        ? Number.parseInt(attrs.startDate.slice(0, 4), 10)
        : null;
    } catch {}
  } else {
    const lookupId =
      prefix === "tmdb"
        ? `tmdb:${id}`
        : prefix === "tt"
          ? prefix
          : rawId.split(":")[0];

    try {
      const metaData = await cached(
        `cinemeta:${type}:${lookupId}`,
        async () => {
          const res = await fetchWithTimeout(
            `https://v3-cinemeta.strem.io/meta/${type}/${encodeURIComponent(lookupId)}.json`
          );

          if (!res.ok) return null;

          return await res.json();
        }
      );

      const meta = metaData?.meta;

      addTitle(titles, meta?.name);

      if (Array.isArray(meta?.aliases)) {
        meta.aliases
          .slice(0, 8)
          .forEach(title => addTitle(titles, title));
      }

      year = meta?.year
        ? Number.parseInt(String(meta.year).slice(0, 4), 10)
        : null;
    } catch {}
  }

  const firstTitle = [...titles][0];

  if (firstTitle) {
    const aniData = await fetchAniList(
      "query ($search: String) { Page(perPage: 3) { media(search: $search, type: ANIME) { title { romaji english } synonyms startDate { year } } } }",
      {
        search: firstTitle
      }
    );

    const list = aniData?.data?.Page?.media || [];

    for (const media of list) {
      extractAniListTitles(media, titles);
    }

    if (!year && list[0]?.startDate?.year) {
      year = list[0].startDate.year;
    }
  }

  return {
    titles: [...titles],
    season,
    episode,
    year,
    nekoIds
  };
}

// --------------------------------------------------
// NEKOBT API V1
// --------------------------------------------------

async function getNekoMapping() {
  return cached(
    "nekobt:mapping",
    async () => {
      try {
        const res = await fetchWithTimeout(
          NEKOBT_MAPPING_URL,
          {
            headers: {
              "User-Agent": "Mozilla/5.0",
              "Accept": "application/json"
            }
          },
          8000
        );

        if (!res.ok) return null;

        return await res.json();
      } catch {
        return null;
      }
    },
    30 * 60 * 1000
  );
}

async function resolveNekoId(ids) {
  if (!ids) return null;

  const map = await getNekoMapping();

  if (!map) return null;

  return (
    (ids.tvdbId != null && map.tvdb?.[String(ids.tvdbId)]) ||
    (ids.tmdbId != null && map.tmdb?.[String(ids.tmdbId)]) ||
    (ids.imdbId != null && map.imdb?.[String(ids.imdbId)]) ||
    null
  );
}

async function getNekoEpisodeId(nekoId, episode) {
  try {
    const res = await fetchWithTimeout(
      `${NEKOBT_BASE}media/${encodeURIComponent(nekoId)}`,
      {},
      8000
    );

    if (!res.ok) return null;

    const data = await res.json();

    if (data.error) return null;

    const episodes = data.data?.episodes || [];

    const found = episodes.find(
      ep => Number(ep.episode) === Number(episode)
    );

    return found?.id ?? null;
  } catch {
    return null;
  }
}

async function queryNekoBT(ids, episode, type) {
  try {
    const nekoId = await resolveNekoId(ids);

    if (!nekoId) return [];

    let episodeId = null;

    if (type === "series") {
      episodeId = await getNekoEpisodeId(
        nekoId,
        episode
      );

      // Avoid returning the entire series when episode lookup fails.
      if (episodeId == null) return [];
    }

    let url =
      `${NEKOBT_BASE}torrents/search?media_id=${encodeURIComponent(nekoId)}`;

    if (episodeId != null) {
      url += `&episode_ids=${encodeURIComponent(episodeId)}`;
    }

    const res = await fetchWithTimeout(
      url,
      {
        headers: {
          "User-Agent": "Mozilla/5.0",
          "Accept": "application/json"
        }
      },
      9000
    );

    if (!res.ok) return [];

    const data = await res.json();

    if (data.error) return [];

    const results = data.data?.results || [];

    return results.map(item => {
      const hash = String(
        item.infohash || ""
      ).toLowerCase();

      return {
        source: "nekoBT",
        indexer: "nekoBT",
        title: item.title || "",
        info_hash: hash,
        magnet: item.magnet || "",
        seeders: Number(item.seeders || 0),
        leechers: Number(item.leechers || 0),
        total_size: Number(item.filesize || 0) || null,
        timestamp: item.uploaded_at
          ? Date.parse(item.uploaded_at) || null
          : null
      };
    }).filter(item =>
      /^[a-f0-9]{40}$/.test(item.info_hash)
    );
  } catch {
    return [];
  }
}

// --------------------------------------------------
// FORMATTER
// --------------------------------------------------

function formatSize(bytes) {
  const n = Number(bytes);

  if (!Number.isFinite(n) || n <= 0) {
    return "Unknown size";
  }

  const units = ["B", "KB", "MB", "GB", "TB"];

  const i = Math.min(
    Math.floor(Math.log(n) / Math.log(1024)),
    units.length - 1
  );

  return `${(n / Math.pow(1024, i)).toFixed(2)} ${units[i]}`;
}

function detectSubtitles(item) {
  const raw = item.title || "";
  const multi = /multi[\s._-]*sub/i.test(raw);

  const meta = [
    typeof item.subtitles === "string"
      ? item.subtitles
      : "",
    Array.isArray(item.subtitles)
      ? item.subtitles.join(" ")
      : "",
    Array.isArray(item.attachments)
      ? JSON.stringify(item.attachments)
      : ""
  ].join(" ");

  const text = `${raw} ${meta}`;

  const patterns = [
    ["Indonesian", /\b(ind|indo|indonesian)\b/i],
    ["English", /\b(eng|english)\b/i],
    ["Japanese", /\b(jpn|jap|japanese)\b/i],
    ["Malay", /\b(msa|may|malay)\b/i],
    ["Thai", /\b(tha|thai)\b/i],
    ["Vietnamese", /\b(vie|vietnamese)\b/i],
    ["Chinese", /\b(chi|chs|cht|chinese)\b/i],
    ["Korean", /\b(kor|korean)\b/i],
    ["Spanish", /\b(spa|spanish)\b/i],
    ["French", /\b(fre|fra|french)\b/i],
    ["German", /\b(ger|deu|german)\b/i],
    ["Russian", /\b(rus|russian)\b/i],
    ["Arabic", /\b(ara|arabic)\b/i]
  ];

  const langs = patterns
    .filter(([, re]) => re.test(text))
    .map(([name]) => name);

  if (multi) {
    return langs.length
      ? `Multi-Subs • ${langs.join(" • ")}`
      : "Multi-Subs";
  }

  return langs.length
    ? `Subtitles: ${langs.join(", ")}`
    : "";
}

async function hasIndonesianAudio(item) {
  const raw = item.title || "";

  if (
    !/(multi[\s._-]*audio|dual[\s._-]*audio|toonshub|varyg|netflix|\bnf\b|bstation|dub)/i.test(raw)
  ) {
    return false;
  }

  if (/\b(indo[\s._-]*dub|indonesian[\s._-]*dub)\b/i.test(raw)) {
    return true;
  }

  if (!item.id) return false;

  try {
    const detail = await cached(
      `tosho-detail:${item.id}`,
      async () => {
        const res = await fetchWithTimeout(
          `https://feed.animetosho.net/json?show=torrent&id=${encodeURIComponent(item.id)}`,
          {
            headers: {
              "User-Agent": "Mozilla/5.0"
            }
          },
          6000
        );

        if (!res.ok) return null;

        return await res.json();
      },
      10 * 60 * 1000
    );

    return /audio[^\]]{0,100}\b(indonesian|ind)\b/i.test(
      JSON.stringify(detail || {})
    );
  } catch {
    return false;
  }
}

function extractResolution(raw) {
  if (/4320p|8k/i.test(raw)) return "8K";
  if (/2160p|4k|uhd/i.test(raw)) return "4K";
  if (/1440p|2k|qhd/i.test(raw)) return "2K";
  if (/1080p/i.test(raw)) return "1080p";
  if (/720p/i.test(raw)) return "720p";
  if (/480p/i.test(raw)) return "480p";
  if (/360p/i.test(raw)) return "360p";

  return "Direct";
}

function extractQuality(raw) {
  const patterns = [
    [/\b(blu[\s._-]?ray|bdrip|brrip)\b/i, "BluRay"],
    [/\b(web[\s._-]?dl)\b/i, "WEB-DL"],
    [/\b(web[\s._-]?rip)\b/i, "WEBRip"],
    [/\b(hdtv)\b/i, "HDTV"],
    [/\b(dvdrip|dvd)\b/i, "DVDRip"]
  ];

  for (const [re, value] of patterns) {
    if (re.test(raw)) return value;
  }

  return "Torrent";
}

function extractEncode(raw) {
  const match = raw.match(
    /\b(x26[45]|h\.?26[45]|av1|hevc|xvid)\b/i
  );

  if (!match) return "";

  const value = match[1]
    .toLowerCase()
    .replace(".", "");

  return value === "h265"
    ? "HEVC"
    : value === "h264"
      ? "AVC"
      : value.toUpperCase();
}

function extractReleaseGroup(raw) {
  const match = raw.match(
    /-([A-Za-z0-9][A-Za-z0-9._-]{1,30})(?:\s*\[[^\]]+\])?$/
  );

  return match ? match[1] : "";
}

function extractVisualTags(raw) {
  const tags = [];

  if (/\b(10bit|10-bit)\b/i.test(raw)) {
    tags.push("10-bit");
  }

  if (/\b(hdr10\+|hdr10|hdr)\b/i.test(raw)) {
    tags.push(
      /hdr10\+/i.test(raw)
        ? "HDR10+"
        : /hdr10/i.test(raw)
          ? "HDR10"
          : "HDR"
    );
  }

  if (/\b(dolby[ ._-]?vision|dv)\b/i.test(raw)) {
    tags.push("Dolby Vision");
  }

  if (/\b(remux)\b/i.test(raw)) {
    tags.push("Remux");
  }

  return [...new Set(tags)];
}

function detectAudioLanguages(raw, indoDub) {
  const languages = [];

  if (/\b(jpn|jap|japanese)\b/i.test(raw)) {
    languages.push("Japanese");
  }

  if (/\b(multi[ ._-]?audio|multi[ ._-]?dub)\b/i.test(raw)) {
    languages.push("Multi");
  }

  if (/\b(dual[ ._-]?audio)\b/i.test(raw)) {
    languages.push("Dual");
  }

  if (indoDub) {
    languages.push("Indonesian");
  }

  return [...new Set(languages)];
}

function detectSubtitleLanguages(item) {
  const raw = item.title || "";
  const detected = detectSubtitles(item);
  const result = [];

  if (
    /\b(ind|indo|indonesian)\b/i.test(raw) ||
    /Indonesian/i.test(detected)
  ) {
    result.push("Indonesian");
  }

  if (
    /multi[\s._-]*sub/i.test(raw) ||
    /Multi-Subs/i.test(detected)
  ) {
    result.push("Multi");
  }

  return [...new Set(result)];
}

async function formatStreamCard(
  item,
  type,
  season,
  episode,
  year
) {
  const raw = item.title || "Unknown Release";

  const indoDub =
    item.source === "AnimeTosho"
      ? await hasIndonesianAudio(item)
      : /\b(indonesian[ ._-]*dub|indo[ ._-]*dub)\b/i.test(raw);

  const resolution = extractResolution(raw);

  const seeders = Number.isFinite(Number(item.seeders))
    ? Number(item.seeders)
    : 0;

  const indexer = item.indexer || item.source || "AnimeTosho";

  const languages = detectAudioLanguages(
    raw,
    indoDub
  );

  const subtitles = detectSubtitleLanguages(item);
  const quality = extractQuality(raw);
  const encode = extractEncode(raw);
  const visualTags = extractVisualTags(raw);
  const releaseGroup = extractReleaseGroup(raw);

  const seasonEpisode = type === "series"
    ? [
        `S${String(season).padStart(2, "0")}`,
        `E${String(episode).padStart(2, "0")}`
      ]
    : [];

  const streamDate =
    item.timestamp ||
    item.date ||
    item.created_at ||
    null;

  return {
    name: resolution,
    title: raw,

    infoHash: item.info_hash,

    behaviorHints: {
      filename: raw
    },

    sources: item.info_hash
      ? [
          "tracker:http://tracker.wf",
          `dht:${item.info_hash}`
        ]
      : [],

    resolution,
    library: false,
    preloading: false,
    date: streamDate,
    seasonEpisode,
    year: year || null,
    quality,
    visualTags,
    encode,
    seeders,
    indexer,
    releaseGroup,
    languages,
    subtitles,
    size: Number(item.total_size) || null,
    sizeText: formatSize(item.total_size)
  };
}

// --------------------------------------------------
// ANIMETOSHO
// --------------------------------------------------

async function queryTosho(query) {
  return cached(
    `tosho-search:${query.toLowerCase()}`,
    async () => {
      try {
        const res = await fetchWithTimeout(
          `https://feed.animetosho.net/json?q=${encodeURIComponent(query)}`,
          {
            headers: {
              "User-Agent": "Mozilla/5.0",
              "Accept": "application/json"
            }
          },
          7000
        );

        if (!res.ok) return [];

        const data = await res.json();

        return Array.isArray(data)
          ? data.map(item => ({
              ...item,
              source: "AnimeTosho",
              indexer: item.nyaa_id ? "NyaaSi" : "AnimeTosho",
              info_hash: item.info_hash,
              total_size: item.total_size
            }))
          : [];
      } catch {
        return [];
      }
    },
    2 * 60 * 1000
  );
}

// --------------------------------------------------
// RSS PARSER
// --------------------------------------------------

function decodeXml(str) {
  return String(str || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&#039;/g, "'")
    .replace(/&#(\d+);/g, (_, n) =>
      String.fromCodePoint(Number(n))
    )
    .replace(/&#x([a-f0-9]+);/gi, (_, n) =>
      String.fromCodePoint(parseInt(n, 16))
    );
}

function extractXmlTag(block, tagName) {
  const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  const re = new RegExp(
    `<(?:[\\w.-]+:)?${escaped}\\b[^>]*>([\\s\\S]*?)<\\/(?:[\\w.-]+:)?${escaped}\\s*>`,
    "i"
  );

  const match = String(block || "").match(re);

  if (!match) return "";

  return decodeXml(
    match[1]
      .replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/i, "$1")
      .trim()
  );
}

function extractXmlAttribute(block, tagName, attributeName) {
  const tag = new RegExp(
    `<${tagName}\\b([^>]*)>`,
    "i"
  ).exec(String(block || ""));

  if (!tag) return "";

  const attr = new RegExp(
    `\\b${attributeName}\\s*=\\s*(["'])(.*?)\\1`,
    "i"
  ).exec(tag[1]);

  return attr
    ? decodeXml(attr[2].trim())
    : "";
}

function extractTorznabAttribute(block, attributeName) {
  const re = /<(?:torznab:)?attr\b([^>]*)\/?\s*>/gi;

  let match;

  while ((match = re.exec(String(block || "")))) {
    const attrs = match[1];

    const name = /\bname\s*=\s*(["'])(.*?)\1/i.exec(attrs)?.[2];

    if (
      String(name || "").toLowerCase() !==
      attributeName.toLowerCase()
    ) {
      continue;
    }

    const value = /\bvalue\s*=\s*(["'])(.*?)\1/i.exec(attrs)?.[2];

    if (value !== undefined) {
      return decodeXml(value.trim());
    }
  }

  return "";
}

function extractInfoHash(value) {
  const text = String(value || "");

  const hex = text.match(
    /(?:btih:)?([a-f0-9]{40})/i
  );

  return hex ? hex[1].toLowerCase() : "";
}

function parseRssItems(xml, source) {
  const blocks =
    String(xml || "").match(/<item\b[\s\S]*?<\/item>/gi) || [];

  const results = [];

  for (const block of blocks) {
    const title = extractXmlTag(block, "title");
    const link = extractXmlTag(block, "link");
    const guid = extractXmlTag(block, "guid");

    const magnetAttr = extractTorznabAttribute(
      block,
      "magneturl"
    );

    const magnet =
      magnetAttr ||
      (link.startsWith("magnet:") ? link : "") ||
      (guid.startsWith("magnet:") ? guid : "");

    const hashFromXml =
      extractXmlTag(block, "infoHash") ||
      extractXmlTag(block, "info_hash") ||
      extractTorznabAttribute(block, "infohash");

    const info_hash =
      extractInfoHash(hashFromXml) ||
      extractInfoHash(magnet) ||
      extractInfoHash(guid);

    const seedersRaw =
      extractXmlTag(block, "seeders") ||
      extractTorznabAttribute(block, "seeders");

    const sizeRaw =
      extractXmlTag(block, "size") ||
      extractTorznabAttribute(block, "size");

    const pubDate = extractXmlTag(block, "pubDate");

    const size = Number(sizeRaw);
    const seeders = Number.parseInt(seedersRaw || "0", 10) || 0;

    if (!title || !info_hash) continue;

    results.push({
      source,
      indexer: source,
      title,
      info_hash,
      seeders,
      total_size:
        Number.isFinite(size) && size > 0
          ? size
          : null,
      timestamp: pubDate
        ? Date.parse(pubDate) || null
        : null
    });
  }

  return results;
}

// --------------------------------------------------
// NYAA.SI RSS
// --------------------------------------------------

async function queryNyaa(query) {
  return cached(
    `nyaa-search:${query.toLowerCase()}`,
    async () => {
      try {
        const url =
          `https://nyaa.si/?page=rss&q=${encodeURIComponent(query)}&c=1_0&f=0`;

        const res = await fetchWithTimeout(
          url,
          {
            headers: {
              "User-Agent": "Mozilla/5.0",
              "Accept": "application/rss+xml, application/xml, text/xml"
            }
          },
          7000
        );

        if (!res.ok) return [];

        return parseRssItems(
          await res.text(),
          "NyaaSi"
        );
      } catch {
        return [];
      }
    },
    2 * 60 * 1000
  );
}

// --------------------------------------------------
// SEARCH QUERIES
// --------------------------------------------------

function buildSearchQueries(
  titles,
  season,
  episode,
  type,
  year
) {
  const queries = new Set();

  for (const title of titles.slice(0, MAX_SEARCH_TITLES)) {
    if (type === "movie") {
      queries.add(title);

      if (year) {
        queries.add(`${title} ${year}`);
      }
    } else {
      const s = String(season).padStart(2, "0");
      const e = String(episode).padStart(2, "0");

      queries.add(`${title} S${s}E${e}`);
      queries.add(`${title} ${e}`);
    }

    if (queries.size >= MAX_SEARCH_QUERIES) {
      break;
    }
  }

  return [...queries].slice(0, MAX_SEARCH_QUERIES);
}

// --------------------------------------------------
// FILTERS
// --------------------------------------------------

function isStrictSeasonAndEpisode(
  rawTitle,
  targetSeason,
  targetEpisode
) {
  const title = String(rawTitle || "");
  const season = Number(targetSeason);
  const episode = Number(targetEpisode);

  if (
    !Number.isInteger(season) ||
    !Number.isInteger(episode) ||
    season < 1 ||
    episode < 1
  ) {
    return false;
  }

  const explicitSE = title.match(
    /\bS\s*0*(\d{1,2})\s*E\s*0*(\d{1,3})\b/i
  );

  if (explicitSE) {
    return (
      Number(explicitSE[1]) === season &&
      Number(explicitSE[2]) === episode
    );
  }

  const explicitSeason = title.match(
    /\b(?:Season\s*0*(\d{1,2})|S\s*0*(\d{1,2})|0*(\d{1,2})\s*(?:st|nd|rd|th)\s*Season)\b/i
  );

  const seasonNumber = explicitSeason
    ? Number(
        explicitSeason[1] ||
        explicitSeason[2] ||
        explicitSeason[3]
      )
    : null;

  const seasonXEpisode = title.match(
    /\b0*(\d{1,2})\s*x\s*0*(\d{1,3})\b/i
  );

  if (seasonXEpisode) {
    return (
      Number(seasonXEpisode[1]) === season &&
      Number(seasonXEpisode[2]) === episode
    );
  }

  if (
    seasonNumber !== null &&
    seasonNumber !== season
  ) {
    return false;
  }

  if (season > 1 && seasonNumber === null) {
    return false;
  }

  const ep = String(episode);

  const explicitEpisode = new RegExp(
    `\\b(?:E|EP|Episode)\\s*0*${ep}(?!\\d)`,
    "i"
  );

  if (explicitEpisode.test(title)) {
    return true;
  }

  const bareEpisode = new RegExp(
    `(?:^|[\\s._-]|\\[|\\()0*${ep}(?:v\\d+)?(?=$|[\\s._-]|\\]|\\))`,
    "i"
  );

  return bareEpisode.test(title);
}

function normalizeTitle(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function titleLooksRelevant(releaseTitle, titles) {
  const release = normalizeTitle(releaseTitle);

  if (!release) return false;

  return titles.some(title => {
    const normalized = normalizeTitle(title);

    if (!normalized) return false;

    if (release.includes(normalized)) {
      return true;
    }

    const words = normalized
      .split(" ")
      .filter(word => word.length > 2);

    if (!words.length) return false;

    const matches = words.filter(
      word => release.includes(word)
    ).length;

    return matches / words.length >= 0.75;
  });
}

// --------------------------------------------------
// MERGE ALL SOURCES
// --------------------------------------------------

async function searchAllSources(
  titles,
  season,
  episode,
  type,
  year,
  nekoIds
) {
  const queries = buildSearchQueries(
    titles,
    season,
    episode,
    type,
    year
  );

  if (!queries.length) return [];

  const [searchBatches, nekoResults] = await Promise.all([
    Promise.all(
      queries.map(async query => {
        const [tosho, nyaa] = await Promise.all([
          queryTosho(query),
          queryNyaa(query)
        ]);

        return [
          ...tosho,
          ...nyaa
        ];
      })
    ),

    queryNekoBT(
      nekoIds,
      episode,
      type
    )
  ]);

  const unique = new Map();

  const allResults = [
    ...searchBatches.flat(),
    ...nekoResults
  ];

  for (const item of allResults) {
    const hash = String(
      item?.info_hash || ""
    ).toLowerCase();

    if (!/^[a-f0-9]{40}$/.test(hash)) continue;
    if (unique.has(hash)) continue;
    if (!item.title) continue;

    if (!titleLooksRelevant(item.title, titles)) {
      continue;
    }

    if (
      type === "series" &&
      !isStrictSeasonAndEpisode(
        item.title,
        season,
        episode
      )
    ) {
      continue;
    }

    unique.set(hash, {
      ...item,
      info_hash: hash
    });
  }

  const filtered = [...unique.values()];

  filtered.sort(
    (a, b) =>
      (Number(b.seeders) || 0) -
      (Number(a.seeders) || 0)
  );

  const selected = filtered.slice(
    0,
    MAX_STREAMS
  );

  return Promise.all(
    selected.map(item =>
      formatStreamCard(
        item,
        type,
        season,
        episode,
        year
      )
    )
  );
}
