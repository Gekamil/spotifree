import { Shazam } from 'shazam-api';
import { toHDImage } from './extract-session.js';

function getGroqApiKey() {
  return (
    process.env.groqapi ||
    process.env.GROQAPI ||
    process.env.GROQ_API_KEY ||
    process.env.groq_api_key ||
    process.env.GROQ_KEY ||
    process.env.groqkey ||
    ''
  );
}

function buildWavBufferFromInt16(samples, sampleRate = 16000) {
  const pcmBuffer = Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcmBuffer.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcmBuffer.length, 40);
  return Buffer.concat([header, pcmBuffer]);
}

function computeInt16Rms(samples) {
  if (!samples || samples.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i] / 32768;
    sumSq += v * v;
  }
  return Math.sqrt(sumSq / samples.length);
}

export async function parseJsonBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') {
    try {
      return JSON.parse(req.body);
    } catch {
      return {};
    }
  }
  return await new Promise((resolve) => {
    let data = '';
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 8 * 1024 * 1024) {
        finish({});
      }
    });
    req.on('end', () => {
      try {
        finish(data ? JSON.parse(data) : {});
      } catch {
        finish({});
      }
    });
    req.on('error', () => finish({}));
  });
}

export async function searchGeniusLyrics(query, limit = 4) {
  const q = (query || '').trim();
  if (!q) return [];
  try {
    const res = await fetch(
      `https://genius.com/api/search/multi?per_page=5&q=${encodeURIComponent(q)}`,
      {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(5500),
      }
    );
    if (!res.ok) return [];
    const data = await res.json();
    const sections = data?.response?.sections || [];

    const out = [];
    const seen = new Set();

    const orderedSections = [
      ...sections.filter((s) => s.type === 'lyric'),
      ...sections.filter((s) => s.type === 'top_hit'),
      ...sections.filter((s) => s.type === 'song'),
    ];

    for (const sec of orderedSections) {
      for (const hit of sec.hits || []) {
        const item = hit?.result;
        if (!item || (hit.type !== 'song' && sec.type !== 'lyric' && item._type !== 'song')) {
          if (item && !item.primary_artist?.name) continue;
        }
        const title = (item?.title || '').trim();
        const artist = (item?.primary_artist?.name || item?.artist_names || '').trim();
        if (!title || !artist) continue;
        const key = `${title.toLowerCase()}__${artist.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);

        const highlightSnippet =
          (hit?.highlights || [])
            .map((h) => h?.value)
            .find((v) => typeof v === 'string' && v.trim().length > 0) || q;

        out.push({
          title,
          artist,
          cover: item?.song_art_image_url || item?.header_image_url || '',
          snippet: highlightSnippet.replace(/\s+/g, ' ').trim(),
          source: 'genius',
        });
        if (out.length >= limit) return out;
      }
    }
    return out;
  } catch {
    return [];
  }
}

export async function searchLrclibLyrics(query, limit = 4) {
  const q = (query || '').trim();
  if (!q) return [];
  try {
    const res = await fetch(`https://lrclib.net/api/search?q=${encodeURIComponent(q)}`, {
      headers: {
        'User-Agent': 'Spotifree/2.12 (https://spotifree.local)',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(4500),
    });
    if (!res.ok) return [];
    const items = await res.json();
    if (!Array.isArray(items)) return [];

    const out = [];
    const seen = new Set();
    for (const item of items) {
      const title = (item?.trackName || item?.name || '').trim();
      const artist = (item?.artistName || '').trim();
      if (!title || !artist) continue;
      const key = `${title.toLowerCase()}__${artist.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);

      out.push({
        title,
        artist,
        album: item?.albumName || title,
        durationMs: item?.duration ? Math.round(item.duration * 1000) : 210000,
        cover: '',
        snippet: q,
        source: 'lrclib',
      });
      if (out.length >= limit) break;
    }
    return out;
  } catch {
    return [];
  }
}

export async function resolveCatalogTrack(title, artist, meta = {}) {
  const cleanTitle = (title || '').trim();
  const cleanArtist = (artist || '').trim();
  if (!cleanTitle) return null;

  const queries = [];
  if (cleanArtist) {
    queries.push(`track:"${cleanTitle}" artist:"${cleanArtist}"`);
    queries.push(`${cleanTitle} ${cleanArtist}`);
  } else {
    queries.push(cleanTitle);
  }

  for (const dq of queries) {
    try {
      const res = await fetch(
        `https://api.deezer.com/search?q=${encodeURIComponent(dq)}&limit=5`,
        { signal: AbortSignal.timeout(4500) }
      );
      if (!res.ok) continue;
      const json = await res.json();
      const first = (json?.data || [])[0];
      if (first) {
        const rawCover =
          first.album?.cover_xl ||
          first.album?.cover_big ||
          first.album?.cover_medium ||
          meta.cover ||
          '';
        const cover = rawCover ? (toHDImage ? toHDImage(rawCover) : rawCover) : '';
        return {
          id: `dz-${first.id}`,
          name: first.title || first.title_short || cleanTitle,
          duration_ms: (first.duration || 210) * 1000,
          preview_url: null,
          artists: [{ id: `art-${first.artist?.id || 'unknown'}`, name: first.artist?.name || cleanArtist || 'Artista' }],
          album: {
            id: `alb-${first.album?.id || 'unknown'}`,
            name: first.album?.title || meta.album || cleanTitle,
            images: cover ? [{ url: cover }] : [],
          },
          ...meta,
        };
      }
    } catch {
      // Try next query variant
    }
  }

  return {
    id: `rec-${encodeURIComponent(`${cleanTitle}-${cleanArtist}`.toLowerCase().replace(/[^a-z0-9]+/g, '-')).slice(0, 48)}`,
    name: cleanTitle,
    duration_ms: meta.durationMs || 210000,
    preview_url: null,
    artists: [{ id: `art-${cleanArtist.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'unknown'}`, name: cleanArtist || 'Artista' }],
    album: {
      id: 'alb-recognized',
      name: meta.album || cleanTitle,
      images: meta.cover ? [{ url: toHDImage ? toHDImage(meta.cover) : meta.cover }] : [],
    },
    ...meta,
  };
}

