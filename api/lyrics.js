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
    .replace(/\s*\(con\s+.*?\)/gi, '')
    .replace(/\s*\[con\s+.*?\]/gi, '')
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

const VARIANT_EDITION_REGEX = /\b(remix|sped\s*up|slowed|reverb|acoustic|live|instrumental|karaoke)\b/i;

export function extractPlainFromLrc(lrcText) {
  if (!lrcText || typeof lrcText !== 'string') return '';
  return lrcText
    .split('\n')
    .map((line) =>
      line
        .replace(/^\[offset:\s*[+-]?\d+\]\s*/i, '')
        .replace(/\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]/g, '')
        .replace(/<\d{1,2}:\d{2}(?:[.:]\d{1,3})?>/g, '')
        .trim()
    )
    .filter(Boolean)
    .join('\n');
}

export function evaluateSyncedLyricsQuality(lrcText, targetDurSec = 0, candDurSec = 0) {
  if (!lrcText || typeof lrcText !== 'string') {
    return {
      isValid: false,
      isHealthy: false,
      severeCorruption: false,
      lineCount: 0,
      maxTsSec: 0,
      coverage: 0,
      tinyRatio: 0,
      insaneCpsRatio: 0,
      scoreDelta: -2000,
    };
  }

  const items = [];
  let globalOffsetMs = 0;
  for (const raw of lrcText.split('\n')) {
    const trimmed = raw.trim();
    if (!trimmed) continue;

    const offsetMatch = trimmed.match(/^\[offset:\s*([+-]?\d+)\]/i);
    if (offsetMatch) {
      globalOffsetMs = parseInt(offsetMatch[1], 10) || 0;
      continue;
    }

    const tsRegex = /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
    const stamps = [];
    let match;
    let lastIndex = 0;
    while ((match = tsRegex.exec(trimmed)) !== null) {
      const min = parseInt(match[1], 10);
      const sec = parseInt(match[2], 10);
      const frac = match[3] || '';
      let fracMs = 0;
      if (frac.length === 1) fracMs = parseInt(frac, 10) * 100;
      else if (frac.length === 2) fracMs = parseInt(frac, 10) * 10;
      else if (frac.length >= 3) fracMs = parseInt(frac.slice(0, 3), 10);
      stamps.push((min * 60 + sec) * 1000 + fracMs);
      lastIndex = tsRegex.lastIndex;
    }

    if (stamps.length > 0) {
      const cleanText = trimmed
        .slice(lastIndex)
        .replace(/<\d{1,2}:\d{2}(?:[.:]\d{1,3})?>/g, '')
        .trim();
      if (cleanText) {
        for (const ts of stamps) {
          items.push({ timeMs: Math.max(0, ts + globalOffsetMs), text: cleanText });
        }
      }
    }
  }

  if (items.length === 0) {
    return {
      isValid: false,
      isHealthy: false,
      severeCorruption: false,
      lineCount: 0,
      maxTsSec: 0,
      coverage: 0,
      tinyRatio: 0,
      insaneCpsRatio: 0,
      scoreDelta: -2000,
    };
  }

  items.sort((a, b) => a.timeMs - b.timeMs);
  const n = items.length;
  const maxTsSec = items[n - 1].timeMs / 1000;
  const refDur = targetDurSec > 0 ? targetDurSec : candDurSec > 0 ? candDurSec : 0;
  const coverage = refDur > 20 ? maxTsSec / refDur : 1;

  let tiny = 0;
  let insane = 0;
  let zeroGap = 0;
  for (let i = 0; i < n - 1; i++) {
    const dtMs = items[i + 1].timeMs - items[i].timeMs;
    const len = items[i].text.length;
    if (dtMs < 600) tiny++;
    if (dtMs <= 20 && len >= 10) zeroGap++;
    const cps = len / Math.max(0.05, dtMs / 1000);
    if (len >= 16 && (dtMs < 550 || cps > 55)) {
      insane++;
    }
  }

  const transitions = Math.max(1, n - 1);
  const tinyRatio = tiny / transitions;
  const insaneCpsRatio = insane / transitions;
  const zeroGapRatio = zeroGap / transitions;

  const cadenceCorrupt =
    n >= 8 && (tinyRatio >= 0.35 || insaneCpsRatio >= 0.22 || zeroGapRatio >= 0.35);
  const shortTruncated = refDur >= 45 && n >= 8 && coverage < 0.45;
  const severeCorruption =
    cadenceCorrupt || (shortTruncated && (tinyRatio >= 0.2 || coverage < 0.38));

  if (cadenceCorrupt) {
    return {
      isValid: true,
      isHealthy: false,
      severeCorruption: true,
      lineCount: n,
      maxTsSec,
      coverage,
      tinyRatio,
      insaneCpsRatio,
      scoreDelta: -2200,
    };
  }

  if (shortTruncated) {
    return {
      isValid: true,
      isHealthy: false,
      severeCorruption,
      lineCount: n,
      maxTsSec,
      coverage,
      tinyRatio,
      insaneCpsRatio,
      scoreDelta: -1600,
    };
  }

  let scoreDelta = 250;
  if (n >= 12 && coverage >= 0.72 && coverage <= 1.05) {
    scoreDelta += 80;
  } else if (coverage < 0.6 && refDur >= 60) {
    scoreDelta -= 450;
  }

  if (targetDurSec > 20 && maxTsSec > targetDurSec + 12) {
    scoreDelta -= Math.min(400, Math.round((maxTsSec - targetDurSec) * 15));
  }

  return {
    isValid: true,
    isHealthy: true,
    severeCorruption: false,
    lineCount: n,
    maxTsSec,
    coverage,
    tinyRatio,
    insaneCpsRatio,
    scoreDelta,
  };
}

