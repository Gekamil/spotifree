/**
 * Consolidated Spotifree Audio API: Resolve & Stream
 * Serves /api/audio/resolve and /api/audio/stream
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  extractViaMonochrome,
  extractViaSoundCloud,
  getSoundCloudClientId,
  invalidateSoundCloudTrackCache,
  mimeToAudioExt,
  scoreInstrumentalCandidate,
  sniffAudioSignature,
  findInstrumentalOnMonochrome,
  findInstrumentalOnSoundCloud,
} from './_lib/musicFallback.js';

const RESOLVE_CACHE = new Map();
const INSTRUMENTAL_CACHE = new Map();
const COMMUNITY_SOURCES = new Map();
const COMMUNITY_FILE = path.resolve('src/data/communityAudioSources.json');
let YT_BOT_BLOCKED_UNTIL = 0;

function loadCommunitySources() {
  try {
    if (fs.existsSync(COMMUNITY_FILE)) {
      const data = JSON.parse(fs.readFileSync(COMMUNITY_FILE, 'utf8'));
      for (const [k, v] of Object.entries(data)) {
        COMMUNITY_SOURCES.set(k.toLowerCase().trim(), v);
      }
    }
  } catch {}
}
loadCommunitySources();

function saveCommunitySources() {
  try {
    const obj = {};
    for (const [k, v] of COMMUNITY_SOURCES.entries()) {
      obj[k] = v;
    }
    fs.writeFileSync(COMMUNITY_FILE, JSON.stringify(obj, null, 2), 'utf8');
  } catch {}
}

function getCommunitySource(trackId, query) {
  if (trackId) {
    const cleanId = String(trackId).replace(/^spotify:track:/i, '').toLowerCase().trim();
    if (COMMUNITY_SOURCES.has(cleanId)) return COMMUNITY_SOURCES.get(cleanId);
  }
  if (query) {
    const normQ = normForMatch(cleanQuery(query));
    if (normQ && COMMUNITY_SOURCES.has(`q:${normQ}`)) return COMMUNITY_SOURCES.get(`q:${normQ}`);
  }
  return null;
}

function setCommunitySource({ trackId, videoId, query, title = '', artist = '', source = 'manual' }) {
  if (!videoId) return false;
  const entry = {
    videoId,
    title,
    artist,
    source,
    updatedAt: Date.now(),
  };
  if (trackId) {
    const cleanId = String(trackId).replace(/^spotify:track:/i, '').toLowerCase().trim();
    COMMUNITY_SOURCES.set(cleanId, entry);
  }
  if (query) {
    const normQ = normForMatch(cleanQuery(query));
    if (normQ) COMMUNITY_SOURCES.set(`q:${normQ}`, entry);
  }
  saveCommunitySources();
  return true;
}

function getVerifiedVideoId(q, title = '', artist = '') {
  if (!q && !title) return null;
  const full = `${q} ${title} ${artist}`
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();

  // ONLY match Quevedo - La Graciosa if BOTH Quevedo AND Graciosa are in the query
  if (full.includes('graciosa') && (full.includes('quevedo') || full.includes('elvis crespo') || full.includes('buenas noches'))) {
    return 'LZPLBSRnxSY';
  }
  // ONLY match Quevedo - Planteamiento Erróneo if BOTH Quevedo AND Planteamiento are in the query
  if (full.includes('planteamiento') && (full.includes('quevedo') || full.includes('erroneo') || full.includes('buenas noches'))) {
    return 'aWewyeC49e8';
  }
  return null;
}

function cleanQuery(query) {
  return query
    .replace(/\s*-\s*Remastered(\s*\d+)?/gi, '')
    .replace(/\s*\(Remastered(\s*\d+)?\)/gi, '')
    .replace(/\s*\[Explicit\]/gi, '')
    .replace(/\s*\(Explicit\)/gi, '')
    .replace(/\s*\(Bonus Track\)/gi, '')
    .replace(/\s*-\s*Radio Edit/gi, '')
    .replace(/\s*-\s*Single Version/gi, '')
    .replace(/\s*-\s*Original Mix/gi, '')
    .replace(/\s*\((with|feat\.|ft\.|featuring)\s+.*?\)/gi, '')
    .replace(/\s*\[(with|feat\.|ft\.|featuring)\s+.*?\]/gi, '')
    .replace(/\s*\(Deluxe.*?\)/gi, '')
    .replace(/\s*\[Deluxe.*?\]/gi, '')
    .replace(/\s*\(Anniversary.*?\)/gi, '')
    .replace(/\s*ft\..*$/gi, '')
    .replace(/\s*video\s*oficial\s*videoclip/gi, '')
    .replace(/\s*official\s*video/gi, '')
    .replace(/\s*music\s*video/gi, '')
    .replace(/\s*videoclip/gi, '')
    .replace(/\s*\(audio\s*oficial\)/gi, '')
    .replace(/\s*\[audio\s*oficial\]/gi, '')
    .replace(/\s*\(audio\)/gi, '')
    .replace(/\s*\[audio\]/gi, '')
    .replace(/\s*\(letra\)/gi, '')
    .replace(/\s*\[letra\]/gi, '')
    .replace(/\s*\(video\s*con\s*letra\)/gi, '')
    .replace(/\s*\[video\s*con\s*letra\)/gi, '')
    .replace(/\s*\(visualizer\)/gi, '')
    .replace(/\s*\[visualizer\]/gi, '')
    .replace(/\s*\(official\s*audio\)/gi, '')
    .replace(/\s*\[official\s*audio\]/gi, '')
    .replace(/\s*\(lyric\s*video\)/gi, '')
    .replace(/\s*\[lyric\s*video\]/gi, '')
    .trim();
}

function fetchWithTimeout(url, opts, ms = 3500) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  return fetch(url, { ...opts, signal: ctrl.signal }).finally(() => clearTimeout(timer));
}

let INVIDIOUS_INSTANCES = [
  'https://yt.chocolatemoo53.com',
  'https://invidious.tiekoetter.com',
  'https://invidious.nerdvpn.de',
  'https://inv.nadeko.net',
  'https://invidious.privacyredirect.com',
];
let LAST_INSTANCES_FETCH = 0;

async function getHealthyInvidiousInstances() {
  if (Date.now() - LAST_INSTANCES_FETCH < 3600000 && INVIDIOUS_INSTANCES.length > 2) {
    return INVIDIOUS_INSTANCES;
  }
  try {
    const res = await fetchWithTimeout('https://api.invidious.io/instances.json', {}, 3500);
    if (res.ok) {
      const data = await res.json();
      const healthy = (data || [])
        .filter(([, meta]) => meta?.type === 'https' && meta?.api === true && !meta?.monitor?.down && (meta?.monitor?.uptime ?? 100) > 80 && meta?.uri)
        .map(([, meta]) => meta.uri);
      if (healthy.length > 0) {
        INVIDIOUS_INSTANCES = [...new Set(['https://yt.chocolatemoo53.com', ...healthy])];
        LAST_INSTANCES_FETCH = Date.now();
      }
    }
  } catch {}
  return INVIDIOUS_INSTANCES;
}

function parseDurationSec(durStr) {
  if (!durStr) return 0;
  const parts = durStr.trim().split(':').map(Number);
  if (parts.some(isNaN)) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

function scoreCandidate(query, expectedTitle, expectedArtist, candTitle, candArtist, candDurationSec = 0, expectedDurationSec = 0) {
  if (!candTitle) return -100;

  const normalize = (s) =>
    (s || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9\s]/g, ' ')
      .trim();

  const cTitle = normalize(candTitle);
  const cArtist = normalize(candArtist);

  let expT = normalize(expectedTitle);
  let expA = normalize(expectedArtist);
  if (!expT) {
    expT = normalize(query);
  }

  let score = 0;

  // 1. Severe penalties for unwanted content (covers, karaoke, reaction, etc.)
  if (/\b(cover|karaoke|tributo|instrumental|reaction|reaccion|tutorial|acordes|piano cover|guitar cover|parodia)\b/i.test(cTitle)) {
    score -= 100;
  }
  // Penalize live concerts if the user did not ask for a live version
  if (/\b(live|en vivo|en directo|directo|concierto|acoustic live)\b/i.test(cTitle) && !/\b(live|en vivo)\b/i.test(expT)) {
    score -= 50;
  }
  // Penalize remix if the original track is not a remix
  if (/\b(remix|mashup)\b/i.test(cTitle) && !/\b(remix)\b/i.test(expT)) {
    score -= 30;
  }

  // 2. High priority for Studio Releases (- Topic / Official Audio) vs Music Videos with skits/intros
  const isTopic = /\b(topic)\b/i.test(candArtist.toLowerCase()) || candArtist.includes(' - Topic') || candTitle.includes(' - Topic');
  const isOfficialAudio = /\b(official audio|audio oficial|original mix|audio track|tema oficial|cancion oficial)\b/i.test(candTitle.toLowerCase());
  const isMusicVideo = /\b(video oficial|official video|videoclip|official music video|music video|clip oficial|video musical)\b/i.test(candTitle.toLowerCase());

  if (isTopic) {
    // Record-label auto-generated art track: EXACT studio version, 0s intro monologue, exact millisecond duration
    score += 85;
  } else if (isOfficialAudio) {
    // Verified studio audio release from official channel
    score += 75;
  } else if (isMusicVideo) {
    // Music videos often have monologue/skit intros or dialogue that ruins lyric sync -> heavy down-ranking
    score -= 40;
  }

  if (/\b(vevo)\b/i.test(candArtist.toLowerCase())) {
    score += 15;
  }

  // Penalize videos with explicit mentions of intro / short film / skit
  if (/\b(short film|pelicula|skit|dialogo|intro extended|with intro|con intro)\b/i.test(candTitle.toLowerCase())) {
    score -= 80;
  }

  // 3. Duration alignment with Spotify track (eliminates video clip intro skits and cut versions)
  if (expectedDurationSec > 35 && candDurationSec > 0) {
    const diff = candDurationSec - expectedDurationSec;
    const absDiff = Math.abs(diff);

    if (absDiff <= 2) {
      score += 65; // Perfect studio duration match!
    } else if (absDiff <= 4) {
      score += 40;
    } else if (absDiff <= 7) {
      score += 15;
    } else if (diff > 8) {
      // Candidate is noticeably longer than Spotify track -> video intro dialogue or outro skit!
      score -= Math.min(100, 30 + (diff - 8) * 5);
    } else if (diff < -10) {
      // Candidate is too short (cut/radio edit or incomplete)
      score -= 75;
    }
  }

  // 4. Title word matching
  const tWords = expT.split(/\s+/).filter((w) => w.length > 2);
  let tMatches = 0;
  for (const w of tWords) {
    if (cTitle.includes(w)) tMatches++;
  }
  if (tWords.length > 0 && tMatches === 0) {
    score -= 80;
  } else {
    const tRatio = tWords.length > 0 ? tMatches / tWords.length : 1;
    score += tRatio * 50;
  }

  // 5. Artist word matching (CRITICAL: prevents returning a completely different artist)
  if (expA) {
    const aWords = expA.split(/\s+/).filter((w) => w.length > 2);
    let aMatches = 0;
    for (const w of aWords) {
      if (cArtist.includes(w) || cTitle.includes(w)) aMatches++;
    }
    if (aWords.length > 0 && aMatches === 0) {
      score -= 80;
    } else {
      const aRatio = aWords.length > 0 ? aMatches / aWords.length : 0;
      score += aRatio * 40;
    }
  }

  // Prefer the requested recording over re-uploads with added effects.
  // Keep alternative versions available if nothing else matches.
  const edition = s => s.replace(/\b(official audio|audio oficial|official music video|official video|video oficial|lyrics?|letra)\b/g,' ').replace(/\s+/g,' ').trim();
  if (expectedTitle && expT && edition(cTitle) === edition(expT)) score += 40;
  const performer = normalize(candArtist.split(' • ')[0]).replace(/\s+topic$/, '').replace(/\s+/g,' ');
  if (expA && performer === expA.replace(/\s+/g,' ')) score += 35;
  const altered = /\b(bass boost(?:ed)?|extra bass|enhanced bass|reverb(?:ed)?|distorted|earrape|[0-9]+d audio|pitch shifted|sped up|slowed|nightcore|mashup|fanmade|bootleg)\b/;
  if (altered.test(cTitle) && !altered.test(expT)) score -= 200;
  if (/\b(acoustic|acustic[ao]|unplugged|demo|radio edit|extended mix|instrumental)\b/.test(cTitle) &&
      !/\b(acoustic|acustic[ao]|unplugged|demo|radio edit|extended mix|instrumental)\b/.test(expT)) score -= 85;

  // 6. Exact substring matches
  if (expT && cTitle.includes(expT)) {
    score += 25;
  }

  return score;
}

// YouTube Music search filtered to "Songs": only the audio uploads of each song
// (MUSIC_VIDEO_TYPE_ATV, the album audio with no video intro / outro)
const YTM_SONGS_PARAMS = 'EgWKAQIIAWoMEA4QChADEAQQCRAF';

const songSearches = new Map();
function ytmSearch(q, params) {
  const key = JSON.stringify([q.trim().toLowerCase(),params]);
  const hit = songSearches.get(key);
  if (hit && hit.until > Date.now()) return hit.job;
  const job = requestYtmSearch(q,params);
  if (songSearches.size >= 128) songSearches.delete(songSearches.keys().next().value);
  songSearches.set(key,{job,until:Date.now()+180000});
  const drop = () => { if (songSearches.get(key)?.job===job) songSearches.delete(key); };
  job.then(rows=>{ if (!rows.length) drop(); },drop);
  return job;
}

async function requestYtmSearch(q, params) {
  const res = await fetchWithTimeout(
    'https://music.youtube.com/youtubei/v1/search?prettyPrint=false',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      },
      body: JSON.stringify({
        context: { client: { clientName: 'WEB_REMIX', clientVersion: '1.20240318.01.00', hl: 'es', gl: 'ES' } },
        query: q,
        ...(params ? { params } : {}),
      }),
    },
    3500
  );
  if (!res.ok) throw new Error('YTM non-ok');
  const data = await res.json();
  const sections =
    data.contents?.tabbedSearchResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents || [];
  const out = [];
  const typeOf = (we) => we?.watchEndpointMusicSupportedConfigs?.watchEndpointMusicConfig?.musicVideoType || '';
  for (const sec of sections) {
    if (sec.musicCardShelfRenderer) {
      const card = sec.musicCardShelfRenderer;
      const we =
        card.title?.runs?.[0]?.navigationEndpoint?.watchEndpoint ||
        card.onTap?.watchEndpoint ||
        card.buttons?.[0]?.buttonRenderer?.command?.watchEndpoint;
      const sub = card.subtitle?.runs?.map((x) => x.text).join('') || '';
      if (we?.videoId) {
        const dm = sub.match(/\b(\d+:\d{2})\b/);
        out.push({ videoId: we.videoId, type: typeOf(we), title: card.title?.runs?.[0]?.text || '', artist: sub, durationSec: dm ? parseDurationSec(dm[1]) : 0, top: true });
      }
    }
    for (const item of sec.musicShelfRenderer?.contents || []) {
      const r = item.musicResponsiveListItemRenderer;
      const we =
        r?.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint ||
        r?.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.[0]?.navigationEndpoint?.watchEndpoint;
      const videoId = we?.videoId || r?.playlistItemData?.videoId;
      if (!videoId) continue;
      const title = r?.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.[0]?.text || '';
      const sub = r?.flexColumns?.[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.map((x) => x.text).join('') || '';
      const durText = r?.fixedColumns?.[0]?.musicResponsiveListItemFixedColumnRenderer?.text?.runs?.[0]?.text || sub;
      const dm = durText.match(/\b(\d+:\d{2})\b/);
      const runs = r?.flexColumns?.[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || [];
      const credits = runs.filter(run=>run.navigationEndpoint?.browseEndpoint?.browseId?.startsWith('UC'))
        .map(run=>({id:'yt-artist-'+run.navigationEndpoint.browseEndpoint.browseId,name:run.text}));
      const image = r?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails?.at(-1)?.url;
      out.push({ videoId, credits, image, type: typeOf(we), title, artist: sub, durationSec: dm ? parseDurationSec(dm[1]) : 0, top: false });
    }
  }
  return out.filter((c) => /^[a-zA-Z0-9_-]{11}$/.test(c.videoId));
}

export function searchMusicSongs(query) {
  return ytmSearch(query, YTM_SONGS_PARAMS);
}

function alternateTitle(title, artist) {
  const stem=title.replace(/\s*[(\[]\s*(?:feat\.?\s|ft\.?\s|with\b|official\b|(?:music |lyric )?video\b|lyrics?\b|letra\b|audio oficial\b|v[ií]deo oficial\b|(?:(?:19|20)\d\d\s+)?remaster(?:ed)?\b)[^\])]*[\])]/gi,' ')
    .replace(/\s+-\s+(?:(?:(?:19|20)\d\d\s+)?remaster(?:ed)?(?:\s+\d{4})?|official (?:audio|video)|lyrics?|letra)$/i,'')
    .replace(/\s+(?:feat\.?|ft\.)\s+[^()[\]]+$/i,'').replace(/\s+/g,' ').trim();
  const parts=stem.split(/\s+[-–—]\s+/);
  if (parts.length>1 && parts[0].toLowerCase()===artist.trim().toLowerCase()) return parts.slice(1).join(' - ');
  return stem;
}

function matchWords(s = '') {
  const normalized = normForMatch(s);
  if (!normalized) return String(s).toLowerCase().normalize('NFD').match(/[\p{L}\p{N}]+/gu) || [];
  return normalized.split(' ').filter((w) => w.length > 2 && !['feat', 'the', 'con', 'and', 'remastered', 'version'].includes(w));
}

/**
 * Every upload of a song found on YouTube Music, best first. Audio-only uploads (the album
 * audio) win over video clips, which often add intros, skits and outros; the length must
 * agree with Spotify's. `match` = same song (title, artist and length agree).
 */
