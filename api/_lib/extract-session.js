import crypto from 'node:crypto';

export function toHDImage(url) {
  if (!url) return '';
  return url
    .replace(/\/ab67616d[0-9a-f]{8}([0-9a-f]{24})/i, '/ab67616d0000b273$1')
    .replace(/\/ab676161[0-9a-f]{8}([0-9a-f]{24})/i, '/ab6761610000e5eb$1')
    .replace('mosaic.scdn.co/60/', 'mosaic.scdn.co/640/')
    .replace('mosaic.scdn.co/300/', 'mosaic.scdn.co/640/')
    .replace('liked-songs-64.png', 'liked-songs-640.jpg')
    .replace('liked-songs-300.png', 'liked-songs-640.jpg');
}

export function extractEntityImage(it) {
  if (!it) return null;

  // 1. Artist visuals avatar & headers
  const avatarSources = it.visuals?.avatarImage?.sources || it.visuals?.headerImage?.sources || it.avatar?.sources;
  if (avatarSources && avatarSources.length > 0) {
    const best = avatarSources.find(s => (s.height || 0) >= 300) || avatarSources[0];
    if (best?.url) return toHDImage(best.url);
  }

  // 2. Direct images.sources (Pathfinder libraryV3)
  const directSources = it.images?.sources;
  if (directSources && directSources.length > 0) {
    const best = directSources.find(s => (s.height || 0) >= 300 || (s.width || 0) >= 300) || directSources[0];
    if (best?.url) return toHDImage(best.url);
  }

  // 3. Playlist / Album images.items
  if (it.images?.items && Array.isArray(it.images.items) && it.images.items.length > 0) {
    for (const imgItem of it.images.items) {
      if (imgItem?.sources && imgItem.sources.length > 0) {
        const best = imgItem.sources.find(s => (s.height || 0) >= 300 || (s.width || 0) >= 300) || imgItem.sources[0];
        if (best?.url) return toHDImage(best.url);
      }
      if (imgItem?.url && typeof imgItem.url === 'string') {
        return toHDImage(imgItem.url);
      }
    }
  }

  // 4. CoverArt sources (albums, podcasts, singles)
  const coverSources = it.coverArt?.sources;
  if (coverSources && coverSources.length > 0) {
    const best = coverSources.find(s => (s.height || 0) >= 300 || (s.width || 0) >= 300) || coverSources[0];
    if (best?.url) return toHDImage(best.url);
  }

  // 5. visualIdentity (embeds)
  const visualImages = it.visualIdentity?.image;
  if (visualImages && visualImages.length > 0) {
    const best = visualImages.find(s => (s.maxHeight || 0) >= 300) || visualImages[visualImages.length - 1];
    if (best?.url) return toHDImage(best.url);
  }

  // 6. defaultRepresentation (radio stations, mixes)
  const defaultSources = it.defaultRepresentation?.sources;
  if (defaultSources && defaultSources.length > 0) {
    const best = defaultSources.find(s => (s.height || 0) >= 300 || (s.width || 0) >= 300) || defaultSources[0];
    if (best?.url) return toHDImage(best.url);
  }

  // 7. Direct images array
  if (Array.isArray(it.images) && it.images.length > 0) {
    for (const img of it.images) {
      if (typeof img === 'string') return toHDImage(img);
      if (img?.url && typeof img.url === 'string') return toHDImage(img.url);
      if (img?.sources && img.sources.length > 0) {
        const best = img.sources.find(s => (s.height || 0) >= 300) || img.sources[0];
        if (best?.url) return toHDImage(best.url);
      }
    }
  }

  // 8. it.image object or string
  if (it.image) {
    if (typeof it.image === 'string') return toHDImage(it.image);
    if (it.image.url) return toHDImage(it.image.url);
    if (it.image.sources && it.image.sources.length > 0) return toHDImage(it.image.sources[0].url);
  }

  // 9. Deep recursive scanner for any Spotify CDN image URL in the entity
  function findCdnUrl(obj, depth = 0) {
    if (!obj || depth > 4) return null;
    if (typeof obj === 'string') {
      if (
        obj.startsWith('http') &&
        (obj.includes('scdn.co') || obj.includes('spotifycdn.com')) &&
        !obj.includes('liked-songs') &&
        !obj.includes('.svg')
      ) {
        return toHDImage(obj);
      }
      return null;
    }
    if (Array.isArray(obj)) {
      for (const el of obj) {
        const found = findCdnUrl(el, depth + 1);
        if (found) return found;
      }
      return null;
    }
    if (typeof obj === 'object') {
      for (const [key, val] of Object.entries(obj)) {
        if (key === '__typename') continue;
        const found = findCdnUrl(val, depth + 1);
        if (found) return found;
      }
    }
    return null;
  }

  return findCdnUrl(it);
}