function scoreLrcCandidate(candidate, cleanT, cleanA, durSec) {
  if (!candidate) return -Infinity;
  let score = 0;
  if (candidate.syncedLyrics) score += 1000;
  else if (candidate.plainLyrics) score += 100;
  else return -Infinity;

  const rawCandTitle = candidate.trackName || candidate.name || '';
  const normT = normKeyPart(cleanT);
  const normA = normKeyPart(cleanA);
  const candT = normKeyPart(cleanTitle(rawCandTitle));
  const candA = normKeyPart(candidate.artistName || '');

  if (normT && candT === normT) score += 250;
  else if (normT && (candT.includes(normT) || normT.includes(candT))) score += 120;

  if (VARIANT_EDITION_REGEX.test(rawCandTitle) && !VARIANT_EDITION_REGEX.test(cleanT)) {
    score -= 350;
  }

  if (normA && candA === normA) score += 200;
  else if (normA && (candA.includes(normA) || normA.includes(candA))) score += 100;

  const candDur = typeof candidate.duration === 'number' ? candidate.duration : 0;
  if (durSec > 0 && candDur > 0) {
    const diff = Math.abs(candDur - durSec);
    if (diff <= 2) score += 500;
    else if (diff <= 5) score += 350 - diff * 20;
    else if (diff <= 10) score += 150 - diff * 10;
    else score -= Math.min(400, diff * 12);
  }

  if (candidate.syncedLyrics) {
    const quality = evaluateSyncedLyricsQuality(candidate.syncedLyrics, durSec, candDur);
    score += quality.scoreDelta;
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

  const withMeta = (data) => {
    if (!data) {
      return { syncedLyrics: null, plainLyrics: null, matchedDurationSec: null, communityOffsetMs };
    }
    const q = data.syncedLyrics
      ? evaluateSyncedLyricsQuality(
          data.syncedLyrics,
          durSec,
          typeof data.duration === 'number' ? data.duration : 0
        )
      : null;
    if (q && q.severeCorruption) {
      const recoveredPlain =
        (data.plainLyrics && String(data.plainLyrics).trim()) ||
        extractPlainFromLrc(data.syncedLyrics) ||
        null;
      return {
        ...data,
        syncedLyrics: null,
        plainLyrics: recoveredPlain,
        syncDemotedReason: 'corrupt-timestamps',
        matchedDurationSec: typeof data.duration === 'number' ? data.duration : null,
        communityOffsetMs,
      };
    }
    return {
      ...data,
      matchedDurationSec: typeof data?.duration === 'number' ? data.duration : null,
      communityOffsetMs,
    };
  };

  try {
    let bestCandidate = null;
    let bestScore = -Infinity;
    let bestQuality = null;

    const considerCandidates = (results) => {
      if (!Array.isArray(results)) return;
      for (const cand of results) {
        const sc = scoreLrcCandidate(cand, t, a, durSec);
        if (sc > bestScore) {
          bestScore = sc;
          bestCandidate = cand;
          bestQuality = cand.syncedLyrics
            ? evaluateSyncedLyricsQuality(cand.syncedLyrics, durSec, cand.duration || 0)
            : null;
        }
      }
    };

    const isStrongHealthyWinner = () => {
      if (!bestCandidate || !bestCandidate.syncedLyrics || !bestQuality || !bestQuality.isHealthy) {
        return false;
      }
      if (durSec > 0 && typeof bestCandidate.duration === 'number' && bestCandidate.duration > 0) {
        return Math.abs(bestCandidate.duration - durSec) <= 5;
      }
      return bestQuality.coverage >= 0.65;
    };

    // 1. Exact match by clean title, artist, and optional duration (only short-circuit if cadence/coverage are healthy)
    if (durSec > 0) {
      const exactUrl = `https://lrclib.net/api/get?track_name=${encodeURIComponent(t)}&artist_name=${encodeURIComponent(a)}&duration=${durSec}`;
      const exactRes = await fetch(exactUrl, {
        headers: { 'User-Agent': 'Spotifree/1.0' },
        signal: AbortSignal.timeout(4500),
      });
      if (exactRes.ok) {
        const data = await exactRes.json();
        if (data && (data.syncedLyrics || data.plainLyrics)) {
          considerCandidates([data]);
          if (isStrongHealthyWinner() && bestQuality.coverage >= 0.65) {
            return { status: 200, payload: withMeta(bestCandidate) };
          }
        }
      }
    }

    // 2. Search LRCLIB structured candidates ranked by duration, metadata, and LRC timing quality
    const searchUrl = a
      ? `https://lrclib.net/api/search?track_name=${encodeURIComponent(t)}&artist_name=${encodeURIComponent(a)}`
      : `https://lrclib.net/api/search?q=${encodeURIComponent(t)}`;
    const searchRes = await fetch(searchUrl, {
      headers: { 'User-Agent': 'Spotifree/1.0' },
      signal: AbortSignal.timeout(5000),
    });

    if (searchRes.ok) {
      const results = await searchRes.json();
      considerCandidates(results);
      if (isStrongHealthyWinner()) {
        return { status: 200, payload: withMeta(bestCandidate) };
      }
    }

    // 3. Broad query search so featuring-tagged releases (e.g. "Track (con Guest)") aren't crowded out of the top-20 cap
    if (a) {
      const broadUrl = `https://lrclib.net/api/search?q=${encodeURIComponent(`${t} ${a}`.trim())}`;
      const broadRes = await fetch(broadUrl, {
        headers: { 'User-Agent': 'Spotifree/1.0' },
        signal: AbortSignal.timeout(4500),
      });
      if (broadRes.ok) {
        const results = await broadRes.json();
        considerCandidates(results);
        if (isStrongHealthyWinner()) {
          return { status: 200, payload: withMeta(bestCandidate) };
        }
      }
    }

    // 4. Fallback exact match without duration (never overrides a healthy candidate unless it scores higher)
    if (!bestCandidate || !bestCandidate.syncedLyrics || !bestQuality?.isHealthy) {
      const fallbackUrl = `https://lrclib.net/api/get?track_name=${encodeURIComponent(t)}&artist_name=${encodeURIComponent(a)}`;
      const fallbackRes = await fetch(fallbackUrl, {
        headers: { 'User-Agent': 'Spotifree/1.0' },
        signal: AbortSignal.timeout(4000),
      });
      if (fallbackRes.ok) {
        const fbData = await fallbackRes.json();
        if (fbData && (fbData.syncedLyrics || fbData.plainLyrics)) {
          considerCandidates([fbData]);
        }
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