// Share only exact album matches. Keys include the requested edition and duration.
const quickAlbums = new Map();
function albumKey(title,artist,duration) {
  const clean = s => s.normalize('NFC').trim().replace(/\s+/g,' ').toLowerCase();
  return JSON.stringify([clean(title),clean(artist),duration]);
}
function exactAlbum(row,title,artist,duration) {
  if (!row?.match || row.kind!=='audio' || !(duration>35) || Math.abs(row.durationSec-duration)>1) return false;
  const performer=row.artist.replace(/^(?:Canción|Song)\s*•\s*/i,'').split(' • ')[0].replace(/\s+- Topic$/i,'');
  return albumKey(row.title,performer,duration)===albumKey(title,artist,duration);
}

async function collectCandidates(q, expectedTitle = '', expectedArtist = '', excludeSet = new Set(), expectedDurationSec = 0, quick = false) {
  const sig=expectedTitle && expectedArtist && expectedDurationSec>35 && !excludeSet.size
    ? albumKey(expectedTitle,expectedArtist,expectedDurationSec) : '';
  if (quick && sig) {
    const hit=quickAlbums.get(sig);
    if (hit && hit.until>Date.now()) return [hit.row];
    quickAlbums.delete(sig);
  }
  const remember = rows => {
    if (sig && exactAlbum(rows[0],expectedTitle,expectedArtist,expectedDurationSec)) {
      if (quickAlbums.size>=1024) quickAlbums.delete(quickAlbums.keys().next().value);
      quickAlbums.set(sig,{row:rows[0],until:Date.now()+3600000});
    }
    return rows;
  };
  const albums = ytmSearch(q, YTM_SONGS_PARAMS).catch(() => []);
  const all = ytmSearch(q).catch(() => []);
  // Only short-circuit playback for an exact album recording. The manual picker always gets both lists.
  if (quick && expectedTitle && expectedArtist) {
    const first = await Promise.race([albums,all]);
    const ranked = rankUploads(first,q,expectedTitle,expectedArtist,excludeSet,expectedDurationSec);
    const top = ranked[0];
    if (exactAlbum(top,expectedTitle,expectedArtist,expectedDurationSec)) return remember(ranked);
    // Some recommendations lack duration or round it differently. Give the
    // other search 220 ms to improve an otherwise exact album match.
    if (top?.durationSec > 35 && exactAlbum(top,expectedTitle,expectedArtist,top.durationSec) &&
        (!expectedDurationSec || Math.abs(top.durationSec-expectedDurationSec) <= 3)) {
      let timer;
      const ready = await Promise.race([
        Promise.all([albums,all]).then(() => true),
        new Promise(resolve => {timer = setTimeout(() => resolve(false),220);})
      ]);
      clearTimeout(timer);
      if (!ready) return ranked;
    }
  }
  const [songs,general]=await Promise.all([albums,all]);
  return remember(rankUploads([...songs,...general],q,expectedTitle,expectedArtist,excludeSet,expectedDurationSec));
}