// Spotify TOTP generator matching active Web Player version
export function generateSpotifyTotp(timestamp = Date.now()) {
  const secretObj = { secret: ',7/*F("rLJ2oxaKL^f+E1xvP@N', version: 61 };
  const t = secretObj.secret;
  const r = t.split('').map((c, i) => c.charCodeAt(0) ^ ((i % 33) + 9));
  const str = r.join('');
  const key = Buffer.from(str, 'utf8');

  const counter = Math.floor(timestamp / 1000 / 30);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigInt64BE(BigInt(counter));

  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code = (
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff)
  ) % 1000000;

  return {
    totp: code.toString().padStart(6, '0'),
    version: secretObj.version,
  };
}

export async function getAccessTokenFromCookie(spDcCookie) {
  const cookie = cleanSpDcString(spDcCookie);
  try {
    const { totp, version } = generateSpotifyTotp(Date.now());
    const tokenUrl = `https://open.spotify.com/api/token?reason=init&productType=web-player&totp=${totp}&totpServer=${totp}&totpVer=${version}`;
    const tokenHeaders = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36',
      'Accept': 'application/json',
      'Referer': 'https://open.spotify.com/',
      'Origin': 'https://open.spotify.com',
    };
    if (cookie) {
      tokenHeaders['Cookie'] = `sp_dc=${cookie}`;
    }
    const tokenRes = await fetch(tokenUrl, { headers: tokenHeaders });
    if (tokenRes.ok) {
      const data = await tokenRes.json();
      if (data.accessToken) return data.accessToken;
    }
  } catch (e) {}

  // Fallback transport endpoint
  try {
    const fallbackHeaders = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      'Accept': 'application/json',
      'Referer': 'https://open.spotify.com/',
    };
    if (cookie) fallbackHeaders['Cookie'] = `sp_dc=${cookie}`;
    const fallbackRes = await fetch('https://open.spotify.com/get_access_token?reason=transport&productType=web_player', {
      headers: fallbackHeaders,
    });
    if (fallbackRes.ok) {
      const data = await fallbackRes.json();
      return data.accessToken || null;
    }
  } catch (e) {}

  return null;
}

let cachedSpotifySearchToken = null;
let cachedSpotifySearchTokenExpiry = 0;

export const FRANCHISE_SEARCH_ALIASES = [
  { match: /\b(los\s+)?juegos\s+del\s+hambre\b/i, alias: 'The Hunger Games' },
  { match: /\b(el\s+)?se[ñn]or\s+de\s+los\s+anillos\b/i, alias: 'The Lord of the Rings' },
  { match: /\b(la\s+)?guerra\s+de\s+las\s+galaxias\b/i, alias: 'Star Wars' },
  { match: /\b(el\s+)?juego\s+de\s+tronos\b/i, alias: 'Game of Thrones' },
  { match: /\bcancion\s+de\s+hielo\s+y\s+fuego\b/i, alias: 'A Song of Ice and Fire' },
  { match: /\bpiratas\s+del\s+caribe\b/i, alias: 'Pirates of the Caribbean' },
  { match: /\bguardianes\s+de\s+la\s+galaxia\b/i, alias: 'Guardians of the Galaxy' },
  { match: /\b(los\s+)?vengadores\b/i, alias: 'Avengers' },
  { match: /\b(el\s+)?hombre\s+ara[ñn]a\b/i, alias: 'Spider-Man' },
  { match: /\b(el\s+)?rey\s+leon\b/i, alias: 'The Lion King' },
  { match: /\b(la\s+)?bella\s+y\s+la\s+bestia\b/i, alias: 'Beauty and the Beast' },
  { match: /\b(el\s+)?padrino\b/i, alias: 'The Godfather' },
  { match: /\bpesadilla\s+antes\s+de\s+navidad\b/i, alias: 'The Nightmare Before Christmas' },
  { match: /\bel\s+viaje\s+de\s+chihiro\b/i, alias: 'Spirited Away' },
  { match: /\b(las\s+)?cronicas\s+de\s+narnia\b/i, alias: 'The Chronicles of Narnia' },
  { match: /\b(a\s+todo\s+gas|rapidos?\s+y\s+furiosos?)\b/i, alias: 'Fast & Furious' },
  { match: /\bmision\s+imposible\b/i, alias: 'Mission: Impossible' },
  { match: /\bamanecer\s+en\s+la\s+cosecha\b/i, alias: 'Sunrise on the Reaping' },
  { match: /\bbalada\s+de\s+pajaros\s+cantores\b/i, alias: 'The Ballad of Songbirds and Snakes' },
  { match: /\bcincuenta\s+sombras\s+de\s+grey\b/i, alias: 'Fifty Shades of Grey' },
  { match: /\bel\s+gran\s+showman\b/i, alias: 'The Greatest Showman' },
  { match: /\bel\s+fantasma\s+de\s+la\s+opera\b/i, alias: 'The Phantom of the Opera' },
  { match: /\binterestelar\b/i, alias: 'Interstellar' },
  { match: /\bel\s+origen\b/i, alias: 'Inception' },
  { match: /\banatomia\s+de\s+grey\b/i, alias: "Grey's Anatomy" },
  { match: /\bla\s+casa\s+de\s+papel\b/i, alias: 'Money Heist' },
  { match: /\bel\s+ultimo\s+de\s+nosotros\b/i, alias: 'The Last of Us' },
  { match: /\b(la\s+)?leyenda\s+de\s+zelda\b/i, alias: 'The Legend of Zelda' },
];

