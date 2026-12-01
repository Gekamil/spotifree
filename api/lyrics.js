import fs from 'node:fs';
import path from 'node:path';

const COMMUNITY_OFFSETS = new Map();
const COMMUNITY_OFFSETS_FILE = path.resolve('src/data/communityLyricOffsets.json');

function loadCommunityOffsets() {
  try {
    if (fs.existsSync(COMMUNITY_OFFSETS_FILE)) {
      const data = JSON.parse(fs.readFileSync(COMMUNITY_OFFSETS_FILE, 'utf8'));
      if (data && typeof data === 'object') {
        for (const [k, v] of Object.entries(data)) {
          if (v && typeof v.offsetMs === 'number' && !Number.isNaN(v.offsetMs)) {
            COMMUNITY_OFFSETS.set(k.toLowerCase().trim(), v);
          }
        }
      }
    }
  } catch {}
}
loadCommunityOffsets();

function saveCommunityOffsets() {
  try {
    const obj = {};
    for (const [k, v] of COMMUNITY_OFFSETS.entries()) {
      obj[k] = v;
    }
    fs.writeFileSync(COMMUNITY_OFFSETS_FILE, JSON.stringify(obj, null, 2), 'utf8');
  } catch {}
}

function cleanTitle(title) {
  return (title || '')
    .replace(/\s*-\s*Remastered(\s*\d+)?/gi, '')
    .replace(/\s*\(Remastered(\s*\d+)?\)/gi, '')
    .replace(/\s*\[Explicit\]/gi, '')
    .replace(/\s*\(Explicit\)/gi, '')
    .replace(/\s*\(feat\..*?\)/gi, '')
    .replace(/\s*\[feat\..*?\]/gi, '')
    .replace(/\s*\(ft\..*?\)/gi, '')
    .replace(/\s*\[ft\..*?\]/gi, '')
    .replace(/\s*\(with\s+.*?\)/gi, '')
    .replace(/\s*\[with\s+.*?\]/gi, '')
    .replace(/\s*\(Official.*?\)/gi, '')
    .replace(/\s*\[Official.*?\]/gi, '')
    .replace(/\s*\(Audio.*?\)/gi, '')
    .replace(/\s*\[Audio.*?\]/gi, '')
    .replace(/\s*\(Video.*?\)/gi, '')
    .replace(/\s*\[Video.*?\]/gi, '')
    .replace(/\s*\(Visualizer.*?\)/gi, '')
    .replace(/\s*\[Visualizer.*?\]/gi, '')
    .replace(/\s*\(Live.*?\)/gi, '')
    .replace(/\s*\[Live.*?\]/gi, '')
    .replace(/\s*-\s*Radio Edit/gi, '')
    .replace(/\s*-\s*Single Version/gi, '')
    .replace(/\s*-\s*Original Mix/gi, '')
    .trim();
}

function cleanArtist(artist) {
  return (artist || '')
    .split(/[,&]/)[0]
    .replace(/\s*feat\..*$/i, '')
    .replace(/\s*ft\..*$/i, '')
    .trim();
}