function rankUploads(uploads,q,expectedTitle,expectedArtist,excludeSet,expectedDurationSec) {
  const byId = new Map();
  const tWords = matchWords(expectedTitle || q);
  const aWords = matchWords(expectedArtist);
  for (const c of uploads) {
    if (excludeSet.has(c.videoId)) continue;
    const isAudio = c.type === 'MUSIC_VIDEO_TYPE_ATV';
    let score = scoreCandidate(q, expectedTitle, expectedArtist, c.title, c.artist, c.durationSec, expectedDurationSec);
    if (isAudio) score += 85;
    else if (c.type === 'MUSIC_VIDEO_TYPE_OMV') score -= 10;
    if (c.top) score += 10;
    const hay = `${c.title} ${c.artist}`
      .toLowerCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^\p{L}\p{N} ]/gu, ' ');
    // Artist = the uploader/performer field ("Romeo Santos • Album • 3:56"), not the title:
    // covers say "Song (Romeo Santos)" in the title but are by someone else
    const performer = c.artist
      .replace(/^(Canción|Song|Vídeo|Video|Episodio|Episode)\s*•\s*/i, '')
      .split(' • ')[0]
      .toLowerCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^\p{L}\p{N} ]/gu, ' ');
    const titleHit = tWords.length === 0 || tWords.some((w) => hay.includes(w));
    // Whole words: "Princesita" is not "Prince"
    const performerWords = new Set(performer.split(/\s+/).filter(Boolean));
    const hayWords = new Set(hay.split(/\s+/).filter(Boolean));
    const artistHit =
      aWords.length === 0 ||
      aWords.some((w) => performerWords.has(w)) ||
      (!performer.trim() && aWords.some((w) => hayWords.has(w)));
    if (!artistHit) score -= 40;
    const expNorm = normForMatch(`${expectedTitle} ${q}`);
    const isCoverLike =
      /\b(karaoke|cover|in the style of|made popular|tribute|tributo|instrumental|backing track|8d|sped up|slowed|nightcore)\b/i.test(c.title) &&
      !/\b(karaoke|cover|instrumental|sped up|slowed)\b/i.test(expNorm);
    if (isCoverLike) score -= 60;
    const durOk = !expectedDurationSec || !c.durationSec || Math.abs(c.durationSec - expectedDurationSec) <= 15;
    const cand = {
      videoId: c.videoId,
      title: c.title,
      artist: c.artist,
      durationSec: c.durationSec,
      kind: isAudio ? 'audio' : 'video',
      score: Math.round(score),
      match: titleHit && artistHit && durOk && !isCoverLike,
    };
    const prev = byId.get(c.videoId);
    if (!prev || prev.score < cand.score) byId.set(c.videoId, cand);
  }
  return [...byId.values()].sort((a, b) => Number(b.match) - Number(a.match) || b.score - a.score);
}

async function resolveViaYouTubeMusic(q, expectedTitle = '', expectedArtist = '', excludeSet = new Set(), expectedDurationSec = 0) {
  const cands = await collectCandidates(q, expectedTitle, expectedArtist, excludeSet, expectedDurationSec);
  const best = cands[0];
  if (best && best.score >= 25) return { videoId: best.videoId, title: best.title, artist: best.artist, kind: best.kind };
  return resolveViaYouTubeMusicLegacy(q, expectedTitle, expectedArtist, excludeSet, expectedDurationSec);
}

// Previous single-search resolver, kept as a fallback
async function resolveViaYouTubeMusicLegacy(q, expectedTitle = '', expectedArtist = '', excludeSet = new Set(), expectedDurationSec = 0) {
  const res = await fetchWithTimeout(
    'https://music.youtube.com/youtubei/v1/search',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      },
      body: JSON.stringify({
        context: {
          client: {
            clientName: 'WEB_REMIX',
            clientVersion: '1.20240318.01.00',
            hl: 'es',
            gl: 'ES',
          },
        },
        query: q,
      }),
    },
    3000
  );

  if (!res.ok) throw new Error('YTM non-ok');
  const data = await res.json();

  const sections =
    data.contents?.tabbedSearchResultsRenderer?.tabs?.[0]?.tabRenderer?.content
      ?.sectionListRenderer?.contents || [];

  const candidates = [];

  for (const sec of sections) {
    // 1. Check Top Result Card (official #1 match on YouTube Music)
    if (sec.musicCardShelfRenderer) {
      const card = sec.musicCardShelfRenderer;
      const cardTitle = card.title?.runs?.[0]?.text || '';
      const cardSub = card.subtitle?.runs?.map((x) => x.text).join('') || '';
      const cardVid =
        card.onTap?.watchEndpoint?.videoId ||
        card.title?.runs?.[0]?.navigationEndpoint?.watchEndpoint?.videoId ||
        card.buttons?.[0]?.buttonRenderer?.command?.watchEndpoint?.videoId;
      if (cardVid && /^[a-zA-Z0-9_-]{11}$/.test(cardVid) && !excludeSet.has(cardVid)) {
        const durMatch = cardSub.match(/\b(\d+:\d{2})\b/);
        const candDurSec = durMatch ? parseDurationSec(durMatch[1]) : 0;
        const score = scoreCandidate(q, expectedTitle, expectedArtist, cardTitle, cardSub, candDurSec, expectedDurationSec) + 15;
        candidates.push({ videoId: cardVid, score, title: cardTitle, artist: cardSub });
      }
    }

    // 2. Check responsive list items in musicShelfRenderer
    if (sec.musicShelfRenderer) {
      for (const item of sec.musicShelfRenderer.contents || []) {
        const renderer = item.musicResponsiveListItemRenderer;
        const playNav =
          renderer?.overlay?.musicItemThumbnailOverlayRenderer?.content
            ?.musicPlayButtonRenderer?.playNavigationEndpoint;
        const videoId =
          renderer?.playlistItemData?.videoId ||
          playNav?.watchEndpoint?.videoId ||
          renderer?.navigationEndpoint?.watchEndpoint?.videoId ||
          renderer?.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.[0]?.navigationEndpoint?.watchEndpoint?.videoId;
        if (videoId && /^[a-zA-Z0-9_-]{11}$/.test(videoId) && !excludeSet.has(videoId)) {
          const itemTitle =
            renderer?.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.[0]?.text || '';
          const itemArtist =
            renderer?.flexColumns?.[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.map((x) => x.text).join('') || '';
          const durText = renderer?.fixedColumns?.[0]?.musicResponsiveListItemFixedColumnRenderer?.text?.runs?.[0]?.text || itemArtist;
          const durMatch = durText.match(/\b(\d+:\d{2})\b/);
          const candDurSec = durMatch ? parseDurationSec(durMatch[1]) : 0;
          const score = scoreCandidate(q, expectedTitle, expectedArtist, itemTitle, itemArtist, candDurSec, expectedDurationSec);
          candidates.push({ videoId, score, title: itemTitle, artist: itemArtist });
        }
      }
    }
  }

  candidates.sort((a, b) => b.score - a.score);

  if (candidates.length > 0 && candidates[0].score >= 25) {
    return { videoId: candidates[0].videoId, title: candidates[0].title, artist: candidates[0].artist };
  }

  throw new Error('YTM: no confident videoId found');
}

async function ytWebSearch(searchQuery) {
  const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(searchQuery)}`;
  const res = await fetchWithTimeout(
    url,
    {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
      },
    },
    3500
  );
  if (!res.ok) return [];
  const html = await res.text();
  const out = [];

  const jsonMatch = html.match(/ytInitialData\s*=\s*({.+?});<\/script>/);
  if (jsonMatch) {
    try {
      const data = JSON.parse(jsonMatch[1]);
      const contents =
        data.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents?.[0]
          ?.itemSectionRenderer?.contents || [];

      for (const item of contents) {
        const r = item.videoRenderer;
        if (r && r.videoId && /^[a-zA-Z0-9_-]{11}$/.test(r.videoId)) {
          out.push({
            videoId: r.videoId,
            title: r.title?.runs?.[0]?.text || '',
            artist: r.ownerText?.runs?.[0]?.text || '',
            durationSec: parseDurationSec(r.lengthText?.simpleText || ''),
          });
        }
      }
    } catch {}
  }

  if (out.length === 0) {
    const linkRegex = /href="\/watch\?v=([a-zA-Z0-9_-]{11})"[^>]*title="([^"]+)"/g;
    let match;
    while ((match = linkRegex.exec(html)) !== null) {
      out.push({ videoId: match[1], title: match[2], artist: '', durationSec: 0 });
    }
  }

  return out;
}

async function resolveViaYouTubeSearch(q, expectedTitle = '', expectedArtist = '', excludeSet = new Set(), expectedDurationSec = 0) {
  const searchSuffix = q.toLowerCase().includes('topic') ? '' : ' Topic';
  const items = await ytWebSearch(q + searchSuffix);
  if (items.length === 0) throw new Error('YT search non-ok');

  const candidates = items
    .filter((item) => !excludeSet.has(item.videoId))
    .map((item) => ({
      ...item,
      score: scoreCandidate(q, expectedTitle, expectedArtist, item.title, item.artist, item.durationSec, expectedDurationSec),
    }));

  candidates.sort((a, b) => b.score - a.score);

  if (candidates.length > 0 && candidates[0].score >= 25) {
    return { videoId: candidates[0].videoId };
  }

  throw new Error('YT search: no confident videoId found');
}

async function findBestInstrumentalSource({ title = '', artist = '', expectedDurationSec = 0 }) {
  const cleanTitle = cleanQuery(title);
  if (!cleanTitle) return null;
  const cacheKey = `${normForMatch(cleanTitle)}|${normForMatch(artist)}|${expectedDurationSec}`;
  const cached = INSTRUMENTAL_CACHE.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < 3600_000) {
    return cached.value;
  }

  const baseQ = `${cleanTitle} ${artist}`.trim();
  const [ytmItems, ytInstItems, ytSinVocesItems, monoBest, scBest] = await Promise.all([
    ytmSearch(`${baseQ} instrumental`).catch(() => []),
    ytWebSearch(`${baseQ} instrumental`).catch(() => []),
    ytWebSearch(`${baseQ} karaoke sin voces`).catch(() => []),
    findInstrumentalOnMonochrome({ title: cleanTitle, artist, expectedDurationSec }).catch(() => null),
    findInstrumentalOnSoundCloud({ title: cleanTitle, artist, expectedDurationSec }).catch(() => null),
  ]);

  const pool = [];
  if (monoBest) pool.push(monoBest);
  if (scBest) pool.push(scBest);

  const seenYt = new Set();
  for (const item of [...ytmItems, ...ytInstItems, ...ytSinVocesItems]) {
    if (!item?.videoId || seenYt.has(item.videoId)) continue;
    seenYt.add(item.videoId);
    const ev = scoreInstrumentalCandidate(
      { candTitle: item.title || '', candArtist: item.artist || '', candDurationSec: item.durationSec || 0 },
      { title: cleanTitle, artist, expectedDurationSec }
    );
    if (ev.matched) {
      pool.push({
        sourceId: item.videoId,
        title: item.title || '',
        artist: item.artist || artist,
        durationSec: item.durationSec || 0,
        score: ev.score,
        provider: 'youtube',
      });
    }
  }

  pool.sort((a, b) => b.score - a.score);
  const winner = pool[0] ? { ...pool[0], label: 'Sin voces' } : null;

  if (INSTRUMENTAL_CACHE.size > 150) INSTRUMENTAL_CACHE.clear();
  INSTRUMENTAL_CACHE.set(cacheKey, { value: winner, fetchedAt: Date.now() });
  return winner;
}

function normForMatch(s = '') {
  return String(s)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s*[([].*?[)\]]/g, '')
    .replace(/\b(feat|ft)\.?\s.*$/i, '')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Deezer's official 30 s MP3 preview of a song (bytes), or null. */
async function getDeezerPreview(title, artist) {
  const t = normForMatch(title);
  const a = normForMatch(artist);
  if (!t) return null;
  const queries = a ? [`artist:"${a}" track:"${t}"`, `${a} ${t}`] : [t];
  for (const q of queries) {
    try {
      const sRes = await fetchWithTimeout(`https://api.deezer.com/search?q=${encodeURIComponent(q)}&limit=5`, { headers: { 'User-Agent': 'Spotifree/1.0' } }, 5000);
      if (!sRes.ok) continue;
      const data = await sRes.json();
      const hits = (data?.data || []).filter((h) => h?.preview);
      const hit =
        hits.find((h) => {
          const ht = normForMatch(h.title);
          const ha = normForMatch(h.artist?.name);
          return (ht.includes(t) || t.includes(ht)) && (!a || ha.includes(a) || a.includes(ha));
        }) || (a ? null : hits[0]);
      if (!hit) continue;
      const pRes = await fetchWithTimeout(hit.preview, {}, 8000);
      if (!pRes.ok) continue;
      const buf = Buffer.from(await pRes.arrayBuffer());
      if (buf.length > 60000) return buf;
    } catch {}
  }
  return null;
}