async function fetchPathfinderPlaylists(queryStr, limit, token) {
  const cleanQ = (queryStr || '').trim();
  if (!cleanQ || !token) return [];

  const variables = { query: cleanQ, limit: Math.min(30, Math.max(5, limit)), offset: 0 };
  const extensions = {
    persistedQuery: {
      version: 1,
      sha256Hash: '903df2a65d8121e27d73a2be03c01e88ebe6021bb6d4eb82a389e35d87e51d27',
    },
  };

  const url = `https://api-partner.spotify.com/pathfinder/v1/query?operationName=findPlaylists&variables=${encodeURIComponent(JSON.stringify(variables))}&extensions=${encodeURIComponent(JSON.stringify(extensions))}`;

  try {
    const res = await fetch(url, {
      headers: {
        'Authorization': 'Bearer ' + token,
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'App-Platform': 'WebPlayer',
        'Accept': 'application/json',
        'Origin': 'https://open.spotify.com',
        'Referer': 'https://open.spotify.com/',
      },
      signal: AbortSignal.timeout ? AbortSignal.timeout(4000) : undefined,
    });

    if ((res.status === 401 || res.status === 403) && token === cachedSpotifySearchToken) {
      cachedSpotifySearchToken = null;
      cachedSpotifySearchTokenExpiry = 0;
    }
    if (res.ok) {
      const json = await res.json();
      const items = json.data?.searchV2?.playlists?.items || [];
      return items.map((it) => {
        const p = it.data || it;
        const rawCover =
          p.images?.items?.[0]?.sources?.[0]?.url ||
          p.images?.sources?.[0]?.url ||
          p.images?.[0]?.url ||
          '';
        const cover = toHDImage(rawCover);
        const ownerName = p.ownerV2?.data?.name || p.owner?.name || p.owner?.display_name || 'Spotify';
        return {
          id: p.id || p.uri?.split(':').pop(),
          name: p.name,
          description: p.description || `Playlist de ${ownerName}`,
          images: cover ? [{ url: cover }] : [],
          owner: {
            display_name: ownerName,
            id: p.ownerV2?.data?.uri?.split(':').pop() || p.ownerV2?.data?.username || p.owner?.id || 'spotify',
          },
          tracks: {
            total: p.content?.totalCount || p.tracks?.total || 0,
            items: [],
          },
        };
      });
    }
  } catch (err) {
    console.warn('[searchSpotifyPublicPlaylists error]:', err.message);
  }
  return [];
}

export async function searchSpotifyPublicPlaylists(query, limit = 20, cookie = '') {
  const cleanQ = (query || '').trim();
  if (!cleanQ) return [];

  let token = null;
  if (!cookie && cachedSpotifySearchToken && Date.now() < cachedSpotifySearchTokenExpiry - 60000) {
    token = cachedSpotifySearchToken;
  } else {
    token = await getAccessTokenFromCookie(cookie);
    if (token && !cookie) {
      cachedSpotifySearchToken = token;
      cachedSpotifySearchTokenExpiry = Date.now() + 3500000;
    }
  }

  if (!token) return [];

  const queriesToRun = [cleanQ];
  const normQ = cleanQ.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const matchedAlias = FRANCHISE_SEARCH_ALIASES.find((fa) => fa.match.test(normQ));
  if (matchedAlias && !cleanQ.toLowerCase().includes(matchedAlias.alias.toLowerCase())) {
    queriesToRun.push(matchedAlias.alias);
  }

  const resultsLists = await Promise.all(
    queriesToRun.map((q) => fetchPathfinderPlaylists(q, limit, token))
  );

  const seen = new Set();
  const merged = [];
  for (const list of resultsLists) {
    for (const item of list) {
      if (item && item.id && !seen.has(item.id)) {
        seen.add(item.id);
        merged.push(item);
      }
    }
  }
  return rankPlaylists(cleanQ, merged);
}