function normKeyPart(s = '') {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\w\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildOffsetKeys({ trackId = '', title = '', artist = '', isKaraoke = false }) {
  const modePrefix = isKaraoke ? 'k' : 's';
  const keys = [];
  const cleanId = String(trackId || '')
    .replace(/^spotify:track:/i, '')
    .split('?')[0]
    .toLowerCase()
    .trim();
  if (cleanId) {
    keys.push(`${modePrefix}:id:${cleanId}`);
  }
  const nt = normKeyPart(cleanTitle(title));
  const na = normKeyPart(cleanArtist(artist));
  if (nt) {
    keys.push(`${modePrefix}:ta:${nt}|${na}`);
  }
  return keys;
}

export function getCommunityLyricOffset({ trackId = '', title = '', artist = '', isKaraoke = false }) {
  const keys = buildOffsetKeys({ trackId, title, artist, isKaraoke });
  for (const key of keys) {
    const found = COMMUNITY_OFFSETS.get(key);
    if (found && typeof found.offsetMs === 'number' && !Number.isNaN(found.offsetMs)) {
      return found.offsetMs;
    }
  }
  return null;
}

export function setCommunityLyricOffset({
  trackId = '',
  title = '',
  artist = '',
  isKaraoke = false,
  offsetMs,
}) {
  const num = Number(offsetMs);
  if (!Number.isFinite(num)) return null;
  const clamped = Math.max(-60000, Math.min(60000, Math.round(num)));
  const keys = buildOffsetKeys({ trackId, title, artist, isKaraoke });
  if (keys.length === 0) return null;

  const entry = {
    offsetMs: clamped,
    title: cleanTitle(title),
    artist: cleanArtist(artist),
    isKaraoke: Boolean(isKaraoke),
    updatedAt: Date.now(),
  };
  for (const key of keys) {
    COMMUNITY_OFFSETS.set(key, entry);
  }
  saveCommunityOffsets();
  return clamped;
}

function scoreLrcCandidate(candidate, cleanT, cleanA, durSec) {
  if (!candidate) return -Infinity;
  let score = 0;
  if (candidate.syncedLyrics) score += 1000;
  else if (candidate.plainLyrics) score += 100;
  else return -Infinity;

  const normT = normKeyPart(cleanT);
  const normA = normKeyPart(cleanA);
  const candT = normKeyPart(candidate.trackName || candidate.name || '');
  const candA = normKeyPart(candidate.artistName || '');

  if (normT && candT === normT) score += 250;
  else if (normT && (candT.includes(normT) || normT.includes(candT))) score += 120;

  if (normA && candA === normA) score += 200;
  else if (normA && (candA.includes(normA) || normA.includes(candA))) score += 100;

  if (durSec > 0 && typeof candidate.duration === 'number' && candidate.duration > 0) {
    const diff = Math.abs(candidate.duration - durSec);
    if (diff <= 2) score += 500;
    else if (diff <= 5) score += 350 - diff * 20;
    else if (diff <= 10) score += 150 - diff * 10;
    else score -= Math.min(400, diff * 12);
  }

  return score;
}

export async function handleLyricsApi({ method = 'GET', query = {}, body = null }) {
  const upperMethod = String(method || 'GET').toUpperCase();

  if (upperMethod === 'POST') {
    const payload = body && typeof body === 'object' ? body : {};
    if (payload.action === 'set-offset') {
      const saved = setCommunityLyricOffset({
        trackId: payload.trackId || '',
        title: payload.title || '',
        artist: payload.artist || '',
        isKaraoke: Boolean(payload.isKaraoke),
        offsetMs: payload.offsetMs,
      });
      if (saved === null) {
        return { status: 400, payload: { ok: false, error: 'Invalid track or offsetMs' } };
      }
      return { status: 200, payload: { ok: true, communityOffsetMs: saved } };
    }
    return { status: 400, payload: { ok: false, error: 'Unsupported action' } };
  }

  const {
    title = '',
    artist = '',
    duration = '',
    trackId = '',
    karaoke = '',
  } = query || {};

  const t = cleanTitle(title);
  const a = cleanArtist(artist);
  const durSec = parseInt(duration, 10) || 0;
  const isKaraoke = karaoke === '1' || karaoke === 'true' || karaoke === true;
  const communityOffsetMs = getCommunityLyricOffset({ trackId, title: t, artist: a, isKaraoke });

  if (!t) {
    return {
      status: 200,
      payload: { syncedLyrics: null, plainLyrics: null, communityOffsetMs },
    };
  }

  const withMeta = (data) => ({
    ...data,
    matchedDurationSec: typeof data?.duration === 'number' ? data.duration : null,
    communityOffsetMs,
  });

  try {
    // 1. Exact match by clean title, artist, and optional duration
    if (durSec > 0) {
      const exactUrl = `https://lrclib.net/api/get?track_name=${encodeURIComponent(t)}&artist_name=${encodeURIComponent(a)}&duration=${durSec}`;
      const exactRes = await fetch(exactUrl, {
        headers: { 'User-Agent': 'Spotifree/1.0' },
        signal: AbortSignal.timeout(4500),
      });
      if (exactRes.ok) {
        const data = await exactRes.json();
        if (data && data.syncedLyrics) {
          return { status: 200, payload: withMeta(data) };
        }
      }
    }

    // 2. Search LRCLIB candidates and rank heavily by duration + syncedLyrics + metadata
    const searchUrl = a
      ? `https://lrclib.net/api/search?track_name=${encodeURIComponent(t)}&artist_name=${encodeURIComponent(a)}`
      : `https://lrclib.net/api/search?q=${encodeURIComponent(t)}`;
    const searchRes = await fetch(searchUrl, {
      headers: { 'User-Agent': 'Spotifree/1.0' },
      signal: AbortSignal.timeout(5000),
    });

    let bestCandidate = null;
    if (searchRes.ok) {
      const results = await searchRes.json();
      if (Array.isArray(results) && results.length > 0) {
        let bestScore = -Infinity;
        for (const cand of results) {
          const score = scoreLrcCandidate(cand, t, a, durSec);
          if (score > bestScore) {
            bestScore = score;
            bestCandidate = cand;
          }
        }
        if (bestCandidate && bestCandidate.syncedLyrics) {
          return { status: 200, payload: withMeta(bestCandidate) };
        }
      }
    }

    // 3. Broad query search if structured track_name/artist_name search missed it
    if (a) {
      const broadUrl = `https://lrclib.net/api/search?q=${encodeURIComponent(`${t} ${a}`.trim())}`;
      const broadRes = await fetch(broadUrl, {
        headers: { 'User-Agent': 'Spotifree/1.0' },
        signal: AbortSignal.timeout(4500),
      });
      if (broadRes.ok) {
        const results = await broadRes.json();
        if (Array.isArray(results) && results.length > 0) {
          let bestScore = -Infinity;
          let broadBest = null;
          for (const cand of results) {
            const score = scoreLrcCandidate(cand, t, a, durSec);
            if (score > bestScore) {
              bestScore = score;
              broadBest = cand;
            }
          }
          if (broadBest && broadBest.syncedLyrics) {
            return { status: 200, payload: withMeta(broadBest) };
          }
          if (!bestCandidate && broadBest && broadBest.plainLyrics) {
            bestCandidate = broadBest;
          }
        }
      }
    }

    // 4. Fallback exact match without duration
    const fallbackUrl = `https://lrclib.net/api/get?track_name=${encodeURIComponent(t)}&artist_name=${encodeURIComponent(a)}`;
    const fallbackRes = await fetch(fallbackUrl, {
      headers: { 'User-Agent': 'Spotifree/1.0' },
      signal: AbortSignal.timeout(4000),
    });
    if (fallbackRes.ok) {
      const fbData = await fallbackRes.json();
      if (fbData && (fbData.syncedLyrics || fbData.plainLyrics)) {
        return { status: 200, payload: withMeta(fbData) };
      }
    }

    if (bestCandidate && (bestCandidate.syncedLyrics || bestCandidate.plainLyrics)) {
      return { status: 200, payload: withMeta(bestCandidate) };
    }

    // 5. Fallback to Lyrics.ovh
    try {
      const ovhRes = await fetch(`https://api.lyrics.ovh/v1/${encodeURIComponent(a)}/${encodeURIComponent(t)}`, {
        signal: AbortSignal.timeout(3000),
      });
      if (ovhRes.ok) {
        const ovhData = await ovhRes.json();
        if (ovhData?.lyrics) {
          return {
            status: 200,
            payload: withMeta({ syncedLyrics: null, plainLyrics: ovhData.lyrics }),
          };
        }
      }
    } catch {}
  } catch (err) {
    console.warn('[api/lyrics] Fetch error:', err.message);
  }

  return {
    status: 200,
    payload: { syncedLyrics: null, plainLyrics: null, communityOffsetMs },
  };
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  const result = await handleLyricsApi({
    method: req.method,
    query: req.query || {},
    body: req.body || null,
  });

  return res.status(result.status).json(result.payload);
}