const AUDIO_INFO_CACHE = new Map();
const YT_PLAYER_KEY = 'AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8';
let INNERTUBE_VISIONOS_PROMISE = null;
let INNERTUBE_IOS_PROMISE = null;
let INNERTUBE_VR_PROMISE = null;
let CACHED_VISITOR_DATA = { value: '', fetchedAt: 0 };

function mimeToExt(mime = '') {
  return mimeToAudioExt(mime);
}

function pickBestAudioFormat(formats = [], preferCompact = false, allowOpus = false) {
  const audios = formats.filter((f) => {
    const mime = f.mime_type || f.mimeType || f.type || '';
    return /^audio\//i.test(mime) && f.url;
  });
  if (audios.length === 0) return null;

  const parseNum = (v) => parseInt(String(v || '0'), 10) || 0;
  const enriched = audios.map((f) => {
    const rawMime = (f.mime_type || f.mimeType || f.type || 'audio/mp4').split(';')[0].trim().toLowerCase();
    const mime = ['audio/m4a','audio/x-m4a'].includes(rawMime) ? 'audio/mp4' : rawMime;
    const clen = parseNum(f.content_length ?? f.contentLength ?? f.clen);
    const itag = String(f.itag || '');
    const average = parseNum(f.averageBitrate ?? f.average_bitrate);
    const rate = parseNum(f.bitrate) || parseNum(f.audioBitrate ?? f.audio_bitrate);
    const durationMs = parseNum(f.approxDurationMs ?? f.approx_duration_ms);
    const estimated = durationMs > 0 && clen > 0 ? Math.round(8000*clen/durationMs) : 0;
    const bitrate = (average < 1000 ? average*1000 : average) || estimated || (rate < 1000 ? rate*1000 : rate)
      || (itag === '141' ? 256000 : itag === '140' ? 128000 : 0);
    const channels = parseNum(f.audioChannels ?? f.audio_channels ?? f.channels);
    const sampleRate = parseNum(f.audioSampleRate ?? f.audio_sample_rate ?? f.sampleRate);
    const codec = String(f.mime_type || f.mimeType || f.type || '') + ' ' + (f.codecs || f.codec || '');
    const alternate = f.audioTrack || f.audio_track;
    const original = alternate?.audioIsDefault ?? alternate?.audio_is_default;
    const processing = String(f.audioTrack?.displayName || f.audio_track?.display_name || '');
    const modified = !!(f.isDrc || f.is_drc || f.isAutoDubbed || f.is_auto_dubbed || alternate?.isAutoDubbed || alternate?.is_auto_dubbed) ||
      /\b(drc|audio description|descriptive audio|auto.dubbed)\b/i.test(processing);
    const opus = allowOpus && !preferCompact && mime === 'audio/webm' &&
      channels === 2 && bitrate >= 96000 && (/\bopus\b/i.test(codec) || itag === '251');
    const compatible = opus || mime === 'audio/mp4' && channels <= 2 &&
      !/ec-3|ac-3|opus|dts|iamf|ac-4/i.test(codec) &&
      (itag === '140' || itag === '141' || /mp4a\.40\.2\b/i.test(codec) || /^aac(?:[-_ ]?lc)?$/i.test(f.codec || f.codecs || ""));
    return { url: f.url, mime, clen, bitrate, itag, compatible, channels, original, modified, sampleRate, ext: mimeToExt(mime) };
  });

  // Compare only formats already returned, without another network probe.
  const defaults = enriched.filter(f => f.original === true);
  const pool = defaults.some(f => f.compatible) ? defaults : enriched;
  // Reject low sample rates when a full-bandwidth alternative exists.
  // Prefer the original dynamics at the same encoding quality.
  const narrow = f => f.sampleRate > 0 && f.sampleRate < 32000;
  // Do not trade dynamics or the original language for inflated bitrate.
  // Keep the higher-quality fallback if the clean stream is bandwidth-limited.
  const cleanStereo = pool.filter(f => f.compatible && !narrow(f) && f.channels !== 1 &&
    f.original !== false && !f.modified && f.bitrate >= 128000 &&
    (!f.clen || f.clen <= 16 * 1024 * 1024));
  const byQuality = (a,b) => Number(narrow(a))-Number(narrow(b)) ||
    Number(a.original===false)-Number(b.original===false) ||
    Math.round(b.bitrate/16000)-Math.round(a.bitrate/16000) ||
    Number(a.modified)-Number(b.modified) || Number(b.channels === 2)-Number(a.channels === 2) ||
    b.bitrate-a.bitrate;
  if (preferCompact) {
    const compact = pool.filter(f => f.clen > 0 && f.clen <= 3_900_000).sort(byQuality);
    const small = compact.find(f => f.compatible && f.channels !== 1)
      || compact.find(f => f.channels <= 2) || compact[0];
    if (small) return small;
  }
  const best = (cleanStereo.length ? cleanStereo : pool).filter(f => f.compatible && f.channels !== 1 &&
    (!f.clen || f.clen <= 16 * 1024 * 1024)).sort(byQuality)[0];
  if (best && !preferCompact) return best;
  const itag140 = enriched.find((f) => f.itag === '140');
  if (itag140) return itag140;
  const m4aBest = enriched.filter((f) => f.mime.includes('mp4')).sort((a, b) => b.bitrate - a.bitrate)[0];
  if (m4aBest) return m4aBest;
  return enriched.sort((a, b) => b.bitrate - a.bitrate)[0];
}

async function getInnertubeClient(clientType) {
  const { Innertube } = await import('youtubei.js');
  return Innertube.create({ client_type: clientType, retrieve_player: false });
}

async function getVisitorDataCached() {
  if (CACHED_VISITOR_DATA.value && Date.now() - CACHED_VISITOR_DATA.fetchedAt < 1800_000) {
    return CACHED_VISITOR_DATA.value;
  }
  try {
    const res = await fetchWithTimeout(
      'https://www.youtube.com/sw.js_data',
      {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        },
      },
      3000
    );
    if (res.ok) {
      const text = await res.text();
      const match = text.match(/"(Cg[a-zA-Z0-9_%-]{20,})"/);
      if (match?.[1]) {
        CACHED_VISITOR_DATA = { value: match[1], fetchedAt: Date.now() };
        return match[1];
      }
    }
  } catch {}
  return '';
}

async function extractViaRawInnertube(videoId, preferCompact = false, allowOpus = false) {
  const visitorData = await getVisitorDataCached();
  const profiles = [
    {
      name: 'raw-visionos',
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15',
      clientNameHeader: '101',
      clientVersion: '1.02',
      client: {
        clientName: 'VISIONOS',
        clientVersion: '1.02',
        deviceMake: 'Apple',
        deviceModel: 'RealityDevice17,1',
        osName: 'visionOS',
        osVersion: '26.5.23O471',
        visitorData,
        hl: 'es',
        gl: 'ES',
      },
    },
    {
      name: 'raw-ios',
      userAgent: 'com.google.ios.youtube/20.11.6 (iPhone10,4; U; CPU iOS 16_7_7 like Mac OS X)',
      clientNameHeader: '5',
      clientVersion: '20.11.6',
      client: {
        clientName: 'iOS',
        clientVersion: '20.11.6',
        deviceMake: 'Apple',
        deviceModel: 'iPhone10,4',
        osName: 'iOS',
        osVersion: '16.7.7.20H330',
        visitorData,
        hl: 'es',
        gl: 'ES',
      },
    },
    {
      name: 'raw-android-vr',
      userAgent: 'com.google.android.apps.youtube.vr.oculus/1.65.10 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip',
      clientNameHeader: '28',
      clientVersion: '1.65.10',
      client: {
        clientName: 'ANDROID_VR',
        clientVersion: '1.65.10',
        deviceMake: 'Oculus',
        deviceModel: 'Quest 3',
        osName: 'Android',
        osVersion: '12L',
        androidSdkVersion: 32,
        visitorData,
        hl: 'es',
        gl: 'ES',
      },
    },
  ];

  for (const prof of profiles) {
    try {
      const res = await fetchWithTimeout(
        `https://www.youtube.com/youtubei/v1/player?key=${YT_PLAYER_KEY}&prettyPrint=false`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': prof.userAgent,
            'X-YouTube-Client-Name': prof.clientNameHeader,
            'X-YouTube-Client-Version': prof.clientVersion,
            ...(visitorData ? { 'X-Goog-Visitor-Id': visitorData } : {}),
          },
          body: JSON.stringify({
            videoId,
            context: { client: prof.client },
            contentCheckOk: true,
            racyCheckOk: true,
          }),
        },
        4500
      );
      if (!res.ok) continue;
      const data = await res.json();
      if (data?.playabilityStatus?.status !== 'OK') {
        const status = String(data?.playabilityStatus?.status || '');
        const reason = String(data?.playabilityStatus?.reason || '').toLowerCase();
        if (status === 'LOGIN_REQUIRED' && (reason.includes('bot') || reason.includes('sign in'))) {
          YT_BOT_BLOCKED_UNTIL = Date.now() + 300_000;
          return { botBlocked: true };
        }
        continue;
      }
      const formats = [...(data.streamingData?.adaptiveFormats || []), ...(data.streamingData?.formats || [])];
      const chosen = pickBestAudioFormat(formats, preferCompact, allowOpus);
      if (chosen) return { ...chosen, source: prof.name };
    } catch {}
  }
  return null;
}

async function getInvidiousAudioInfo(videoId, preferCompact = false, allowOpus = false) {
  const instances = await getHealthyInvidiousInstances();
  for (const base of instances.slice(0, 3)) {
    try {
      const res = await fetchWithTimeout(`${base}/api/v1/videos/${videoId}?fields=adaptiveFormats,formatStreams`, {}, 3500);
      if (!res.ok) continue;
      const data = await res.json();
      const formats = [...(data.adaptiveFormats || []), ...(data.formatStreams || [])];
      const chosen = pickBestAudioFormat(formats, preferCompact, allowOpus);
      if (chosen?.url) return { ...chosen, source: 'invidious' };
    } catch {}
  }
  return null;
}