export function scorePlaylistRelevance(query, p) {
  const norm = (s) =>
    String(s || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9ñ]+/g, ' ')
      .trim();

  const q = norm(query);
  if (!q) return 0;
  const title = norm(p.name);
  const desc = norm(p.description || '');
  const owner = norm(p.owner?.display_name || p.owner?.id || '');
  const id = String(p.id || '');
  const isSpotifyOfficial = owner === 'spotify' || id.startsWith('37i9dQ');

  let score = 0;
  const year = q.match(/\b(?:19|20)\d{2}\b/)?.[0];
  if (year) {
    const years = title.match(/\b(?:19|20)\d{2}\b/g) || [];
    if (years.some(value => value === year)) score += 350;
    else if (years.length) score -= 350;
  }
  if (isSpotifyOfficial) {
    score += 260;
  }
  if (/\b(official\s+playlist|soundtrack\s+oficial|banda\s+sonora\s+oficial|official\s+soundtrack|original\s+soundtrack)\b/i.test(p.name)) {
    score += 140;
  } else if (/\b(soundtrack|banda\s+sonora|ost|bso|score)\b/i.test(p.name)) {
    score += 60;
  }

  if (/^(this\s+is|mix\s+de|radio\s+de)\b/i.test(title)) {
    score += 50;
  }

  if (title === q) {
    score += 200;
  } else if (title.startsWith(q)) {
    score += 100;
  } else if (title.includes(q)) {
    score += 70;
  }

  for (const f of FRANCHISE_SEARCH_ALIASES) {
    if (f.match.test(q)) {
      const aliasNorm = norm(f.alias);
      if (title.includes(aliasNorm) || desc.includes(aliasNorm)) {
        score += 220;
      }
    }
  }

  const stopWords = new Set(['de', 'la', 'los', 'las', 'el', 'en', 'y', 'the', 'of', 'and', 'in', 'on', 'a', 'para', 'con']);
  const tokens = q.split(' ').filter((t) => t.length > 1 && !stopWords.has(t));
  const titleWords = new Set(title.split(' '));
  for (const tok of tokens) {
    if (titleWords.has(tok)) {
      score += 25;
    } else if (title.includes(tok)) {
      score += 12;
    } else if (desc.includes(tok)) {
      score += 6;
    } else {
      score -= 15;
    }
  }

  const isAudioIntent = /\b(audio|audiolibro|audiobook|capitulo|leer|lectura|reading|book|libro)\b/i.test(q);
  const combinedText = `${title} ${desc}`;
  const isAudioContent = /\b(audiolibro|audiobook|lee\s+conmigo|reading\s+the|pov\b|pov:|capitulo|capitulos)\b/i.test(combinedText);
  if (!isAudioIntent) {
    if (isAudioContent) {
      score -= 320;
    }
  } else {
    if (isAudioContent) {
      score += 350;
    }
  }

  if (p.images?.[0]?.url) {
    score += 15;
  }

  return score;
}

export function rankPlaylists(query, playlists) {
  if (!Array.isArray(playlists) || playlists.length === 0) return [];
  return playlists
    .map((p, i) => ({ p, i, s: scorePlaylistRelevance(query, p) }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((x) => x.p);
}

export async function getWebPlayerAuth(spDcCookie = '') {
  const cookie = cleanSpDcString(spDcCookie);
  let tokenData = null;

  try {
    const { totp, version } = generateSpotifyTotp(Date.now());
    const tokenUrl = `https://open.spotify.com/api/token?reason=init&productType=web-player&totp=${totp}&totpServer=${totp}&totpVer=${version}`;
    const tokenHeaders = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36',
      'Accept': 'application/json',
      'Referer': 'https://open.spotify.com/',
      'Origin': 'https://open.spotify.com',
    };
    if (cookie) tokenHeaders['Cookie'] = `sp_dc=${cookie}`;
    const tokenRes = await fetch(tokenUrl, { headers: tokenHeaders });
    if (tokenRes.ok) {
      tokenData = await tokenRes.json();
    }
  } catch (e) {}

  if (!tokenData || !tokenData.accessToken) {
    try {
      const fallbackHeaders = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'application/json',
        'Referer': 'https://open.spotify.com/',
      };
      if (cookie) fallbackHeaders['Cookie'] = `sp_dc=${cookie}`;
      const fallbackRes = await fetch('https://open.spotify.com/get_access_token?reason=transport&productType=web_player', {
        headers: fallbackHeaders,
      });
      if (fallbackRes.ok) {
        tokenData = await fallbackRes.json();
      }
    } catch (e) {}
  }

  const accessToken = tokenData?.accessToken || '';
  const clientId = tokenData?.clientId || 'd8a5ed958d274c2e8ee717e6a4b0971d';

  let clientToken = '';
  if (clientId) {
    try {
      const clientTokenRes = await fetch('https://clienttoken.spotify.com/v1/clienttoken', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36',
          'Origin': 'https://open.spotify.com',
          'Referer': 'https://open.spotify.com/',
        },
        body: JSON.stringify({
          client_data: {
            client_version: '1.3.8.509.g26b6eac7300d',
            client_id: clientId,
            js_sdk_data: {
              device_brand: 'unknown',
              device_model: 'unknown',
              os: 'windows',
              os_version: 'NT 10.0',
              device_id: '5db861f9-bb72-47f7-8b37-898a5d83024b',
              device_type: 'computer',
            },
          },
        }),
      });
      if (clientTokenRes.ok) {
        const ctData = await clientTokenRes.json();
        clientToken = ctData.granted_token?.token || '';
      }
    } catch (e) {}
  }

  return { accessToken, clientToken, clientId, isAnonymous: !!tokenData?.isAnonymous };
}