export async function recognizeAudioWithShazam(samples) {
  if (!samples || samples.length < 16000) return null;
  try {
    // Shazam performs best on up to ~10 seconds of clear audio (160,000 samples at 16 kHz)
    const maxSamples = 16000 * 10;
    const clipped =
      samples.length > maxSamples
        ? samples.subarray(Math.floor((samples.length - maxSamples) / 2), Math.floor((samples.length + maxSamples) / 2))
        : samples;

    if (computeInt16Rms(clipped) < 0.004) return null;

    const shazam = new Shazam();
    const raw = await Promise.race([
      shazam.fullRecognizeSong(Array.from(clipped)),
      new Promise((_, reject) => setTimeout(() => reject(new Error('shazam timeout')), 8500)),
    ]);

    const track = raw?.track || raw;
    if (!track || !track.title) return null;

    const cover =
      track.images?.coverarthq ||
      track.images?.coverart ||
      track.images?.background ||
      '';
    const albumSection = (track.sections || []).find((s) => s.type === 'SONG');
    const albumMeta = (albumSection?.metadata || []).find((m) =>
      String(m.title || '').toLowerCase().includes('album')
    );

    return {
      title: String(track.title).trim(),
      artist: String(track.artist || track.subtitle || '').trim(),
      cover,
      album: albumMeta?.text || track.album || String(track.title).trim(),
      shazamUrl: track.url || '',
    };
  } catch {
    return null;
  }
}

export async function transcribeAudioWithGroqWhisper(samples) {
  const apiKey = getGroqApiKey();
  if (!apiKey || !samples || samples.length < 16000) return '';
  if (computeInt16Rms(samples) < 0.01) return '';

  try {
    const wavBuffer = buildWavBufferFromInt16(samples, 16000);
    const form = new FormData();
    form.append('file', new Blob([wavBuffer], { type: 'audio/wav' }), 'clip.wav');
    form.append('model', 'whisper-large-v3-turbo');
    form.append('response_format', 'json');

    const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
      body: form,
      signal: AbortSignal.timeout(7500),
    });

    if (!res.ok) return '';
    const json = await res.json();
    const text = (json?.text || '').trim();
    // Filter out classic Whisper hallucination artifacts on music-only clips
    if (!text || /^(you|thank you|thanks for watching|\.+|\[.*\]|\(.*\))$/i.test(text)) {
      return '';
    }
    return text;
  } catch {
    return '';
  }
}