async function extractBestAudioInfo(videoId, preferCompact = false, forceFresh = false, allowOpus = false) {
  if (!videoId) return null;
  if (!forceFresh && YT_BOT_BLOCKED_UNTIL > Date.now()) {
    return null;
  }
  const cacheKey = `${videoId}_${preferCompact ? 'compact' : allowOpus ? 'webm-ok' : 'best'}`;
  const cached = !forceFresh ? AUDIO_INFO_CACHE.get(cacheKey) : null;
  if (cached && Date.now() - cached.fetchedAt < 600_000) {
    return cached;
  }

  // 1. youtubei.js VISIONOS client (streams full multi-MB tracks cleanly without 1MB PO-Token cutoff!)
  try {
    if (!INNERTUBE_VISIONOS_PROMISE) INNERTUBE_VISIONOS_PROMISE = getInnertubeClient('VISIONOS').catch(() => null);
    const ytVis = await INNERTUBE_VISIONOS_PROMISE;
    if (ytVis) {
      const info = await ytVis.getBasicInfo(videoId, { client: 'VISIONOS' });
      const status = String(info?.playability_status?.status || '');
      const reason = String(info?.playability_status?.reason || '').toLowerCase();
      if (status === 'LOGIN_REQUIRED' && (reason.includes('bot') || reason.includes('sign in'))) {
        YT_BOT_BLOCKED_UNTIL = Date.now() + 300_000;
        return null;
      }
      const formats = [...(info.streaming_data?.adaptive_formats || []), ...(info.streaming_data?.formats || [])];
      const chosen = pickBestAudioFormat(formats, preferCompact, allowOpus);
      if (chosen) {
        const entry = { ...chosen, source: 'innertube-visionos', fetchedAt: Date.now() };
        AUDIO_INFO_CACHE.set(cacheKey, entry);
        return entry;
      }
    }
  } catch (e) {
    INNERTUBE_VISIONOS_PROMISE = null;
    const msg = String(e?.message || e || '').toLowerCase();
    if (msg.includes('bot') || msg.includes('login_required')) {
      YT_BOT_BLOCKED_UNTIL = Date.now() + 300_000;
      return null;
    }
    console.warn('[api/audio] youtubei VISIONOS failed:', e?.message || e);
  }

  // 2. Raw Innertube JSON (VISIONOS -> iOS -> ANDROID_VR)
  const rawResult = await extractViaRawInnertube(videoId, preferCompact, allowOpus);
  if (rawResult?.botBlocked) {
    return null;
  }
  if (rawResult) {
    const entry = { ...rawResult, fetchedAt: Date.now() };
    AUDIO_INFO_CACHE.set(cacheKey, entry);
    return entry;
  }

  // 3. youtubei.js IOS client
  try {
    if (!INNERTUBE_IOS_PROMISE) INNERTUBE_IOS_PROMISE = getInnertubeClient('IOS').catch(() => null);
    const ytIos = await INNERTUBE_IOS_PROMISE;
    if (ytIos) {
      const info = await ytIos.getBasicInfo(videoId, { client: 'IOS' });
      const formats = [...(info.streaming_data?.adaptive_formats || []), ...(info.streaming_data?.formats || [])];
      const chosen = pickBestAudioFormat(formats, preferCompact, allowOpus);
      if (chosen) {
        const entry = { ...chosen, source: 'innertube-ios', fetchedAt: Date.now() };
        AUDIO_INFO_CACHE.set(cacheKey, entry);
        return entry;
      }
    }
  } catch (e) {
    INNERTUBE_IOS_PROMISE = null;
    console.warn('[api/audio] youtubei IOS failed:', e?.message || e);
  }

  // 4. youtubei.js ANDROID_VR client
  try {
    if (!INNERTUBE_VR_PROMISE) INNERTUBE_VR_PROMISE = getInnertubeClient('ANDROID_VR').catch(() => null);
    const ytVr = await INNERTUBE_VR_PROMISE;
    if (ytVr) {
      const info = await ytVr.getBasicInfo(videoId, { client: 'ANDROID_VR' });
      const formats = [...(info.streaming_data?.adaptive_formats || []), ...(info.streaming_data?.formats || [])];
      const chosen = pickBestAudioFormat(formats, preferCompact, allowOpus);
      if (chosen) {
        const entry = { ...chosen, source: 'innertube-vr', fetchedAt: Date.now() };
        AUDIO_INFO_CACHE.set(cacheKey, entry);
        return entry;
      }
    }
  } catch (e) {
    INNERTUBE_VR_PROMISE = null;
    console.warn('[api/audio] youtubei ANDROID_VR failed:', e?.message || e);
  }

  // 5. Healthy Invidious fallback
  const inv = await getInvidiousAudioInfo(videoId, preferCompact, allowOpus);
  if (inv) {
    const entry = { ...inv, fetchedAt: Date.now() };
    AUDIO_INFO_CACHE.set(cacheKey, entry);
    return entry;
  }

  return null;
}

function extractVariantTagTokens(text = '') {
  const norm = normForMatch(text);
  const found = new Set();
  const re = /\b(remix|rmx|slowed|sped up|speed up|nightcore|8d|chopped|screwed|mashup|bootleg|hardstyle|live|en vivo|acoustic|acustico|acustica|instrumental|karaoke)\b/g;
  let m;
  while ((m = re.exec(norm))) {
    let tok = m[1];
    if (tok === 'rmx') tok = 'remix';
    if (tok === 'speed up') tok = 'sped up';
    if (tok === 'en vivo') tok = 'live';
    if (tok === 'acustico' || tok === 'acustica') tok = 'acoustic';
    found.add(tok);
  }
  return found;
}

function normalizeTrackMetaForStrictMatch(q = '', rawTitle = '', rawArtist = '') {
  let title = String(rawTitle || '').trim();
  let artist = String(rawArtist || '').trim();
  if (artist.toLowerCase() === 'soundcloud') artist = '';
  const splitMatch = title.match(/^([^-–—]{2,60}?)\s*[-–—]\s*(.{2,})$/);
  if (splitMatch) {
    const leftNorm = normForMatch(splitMatch[1]);
    const artistNorm = normForMatch(artist);
    if (!artistNorm || !normForMatch(title).includes(artistNorm) || artistNorm.includes(leftNorm) || leftNorm.includes(artistNorm)) {
      artist = splitMatch[1].trim();
      title = splitMatch[2].trim();
    }
  }
  const cleanEffQ = cleanQuery(`${title} ${artist}`.trim() || q);
  return { effQ: cleanEffQ, effTitle: title, effArtist: artist };
}

async function findStrictNativeYouTubeMatch(q = '', rawTitle = '', rawArtist = '', excludeSet = new Set(), expectedDurationSec = 0) {
  const { effQ, effTitle, effArtist } = normalizeTrackMetaForStrictMatch(q, rawTitle, rawArtist);
  if (!effQ && !effTitle) return null;

  const verified = getVerifiedVideoId(effQ, effTitle, effArtist) || getVerifiedVideoId(q, rawTitle, rawArtist);
  if (verified && !excludeSet.has(verified)) {
    return { videoId: verified, title: effTitle || rawTitle || effQ, artist: effArtist || rawArtist || '', kind: 'audio', verified: true };
  }

  const cands = await collectCandidates(effQ, effTitle, effArtist, excludeSet, expectedDurationSec, true);
  const reqVariants = extractVariantTagTokens(`${effTitle} ${rawTitle}`);
  for (const cand of cands) {
    if (!cand || !cand.match || cand.score < 55) continue;
    const candVariants = extractVariantTagTokens(cand.title || '');
    if (reqVariants.size === 0 && candVariants.size > 0) continue;
    if (reqVariants.size > 0) {
      let allMatched = true;
      for (const rv of reqVariants) {
        if (!candVariants.has(rv)) {
          allMatched = false;
          break;
        }
      }
      if (!allMatched) continue;
    }
    return {
      videoId: cand.videoId,
      title: cand.title,
      artist: cand.artist,
      kind: cand.kind,
      score: cand.score,
    };
  }
  return null;
}

function parseByteRangeHeader(rangeHeader, totalLength, { initialChunkCap = 3_145_728, openTailChunkCap = 3_145_728 } = {}) {
  if (!rangeHeader || typeof rangeHeader !== 'string') return null;
  const m = rangeHeader.match(/bytes=(\d+)-(\d*)/i);
  if (!m) return null;
  const start = parseInt(m[1], 10);
  if (isNaN(start) || start < 0) return null;
  const MAX_VERCEL_CHUNK = 3_145_728; // 3 MB safe under Vercel 4.5 MB payload cap
  const openCap = start === 0 ? Math.min(MAX_VERCEL_CHUNK, initialChunkCap) : Math.min(MAX_VERCEL_CHUNK, openTailChunkCap);
  let end = m[2] ? parseInt(m[2], 10) : start + openCap - 1;
  if (end - start + 1 > MAX_VERCEL_CHUNK) {
    end = start + MAX_VERCEL_CHUNK - 1;
  }
  if (totalLength > 0 && end >= totalLength) {
    end = totalLength - 1;
  }
  if (end < start) return null;
  return { start, end };
}

function normalizeDownloadFilename(rawName, ext) {
  const base = (rawName || 'cancion').replace(/\.(mp3|m4a|webm|ogg|flac|mp4|wav)$/i, '').trim() || 'cancion';
  return `${base}.${ext}`;
}

async function fetchYouTubeOEmbedMeta(videoId) {
  try {
    const res = await fetchWithTimeout(
      `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}&format=json`,
      {},
      3000
    );
    if (!res.ok) return null;
    const data = await res.json();
    return { title: data?.title || '', artist: data?.author_name || '' };
  } catch {
    return null;
  }
}

async function resolveBestAudioStreamSource({
  q = '',
  rawTitle = '',
  rawArtist = '',
  expectedDurationSec = 0,
  explicitId = '',
  preferCompact = false,
  allowOpus = false,
}) {
  if (/^mono:\d{10,25}$/.test(explicitId)) {
    const mono = await extractViaMonochrome({ explicitId });
    if (mono) return { audioInfo: mono, videoId: mono.id };
  }
  if (/^sc[:\-]\d+$/.test(explicitId)) {
    const sc = await extractViaSoundCloud({ q, title: rawTitle, artist: rawArtist, expectedDurationSec, explicitId });
    if (sc) return { audioInfo: sc, videoId: sc.id };
  }

  let videoId = /^[\w-]{11}$/.test(explicitId) ? explicitId : null;
  const ytBlockedNow = YT_BOT_BLOCKED_UNTIL > Date.now();

  if (!ytBlockedNow) {
    if (!videoId) {
      const verified = getVerifiedVideoId(q, rawTitle, rawArtist);
      if (verified) {
        videoId = verified;
      } else {
        try {
          const result = await resolveViaYouTubeMusic(q, rawTitle, rawArtist, new Set(), expectedDurationSec);
          videoId = result?.videoId;
        } catch {
          try {
            const result = await resolveViaYouTubeSearch(q, rawTitle, rawArtist, new Set(), expectedDurationSec);
            videoId = result?.videoId;
          } catch {}
        }
      }
    }

    if (videoId) {
      const ytInfo = await extractBestAudioInfo(videoId, preferCompact, false, allowOpus);
      if (ytInfo?.url) {
        return { audioInfo: ytInfo, videoId };
      }
    }
  }

  // Fallback query enrichment if only an explicit YouTube ID was passed without text
  let searchQ = q;
  let searchTitle = rawTitle;
  let searchArtist = rawArtist;
  if (!searchQ && !searchTitle && videoId) {
    const meta = await fetchYouTubeOEmbedMeta(videoId);
    if (meta?.title) {
      searchTitle = meta.title;
      searchArtist = meta.artist;
      searchQ = `${meta.title} ${meta.artist}`.trim();
    }
  }

  // Datacenter-safe Tier 2: Monochrome lossless catalog
  const mono = await extractViaMonochrome({
    q: searchQ,
    title: searchTitle,
    artist: searchArtist,
    expectedDurationSec,
  });
  if (mono?.url) {
    return { audioInfo: mono, videoId: mono.id || videoId || '' };
  }

  // Datacenter-safe Tier 3: SoundCloud non-SNIP full tracks
  const sc = await extractViaSoundCloud({
    q: searchQ,
    title: searchTitle,
    artist: searchArtist,
    expectedDurationSec,
  });
  if (sc?.url) {
    return { audioInfo: sc, videoId: sc.id || videoId || '' };
  }

  return { audioInfo: null, videoId };
}