export function cleanSpDcString(raw) {
  if (!raw) return '';
  let str = String(raw).trim();
  str = str.replace(/^[\s"'“”‘’]+|[\s"'“”‘’;]+$/g, '').trim();
  const match = str.match(/sp_dc=([^;]+)/i);
  if (match) str = match[1].trim();
  str = str.replace(/^sp_dc=/i, '').trim();
  str = str.replace(/^[\s"'“”‘’]+|[\s"'“”‘’;]+$/g, '').trim();
  try {
    str = decodeURIComponent(str);
  } catch {}
  return str.replace(/^[\s"'“”‘’]+|[\s"'“”‘’;]+$/g, '').trim();
}

/** Cards per home section (Spotify's web player asks for 10; "Mostrar todos" shows them all) */
export const HOME_SECTION_LIMIT = 40;

/** Small track object (what the app needs to recommend and play it) */
function slimTrack(t) {
  if (!t?.id || !t.name) return null;
  return {
    id: t.id,
    name: t.name,
    duration_ms: t.duration_ms || 0,
    artists: (t.artists || []).map((a) => ({ id: a.id, name: a.name })),
    album: {
      id: t.album?.id || '',
      name: t.album?.name || '',
      images: t.album?.images?.length ? [{ url: toHDImage(t.album.images[0].url) }] : [],
    },
  };
}

/** Top artists, top songs and recent plays of the signed-in account (Spotify Web API) */
async function fetchAccountTaste(accessToken) {
  const get = async (path) => {
    try {
      const r = await fetch(`https://api.spotify.com/v1${path}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(4000),
      });
      return r.ok ? await r.json() : null;
    } catch {
      return null;
    }
  };
  const [artists, tracks, recent] = await Promise.all([
    get('/me/top/artists?limit=30&time_range=medium_term'),
    get('/me/top/tracks?limit=50&time_range=medium_term'),
    get('/me/player/recently-played?limit=50'),
  ]);
  return {
    topArtists: (artists?.items || [])
      .filter((a) => a?.name)
      .map((a) => ({
        id: a.id,
        name: a.name,
        genres: a.genres || [],
        images: a.images?.length ? [{ url: toHDImage(a.images[0].url) }] : [],
      })),
    topTracks: (tracks?.items || []).map(slimTrack).filter(Boolean),
    recentlyPlayed: (recent?.items || [])
      .map((x) => {
        const track = slimTrack(x?.track);
        return track && x.played_at ? { track, played_at: x.played_at } : null;
      })
      .filter(Boolean),
  };
}

export async function extractSpotifySession(spDcCookie) {
  const cookie = cleanSpDcString(spDcCookie);
  if (!cookie || !cookie.startsWith('AQ') || cookie.length < 30) {
    throw new Error('Cookie no válida. La cookie sp_dc debe comenzar por "AQ" y contener el valor completo de open.spotify.com.');
  }

  // 1. Generate TOTP and request Web Player access token
  let tokenData = null;
  const now = Date.now();

  try {
    const { totp, version } = generateSpotifyTotp(now);
    const tokenUrl = `https://open.spotify.com/api/token?reason=init&productType=web-player&totp=${totp}&totpServer=${totp}&totpVer=${version}`;

    const tokenRes = await fetch(tokenUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36',
        'Cookie': `sp_dc=${cookie}`,
        'Accept': 'application/json',
        'Referer': 'https://open.spotify.com/',
        'Origin': 'https://open.spotify.com',
      },
    });

    if (tokenRes.ok) {
      tokenData = await tokenRes.json();
    }
  } catch (e) {
    console.warn('[Extractor] TOTP token error:', e.message);
  }

  // Fallback: If TOTP failed or returned anonymous/null, try get_access_token endpoint
  if (!tokenData || !tokenData.accessToken || tokenData.isAnonymous) {
    try {
      const fallbackRes = await fetch('https://open.spotify.com/get_access_token?reason=transport&productType=web_player', {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          'Cookie': `sp_dc=${cookie}`,
          'Accept': 'application/json',
          'Referer': 'https://open.spotify.com/',
        },
      });
      if (fallbackRes.ok) {
        tokenData = await fallbackRes.json();
      }
    } catch (e) {
      console.warn('[Extractor] get_access_token fallback error:', e.message);
    }
  }

  if (!tokenData || !tokenData.accessToken || tokenData.isAnonymous) {
    throw new Error('Cookie de Spotify no válida o sesión expirada. Comprueba que hayas copiado la cookie completa.');
  }

  const accessToken = tokenData.accessToken;
  const clientId = tokenData.clientId || 'd8a5ed958d274c2e8ee717e6a4b0971d';

  // 2. Request client-token
  let clientToken = '';
  try {
    const clientTokenRes = await fetch('https://clienttoken.spotify.com/v1/clienttoken', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36',
        'Origin': 'https://open.spotify.com',
        'Referer': 'https://open.spotify.com/',
      },
      body: JSON.stringify({
        client_data: {
          client_version: '1.3.8.509.g26b6eac7300d',
          client_id: clientId,
          js_sdk_data: {
            device_brand: 'unknown',
            device_model: 'unknown',
            os: 'windows',
            os_version: 'NT 10.0',
            device_id: '5db861f9-bb72-47f7-8b37-898a5d83024b',
            device_type: 'computer',
          },
        },
      }),
    });
    if (clientTokenRes.ok) {
      const ctData = await clientTokenRes.json();
      clientToken = ctData.granted_token?.token || '';
    }
  } catch (e) {
    console.warn('[Extractor] Could not acquire client-token:', e.message);
  }

  // Helper for Pathfinder GraphQL POST queries
  async function queryPathfinder(payload) {
    const headers = {
      'Authorization': `Bearer ${accessToken}`,
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36',
      'Accept': 'application/json',
      'Content-Type': 'application/json',
      'app-platform': 'WebPlayer',
      'spotify-app-version': '1.3.8.509.g26b6eac7300d',
      'Origin': 'https://open.spotify.com',
      'Referer': 'https://open.spotify.com/',
    };
    if (clientToken) headers['Client-Token'] = clientToken;

    const res = await fetch('https://api-partner.spotify.com/pathfinder/v2/query', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      throw new Error(`Pathfinder error HTTP ${res.status}`);
    }
    return await res.json();
  }

  // Home with up to HOME_SECTION_LIMIT cards per section ("Mostrar todos" shows them all, like
  // Spotify); if Spotify refuses the bigger request, the web player's own 10 per section
  const homeQuery = (sectionItemsLimit) =>
    queryPathfinder({
      operationName: 'home',
      variables: {
        includeHomeChapterVideoCards: false,
        homeEndUserIntegration: 'INTEGRATION_WEB_PLAYER',
        timeZone: 'Europe/Madrid',
        sp_t: '5db861f9-bb72-47f7-8b37-898a5d83024b',
        facet: '',
        sectionItemsLimit,
        includeEpisodeContentRatingsV2: true,
      },
      extensions: {
        persistedQuery: {
          version: 1,
          sha256Hash: '5fb7da7a03ee2776c0670856609cb85a189a3cecc36cc160b91cde79063b9cf1',
        },
      },
    });
  const homeWithFallback = async () => {
    try {
      const big = await homeQuery(HOME_SECTION_LIMIT);
      if ((big?.data?.home?.sectionContainer?.sections?.items || []).length > 0) return big;
    } catch (e) {
      console.warn('[Extractor] Home with more cards per section failed, using 10:', e.message);
    }
    return homeQuery(10);
  };

  // 3. Query Profile, Library and Home in parallel
  const [profileResult, libraryResult, homeResult] = await Promise.allSettled([
    queryPathfinder({
      operationName: 'profileAttributes',
      variables: {},
      extensions: {
        persistedQuery: {
          version: 1,
          sha256Hash: '08ffb4730af3746e04a8301396f20875dbbce10c75243803091a9274eacc8ac0',
        },
      },
    }),
    queryPathfinder({
      operationName: 'libraryV3',
      variables: {
        order: 'Recents',
        textFilter: '',
        features: ['LIKED_SONGS', 'YOUR_EPISODES_V2', 'PRERELEASES', 'PRERELEASES_V2', 'CLIPS', 'EVENTS'],
        limit: 50,
        offset: 0,
        flatten: false,
        expandedFolders: [],
        folderUri: null,
        includeFoldersWhenFlattening: true,
      },
      extensions: {
        persistedQuery: {
          version: 1,
          sha256Hash: '390c78e5b951029bad359785e69b07b536a509c581cbcd0aded5e5067f187455',
        },
      },
    }),
    homeWithFallback(),
  ]);

  // Parse User Profile
  const rawProfile = profileResult.status === 'fulfilled' ? profileResult.value?.data?.me?.profile : null;
  const displayName = rawProfile?.name || rawProfile?.username || 'Usuario de Spotify';
  const userId = rawProfile?.username || rawProfile?.accountId || 'spotify-user';
  const userImages = rawProfile?.avatar?.sources?.map(s => ({ url: toHDImage(s.url) })) || [];

  const user = {
    id: userId,
    display_name: displayName,
    email: '',
    images: userImages,
    followers: { total: 0 },
    following: { total: 0 },
  };

  // Attempt real Spotify Web API /me profile & stats extraction
  try {
    const meRes = await fetch('https://api.spotify.com/v1/me', {
      headers: { 'Authorization': `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(3500),
    });
    if (meRes.ok) {
      const meData = await meRes.json();
      if (meData.display_name) user.display_name = meData.display_name;
      if (meData.id) user.id = meData.id;
      if (meData.images && meData.images.length > 0) {
        user.images = meData.images.map(img => ({ url: toHDImage(img.url) }));
      }
      if (meData.followers && typeof meData.followers.total === 'number') {
        user.followers = { total: meData.followers.total };
      }
    }
  } catch (e) {
    console.warn('[Extractor] Could not fetch real profile stats:', e.message);
  }

  // Attempt real following count extraction
  try {
    const followRes = await fetch('https://api.spotify.com/v1/me/following?type=artist&limit=1', {
      headers: { 'Authorization': `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(3500),
    });
    if (followRes.ok) {
      const followData = await followRes.json();
      if (typeof followData.artists?.total === 'number') {
        user.following = { total: followData.artists.total };
      }
    }
  } catch (e) {}

  // Real Liked Songs count from Spotify Web API
  let likedCount = 0;
  try {
    const meTracksRes = await fetch('https://api.spotify.com/v1/me/tracks?limit=1', {
      headers: {
        'Authorization': `Bearer ${accessToken}`,
      },
    });
    if (meTracksRes.ok) {
      const meData = await meTracksRes.json();
      likedCount = typeof meData.total === 'number' ? meData.total : 0;
    }
  } catch (e) {
    console.warn('[Extractor] Could not fetch liked songs count:', e.message);
  }

  // The account's taste for the Spotifree playlists: top artists and songs (last ~6 months) and
  // recent plays with their real dates. Each one is optional: empty if Spotify doesn't answer.
  const taste = await fetchAccountTaste(accessToken);

  // Parse Library Playlists
  const rawLibraryItems =libraryResult.status === 'fulfilled' ? libraryResult.value?.data?.me?.libraryV3?.items || [] : [];
  const playlists = [];

  for (const item of rawLibraryItems) {
    const it = item.item?.data;
    if (!it) continue;
    const uri = it.uri || '';
    const cleanId = uri.split(':').pop();

    // Exclude podcast shows, episodes, and audiobooks completely
    if (
      it.__typename === 'Show' ||
      it.__typename === 'Episode' ||
      it.__typename === 'Audiobook' ||
      uri.includes(':show:') ||
      uri.includes(':episode:') ||
      uri.includes(':audiobook:')
    ) {
      continue;
    }

    // 1. Liked Songs (Strict check so other collections or playlists never get mistaken for Liked Songs)
    const isLikedCollection =
      uri === 'spotify:collection:tracks' ||
      uri.endsWith(':collection:tracks') ||
      (it.__typename === 'Collection' && (it.name?.toLowerCase().includes('canciones') || it.name?.toLowerCase().includes('liked') || !it.name));

    if (isLikedCollection) {
      playlists.push({
        id: 'collection-tracks',
        name: 'Canciones que te gustan',
        description: likedCount > 0 ? `${likedCount} canciones guardadas` : 'Tus canciones favoritas guardadas',
        type: 'playlist',
        images: [{ url: 'https://misc.scdn.co/liked-songs/liked-songs-640.jpg' }],
        owner: { display_name: displayName, id: userId },
        tracks: { total: likedCount },
        is_pinned: true,
        color: '#5038a0',
      });
      continue;
    }

    // 2. Folder
    if (it.__typename === 'Folder') {
      playlists.push({
        id: cleanId,
        name: it.name || 'Carpeta',
        description: `${it.playlistCount || 0} listas`,
        type: 'folder',
        is_folder: true,
        images: [],
        owner: { display_name: displayName, id: userId },
        tracks: { total: it.playlistCount || 0 },
        is_pinned: !!item.pinned,
        color: '#282828',
      });
      continue;
    }

    // 3. Artist
    if (it.__typename === 'Artist') {
      const artistName = it.profile?.name || it.name || 'Artista';
      const artistCover = extractEntityImage(it) || '';
      playlists.push({
        id: cleanId,
        name: artistName,
        description: 'Artista',
        type: 'artist',
        images: artistCover ? [{ url: artistCover }] : [],
        owner: { display_name: 'Spotify', id: 'spotify' },
        tracks: { total: 0 },
        is_pinned: !!item.pinned,
        color: '#303030',
      });
      continue;
    }

    // 4. Regular Playlist / Album
    const playlistCover = extractEntityImage(it);
    const isAlbum = it.__typename === 'Album';
    const albumArtist = it.artists?.items?.map(a => a.profile?.name || a.name).filter(Boolean).join(', ') || it.artist?.name;
    const ownerName = isAlbum ? (albumArtist || 'Spotify') : (it.ownerV2?.data?.name || displayName);
    const ownerId = isAlbum ? 'spotify' : (it.ownerV2?.data?.id || userId);
    const desc = it.description || (isAlbum ? 'Álbum' : 'Playlist');

    const trackTotal =
      it.tracks?.totalCount ??
      it.content?.totalCount ??
      it.trackCount ??
      it.tracks?.total ??
      it.totalCount ??
      0;

    const playlistName = (it.name || '').trim();
    // Exclude phantom/untitled zombie playlists
    if (!playlistName || /^(lista sin t[íi]tulo|untitled playlist|untitled|sin t[íi]tulo)$/i.test(playlistName) || (playlistName.toLowerCase().startsWith('lista sin t') && trackTotal === 0 && !playlistCover)) {
      continue;
    }

    playlists.push({
      id: cleanId,
      name: playlistName || 'Mi playlist',
      description: desc,
      type: isAlbum ? 'album' : 'playlist',
      images: playlistCover ? [{ url: playlistCover }] : [],
      owner: { display_name: ownerName, id: ownerId },
      tracks: { total: trackTotal },
      is_pinned: !!item.pinned,
      color: '#303030',
    });
  }

  // Always guarantee 'Canciones que te gustan' is present & pinned at the top
  const hasLikedSongs = playlists.some(
    p => p.id === 'collection-tracks' || p.id === 'liked-songs' || p.name?.toLowerCase().trim() === 'canciones que te gustan'
  );
  if (!hasLikedSongs) {
    playlists.unshift({
      id: 'collection-tracks',
      name: 'Canciones que te gustan',
      description: likedCount > 0 ? `${likedCount} canciones guardadas` : 'Tus canciones favoritas guardadas',
      type: 'playlist',
      images: [{ url: 'https://misc.scdn.co/liked-songs/liked-songs-640.jpg' }],
      owner: { display_name: displayName, id: userId },
      tracks: { total: likedCount },
      is_pinned: true,
      color: '#5038a0',
    });
  }

  // Parse Home Feed Sections
  const rawSections = homeResult.status === 'fulfilled' ? homeResult.value?.data?.home?.sectionContainer?.sections?.items || [] : [];
  const shelves = [];

  for (let sIdx = 0; sIdx < rawSections.length; sIdx++) {
    const sec = rawSections[sIdx];
    const rawSecTitle = sec.data?.title?.transformedLabel || sec.data?.title?.text;
    const secItems = sec.sectionItems?.items || [];
    if (!rawSecTitle || secItems.length === 0) continue;

    let secTitle = rawSecTitle;
    if (/^(?:¡\s*)?(?:new\s+music\s+friday(?:\s+espa[nñ]a)?|music\s*(?:de|of|for)?\s*friday|friday(?:\s+music|\s+releases|\s+new\s+music)?|hoy\s+es\s+viernes\s+de\s+novedades|novedades\s+(?:de|del)\s+viernes(?:\s+espa[nñ]a)?|m[uú]sica\s+de\s+viernes)(?:\s*!)?$/i.test(secTitle.trim())) {
      const weekdaysEs = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
      const dayIdx = new Date().getDay();
      secTitle = dayIdx === 5 ? '¡Hoy es viernes de novedades!' : `Novedades para este ${weekdaysEs[dayIdx]}`;
    }

    const lower = secTitle.toLowerCase();
    if (
      lower.includes('pódcast') ||
      lower.includes('podcast') ||
      lower.includes('audiolibro') ||
      lower.includes('audiobook')
    ) {
      continue;
    }

    const cards = [];
    for (const cardItem of secItems) {
      const content = cardItem.content?.data;
      if (!content) continue;

      const uri = content.uri || '';
      // Skip podcast & audiobook cards
      if (
        content.__typename === 'Show' ||
        content.__typename === 'Episode' ||
        content.__typename === 'Audiobook' ||
        uri.includes(':show:') ||
        uri.includes(':episode:') ||
        uri.includes(':audiobook:')
      ) {
        continue;
      }

      const cardId = uri.split(':').pop() || `shelf-card-${cards.length}`;
      const cardTitle = content.name || content.title || content.profile?.name || '';
      if (!cardTitle) continue;

      const isArtist = content.__typename === 'Artist';
      const artistSubtitle = content.artists?.items?.map(a => a.profile?.name).filter(Boolean).join(', ');
      const cardSubtitle = content.description || artistSubtitle || (isArtist ? 'Artista' : 'Playlist');
      const cardCover = extractEntityImage(content) || '';

      cards.push({
        id: cardId,
        title: cardTitle,
        subtitle: cardSubtitle,
        image: cardCover,
        isRadio: uri.includes('station') || uri.includes('radio'),
      });
    }

    if (cards.length > 0) {
      let shelfType = 'mixes';
      if (lower.includes('hecho para') || lower.includes('made for')) shelfType = 'made_for';
      else if (lower.includes('reciente')) shelfType = 'recent';
      else if (lower.includes('fans de') || lower.includes('más como')) shelfType = 'artist';
      else if (lower.includes('popular') || lower.includes('novedades')) shelfType = 'featured';

      shelves.push({
        id: `dynamic-shelf-${sIdx}`,
        title: secTitle,
        type: shelfType,
        cards,
        hasSeeAll: cards.length > 5,
      });
    }
  }

  // Quick access cards (top 8 valid items from library)
  const quickAccess = [];
  const validItems = playlists.filter(
    p => p.type !== 'folder' && p.id && p.name && p.name.toLowerCase() !== 'lista sin título' && (p.tracks?.total > 0 || p.images?.[0]?.url)
  );
  for (const pl of validItems.slice(0, 8)) {
    quickAccess.push({
      id: pl.id,
      name: pl.name,
      image: pl.images?.[0]?.url || '',
      color: pl.color || '#303030',
    });
  }

  return {
    user,
    playlists,
    shelves,
    quickAccess,
    topArtists: taste.topArtists,
    topTracks: taste.topTracks,
    recentlyPlayed: taste.recentlyPlayed,
    accessToken,
    // The app re-reads older sessions once, to get the longer "Mostrar todos" lists
    homeSectionLimit: HOME_SECTION_LIMIT,
  };
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  try {
    let body = req.body;
    if (!body || typeof body !== 'object') {
      if (typeof body === 'string') {
        try { body = JSON.parse(body); } catch {}
      } else {
        try {
          let raw = '';
          for await (const chunk of req) raw += chunk;
          if (raw) body = JSON.parse(raw);
        } catch {}
      }
    }
    body = body || {};

    const cookie = body.cookie;
    if (!cookie) {
      return res.status(400).json({ error: 'Falta la cookie de Spotify.' });
    }

    const session = await extractSpotifySession(cookie);
    return res.status(200).json(session);
  } catch (err) {
    console.error('[extract-session error]:', err.message);
    return res.status(400).json({ error: err.message || 'Error al procesar la sesión de Spotify.' });
  }
}