export async function handleRecognizeRequest(req, res, { findTrackByLyrics }) {
  try {
    const body = await parseJsonBody(req);
    const clientTranscript = typeof body.transcript === 'string' ? body.transcript.trim() : '';
    const humCandidates = Array.isArray(body.humCandidates) ? body.humCandidates.slice(0, 5) : [];

    let pcmSamples = new Int16Array(0);
    if (typeof body.pcm16kBase64 === 'string' && body.pcm16kBase64.length > 0) {
      const buf = Buffer.from(body.pcm16kBase64, 'base64');
      const alignedLength = Math.floor(buf.byteLength / 2);
      pcmSamples = new Int16Array(buf.buffer, buf.byteOffset, alignedLength);
    }

    const needWhisper =
      clientTranscript.split(/\s+/).filter(Boolean).length < 2 && pcmSamples.length >= 16000 * 1.2;

    const [shazamMatch, whisperTranscript] = await Promise.all([
      pcmSamples.length >= 16000 * 1.5 ? recognizeAudioWithShazam(pcmSamples) : Promise.resolve(null),
      needWhisper ? transcribeAudioWithGroqWhisper(pcmSamples) : Promise.resolve(''),
    ]);

    const effectiveTranscript = (clientTranscript || whisperTranscript || '').trim();
    const lyricWords = effectiveTranscript.split(/\s+/).filter((w) => w.length >= 2);

    const [geniusHits, lrclibHits, fallbackLyricTrack] =
      lyricWords.length >= 2
        ? await Promise.all([
            searchGeniusLyrics(effectiveTranscript, 4),
            searchLrclibLyrics(effectiveTranscript, 3),
            findTrackByLyrics ? findTrackByLyrics(effectiveTranscript).catch(() => null) : Promise.resolve(null),
          ])
        : [[], [], null];

    const resolvedTracks = [];
    const seenKeys = new Set();

    const pushUnique = (track) => {
      if (!track || !track.name) return;
      const key = `${track.name.toLowerCase()}__${(track.artists?.[0]?.name || '').toLowerCase()}`.replace(
        /[^a-z0-9_]/g,
        ''
      );
      if (seenKeys.has(key)) return;
      seenKeys.add(key);
      resolvedTracks.push(track);
    };

    if (shazamMatch) {
      const shazamTrack = await resolveCatalogTrack(shazamMatch.title, shazamMatch.artist, {
        cover: shazamMatch.cover,
        album: shazamMatch.album,
        isLyricsMatch: true,
        recognitionMethod: 'shazam',
        lyricsBadge: 'Reconocida por audio',
      });
      pushUnique(shazamTrack);
    }

    const lyricCandidatePromises = [
      ...geniusHits.map((h) =>
        resolveCatalogTrack(h.title, h.artist, {
          cover: h.cover,
          isLyricsMatch: true,
          lyricsSnippet: h.snippet || effectiveTranscript,
          recognitionMethod: 'lyrics',
          lyricsBadge: 'Coincidencia en la letra',
        })
      ),
      ...lrclibHits.map((h) =>
        resolveCatalogTrack(h.title, h.artist, {
          album: h.album,
          durationMs: h.durationMs,
          isLyricsMatch: true,
          lyricsSnippet: h.snippet || effectiveTranscript,
          recognitionMethod: 'lyrics',
          lyricsBadge: 'Coincidencia en la letra',
        })
      ),
    ];

    const resolvedLyricTracks = await Promise.all(lyricCandidatePromises);
    for (const tr of resolvedLyricTracks) {
      pushUnique(tr);
    }
    if (fallbackLyricTrack) {
      pushUnique({
        ...fallbackLyricTrack,
        isLyricsMatch: true,
        lyricsSnippet: fallbackLyricTrack.lyricsSnippet || effectiveTranscript,
        recognitionMethod: 'lyrics',
        lyricsBadge: 'Coincidencia en la letra',
      });
    }

    if (humCandidates.length > 0 && resolvedTracks.length < 4) {
      const humResolved = await Promise.all(
        humCandidates.slice(0, 3).map((hc) =>
          resolveCatalogTrack(hc.title, hc.artist, {
            isLyricsMatch: true,
            recognitionMethod: 'humming',
            lyricsBadge: 'Coincidencia por tarareo',
          })
        )
      );
      for (const tr of humResolved) {
        pushUnique(tr);
      }
    }

    const topMethod = shazamMatch
      ? 'shazam'
      : geniusHits.length > 0 || lrclibHits.length > 0 || fallbackLyricTrack
      ? 'lyrics'
      : humCandidates.length > 0 && resolvedTracks.length > 0
      ? 'humming'
      : 'none';

    const topTrack = resolvedTracks[0] || null;
    const suggestedQuery = topTrack
      ? `${topTrack.name} ${topTrack.artists?.[0]?.name || ''}`.trim()
      : effectiveTranscript || humCandidates[0]?.searchQuery || '';

    return res.status(200).json({
      ok: resolvedTracks.length > 0,
      method: topMethod,
      query: suggestedQuery,
      transcript: effectiveTranscript,
      shazamMatch,
      lyricHitsCount: geniusHits.length + lrclibHits.length + (fallbackLyricTrack ? 1 : 0),
      tracks: resolvedTracks.slice(0, 8),
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: err?.message || 'Recognize error',
      tracks: [],
    });
  }
}