// Only allow device reuse of explicitly public, fresh and identifiable media.
function deviceLifetime(upstream, start, length, total) {
  if (!upstream) return 0;
  const h = upstream.headers;
  const policy = h.get('cache-control') || '';
  if (!/\bpublic\b/i.test(policy) || /no-store|no-cache|private/i.test(policy) ||
      h.has('set-cookie') || /cookie|authorization|\*/i.test(h.get('vary') || '') ||
      h.has('content-encoding')) return 0;
  if (upstream.status === 206 && h.get('content-range') !==
      `bytes ${start}-${start + length - 1}/${total}`) return 0;
  const ttl = Number(policy.match(/(?:^|,)\s*max-age=(\d+)/i)?.[1]);
  const age = Math.max(Number(h.get('age') || 0),
    Math.ceil((Date.now() - (Date.parse(h.get('date')) || Date.now())) / 1000));
  return Math.min(86400, ttl - age);
}

function sendBufferedAudioResponse({ upstream, req, res, buf, totalLen, startOffset, audioInfo, videoId, action, rawFilename, isRange }) {
  const outExt = audioInfo.ext || mimeToExt(audioInfo.mime);
  const finalName = normalizeDownloadFilename(rawFilename, outExt);
  const isPartial = Boolean(isRange) || (totalLen > 0 && buf.length < totalLen);

  res.status(isPartial ? 206 : 200);
  res.setHeader('Content-Type', audioInfo.mime || 'audio/mp4');
  res.setHeader('Content-Length', String(buf.length));
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('X-Video-Id', videoId || '');
  res.setHeader('X-Stream-Id', audioInfo.id || videoId || '');
  res.setHeader('X-Total-Length', String(totalLen));
  res.setHeader('X-Audio-Source', audioInfo.source || 'full');
  res.setHeader('X-Audio-Mime', audioInfo.mime || 'audio/mp4');
  res.setHeader('X-Audio-Ext', outExt);
  if (audioInfo.directCors && audioInfo.url && !String(audioInfo.url).startsWith('sc-hls:')) {
    res.setHeader('X-Direct-Audio-Url', audioInfo.url);
  }
  const lifetime = action === 'stream' && audioInfo.source !== 'preview' &&
    !req.headers.authorization && deviceLifetime(upstream, startOffset, buf.length, totalLen);
  const validator = upstream?.headers.get('etag') || '';
  if (lifetime > 0 && (!isPartial || buf.length === totalLen || /^"[^"]+"$/.test(validator))) {
    res.setHeader('Cache-Control', 'private, max-age=' + lifetime);
    res.setHeader('X-Device-Cache', '1');
    if (validator) res.setHeader('X-Device-Version', validator);
  } else res.setHeader('Cache-Control', 'no-store');
  if (isPartial) {
    res.setHeader('Content-Range', `bytes ${startOffset}-${startOffset + buf.length - 1}/${totalLen}`);
  }
  if (action === 'download') {
    res.setHeader('Content-Disposition', `attachment; filename="${finalName}"`);
  }
  return res.send(buf);
}

const RECOMMENDATIONS_CACHE = new Map();

async function handleRecommendations(req, res) {
  const rawVideoId = String(req.query?.videoId || req.query?.id || '').replace(/^yt-/i, '').trim();
  const rawTitle = (req.query?.title || '').trim();
  const rawArtist = (req.query?.artist || '').trim();
  const rawQ = (req.query?.q || `${rawTitle} ${rawArtist}`).trim();
  const limit = Math.min(Math.max(parseInt(req.query?.limit, 10) || 12, 1), 30);

  const isYtId = (id) => typeof id === 'string' && /^[a-zA-Z0-9_-]{11}$/.test(id);
  let videoId = isYtId(rawVideoId) ? rawVideoId : '';
  if (!videoId && rawQ) {
    try {
      const resolved = await resolveViaYouTubeMusic(rawQ, rawTitle, rawArtist, new Set(), 0);
      if (resolved?.videoId && isYtId(resolved.videoId)) videoId = resolved.videoId;
    } catch {}
    if (!videoId) {
      try {
        const resolvedWeb = await resolveViaYouTubeSearch(rawQ, rawTitle, rawArtist, new Set(), 0);
        if (resolvedWeb?.videoId && isYtId(resolvedWeb.videoId)) videoId = resolvedWeb.videoId;
      } catch {}
    }
  }

  if (!videoId) {
    return res.status(400).json({ success: false, error: 'Missing videoId or search query', tracks: [] });
  }

  const cacheKey = `rec:${videoId}`;
  if (RECOMMENDATIONS_CACHE.has(cacheKey)) {
    const cached = RECOMMENDATIONS_CACHE.get(cacheKey);
    res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=7200');
    return res.status(200).json({ success: true, ...cached, cached: true });
  }

  try {
    const postData = JSON.stringify({
      context: {
        client: {
          clientName: 'WEB_REMIX',
          clientVersion: '1.20231206.01.00',
          hl: 'es',
          gl: 'ES',
        },
      },
      enablePersistentPlaylistPanel: true,
      isAudioOnly: true,
      playlistId: `RDAMVM${videoId}`,
      videoId: videoId,
    });

    const musicQueue = async () => {
      const ytmRes = await fetchWithTimeout(
        'https://music.youtube.com/youtubei/v1/next',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(postData),
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            'X-YouTube-Client-Name': '67',
            'X-YouTube-Client-Version': '1.20231206.01.00',
            'Origin': 'https://music.youtube.com',
          },
          body: postData,
        },
        3500
      );

      if (!ytmRes.ok) {
        throw new Error(`YTM v1/next returned status ${ytmRes.status}`);
      }

      const json = await ytmRes.json();
      const queueRenderer = json.contents?.singleColumnMusicWatchNextResultsRenderer?.tabbedRenderer?.watchNextTabbedResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.musicQueueRenderer;
      return queueRenderer?.content?.playlistPanelRenderer?.contents || [];
    };
    let items = await musicQueue().catch(() => []);
    let source = 'youtube-music-radio';
    if (!items.some(it => it.playlistPanelVideoRenderer?.videoId && it.playlistPanelVideoRenderer.videoId !== videoId)) {
      // The public Mix is also ordered by YouTube for this exact recording.
      for (let attempt = 0; attempt < 2; attempt++) {
        const response = await fetchWithTimeout('https://www.youtube.com/watch?v=' + videoId + '&list=RD' + videoId, {}, 4500);
        if (!response.ok) throw new Error('YouTube Mix unavailable');
        const html = await response.text();
        const initial = html.match(/ytInitialData\s*=\s*({.+?});<\/script>/);
        const mix = initial && JSON.parse(initial[1]).contents?.twoColumnWatchNextResults?.playlist?.playlist;
        items = mix?.contents || [];
        if (items.some(it => it.playlistPanelVideoRenderer?.videoId && it.playlistPanelVideoRenderer.videoId !== videoId)) break;
      }
      source = 'youtube-mix';
    }

    const normSlug = (s = '') =>
      String(s)
        .toLowerCase()
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'item';

    const tracks = [];
    for (const it of items) {
      const v = it.playlistPanelVideoRenderer;
      if (!v || !v.videoId || v.videoId === videoId) continue;
      const tTitle = v.title?.runs?.[0]?.text || v.title?.simpleText;
      if (!tTitle) continue;

      const bylineRuns = v.longBylineText?.runs || v.shortBylineText?.runs || [];
      const bulletIdx = bylineRuns.findIndex((r) => r.text && r.text.includes('•'));
      const artistRuns = bulletIdx > 0 ? bylineRuns.slice(0, bulletIdx) : bylineRuns.slice(0, 1);
      const artistName = artistRuns.map((r) => r.text).join('').trim() || 'Artista';

      const durText = v.lengthText?.runs?.[0]?.text || v.lengthText?.simpleText || '3:30';
      const parts = durText.split(':').map((p) => parseInt(p, 10) || 0);
      const durSec = parts.length === 3 ? parts[0] * 3600 + parts[1] * 60 + parts[2] : parts[0] * 60 + (parts[1] || 0);

      const thumb = v.thumbnail?.thumbnails?.slice(-1)[0]?.url || `https://i.ytimg.com/vi/${v.videoId}/hqdefault.jpg`;

      tracks.push({
        id: `yt-${v.videoId}`,
        name: tTitle,
        artists: [{ id: `art-${normSlug(artistName)}`, name: artistName }],
        album: {
          id: `alb-${normSlug(tTitle)}`,
          name: tTitle,
          images: [{ url: thumb, height: 300, width: 300 }],
        },
        duration_ms: durSec * 1000,
        uri: `spotify:track:yt_${v.videoId}`,
        isSmartRecommendation: true,
        type: 'track',
      });

      if (tracks.length >= limit) break;
    }

    if (!tracks.length) return res.status(503).json({ success: false, tracks: [] });
    const result = { tracks, source, seedVideoId: videoId };
    RECOMMENDATIONS_CACHE.set(cacheKey, result);
    if (RECOMMENDATIONS_CACHE.size > 200) {
      const oldest = RECOMMENDATIONS_CACHE.keys().next().value;
      RECOMMENDATIONS_CACHE.delete(oldest);
    }

    res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=7200');
    return res.status(200).json({ success: true, ...result });
  } catch (err) {
    console.warn('[api/audio] recommendations failed:', err?.message || err);
    return res.status(500).json({ success: false, error: err?.message || 'Failed to fetch recommendations', tracks: [] });
  }
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Range');
  res.setHeader(
    'Access-Control-Expose-Headers',
    'Content-Length, Content-Range, Accept-Ranges, Content-Disposition, X-Video-Id, X-Stream-Id, X-Total-Length, X-Audio-Source, X-Audio-Mime, X-Audio-Ext, X-Direct-Audio-Url'
  );

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const action = req.query?.action || (
    url.pathname.includes('/stream') ? 'stream' :
    url.pathname.includes('/download') ? 'download' :
    url.pathname.includes('/recommendations') ? 'recommendations' :
    url.pathname.includes('/candidates') ? 'candidates' :
    url.pathname.includes('/override') ? 'override' :
    url.pathname.includes('/community') ? 'community-sources' :
    url.pathname.includes('/prepare-sc') ? 'prepare-sc' :
    url.pathname.includes('/warm') ? 'warm' :
    'resolve'
  );

  // 0a. COMMUNITY SOURCE OVERRIDE ACTION
  // When a user changes an audio source (manual or auto-remedied), it is saved for ALL users as the primary audio.
  if (action === 'override' || action === 'set-override') {
    const trackId = (req.query?.trackId || req.body?.trackId || '').trim();
    const videoId = (req.query?.videoId || req.body?.videoId || '').trim();
    const query = (req.query?.q || req.query?.query || req.body?.q || req.body?.query || '').trim();
    const title = (req.query?.title || req.body?.title || '').trim();
    const artist = (req.query?.artist || req.body?.artist || '').trim();
    const source = (req.query?.source || req.body?.source || 'manual').trim();

    if (!videoId) {
      return res.status(400).json({ success: false, error: 'Missing videoId' });
    }
    const saved = setCommunitySource({ trackId, videoId, query, title, artist, source });
    if (trackId) {
      for (const [k] of RESOLVE_CACHE.entries()) {
        if (k.includes(trackId.toLowerCase())) RESOLVE_CACHE.delete(k);
      }
    }
    return res.status(200).json({ success: true, saved, videoId, trackId });
  }

  if (action === 'community-sources' || action === 'get-override') {
    const trackId = (req.query?.trackId || '').trim();
    const query = (req.query?.q || req.query?.query || '').trim();
    const found = getCommunitySource(trackId, query);
    return res.status(200).json({ success: true, found: Boolean(found), candidate: found || null });
  }

  // 0b. WARM KEEPALIVE ACTION (only called during active SoundCloud sessions to avoid cold starts)
  if (action === 'warm') {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(204).end();
  }

  // 0c. PREPARE-SC ACTION: checks Spotifree native match strictly first, otherwise pre-warms SoundCloud cache in RAM
  if (action === 'prepare-sc') {
    const rawQ = (req.query?.q || req.query?.query || '').trim();
    const rawTitle = (req.query?.title || '').trim();
    const rawArtist = (req.query?.artist || '').trim();
    const explicitId = (req.query?.videoId || req.query?.id || '').trim();
    const rawDuration = req.query?.duration || req.query?.duration_ms || req.query?.durationSec;
    let expectedDurationSec = rawDuration
      ? Number(rawDuration) > 1000
        ? Math.round(Number(rawDuration) / 1000)
        : Math.round(Number(rawDuration))
      : 0;
    if (expectedDurationSec <= 35) expectedDurationSec = 0;
    const q = cleanQuery(rawQ || `${rawTitle} ${rawArtist}`.trim());
    const isStrict = req.query?.strict !== '0';

    res.setHeader('Cache-Control', 'no-store');
    try {
      if (isStrict && (q || rawTitle) && !/\b(leak|leaked|unreleased|in[eé]dit[ao]|demo|snippet|slowed|sped\s*up|speed\s*up|nightcore|mashup|bootleg)\b/i.test(`${rawTitle} ${q}`)) {
        const nativeMatch = await findStrictNativeYouTubeMatch(q, rawTitle, rawArtist, new Set(), expectedDurationSec).catch(() => null);
        if (nativeMatch?.videoId) {
          return res.status(200).json({ success: true, engine: 'youtube', ...nativeMatch });
        }
      }

      if (/^sc[:\-]\d+$/.test(explicitId)) {
        const scEntry = await extractViaSoundCloud({
          q,
          title: rawTitle,
          artist: rawArtist,
          expectedDurationSec,
          explicitId,
        }).catch(() => null);
        return res.status(200).json({
          success: true,
          engine: 'html5',
          ready: Boolean(scEntry),
          source: scEntry?.source || null,
          clen: scEntry?.clen || 0,
        });
      }

      await getSoundCloudClientId().catch(() => {});
      return res.status(200).json({ success: true, engine: 'html5', ready: true });
    } catch (err) {
      return res.status(200).json({ success: false, error: err?.message });
    }
  }

  // 1. STREAM OR DOWNLOAD ACTION
  if (action === 'stream' || action === 'download') {
    const rawQ = (req.query?.q || req.query?.query || '').trim();
    const rawTitle = (req.query?.title || '').trim();
    const rawArtist = (req.query?.artist || '').trim();
    const rawDuration = req.query?.duration || req.query?.duration_ms || req.query?.durationSec;
    let expectedDurationSec = rawDuration
      ? Number(rawDuration) > 1000
        ? Math.round(Number(rawDuration) / 1000)
        : Math.round(Number(rawDuration))
      : 0;
    if (expectedDurationSec <= 35) expectedDurationSec = 0;

    const q = cleanQuery(rawQ || `${rawTitle} ${rawArtist}`.trim());
    const explicitId = (req.query?.videoId || req.query?.id || '').trim();
    const rawFilename = req.query?.filename ? decodeURIComponent(req.query.filename) : (rawTitle || q || 'cancion');
    const allowPreview = req.query?.allowPreview === '1';

    if (!q && !explicitId) return res.status(400).json({ error: 'Missing query q or videoId' });

    try {
      const clientRangeHeader = req.headers.range;
      const preferCompact = action === 'download' && !clientRangeHeader;
      const allowOpus = action === 'stream' && req.query?.opus === '1';
      const exact = action === 'stream' && req.query?.exact === '1' && /^[\w-]{11}$/.test(explicitId);
      const initialChunkCap = action === 'stream' ? 393_216 : 3_145_728;
      const openTailChunkCap = action === 'stream' ? 1_048_576 : 3_145_728;

      const refreshOrFallbackAudio = async (curVideoId) => {
        if (/^sc[:\-]\d+$/.test(explicitId)) {
          const scRefreshed = await extractViaSoundCloud({
            q,
            title: rawTitle,
            artist: rawArtist,
            expectedDurationSec,
            explicitId,
            forceRefresh: true,
          });
          if (scRefreshed?.url || scRefreshed?.streamBuffer) return scRefreshed;
        }
        if (/^mono:\d{10,25}$/.test(explicitId)) {
          const monoRefreshed = await extractViaMonochrome({ explicitId, forceRefresh: true });
          if (monoRefreshed?.url) return monoRefreshed;
        }
        const refreshed = (curVideoId && /^[\w-]{11}$/.test(curVideoId))
          ? await extractBestAudioInfo(curVideoId, preferCompact, true, allowOpus)
          : null;
        if (refreshed?.url) return refreshed;
        if (exact) return null;
        const { audioInfo: fallbackInfo } = await resolveBestAudioStreamSource({
          q,
          rawTitle,
          rawArtist,
          expectedDurationSec,
          explicitId: '',
          preferCompact, allowOpus,
        });
        return fallbackInfo;
      };

      let { audioInfo, videoId } = exact
        ? { audioInfo: await extractBestAudioInfo(explicitId, preferCompact, false, allowOpus), videoId: explicitId }
        : await resolveBestAudioStreamSource({
            q, rawTitle, rawArtist, expectedDurationSec, explicitId, preferCompact, allowOpus,
          });

      // Retry once forcing fresh stream extraction if cached URL fails upstream
      for (let attempt = 0; attempt < 2 && audioInfo; attempt++) {
        if (audioInfo.streamBuffer && Buffer.isBuffer(audioInfo.streamBuffer)) {
          const fullLen = audioInfo.streamBuffer.length;
          const parsedRange = parseByteRangeHeader(clientRangeHeader, fullLen, { initialChunkCap, openTailChunkCap });
          const sliceStart = parsedRange ? parsedRange.start : 0;
          const streamInitCap = action === 'stream' ? initialChunkCap : 3_145_728;
          const defaultSliceEnd = Math.min(fullLen - 1, streamInitCap - 1);
          const sliceEnd = parsedRange ? parsedRange.end : (fullLen > streamInitCap ? defaultSliceEnd : fullLen - 1);
          const sliceBuf = audioInfo.streamBuffer.subarray(sliceStart, sliceEnd + 1);
          return sendBufferedAudioResponse({
            req,
            res,
            buf: sliceBuf,
            totalLen: fullLen,
            startOffset: sliceStart,
            audioInfo,
            videoId,
            action,
            rawFilename,
            isRange: Boolean(clientRangeHeader) || sliceBuf.length < fullLen,
          });
        }
        if (!audioInfo.url) break;

        const parsedRange = parseByteRangeHeader(clientRangeHeader, audioInfo.clen, { initialChunkCap, openTailChunkCap });
        const defaultCap = action === 'stream' ? initialChunkCap : 3_800_000;
        const upstreamRange = parsedRange
          ? `bytes=${parsedRange.start}-${parsedRange.end}`
          : audioInfo.clen > 0
          ? `bytes=0-${Math.min(audioInfo.clen - 1, defaultCap - 1)}`
          : `bytes=0-${defaultCap - 1}`;

        try {
          const upstream = await fetchWithTimeout(
            audioInfo.url,
            {
              headers: {
                Range: upstreamRange,
              },
            },
            15000
          );

          if (upstream.ok || upstream.status === 206) {
            let buf = Buffer.from(await upstream.arrayBuffer());
            if (buf.length > 0 && (parsedRange || buf.length > 10000)) {
              const upRange = upstream.headers.get('content-range') || '';
              const totalMatch = upRange.match(/\/(\d+)$/);
              let totalLen = totalMatch ? parseInt(totalMatch[1], 10) : audioInfo.clen || buf.length;
              const startOffset = parsedRange ? parsedRange.start : 0;

              if (parsedRange && upstream.status === 200) {
                totalLen = buf.length;
                if (parsedRange.start >= totalLen) {
                  res.setHeader('Content-Range', `bytes */${totalLen}`);
                  return res.status(416).end();
                }
                const endByte = Math.min(totalLen - 1, parsedRange.end);
                buf = buf.subarray(parsedRange.start, endByte + 1);
              }

              if (audioInfo.unverifiedDirect && startOffset === 0) {
                const sniff = sniffAudioSignature(buf.subarray(0, 32));
                if (!sniff.valid || totalLen < 40_000) {
                  if (exact) break;
                  invalidateSoundCloudTrackCache(audioInfo.id);
                  if (attempt === 0) {
                    const { audioInfo: crossFallback } = await resolveBestAudioStreamSource({
                      q,
                      rawTitle,
                      rawArtist,
                      expectedDurationSec,
                      explicitId: '',
                      preferCompact, allowOpus,
                    });
                    audioInfo = crossFallback || (await refreshOrFallbackAudio(videoId));
                    if (audioInfo?.id) videoId = audioInfo.id;
                    continue;
                  }
                  break;
                }
                audioInfo.mime = sniff.mime || audioInfo.mime;
                audioInfo.ext = sniff.ext || audioInfo.ext;
                audioInfo.clen = totalLen;
                audioInfo.unverifiedDirect = false;
              }

              return sendBufferedAudioResponse({
                upstream,
                req,
                res,
                buf,
                totalLen,
                startOffset,
                audioInfo,
                videoId,
                action,
                rawFilename,
                isRange: Boolean(clientRangeHeader),
              });
            }
          }
          // Upstream 403/410 -> force refresh cached URL or fall back across providers
          if (attempt === 0) {
            audioInfo = await refreshOrFallbackAudio(videoId);
            if (audioInfo?.id) videoId = audioInfo.id;
            continue;
          }
        } catch (streamErr) {
          console.warn('[api/audio] Upstream audio proxy failed:', streamErr?.message || streamErr);
          if (attempt === 0) {
            audioInfo = await refreshOrFallbackAudio(videoId);
            if (audioInfo?.id) videoId = audioInfo.id;
            continue;
          }
        }
        break;
      }

      // Only return 30s preview if caller explicitly allowed preview mode; NEVER disguise 30s preview as full download!
      if (allowPreview && !exact) {
        try {
          const queryParts = q.split(/\s*[-–—]\s*/);
          const title = rawTitle || (queryParts.length > 1 ? queryParts[1] : q);
          const artist = rawArtist || (queryParts.length > 1 ? queryParts[0] : '');
          const deezerBuf = await getDeezerPreview(title, artist);
          if (deezerBuf && deezerBuf.length > 50000) {
            res.status(200);
            res.setHeader('Content-Type', 'audio/mpeg');
            res.setHeader('Content-Length', String(deezerBuf.length));
            res.setHeader('X-Audio-Source', 'preview');
            return res.send(deezerBuf);
          }
        } catch {}
      }

      return res.status(404).json({
        error: 'No se pudo extraer el audio completo de la canción',
        videoId: videoId || null,
      });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  // 1b. CHUNK ACTION: first ~3 MB of the audio, same-origin + CORS, for in-browser analysis
  if (action === 'chunk') {
    // Lightweight BPM/key probes only. Never truncate playback or downloads.
    const cap = req.query?.sample === '1' ? 1_048_576 : 3_145_728;
    const id = (req.query?.id || '').trim();
    const q = (req.query?.q || '').trim();
    const title = (req.query?.title || '').trim();
    const artist = (req.query?.artist || '').trim();
    if (!id && !q && !title) return res.status(400).json({ error: 'Missing id or q' });
    res.setHeader('Access-Control-Expose-Headers', 'X-Audio-Source');
    try {
      let videoId = /^[\w-]{11}$/.test(id) ? id : null;
      if (!videoId && q && !title) {
        try {
          videoId = (await resolveViaYouTubeMusic(q))?.videoId || null;
        } catch {
          try { videoId = (await resolveViaYouTubeSearch(q))?.videoId || null; } catch {}
        }
      }
      if (videoId || q || title) {
        const resolved = await Promise.race([
          resolveBestAudioStreamSource({
            q: q || `${title} ${artist}`.trim(),
            rawTitle: title,
            rawArtist: artist,
            explicitId: videoId || '',
            preferCompact: false,
          }).catch(() => null),
          new Promise((r) => setTimeout(() => r(null), 6500)),
        ]);
        const audioInfo = resolved?.audioInfo;
        if (audioInfo?.streamBuffer && Buffer.isBuffer(audioInfo.streamBuffer)) {
          const sliceBuf = audioInfo.streamBuffer.subarray(0, cap);
          res.setHeader('Content-Type', audioInfo.mime || 'audio/mp4');
          res.setHeader('X-Audio-Source', audioInfo.source || 'full');
          res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=604800');
          return res.status(200).send(sliceBuf);
        }
        if (audioInfo?.url) {
          const upstream = await fetchWithTimeout(audioInfo.url, { headers: { Range: 'bytes=0-' + (cap-1) } }, 15000).catch(() => null);
          if (upstream && (upstream.ok || upstream.status === 206)) {
            const buf = Buffer.from(await upstream.arrayBuffer());
            if (buf.length > 60000) {
              res.setHeader('Content-Type', audioInfo.mime || upstream.headers.get('content-type') || 'audio/mp4');
              res.setHeader('X-Audio-Source', audioInfo.source || 'full');
              res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=604800');
              return res.status(200).send(buf.subarray(0,cap));
            }
          }
        }
      }
      const preview = await getDeezerPreview(title || q, artist);
      if (preview) {
        res.setHeader('Content-Type', 'audio/mpeg');
        res.setHeader('X-Audio-Source', 'preview');
        res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=604800');
        return res.status(200).send(preview.subarray(0,cap));
      }
      return res.status(404).json({ error: 'Audio stream not found' });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  // 1c-bis. INSTRUMENTAL ACTION: verifies whether an authentic no-vocals / instrumental backing track exists
  if (action === 'instrumental') {
    const title = (req.query?.title || '').trim();
    const artist = (req.query?.artist || '').trim();
    const rawDur = req.query?.duration;
    let dur = rawDur ? (Number(rawDur) > 1000 ? Math.round(Number(rawDur) / 1000) : Math.round(Number(rawDur))) : 0;
    if (dur <= 35) dur = 0;
    if (!title) return res.status(400).json({ found: false, candidate: null, error: 'Missing title' });
    try {
      const candidate = await findBestInstrumentalSource({ title, artist, expectedDurationSec: dur });
      res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400');
      return res.status(200).json({ found: Boolean(candidate), candidate: candidate || null });
    } catch (err) {
      return res.status(200).json({ found: false, candidate: null, error: err?.message });
    }
  }

  // 1c. CANDIDATES ACTION: every upload of a song, best first (used to switch the audio source
  // automatically when the playing video is not the song, and by hand from the "..." menu)
  if (action === 'candidates') {
    const title = (req.query?.title || '').trim();
    const artist = (req.query?.artist || '').trim();
    const q = cleanQuery((req.query?.q || `${title} ${artist}`).trim());
    const rawDur = req.query?.duration;
    let dur = rawDur ? (Number(rawDur) > 1000 ? Math.round(Number(rawDur) / 1000) : Math.round(Number(rawDur))) : 0;
    if (dur <= 35) dur = 0; // Ignore iTunes / Apple 30s preview metadata
    if (!q) return res.status(400).json({ error: 'Missing query' });
    try {
      const list = await collectCandidates(q, title, artist, new Set(), dur, req.query?.quick === '1');
      if (!list.some(c=>c.match) && title && artist) {
        const stem=alternateTitle(title,artist);
        if(stem){
          const extra=await collectCandidates(artist+' '+stem+' audio',stem,artist,new Set(),dur).catch(()=>[]);
          const seen=new Set(extra.filter(c=>c.match).map(c=>c.videoId));
          const combined=[...extra.filter(c=>c.match),...list.filter(c=>!seen.has(c.videoId))];
          list.splice(0,list.length,...combined);
        }
      }
      res.setHeader('Cache-Control',list.some(c=>c.match)?'public, max-age=3600, s-maxage=86400':'no-store');
      return res.status(200).json({ candidates: list.slice(0, 12) });
    } catch (err) {
      return res.status(500).json({ error: err.message, candidates: [] });
    }
  }

  // 1d. RECOMMENDATIONS ACTION: YouTube Music Radio (RDAMVM) real recommendations for Smart Shuffle
  if (action === 'recommendations') {
    return handleRecommendations(req, res);
  }

  // 2. RESOLVE ACTION (Default)
  res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800');

  const rawQ = (req.query?.q || req.query?.query || '').trim();
  const rawTitle = (req.query?.title || '').trim();
  const rawArtist = (req.query?.artist || '').trim();

  const rawDuration = req.query?.duration || req.query?.duration_ms || req.query?.durationSec;
  let expectedDurationSec = rawDuration ? (Number(rawDuration) > 1000 ? Math.round(Number(rawDuration) / 1000) : Math.round(Number(rawDuration))) : 0;
  if (expectedDurationSec <= 35) expectedDurationSec = 0; // Ignore iTunes / Apple 30s preview metadata

  if (!rawQ && !rawTitle) {
    return res.status(400).json({ error: 'Missing query' });
  }

  const excludeParam = (req.query?.exclude || '').trim();
  const excludeSet = new Set(excludeParam ? excludeParam.split(',').map((s) => s.trim()) : []);
  const isStrict = req.query?.strict === '1' || req.query?.strict === 'true';

  const q = cleanQuery(rawQ || `${rawTitle} ${rawArtist}`.trim());
  const cacheKey = `${q.toLowerCase()}__${expectedDurationSec}${isStrict ? '__strict' : ''}`;

  const verifiedId =
    getVerifiedVideoId(q) ||
    getVerifiedVideoId(rawQ) ||
    getVerifiedVideoId(`${rawTitle} ${rawArtist}`);

  if (verifiedId && !excludeSet.has(verifiedId)) {
    return res.status(200).json({ success: true, videoId: verifiedId, verified: true });
  }

  // Check community-saved source first (highest priority across all users)
  const reqTrackId = (req.query?.trackId || req.query?.id || '').trim();
  const commHit = getCommunitySource(reqTrackId, q);
  if (commHit?.videoId && !excludeSet.has(commHit.videoId)) {
    const commResult = {
      videoId: commHit.videoId,
      title: commHit.title || rawTitle || q,
      artist: commHit.artist || rawArtist,
      source: 'community',
      found: true,
      fromCommunity: true,
    };
    if (excludeSet.size === 0) RESOLVE_CACHE.set(cacheKey, commResult);
    return res.status(200).json({ success: true, found: true, ...commResult });
  }

  if (excludeSet.size === 0 && RESOLVE_CACHE.has(cacheKey)) {
    const cached = RESOLVE_CACHE.get(cacheKey);
    if (cached && cached.found === false) {
      if (Date.now() - (cached.cachedAt || 0) < 600_000) {
        return res.status(200).json({ success: false, found: false, videoId: null, cached: true });
      }
      RESOLVE_CACHE.delete(cacheKey);
    } else if (cached) {
      return res.status(200).json({ success: true, ...cached, cached: true });
    }
  }

  if (isStrict) {
    try {
      const strictHit = await findStrictNativeYouTubeMatch(q, rawTitle, rawArtist, excludeSet, expectedDurationSec);
      if (strictHit?.videoId) {
        if (excludeSet.size === 0) RESOLVE_CACHE.set(cacheKey, strictHit);
        return res.status(200).json({ success: true, found: true, ...strictHit });
      }
    } catch {}
    if (excludeSet.size === 0) {
      RESOLVE_CACHE.set(cacheKey, { found: false, videoId: null, cachedAt: Date.now() });
    }
    return res.status(200).json({ success: false, found: false, videoId: null });
  }

  try {
    let result = null;
    try {
      result = await resolveViaYouTubeMusic(q, rawTitle, rawArtist, excludeSet, expectedDurationSec);
    } catch {
      result = await resolveViaYouTubeSearch(q, rawTitle, rawArtist, excludeSet, expectedDurationSec);
    }

    if (result && result.videoId && !excludeSet.has(result.videoId)) {
      if (excludeSet.size === 0) {
        RESOLVE_CACHE.set(cacheKey, result);
      }
      return res.status(200).json({ success: true, ...result });
    }
  } catch (err) {
    try {
      const simplified = q.split(' ').slice(0, 4).join(' ');
      if (simplified !== q) {
        const retryResult = await resolveViaYouTubeMusic(simplified, rawTitle, rawArtist, excludeSet, expectedDurationSec);
        if (retryResult?.videoId && !excludeSet.has(retryResult.videoId)) {
          if (excludeSet.size === 0) {
            RESOLVE_CACHE.set(cacheKey, retryResult);
          }
          return res.status(200).json({ success: true, ...retryResult });
        }
      }
    } catch {}
  }

  return res.status(404).json({ error: 'No se pudo resolver el audio para esta pista' });
}
