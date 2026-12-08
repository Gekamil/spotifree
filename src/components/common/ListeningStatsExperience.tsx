import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useStatsStore } from '../../store/useStatsStore';
import { useSpotifyDataStore } from '../../store/useSpotifyDataStore';
import { usePlayerStore } from '../../store/usePlayerStore';
import { useShallow } from 'zustand/react/shallow';
import { fetchTrackCanvas } from '../../services/spotifyApi';
import { extractDominantColorFromImage, resolveVibrantColor } from '../../utils/spotifyColor';
import { handleImageError } from '../../utils/imageFallback';
import { EMPTY_PLAYLIST_COVER } from '../../utils/playlistCover';
import { PlayNativeIcon } from '../icons/SpotifyNativeIcons';
import type { Track } from '../../types/spotify';

interface ListeningStatsExperienceProps {
  onSelectArtist?: (artistName: string) => void;
  en?: boolean;
  /** Optional layout hint for desktop profile vs standalone mobile view */
  variant?: 'desktop' | 'mobile';
}

type StatsPeriod = '7d' | '30d' | 'all';

const DAY_MS = 86400000;
const WEEKDAY_SHORT = ['D', 'L', 'M', 'X', 'J', 'V', 'S'];

const dayKey = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function fmtMinutes(min: number): string {
  const m = Math.max(0, Math.round(min));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
}

const DAY_PARTS = [
  { label: 'Madrugada', en: 'Late night', from: 0, to: 6 },
  { label: 'Mañana', en: 'Morning', from: 6, to: 12 },
  { label: 'Tarde', en: 'Afternoon', from: 12, to: 20 },
  { label: 'Noche', en: 'Evening', from: 20, to: 24 },
];

function useCountUp(target: number, duration = 460): number {
  const [val, setVal] = useState(target);
  const prevRef = useRef(target);

  useEffect(() => {
    const startVal = prevRef.current;
    if (startVal === target) {
      setVal(target);
      return;
    }
    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      setVal(Math.round(startVal + (target - startVal) * eased));
      if (p < 1) {
        raf = requestAnimationFrame(tick);
      } else {
        prevRef.current = target;
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, duration]);

  return val;
}

const TRANSPARENT_VIDEO_POSTER =
  'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

interface SeamlessCanvasVideoProps {
  videoUrl?: string | null;
  fallbackImage?: string;
  fallbackAlt?: string;
  active?: boolean;
  baseImgClassName?: string;
  videoClassName?: string;
  readyOpacityClass?: string;
}

/**
 * Renders the cover photo immediately and fades smoothly into the Canvas video once decoded,
 * preventing Android WebView's grey default video loading icon from ever flashing.
 */
const SeamlessCanvasVideo: React.FC<SeamlessCanvasVideoProps> = ({
  videoUrl,
  fallbackImage,
  fallbackAlt = '',
  active = true,
  baseImgClassName = 'w-full h-full object-cover',
  videoClassName = 'absolute inset-0 w-full h-full object-cover',
  readyOpacityClass = 'opacity-100',
}) => {
  const [videoReady, setVideoReady] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    setVideoReady(false);
    const vid = videoRef.current;
    if (vid && videoUrl && vid.readyState >= 3 && !vid.paused) {
      setVideoReady(true);
    }
  }, [videoUrl]);

  return (
    <>
      {fallbackImage ? (
        <img
          src={fallbackImage}
          alt={fallbackAlt}
          onError={handleImageError}
          className={baseImgClassName}
        />
      ) : null}
      {videoUrl ? (
        <video
          ref={videoRef}
          key={videoUrl}
          src={videoUrl}
          poster={TRANSPARENT_VIDEO_POSTER}
          autoPlay
          muted
          loop
          playsInline
          preload="auto"
          onPlaying={() => setVideoReady(true)}
          onCanPlay={() => setVideoReady(true)}
          onLoadedData={() => setVideoReady(true)}
          onError={() => setVideoReady(false)}
          className={`${videoClassName} transition-opacity duration-700 ease-out pointer-events-none ${
            active && videoReady ? readyOpacityClass : 'opacity-0'
          }`}
        />
      ) : null}
    </>
  );
};

function isCanvasDisabled(): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem('spotifree_hide_canvas') === 'true';
  } catch {
    return false;
  }
}

function dedupeTracks<T extends { id?: string; name?: string; artist?: string; image?: string; plays?: number; lastPlayedAt?: number }>(list: T[]): T[] {
  const seen = new Map<string, T>();
  for (const item of list) {
    const key = `${(item.name || '').trim().toLowerCase()}__${(item.artist || '').trim().toLowerCase()}`;
    const existing = seen.get(key);
    if (!existing) {
      seen.set(key, { ...item });
    } else {
      existing.plays = (existing.plays || 0) + (item.plays || 0);
      if (!existing.image && item.image) existing.image = item.image;
      if (item.lastPlayedAt && (!existing.lastPlayedAt || item.lastPlayedAt > existing.lastPlayedAt)) {
        existing.lastPlayedAt = item.lastPlayedAt;
      }
    }
  }
  return Array.from(seen.values()).sort((a, b) => (b.plays || 0) - (a.plays || 0));
}

export const ListeningStatsExperience: React.FC<ListeningStatsExperienceProps> = ({
  onSelectArtist,
  en = false,
  variant = 'desktop',
}) => {
  const {
    totalSeconds,
    totalTracksPlayed,
    audioPersonality,
    daily,
    hourly,
    artistsMap,
    tracksMap,
    getTopArtists,
    getTopTracks,
  } = useStatsStore(
    useShallow((s) => ({
      totalSeconds: s.totalSeconds,
      totalTracksPlayed: s.totalTracksPlayed,
      audioPersonality: s.audioPersonality,
      daily: s.daily,
      hourly: s.hourly,
      artistsMap: s.artists,
      tracksMap: s.tracks,
      getTopArtists: s.getTopArtists,
      getTopTracks: s.getTopTracks,
    }))
  );

  const { storeTopArtists, storeTopTracks } = useSpotifyDataStore(
    useShallow((s) => ({
      storeTopArtists: s.topArtists,
      storeTopTracks: s.topTracks,
    }))
  );

  const { playTrack } = usePlayerStore(useShallow((s) => ({ playTrack: s.playTrack })));

  const [period, setPeriod] = useState<StatsPeriod>('7d');
  const [selectedDayIdx, setSelectedDayIdx] = useState(6);
  const [activeDaypartIdx, setActiveDaypartIdx] = useState<number | null>(null);
  const [scrubHour, setScrubHour] = useState<number | null>(null);
  const [inspectedArtistIdx, setInspectedArtistIdx] = useState(0);
  const [hoveredTrackKey, setHoveredTrackKey] = useState<string | null>(null);
  const [canvasByKey, setCanvasByKey] = useState<Record<string, string | null>>({});
  const [heroAccent, setHeroAccent] = useState('#2b2b2b');
  const [secondAccent, setSecondAccent] = useState('#1db954');

  const tiltRef = useRef<HTMLDivElement>(null);
  const pendingCanvasRef = useRef<Set<string>>(new Set());

  const minuteTick = Math.floor(totalSeconds / 60);

  const baseTopArtists = useMemo(() => {
    const statsList = getTopArtists(10);
    if (statsList.length > 0) return statsList;
    return (storeTopArtists || []).slice(0, 10).map((a: any) => ({
      id: a.id || a.name,
      name: a.name,
      image: a.images?.[0]?.url || '',
      plays: 0,
      minutes: 0,
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [getTopArtists, storeTopArtists, totalTracksPlayed, minuteTick]);

  const baseTopTracks = useMemo(() => {
    const statsList = getTopTracks(30);
    const raw = statsList.length > 0
      ? statsList
      : (storeTopTracks || []).slice(0, 20).map((t: any) => ({
          id: t.id,
          name: t.name,
          artist: t.artists?.[0]?.name || 'Artista',
          image: t.album?.images?.[0]?.url || '',
          plays: 0,
          lastPlayedAt: undefined as number | undefined,
        }));
    return dedupeTracks(raw);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [getTopTracks, storeTopTracks, totalTracksPlayed]);

  // Period-reactive tracks & artists: prioritize recently played songs for 7d/30d when timestamps exist
  const topTracks = useMemo(() => {
    if (period === 'all') return baseTopTracks.slice(0, 8);
    const cutoff = Date.now() - (period === '7d' ? 7 : 30) * DAY_MS;
    const recent = baseTopTracks.filter((t) => typeof t.lastPlayedAt === 'number' && t.lastPlayedAt >= cutoff);
    if (recent.length >= 3) {
      const rest = baseTopTracks.filter((t) => !recent.some((r) => r.id === t.id));
      return [...recent, ...rest].slice(0, 8);
    }
    return baseTopTracks.slice(0, 8);
  }, [baseTopTracks, period]);

  const topArtists = useMemo(() => {
    if (period === 'all' || topTracks.length === 0) return baseTopArtists.slice(0, 6);
    const recentLeadNames = new Set(topTracks.slice(0, 4).map((t) => (t.artist || '').toLowerCase()));
    const prioritized = [...baseTopArtists].sort((a, b) => {
      const aHit = recentLeadNames.has((a.name || '').toLowerCase()) ? 1 : 0;
      const bHit = recentLeadNames.has((b.name || '').toLowerCase()) ? 1 : 0;
      if (period === '7d' && aHit !== bHit) return bHit - aHit;
      return (b.minutes || b.plays || 0) - (a.minutes || a.plays || 0);
    });
    return prioritized.slice(0, 6);
  }, [baseTopArtists, topTracks, period]);

  useEffect(() => {
    if (inspectedArtistIdx >= topArtists.length && topArtists.length > 0) {
      setInspectedArtistIdx(0);
    }
  }, [topArtists.length, inspectedArtistIdx]);

  const ensureCanvasForTrack = useCallback(
    (trk?: { id?: string; name?: string; artist?: string } | null) => {
      if (!trk || isCanvasDisabled()) return;
      const key = trk.id || `${trk.name}_${trk.artist}`;
      if (!key || key in canvasByKey || pendingCanvasRef.current.has(key)) return;
      pendingCanvasRef.current.add(key);
      fetchTrackCanvas(trk.id || '', trk.name, trk.artist)
        .then((url) => {
          setCanvasByKey((prev) => ({ ...prev, [key]: url || null }));
        })
        .catch(() => {
          setCanvasByKey((prev) => ({ ...prev, [key]: null }));
        })
        .finally(() => {
          pendingCanvasRef.current.delete(key);
        });
    },
    [canvasByKey]
  );

  // Prefetch Canvas for top 5 songs
  useEffect(() => {
    if (!topTracks.length || isCanvasDisabled()) return;
    topTracks.slice(0, 5).forEach((trk) => ensureCanvasForTrack(trk));
  }, [topTracks, ensureCanvasForTrack]);

  // Weekly 7d, 30d and consecutive streak from real daily map
  const calendarStats = useMemo(() => {
    const today = new Date();
    const days7 = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(today.getTime() - (6 - i) * DAY_MS);
      return {
        key: dayKey(d),
        label: WEEKDAY_SHORT[d.getDay()],
        date: d,
        min: (daily?.[dayKey(d)] || 0) / 60,
      };
    });
    const prev7Min = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(today.getTime() - (13 - i) * DAY_MS);
      return (daily?.[dayKey(d)] || 0) / 60;
    }).reduce((a, b) => a + b, 0);

    const days30 = Array.from({ length: 30 }, (_, i) => {
      const d = new Date(today.getTime() - (29 - i) * DAY_MS);
      return (daily?.[dayKey(d)] || 0) / 60;
    });
    const days30Min = days30.reduce((a, b) => a + b, 0);
    const activeDays30 = days30.filter((m) => m > 0).length;

    let streak = 0;
    for (let offset = 0; offset < 60; offset++) {
      const k = dayKey(new Date(today.getTime() - offset * DAY_MS));
      if ((daily?.[k] || 0) > 0) {
        streak++;
      } else if (offset === 0) {
        continue;
      } else {
        break;
      }
    }

    const week7Min = days7.reduce((a, d) => a + d.min, 0);
    const maxDay7 = Math.max(1, ...days7.map((d) => d.min));
    const weekDiff = prev7Min > 0 ? Math.round(((week7Min - prev7Min) / prev7Min) * 100) : null;
    const peakDay = days7.reduce((best, d) => (d.min > best.min ? d : best), days7[6]);

    return { days7, week7Min, prev7Min, days30Min, activeDays30, maxDay7, weekDiff, streak, peakDay };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [minuteTick, daily]);

  // 24h hourly curve & dayparts
  const hourlyAnalytics = useMemo(() => {
    const rawHours = Array.isArray(hourly) && hourly.length === 24 ? hourly : new Array(24).fill(0);
    const minsByHour = rawHours.map((s) => Math.round((s || 0) / 60));
    const maxHour = Math.max(1, ...minsByHour);
    const peakHourIdx = minsByHour.indexOf(Math.max(...minsByHour));

    const parts = DAY_PARTS.map((p, idx) => {
      const min = rawHours.slice(p.from, p.to).reduce((a, b) => a + (b || 0), 0) / 60;
      const trackForPart = topTracks[idx % Math.max(1, topTracks.length)];
      return { ...p, idx, min, song: trackForPart };
    });
    const totalPartMin = parts.reduce((a, p) => a + p.min, 0);
    const topPart = totalPartMin > 0 ? parts.reduce((a, b) => (b.min > a.min ? b : a)) : parts[2];

    return { minsByHour, maxHour, peakHourIdx, parts, totalPartMin, topPart };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [minuteTick, hourly, topTracks]);

  const effectiveDaypartIdx = activeDaypartIdx !== null ? activeDaypartIdx : hourlyAnalytics.topPart.idx;
  const heroTrack = topTracks[0] || null;
  const secondTrack = topTracks[1] || topTracks[0] || null;

  const heroColorFallback = heroTrack
    ? resolveVibrantColor(heroTrack.id || heroTrack.name, heroTrack.name)
    : '#383838';
  const secondColorFallback = secondTrack
    ? resolveVibrantColor(secondTrack.id || secondTrack.name, secondTrack.artist || secondTrack.name)
    : '#1db954';

  useEffect(() => {
    let alive = true;
    setHeroAccent(heroColorFallback);
    if (heroTrack?.image) {
      extractDominantColorFromImage(heroTrack.image)
        .then((hex) => {
          if (alive && hex) setHeroAccent(hex);
        })
        .catch(() => {});
    }
    setSecondAccent(secondColorFallback);
    if (secondTrack?.image && secondTrack.image !== heroTrack?.image) {
      extractDominantColorFromImage(secondTrack.image)
        .then((hex) => {
          if (alive && hex) setSecondAccent(hex);
        })
        .catch(() => {});
    }
    return () => {
      alive = false;
    };
  }, [heroTrack?.image, secondTrack?.image, heroColorFallback, secondColorFallback]);

  const getArtistTracks = useCallback(
    (artistName: string) => {
      const needle = artistName.toLowerCase();
      const fromHistory = dedupeTracks(
        Object.values(tracksMap || {}).filter((t) => (t.artist || '').toLowerCase().includes(needle))
      ).slice(0, 3);
      if (fromHistory.length > 0) return fromHistory;
      return dedupeTracks(
        (storeTopTracks || [])
          .filter((t: any) => (t.artists?.[0]?.name || '').toLowerCase().includes(needle))
          .map((t: any) => ({
            id: t.id,
            name: t.name,
            artist: t.artists?.[0]?.name || artistName,
            image: t.album?.images?.[0]?.url || '',
            plays: 0,
          }))
      ).slice(0, 3);
    },
    [tracksMap, storeTopTracks]
  );

  const inspectedArtist = topArtists[inspectedArtistIdx] || topArtists[0] || null;
  const artistTracksForInspected = useMemo(
    () => (inspectedArtist ? getArtistTracks(inspectedArtist.name) : []),
    [inspectedArtist, getArtistTracks]
  );

  const heroArtist = topArtists[0] || null;
  const heroArtistTracks = useMemo(
    () => (heroArtist ? getArtistTracks(heroArtist.name) : []),
    [heroArtist, getArtistTracks]
  );

  const artistSharePct = useMemo(() => {
    if (!inspectedArtist) return 0;
    const totalArtistMins = Object.values(artistsMap || {}).reduce((acc, a) => acc + (a.minutes || 0), 0);
    if (totalArtistMins > 0 && inspectedArtist.minutes > 0) {
      return Math.min(99, Math.max(1, Math.round((inspectedArtist.minutes / totalArtistMins) * 100)));
    }
    const totalArtistPlays = Object.values(artistsMap || {}).reduce((acc, a) => acc + (a.plays || 0), 0);
    if (totalArtistPlays > 0 && inspectedArtist.plays > 0) {
      return Math.min(99, Math.max(1, Math.round((inspectedArtist.plays / totalArtistPlays) * 100)));
    }
    return Math.max(4, Math.round(32 / (inspectedArtistIdx + 1)));
  }, [inspectedArtist, artistsMap, inspectedArtistIdx]);

  useEffect(() => {
    artistTracksForInspected.forEach((trk) => ensureCanvasForTrack(trk));
  }, [artistTracksForInspected, ensureCanvasForTrack]);

  const totalMinutesAll = Math.floor(totalSeconds / 60);
  const displayMinutesTarget =
    period === '7d'
      ? calendarStats.week7Min
      : period === '30d'
      ? Math.max(calendarStats.days30Min, calendarStats.week7Min)
      : totalMinutesAll;

  const animatedMinutes = useCountUp(Math.round(displayMinutesTarget), 480);
  const distinctArtistsCount = Math.max(Object.keys(artistsMap || {}).length, topArtists.length);
  const animatedTracks = useCountUp(totalTracksPlayed, 460);
  const animatedArtists = useCountUp(distinctArtistsCount, 460);
  const animatedStreak = useCountUp(calendarStats.streak, 460);

  // Truly dynamic Aura metrics computed per user + period
  const dynamicAura = useMemo(() => {
    const distinctTracksCount = Math.max(Object.keys(tracksMap || {}).length, topTracks.length);
    const top3Plays = topTracks.slice(0, 3).reduce((s, t) => s + (t.plays || 0), 0);
    const totalRecordedPlays = Math.max(1, totalTracksPlayed || topTracks.reduce((s, t) => s + (t.plays || 0), 0));
    const loopPct = totalRecordedPlays > 0 && top3Plays > 0
      ? Math.min(96, Math.max(12, Math.round((top3Plays / totalRecordedPlays) * 100)))
      : 42;
    const varietyPct = distinctTracksCount > 0
      ? Math.min(98, Math.max(18, Math.round((distinctArtistsCount / Math.max(1, distinctTracksCount)) * 100)))
      : 64;

    const peakDayName = calendarStats.peakDay?.min > 0
      ? calendarStats.peakDay.date.toLocaleDateString(en ? 'en-US' : 'es-ES', { weekday: 'long' })
      : en ? 'this week' : 'tu semana';

    const peakHourStr = `${String(hourlyAnalytics.peakHourIdx).padStart(2, '0')}:00`;
    const partIdx = hourlyAnalytics.topPart.idx;
    const hasHeroArtist = Boolean(heroArtist?.name);

    let title = audioPersonality && audioPersonality !== 'Oyente Musical'
      ? audioPersonality
      : en ? 'Personal Soundscape' : 'Tu sonido en movimiento';

    if (!audioPersonality || audioPersonality === 'Oyente Musical') {
      if (period === 'all' && distinctArtistsCount >= 18) {
        title = hasHeroArtist
          ? en ? `${distinctArtistsCount} artists led by ${heroArtist!.name}` : `${distinctArtistsCount} voces con ${heroArtist!.name} al frente`
          : en ? `Infinite explorer across ${distinctArtistsCount} artists` : `Explorador de ${distinctArtistsCount} artistas`;
      } else if (period === '30d' && calendarStats.activeDays30 >= 8) {
        title = hasHeroArtist
          ? en ? `Daily soundtrack with ${heroArtist!.name}` : `${calendarStats.activeDays30} días al ritmo de ${heroArtist!.name}`
          : en ? `${calendarStats.activeDays30} active days this month` : `${calendarStats.activeDays30} días activos este mes`;
      } else if (partIdx === 0) {
        title = hasHeroArtist
          ? en ? `Midnight loops with ${heroArtist!.name}` : `Madrugadas en bucle con ${heroArtist!.name}`
          : en ? 'Late-night sound explorer' : 'Melómano de madrugada';
      } else if (partIdx === 1) {
        title = hasHeroArtist
          ? en ? `Morning boost with ${heroArtist!.name}` : `Mañanas al ritmo de ${heroArtist!.name}`
          : en ? 'Bright morning listener' : 'Ritmo de mañanas';
      } else if (partIdx === 2) {
        title = loopPct >= 45 && hasHeroArtist
          ? en ? `Afternoons on repeat with ${heroArtist!.name}` : `Tardes en bucle con ${heroArtist!.name}`
          : hasHeroArtist
          ? en ? `Afternoons discovering with ${heroArtist!.name}` : `Tardes de música y ${heroArtist!.name}`
          : en ? 'Afternoon curator' : 'Curador de tardes';
      } else {
        title = varietyPct >= 62 && hasHeroArtist
          ? en ? `Night discoveries with ${heroArtist!.name}` : `Noches eclécticas con ${heroArtist!.name}`
          : hasHeroArtist
          ? en ? `Evening sessions with ${heroArtist!.name}` : `Sesiones nocturnas con ${heroArtist!.name}`
          : en ? 'Night sessions' : 'Alma nocturna';
      }
    }

    const subtitle = hourlyAnalytics.totalPartMin > 0
      ? en
        ? `Peak intensity hits on ${peakDayName} around ${peakHourStr}${hasHeroArtist ? `, anchored by ${heroArtist!.name}.` : '.'}`
        : `Tu pico real llega los ${peakDayName} sobre las ${peakHourStr}${hasHeroArtist ? `, con ${heroArtist!.name} guiando tu rotación.` : '.'}`
      : en
      ? 'As you play tracks, your sound aura adapts dynamically to your schedule and artists.'
      : 'A medida que escuchas canciones, tu aura cambia según tus horarios, artistas y repeticiones.';

    return { title, subtitle, varietyPct, loopPct, peakHourStr, peakDayName };
  }, [
    tracksMap,
    topTracks,
    totalTracksPlayed,
    distinctArtistsCount,
    calendarStats.peakDay,
    calendarStats.activeDays30,
    hourlyAnalytics.peakHourIdx,
    hourlyAnalytics.topPart.idx,
    hourlyAnalytics.totalPartMin,
    heroArtist,
    audioPersonality,
    period,
    en,
  ]);

  const visibleTracks = topTracks.slice(0, 5);

  // SVG 24h smooth wave geometry
  const W = 560;
  const H = 96;
  const xAt = (h: number) => Math.round((h / 23) * (W - 20) + 10);
  const yAt = (v: number) => Math.round(H - 22 - (v / hourlyAnalytics.maxHour) * (H - 34));
  const pts = hourlyAnalytics.minsByHour.map((v, i) => [xAt(i), yAt(v)] as const);

  let lineD = `M ${pts[0][0]} ${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const xc = ((pts[i][0] + pts[i + 1][0]) / 2).toFixed(1);
    const yc = ((pts[i][1] + pts[i + 1][1]) / 2).toFixed(1);
    lineD += ` Q ${pts[i][0]} ${pts[i][1]}, ${xc} ${yc}`;
  }
  lineD += ` L ${pts[pts.length - 1][0]} ${pts[pts.length - 1][1]}`;
  const areaD = `${lineD} L ${pts[pts.length - 1][0]} ${H - 18} L ${pts[0][0]} ${H - 18} Z`;

  const currentDp = hourlyAnalytics.parts[effectiveDaypartIdx] || hourlyAnalytics.parts[2];
  const bandX1 = xAt(currentDp.from);
  const bandX2 = xAt(Math.min(23, currentDp.to));
  const activeHour =
    scrubHour !== null
      ? scrubHour
      : activeDaypartIdx !== null
      ? Math.min(23, Math.round((currentDp.from + currentDp.to) / 2))
      : hourlyAnalytics.peakHourIdx;
  const activeDot = pts[activeHour] || pts[hourlyAnalytics.peakHourIdx];

  const handlePlayTrackObj = (trk: any) => {
    if (!trk) return;
    const trackObj: Track = {
      id: trk.id,
      name: trk.name,
      duration_ms: trk.duration_ms || 180000,
      artists: [{ id: `art-${trk.artist}`, name: trk.artist }],
      album: {
        id: `alb-${trk.id}`,
        name: trk.name,
        images: [{ url: trk.image || EMPTY_PLAYLIST_COVER }],
      },
    };
    playTrack(trackObj);
  };

  const shownDay = calendarStats.days7[selectedDayIdx] || calendarStats.days7[6];
  const restArtists = topArtists.slice(1, 6);

  const periodLabel =
    period === '7d'
      ? en ? 'This week' : 'Esta semana'
      : period === '30d'
      ? en ? 'Last 30 days' : 'Últimos 30 días'
      : en ? 'All time' : 'Histórico';

  const coverOrFallback = (url?: string) => url || EMPTY_PLAYLIST_COVER;

  const artistCanvasUrl = useMemo(() => {
    for (const t of artistTracksForInspected) {
      const k = t.id || `${t.name}_${t.artist}`;
      if (canvasByKey[k]) return canvasByKey[k] || null;
    }
    return null;
  }, [artistTracksForInspected, canvasByKey]);

  const inspectedLeadTrack = artistTracksForInspected[0] || null;
  const heroArtistLeadTrack = heroArtistTracks[0] || null;

  const heroArtistCanvasUrl = useMemo(() => {
    for (const t of heroArtistTracks) {
      const k = t.id || `${t.name}_${t.artist}`;
      if (canvasByKey[k]) return canvasByKey[k] || null;
    }
    return null;
  }, [heroArtistTracks, canvasByKey]);

  const heroTrackKey = heroTrack ? heroTrack.id || `${heroTrack.name}_${heroTrack.artist}` : '';
  const heroTrackCanvas = heroTrackKey ? canvasByKey[heroTrackKey] || null : null;

  const bleedX = variant === 'desktop' ? '-mx-8 px-8' : '-mx-4 px-4';

  return (
    <div className="space-y-10 text-white select-none">
      {/* 1. SEAMLESS EDGE-TO-EDGE AMBIENT HERO (Double-axis vignette masks ensure 0% opacity at all 4 edges) */}
      <section className={`relative pt-2 pb-6 ${bleedX}`}>
        <div
          className="absolute inset-0 pointer-events-none transition-opacity duration-700"
          style={{
            background: `radial-gradient(ellipse 46% 42% at 28% 48%, ${heroAccent}44 0%, transparent 96%)`,
          }}
        />
        {(heroTrack?.image || heroTrackCanvas) && (
          <div
            className="absolute inset-0 pointer-events-none overflow-hidden"
            style={{
              WebkitMaskImage: 'linear-gradient(180deg, transparent 0%, rgba(0,0,0,0.92) 22%, rgba(0,0,0,0.92) 66%, transparent 100%)',
              maskImage: 'linear-gradient(180deg, transparent 0%, rgba(0,0,0,0.92) 22%, rgba(0,0,0,0.92) 66%, transparent 100%)',
            }}
          >
            <div
              className="w-full h-full"
              style={{
                WebkitMaskImage: 'linear-gradient(90deg, transparent 0%, rgba(0,0,0,0.92) 16%, rgba(0,0,0,0.92) 84%, transparent 100%)',
                maskImage: 'linear-gradient(90deg, transparent 0%, rgba(0,0,0,0.92) 16%, rgba(0,0,0,0.92) 84%, transparent 100%)',
              }}
            >
              <SeamlessCanvasVideo
                videoUrl={heroTrackCanvas}
                fallbackImage={heroTrack?.image ? coverOrFallback(heroTrack.image) : undefined}
                baseImgClassName="w-full h-full object-cover scale-108 blur-xl opacity-22"
                videoClassName="absolute inset-0 w-full h-full object-cover scale-108 blur-[2px]"
                readyOpacityClass="opacity-28"
              />
            </div>
          </div>
        )}

        {/* Top Control Row: Native Spotify Flat Pills */}
        <div className="relative z-10 pb-4 flex flex-wrap items-center gap-2">
          {[
            { id: '7d' as StatsPeriod, es: '7 días', enLabel: '7 days' },
            { id: '30d' as StatsPeriod, es: '30 días', enLabel: '30 days' },
            { id: 'all' as StatsPeriod, es: 'Siempre', enLabel: 'All time' },
          ].map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setPeriod(p.id)}
              className={`whitespace-nowrap px-3.5 py-1.5 rounded-full text-xs font-bold transition-colors cursor-pointer ${
                period === p.id
                  ? 'bg-white text-black'
                  : 'bg-[#232323] text-white/90 hover:bg-[#2d2d2d]'
              }`}
            >
              {en ? p.enLabel : p.es}
            </button>
          ))}
        </div>

        {/* Hero Main Stage: Total Account Summary clearly separated from #1 Top Track Spotlight */}
        <div className="relative z-10 pt-2 pb-2 grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-center">
          {/* Primary Overall Activity Block (shown first on Mobile, left side on Desktop so total hours never read like single-track hours) */}
          <div className="lg:col-span-5 flex flex-col justify-center min-w-0">
            <div key={`plbl-${period}`} className="spf-text-reveal flex flex-wrap items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-white/65">
              <span>{en ? 'Total listening' : 'Tu actividad total'}</span>
              <span className="text-white/30">·</span>
              <span className="text-white/85">{periodLabel}</span>
            </div>

            <div className="mt-1.5 flex flex-wrap items-baseline gap-3">
              <div className="spf-text-shimmer text-4xl sm:text-5xl font-black tracking-tight tabular-nums leading-none font-['SpotifyMixUITitle']">
                {fmtMinutes(animatedMinutes)}
              </div>
              {period === '7d' && calendarStats.weekDiff !== null && (
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-white/85 px-2.5 py-0.5 rounded-full bg-white/[0.07]">
                  {calendarStats.weekDiff >= 0 && (
                    <span className="w-1.5 h-1.5 rounded-full bg-[#1ed760] inline-block" />
                  )}
                  {calendarStats.weekDiff >= 0
                    ? `+${calendarStats.weekDiff}% ${en ? 'vs last wk' : 'vs sem. pasada'}`
                    : `-${Math.abs(calendarStats.weekDiff)}% ${en ? 'vs last wk' : 'vs sem. pasada'}`}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 mt-3.5 text-xs text-[#c7c7c7]">
              <span className="px-2.5 py-1 rounded-full bg-white/[0.06] tabular-nums">
                <strong className="text-white font-bold">{animatedTracks.toLocaleString('es-ES')}</strong>{' '}
                {en ? 'tracks' : 'canciones'}
              </span>
              <span className="px-2.5 py-1 rounded-full bg-white/[0.06] tabular-nums">
                <strong className="text-white font-bold">{animatedArtists}</strong>{' '}
                {en ? 'artists' : 'artistas'}
              </span>
              {period === '30d' && (
                <span className="px-2.5 py-1 rounded-full bg-white/[0.06] tabular-nums">
                  <strong className="text-white font-bold">{calendarStats.activeDays30}</strong>{' '}
                  {en ? 'active days' : 'días activos'}
                </span>
              )}
              {animatedStreak > 0 && (
                <span className="px-2.5 py-1 rounded-full bg-white/[0.06] tabular-nums">
                  <strong className="text-white font-bold">{animatedStreak}</strong>{' '}
                  {en ? 'day streak' : animatedStreak === 1 ? 'día seguido' : 'días seguidos'}
                </span>
              )}
            </div>
          </div>

          {/* Separated #1 Top Track Collector Vinyl + Cover-to-Canvas Spotlight */}
          <div
            className="lg:col-span-7 pt-5 border-t border-white/[0.08] lg:pt-0 lg:border-t-0 lg:border-l lg:border-white/[0.08] lg:pl-8 flex items-center gap-3.5 sm:gap-5 min-w-0 group"
            onMouseMove={(e) => {
              if (!tiltRef.current) return;
              const r = e.currentTarget.getBoundingClientRect();
              const dx = ((e.clientX - r.left) / r.width - 0.5) * 9;
              const dy = ((e.clientY - r.top) / r.height - 0.5) * -9;
              tiltRef.current.style.transform = `perspective(750px) rotateX(${dy.toFixed(1)}deg) rotateY(${dx.toFixed(1)}deg) scale(1.02)`;
            }}
            onMouseLeave={() => {
              if (tiltRef.current) {
                tiltRef.current.style.transform = 'perspective(750px) rotateX(0deg) rotateY(0deg) scale(1)';
              }
            }}
          >
            <div
              ref={tiltRef}
              onClick={() => heroTrack && handlePlayTrackObj(heroTrack)}
              className="relative shrink-0 select-none w-[134px] sm:w-[180px] h-[98px] sm:h-[128px] transition-transform duration-200 ease-out cursor-pointer"
              title={heroTrack ? (en ? `Play ${heroTrack.name}` : `Reproducir ${heroTrack.name}`) : undefined}
            >
              {/* Grooved Vinyl Record */}
              <div
                key={`disc-${heroTrack?.id || 'empty'}-${period}`}
                className="spf-stats-disc absolute top-1.5 sm:top-2 left-[44px] sm:left-[60px] w-20 h-20 sm:w-28 sm:h-28 rounded-full shadow-[0_10px_30px_rgba(0,0,0,0.85)] flex items-center justify-center group-hover:translate-x-2 transition-transform duration-500"
                style={{
                  background:
                    'repeating-radial-gradient(circle at center, #0e0e0e 0px, #0e0e0e 3px, #242424 4px, #141414 6px)',
                }}
              >
                <div className="w-[74%] h-[74%] rounded-full flex items-center justify-center">
                  <div className="w-7 h-7 sm:w-9 sm:h-9 rounded-full overflow-hidden ring-2 ring-black/80 bg-[#242424]">
                    <img
                      src={coverOrFallback(heroTrack?.image)}
                      alt=""
                      onError={handleImageError}
                      className="w-full h-full object-cover spf-stats-spin"
                    />
                  </div>
                </div>
              </div>

              {/* Album Cover Sleeve (photo loads immediately, smooth crossfade to Canvas video when ready) */}
              <div
                key={`sleeve-${heroTrack?.id || 'empty'}-${period}`}
                className="spf-stats-sleeve relative z-10 w-[92px] h-[92px] sm:w-32 sm:h-32 rounded-lg overflow-hidden shadow-[0_22px_55px_rgba(0,0,0,0.9)] bg-[#242424]"
              >
                <SeamlessCanvasVideo
                  videoUrl={heroTrackCanvas}
                  fallbackImage={coverOrFallback(heroTrack?.image)}
                  fallbackAlt={heroTrack?.name || 'Spotifree'}
                  baseImgClassName="w-full h-full object-cover"
                  videoClassName="absolute inset-0 w-full h-full object-cover"
                  readyOpacityClass="opacity-100"
                />
              </div>
            </div>

            <div className="min-w-0 flex-1">
              <div className="spf-text-reveal inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-white/65">
                {heroTrack
                  ? `#1 · ${en ? 'Most played track' : 'Tu tema más escuchado'}`
                  : en ? 'Ready to listen' : 'Tu escenario musical'}
              </div>
              <h2
                key={`hero-title-${heroTrack?.id || 'empty'}-${period}`}
                className="spf-text-reveal text-xl sm:text-3xl font-black tracking-tight text-white truncate mt-1 font-['SpotifyMixUITitle']"
                style={{ animationDelay: '60ms' }}
              >
                {heroTrack?.name || (en ? 'Play your first song' : 'Dale play a tu música')}
              </h2>
              <p className="spf-text-reveal text-sm text-[#d4d4d4] truncate mt-0.5" style={{ animationDelay: '110ms' }}>
                {heroTrack?.artist || (en ? 'Your stats update live here' : 'Tus escuchas aparecerán aquí en tiempo real')}
              </p>
              {heroTrack && (
                <div className="spf-text-reveal flex flex-wrap items-center gap-2 mt-2" style={{ animationDelay: '150ms' }}>
                  {heroTrack.plays > 0 && (
                    <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-white/[0.08] text-xs font-semibold text-white/90 tabular-nums">
                      {heroTrack.plays} {heroTrack.plays === 1 ? (en ? 'play' : 'reproducción') : (en ? 'plays' : 'reproducciones')}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => handlePlayTrackObj(heroTrack)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white text-black text-xs font-bold hover:scale-104 active:scale-95 transition-transform cursor-pointer"
                  >
                    <PlayNativeIcon size={10} className="text-black" />
                    <span>{en ? 'Play' : 'Escuchar'}</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* 2. TUS ARTISTAS MÁS ESCUCHADOS (#1 + #2-#6 Spotlight + Seamless Canvas Bottom Drawer) */}
      <section className="spf-stats-stagger space-y-4" style={{ animationDelay: '40ms' }}>
        <div className="flex items-baseline justify-between gap-2 flex-wrap">
          <h3 className="spf-text-reveal text-xl font-extrabold tracking-tight text-white font-['SpotifyMixUITitle']">
            {en ? 'Top artists' : 'Tus artistas más escuchados'}
          </h3>
          {heroArtist && (
            <span className="text-xs text-[#8e8e8e]">
              {en ? 'Hover or tap an artist for details' : 'Pasa o pulsa un artista para ver sus datos'}
            </span>
          )}
        </div>

        {!heroArtist ? (
          <div className="py-5 text-sm text-[#a7a7a7]">
            {en ? 'Listen to a few tracks to unlock your artist spotlight.' : 'Escucha algunas canciones para ver aquí tu podio de artistas.'}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-col md:flex-row md:items-center gap-6 md:gap-8">
              {/* #1 Full-Bleed Borderless Portrait Card */}
              <button
                type="button"
                onMouseEnter={() => setInspectedArtistIdx(0)}
                onFocus={() => setInspectedArtistIdx(0)}
                onClick={() => {
                  if (typeof window !== 'undefined' && window.matchMedia('(hover: none)').matches) {
                    setInspectedArtistIdx(0);
                  } else {
                    onSelectArtist?.(heroArtist.name);
                  }
                }}
                className="relative w-full md:w-64 h-44 rounded-xl overflow-hidden text-left shrink-0 group cursor-pointer shadow-2xl bg-[#181818]"
              >
                <SeamlessCanvasVideo
                  videoUrl={heroArtistCanvasUrl}
                  fallbackImage={heroArtistLeadTrack?.image || heroArtist.image || undefined}
                  fallbackAlt={heroArtist.name}
                  baseImgClassName={
                    heroArtist.image || heroArtistLeadTrack?.image
                      ? 'absolute inset-0 w-full h-full object-cover group-hover:scale-106 transition-transform duration-700'
                      : 'hidden'
                  }
                  videoClassName="absolute inset-0 w-full h-full object-cover"
                  readyOpacityClass="opacity-75"
                />
                {!heroArtist.image && !heroArtistLeadTrack?.image && (
                  <div className="absolute inset-0 bg-gradient-to-br from-white/15 to-[#121212]" />
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-black via-black/45 to-transparent" />
                <div className="relative h-full p-4 flex flex-col justify-between">
                  <span className="self-start px-2.5 py-0.5 rounded-full bg-white text-black text-[11px] font-black shadow">
                    #1
                  </span>
                  <div className="min-w-0">
                    <div className="text-xl font-black text-white truncate font-['SpotifyMixUITitle']">
                      {heroArtist.name}
                    </div>
                    <div className="text-xs text-white/80 tabular-nums mt-0.5">
                      {heroArtist.minutes > 0 ? fmtMinutes(heroArtist.minutes) : `${heroArtist.plays} temas`}
                      {heroArtist.plays > 0 && heroArtist.minutes > 0 ? ` · ${heroArtist.plays} rep.` : ''}
                    </div>
                  </div>
                </div>
              </button>

              {/* #2-#6 Clean Spotlight Portraits */}
              {restArtists.length > 0 && (
                <div className="spf-spotlight-row flex-1 grid grid-cols-3 sm:grid-cols-5 gap-3 sm:gap-4 items-center min-w-0">
                  {restArtists.map((artist, idx) => {
                    const realIdx = idx + 1;
                    const isInspected = inspectedArtistIdx === realIdx;
                    return (
                      <button
                        key={artist.id || artist.name}
                        type="button"
                        onMouseEnter={() => setInspectedArtistIdx(realIdx)}
                        onFocus={() => setInspectedArtistIdx(realIdx)}
                        onClick={() => {
                          if (typeof window !== 'undefined' && window.matchMedia('(hover: none)').matches) {
                            setInspectedArtistIdx(realIdx);
                          } else {
                            onSelectArtist?.(artist.name);
                          }
                        }}
                        className="spf-spotlight-item group flex flex-col items-center text-center cursor-pointer hover:-translate-y-1.5 min-w-0"
                      >
                        <div className="relative mb-2.5">
                          {artist.image ? (
                            <img
                              src={artist.image}
                              alt={artist.name}
                              onError={handleImageError}
                              className={`w-16 h-16 sm:w-[70px] sm:h-[70px] rounded-full object-cover shadow-xl transition-transform duration-300 ${
                                isInspected ? 'scale-108' : 'group-hover:scale-105'
                              }`}
                            />
                          ) : (
                            <div
                              className={`w-16 h-16 sm:w-[70px] sm:h-[70px] rounded-full bg-gradient-to-tr from-[#282828] to-[#3a3a3a] flex items-center justify-center text-lg font-black text-white transition-transform duration-300 ${
                                isInspected ? 'scale-108' : 'group-hover:scale-105'
                              }`}
                            >
                              {(artist.name || 'A').charAt(0).toUpperCase()}
                            </div>
                          )}
                        </div>
                        <div className="text-xs font-bold text-white truncate w-full">
                          <span className="text-[#7a7a7a] font-normal mr-1">{realIdx + 1}.</span>
                          {artist.name}
                        </div>
                        <div className="text-[11px] text-[#9a9a9a] truncate w-full tabular-nums">
                          {artist.minutes > 0 ? fmtMinutes(artist.minutes) : artist.plays > 0 ? `${artist.plays} rep.` : 'Artista'}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Seamless Full-Width Diffused Artist Insight Strip (Double-axis fade masks = 0 sharp edges on Mobile or Desktop) */}
            {inspectedArtist && (
              <div
                key={`artist-drawer-${inspectedArtist.id || inspectedArtist.name}`}
                className={`spf-artist-drawer relative py-6 grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-8 items-center ${bleedX}`}
              >
                <div
                  className="absolute inset-0 pointer-events-none overflow-hidden"
                  style={{
                    WebkitMaskImage: 'linear-gradient(180deg, transparent 0%, rgba(0,0,0,0.95) 26%, rgba(0,0,0,0.95) 74%, transparent 100%)',
                    maskImage: 'linear-gradient(180deg, transparent 0%, rgba(0,0,0,0.95) 26%, rgba(0,0,0,0.95) 74%, transparent 100%)',
                  }}
                >
                  <div
                    className="w-full h-full"
                    style={{
                      WebkitMaskImage: 'linear-gradient(90deg, transparent 0%, rgba(0,0,0,0.95) 14%, rgba(0,0,0,0.95) 86%, transparent 100%)',
                      maskImage: 'linear-gradient(90deg, transparent 0%, rgba(0,0,0,0.95) 14%, rgba(0,0,0,0.95) 86%, transparent 100%)',
                    }}
                  >
                    <SeamlessCanvasVideo
                      videoUrl={artistCanvasUrl}
                      fallbackImage={inspectedLeadTrack?.image || inspectedArtist.image || undefined}
                      baseImgClassName="spf-canvas-motion w-full h-full object-cover opacity-26 blur-xl scale-108"
                      videoClassName="absolute inset-0 w-full h-full object-cover scale-108 blur-[2px]"
                      readyOpacityClass="opacity-38"
                    />
                    <div
                      className="absolute inset-0"
                      style={{
                        background: 'linear-gradient(90deg, rgba(18,18,18,0.82) 0%, rgba(18,18,18,0.52) 55%, rgba(18,18,18,0.86) 100%)',
                      }}
                    />
                  </div>
                </div>

                {/* Left 5 cols: Artist Rank, Share Percentile & Clean Button */}
                <div className="relative z-10 lg:col-span-5 space-y-2.5 min-w-0">
                  <div className="spf-text-reveal flex flex-wrap items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-white/65">
                    <span>
                      #{inspectedArtistIdx + 1} · {artistSharePct}% {en ? 'of your listening' : 'de tu escucha'}
                    </span>
                    {inspectedArtistIdx === 0 && (
                      <span className="text-white/45">· {en ? 'Top affinity' : 'Afinidad máxima'}</span>
                    )}
                  </div>

                  <div className="min-w-0">
                    <h4 className="spf-text-reveal text-xl sm:text-2xl font-black text-white truncate font-['SpotifyMixUITitle']">
                      {inspectedArtist.name}
                    </h4>
                    <p className="text-xs text-[#b3b3b3] tabular-nums mt-0.5">
                      {inspectedArtist.minutes > 0 ? `${fmtMinutes(inspectedArtist.minutes)} · ` : ''}
                      {inspectedArtist.plays > 0
                        ? `${inspectedArtist.plays} ${inspectedArtist.plays === 1 ? 'reproducción' : 'reproducciones'}`
                        : en ? 'In your rotation' : 'Presente en tu rotación'}
                    </p>
                  </div>

                  <div className="flex items-center gap-4 pt-0.5">
                    <div className="h-[2px] rounded-full bg-white/15 overflow-hidden flex-1 max-w-[180px]">
                      <div
                        className="h-full rounded-full bg-white/85 transition-[width] duration-500 ease-out"
                        style={{ width: `${Math.max(8, artistSharePct)}%` }}
                      />
                    </div>
                    {onSelectArtist && (
                      <button
                        type="button"
                        onClick={() => onSelectArtist(inspectedArtist.name)}
                        className="shrink-0 px-3.5 py-1.5 rounded-full bg-[#232323] hover:bg-white hover:text-black text-white text-xs font-bold active:scale-95 transition-all cursor-pointer"
                      >
                        {en ? 'View artist' : 'Ver artista'}
                      </button>
                    )}
                  </div>
                </div>

                {/* Right 7 cols: Spacious Full-Width Mini Track Rows (no truncated 3-col squeeze) */}
                <div className="relative z-10 lg:col-span-7 space-y-1 min-w-0">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-white/50 pb-1">
                    {en ? 'Most played from this artist' : 'Sus temas más escuchados por ti'}
                  </div>
                  {artistTracksForInspected.length === 0 ? (
                    <p className="text-xs text-[#9a9a9a]">
                      {en ? 'Play songs by this artist to track breakdown.' : 'Reproduce canciones suyas para ver el desglose.'}
                    </p>
                  ) : (
                    <div className="space-y-1">
                      {artistTracksForInspected.map((trk, tIdx) => (
                        <button
                          key={trk.id || tIdx}
                          type="button"
                          onClick={() => handlePlayTrackObj(trk)}
                          className="group/arttrk w-full flex items-center justify-between gap-3 p-1.5 rounded-lg hover:bg-white/[0.06] text-left transition-colors cursor-pointer min-w-0"
                        >
                          <div className="flex items-center gap-3 min-w-0 flex-1">
                            <div className="relative w-9 h-9 rounded overflow-hidden shrink-0 bg-[#242424]">
                              <img
                                src={coverOrFallback(trk.image)}
                                alt={trk.name}
                                onError={handleImageError}
                                className="w-full h-full object-cover"
                              />
                              <div className="absolute inset-0 bg-black/45 opacity-0 group-hover/arttrk:opacity-100 flex items-center justify-center transition-opacity">
                                <PlayNativeIcon size={12} className="text-white" />
                              </div>
                            </div>
                            <div className="text-xs font-bold text-white truncate">{trk.name}</div>
                          </div>
                          <div className="text-[11px] text-[#b3b3b3] group-hover/arttrk:text-white tabular-nums shrink-0">
                            {trk.plays > 0 ? `${trk.plays} rep.` : en ? 'Play' : 'Escuchar'}
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* 3. CANCIONES MÁS ESCUCHADAS (Direct Play + Real Hover Canvas) & ÚLTIMOS 7 DÍAS */}
      <section className="spf-stats-stagger grid grid-cols-1 lg:grid-cols-12 gap-8 items-start" style={{ animationDelay: '80ms' }}>
        <div className="lg:col-span-7 min-w-0">
          <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
            <h3 className="spf-text-reveal text-xl font-extrabold tracking-tight text-white font-['SpotifyMixUITitle']">
              {en ? 'Top tracks' : 'Canciones más escuchadas'}
            </h3>
          </div>

          {visibleTracks.length === 0 ? (
            <div className="py-6 text-sm text-[#a7a7a7]">
              {en ? 'No track plays recorded yet.' : 'Aún no hay reproducciones registradas.'}
            </div>
          ) : (
            <div className="space-y-1">
              {visibleTracks.map((trk, i) => {
                const trackKey = trk.id || `${trk.name}_${trk.artist}`;
                const isRowHovered = hoveredTrackKey === trackKey;
                const canvasUrl = canvasByKey[trackKey] || null;
                return (
                  <button
                    key={`${trk.id || i}-${period}`}
                    type="button"
                    onMouseEnter={() => {
                      setHoveredTrackKey(trackKey);
                      ensureCanvasForTrack(trk);
                    }}
                    onMouseLeave={() => setHoveredTrackKey((prev) => (prev === trackKey ? null : prev))}
                    onClick={() => handlePlayTrackObj(trk)}
                    className="group relative overflow-hidden w-full text-left rounded-lg px-2 py-2 flex items-center justify-between gap-3 cursor-pointer hover:bg-white/[0.06] transition-colors duration-200"
                    title={en ? `Play ${trk.name}` : `Reproducir ${trk.name}`}
                  >
                    <div className="relative z-10 flex items-center gap-3 min-w-0 flex-1">
                      <span className="w-4 text-center text-xs font-bold tabular-nums shrink-0 text-[#8a8a8a] group-hover:text-white transition-colors">
                        {i + 1}
                      </span>

                      <div className="relative w-11 h-11 rounded overflow-hidden shrink-0 bg-[#242424] group-hover:scale-105 transition-transform duration-300">
                        <SeamlessCanvasVideo
                          videoUrl={isRowHovered ? canvasUrl : null}
                          fallbackImage={coverOrFallback(trk.image)}
                          fallbackAlt={trk.name}
                          active={isRowHovered}
                          baseImgClassName={`w-full h-full object-cover ${isRowHovered && !canvasUrl ? 'spf-canvas-motion' : ''}`}
                          videoClassName="absolute inset-0 w-full h-full object-cover"
                          readyOpacityClass="opacity-100"
                        />
                        <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                          <PlayNativeIcon size={14} className="text-white" />
                        </div>
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-bold text-white truncate">{trk.name}</div>
                        <div className="text-xs text-[#b3b3b3] truncate">{trk.artist}</div>
                      </div>
                    </div>

                    <div className="relative z-10 flex items-center gap-2 shrink-0">
                      {canvasUrl && (
                        <span className="hidden sm:inline-block text-[9px] font-bold uppercase tracking-wider text-white/60 opacity-0 group-hover:opacity-100 transition-opacity">
                          Canvas
                        </span>
                      )}
                      {trk.plays > 0 && (
                        <span className="text-xs font-semibold text-[#a7a7a7] group-hover:text-white tabular-nums transition-colors">
                          {trk.plays} rep.
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right 5 cols: Últimos 7 días (Crisp Rectangular Bars) */}
        <div className="lg:col-span-5 flex flex-col gap-3 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="spf-text-reveal text-xl font-extrabold tracking-tight text-white font-['SpotifyMixUITitle']">
              {en ? 'Last 7 days' : 'Últimos 7 días'}
            </h3>
            <span key={`day-txt-${selectedDayIdx}`} className="spf-stats-text text-xs font-semibold text-white/85 tabular-nums">
              {shownDay.date.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric' })} · {fmtMinutes(shownDay.min)}
            </span>
          </div>

          <div className="pt-4 pb-1 flex items-end justify-between gap-2 h-48 border-b border-white/[0.08]">
            {calendarStats.days7.map((d, idx) => {
              const isToday = idx === 6;
              const isSelected = idx === selectedDayIdx;
              const hPct = d.min > 0 ? Math.max(10, Math.round((d.min / calendarStats.maxDay7) * 100)) : 5;
              return (
                <button
                  key={d.key}
                  type="button"
                  onClick={() => setSelectedDayIdx(idx)}
                  onMouseEnter={() => setSelectedDayIdx(idx)}
                  className="flex-1 h-full flex flex-col items-center justify-end gap-1.5 group cursor-pointer pb-1"
                  aria-label={`${d.label}: ${fmtMinutes(d.min)}`}
                >
                  <span
                    className={`text-[10px] font-bold tabular-nums transition-opacity duration-200 ${
                      isSelected ? 'text-white opacity-100' : 'text-[#8a8a8a] opacity-0 group-hover:opacity-100'
                    }`}
                  >
                    {Math.round(d.min)}m
                  </span>
                  <div className="w-full flex-1 flex items-end justify-center">
                    <div
                      className={`spf-stats-bar w-full max-w-[34px] rounded-t-md transition-colors duration-300 ${
                        isSelected
                          ? 'bg-white shadow-[0_0_16px_rgba(255,255,255,0.2)]'
                          : isToday
                          ? 'bg-white/45 group-hover:bg-white/75'
                          : 'bg-[#2c2c2c] group-hover:bg-[#484848]'
                      }`}
                      style={{ height: `${hPct}%`, animationDelay: `${90 + idx * 40}ms` }}
                    />
                  </div>
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between gap-2">
            {calendarStats.days7.map((d, idx) => (
              <button
                key={`lbl-${d.key}`}
                type="button"
                onClick={() => setSelectedDayIdx(idx)}
                className={`flex-1 text-center text-[11px] font-bold transition-colors cursor-pointer ${
                  idx === selectedDayIdx ? 'text-white' : 'text-[#727272] hover:text-white'
                }`}
              >
                {d.label}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* 4. CUÁNDO ESCUCHAS (Interactive 24h Curve + Kinetic Accordion Photo Dock) */}
      <section className="spf-stats-stagger space-y-3" style={{ animationDelay: '130ms' }}>
        <div className="flex items-baseline justify-between gap-3 flex-wrap">
          <h3 className="spf-text-reveal text-xl font-extrabold tracking-tight text-white font-['SpotifyMixUITitle']">
            {en ? 'When you listen' : 'Cuándo escuchas'}
          </h3>
          <span className="text-xs text-[#b3b3b3] tabular-nums">
            {scrubHour !== null ? (
              <>
                <strong className="text-white">{String(scrubHour).padStart(2, '0')}:00</strong> ·{' '}
                <span className="text-white font-semibold">{hourlyAnalytics.minsByHour[scrubHour]} min</span>
              </>
            ) : (
              <>
                <strong className="text-white">{en ? currentDp.en : currentDp.label}</strong>
                {hourlyAnalytics.totalPartMin > 0 && (
                  <>
                    {' '}·{' '}
                    <span className="text-white font-semibold">
                      {Math.round((currentDp.min / hourlyAnalytics.totalPartMin) * 100)}%
                    </span>
                  </>
                )}
              </>
            )}
          </span>
        </div>

        <div className="w-full pt-1">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="w-full h-24 overflow-visible cursor-crosshair"
            onMouseMove={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              const rel = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
              setScrubHour(Math.max(0, Math.min(23, Math.round(rel * 23))));
            }}
            onMouseLeave={() => setScrubHour(null)}
          >
            <defs>
              <linearGradient id="spfStatsWaveArea" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#ffffff" stopOpacity="0.22" />
                <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
              </linearGradient>
              <linearGradient id="spfStatsBandGlow" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#ffffff" stopOpacity="0.11" />
                <stop offset="100%" stopColor="#ffffff" stopOpacity="0.01" />
              </linearGradient>
            </defs>
            <rect
              x={bandX1}
              y={4}
              width={Math.max(24, bandX2 - bandX1)}
              height={H - 22}
              rx={6}
              fill="url(#spfStatsBandGlow)"
              style={{ transition: 'x 0.42s cubic-bezier(0.22, 1, 0.36, 1), width 0.42s cubic-bezier(0.22, 1, 0.36, 1)' }}
            />
            <path d={areaD} fill="url(#spfStatsWaveArea)" />
            <path d={lineD} className="spf-stats-wave" fill="none" stroke="rgba(255,255,255,0.85)" strokeWidth="2.2" strokeLinecap="round" />
            <line
              x1={activeDot[0]}
              y1={6}
              x2={activeDot[0]}
              y2={H - 18}
              stroke="rgba(255,255,255,0.22)"
              strokeDasharray="3 3"
              style={{ transition: 'all 0.28s cubic-bezier(0.22, 1, 0.36, 1)' }}
            />
            <circle
              cx={activeDot[0]}
              cy={activeDot[1]}
              r={8.5}
              fill="rgba(30,215,96,0.22)"
              style={{ transition: 'all 0.28s cubic-bezier(0.22, 1, 0.36, 1)' }}
            />
            <circle
              cx={activeDot[0]}
              cy={activeDot[1]}
              r={4}
              fill="#1ed760"
              stroke="#121212"
              strokeWidth="2"
              style={{ transition: 'all 0.28s cubic-bezier(0.22, 1, 0.36, 1)' }}
            />
            <text x={10} y={H - 3} fill="#6e6e6e" fontSize="10" fontWeight="600">00h</text>
            <text x={xAt(6)} y={H - 3} textAnchor="middle" fill="#6e6e6e" fontSize="10" fontWeight="600">06h</text>
            <text x={xAt(12)} y={H - 3} textAnchor="middle" fill="#6e6e6e" fontSize="10" fontWeight="600">12h</text>
            <text x={xAt(18)} y={H - 3} textAnchor="middle" fill="#6e6e6e" fontSize="10" fontWeight="600">18h</text>
            <text x={W - 10} y={H - 3} textAnchor="end" fill="#6e6e6e" fontSize="10" fontWeight="600">24h</text>
          </svg>
        </div>

        <div className="spf-hour-dock grid grid-cols-2 sm:flex sm:flex-row gap-2.5 sm:h-28 min-w-0">
          {hourlyAnalytics.parts.map((dp, idx) => {
            const pct = hourlyAnalytics.totalPartMin > 0 ? Math.round((dp.min / hourlyAnalytics.totalPartMin) * 100) : 0;
            const isAct = idx === effectiveDaypartIdx;
            return (
              <button
                key={dp.label}
                type="button"
                onMouseEnter={() => setActiveDaypartIdx(idx)}
                onMouseLeave={() => setActiveDaypartIdx(null)}
                onClick={() => setActiveDaypartIdx(idx)}
                className={`spf-dp-card ${isAct ? 'is-active' : ''} group relative rounded-xl overflow-hidden min-h-[84px] sm:min-h-0 text-left cursor-pointer shadow-lg bg-[#1a1a1a]`}
              >
                {dp.song?.image && (
                  <img
                    src={dp.song.image}
                    alt={dp.song.name}
                    onError={handleImageError}
                    className="absolute inset-0 w-full h-full object-cover opacity-55 group-hover:scale-110 transition-transform duration-700"
                  />
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-black via-black/60 to-black/20" />
                <div className="relative h-full p-3.5 flex flex-col justify-between">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-white/90 truncate">
                      {en ? dp.en : dp.label}
                    </span>
                    <span className={`text-xs font-black tabular-nums ${isAct ? 'text-white' : 'text-white/75'}`}>
                      {pct}%
                    </span>
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs sm:text-sm font-black text-white truncate">
                      {dp.song?.name || fmtMinutes(dp.min)}
                    </div>
                    <div className="text-[11px] text-[#d4d4d4] truncate">
                      {dp.song?.artist || `${dp.from}:00–${dp.to}:00`}
                    </div>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* 5. CLOSING PAIR: DYNAMIC MULTI-TONE PERSONAL SOUND AURA + PORTADAS EN BUCLE (With Hover Canvas Videos) */}
      <section className="spf-stats-stagger grid grid-cols-1 md:grid-cols-12 gap-7 items-center" style={{ animationDelay: '170ms' }}>
        {/* Left 6 cols: Dynamic Living Aura (Changes with every user, every track color & period) */}
        <div className="md:col-span-6 py-4 relative flex flex-col justify-between min-h-[168px]">
          {/* Dual unconstrained radial mesh from #1 and #2 tracks */}
          <div
            className="spf-stats-aura absolute -top-10 -left-10 w-80 h-64 rounded-full blur-3xl opacity-32 pointer-events-none"
            style={{ background: `radial-gradient(circle, ${heroAccent} 0%, transparent 68%)` }}
          />
          <div
            className="spf-stats-aura absolute -bottom-10 left-24 w-72 h-56 rounded-full blur-3xl opacity-24 pointer-events-none"
            style={{
              background: `radial-gradient(circle, ${secondAccent} 0%, transparent 68%)`,
              animationDelay: '-5s',
            }}
          />

          <div key={`aura-${period}-${heroArtist?.name || 'none'}`} className="relative z-10">
            <span className="spf-text-reveal text-[10px] font-bold uppercase tracking-[0.16em] text-white/60">
              {en ? 'Your listening aura' : 'Tu personalidad de escucha'}
            </span>
            <h3 className="spf-text-shimmer text-xl sm:text-2xl font-black leading-tight mt-1.5 font-['SpotifyMixUITitle']">
              {dynamicAura.title}
            </h3>
            <p className="spf-text-reveal text-xs text-white/75 mt-1.5 leading-relaxed max-w-md" style={{ animationDelay: '80ms' }}>
              {dynamicAura.subtitle}
            </p>
          </div>

          <div
            key={`aura-stats-${period}-${totalTracksPlayed}`}
            className="spf-text-reveal relative z-10 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-white/75 mt-5 tabular-nums"
            style={{ animationDelay: '130ms' }}
          >
            <span>
              <strong className="text-white">{dynamicAura.varietyPct}%</strong> {en ? 'variety' : 'variedad'}
            </span>
            <span className="text-white/25">·</span>
            <span>
              <strong className="text-white">{dynamicAura.loopPct}%</strong> {en ? 'repeat loyalty' : 'en bucle'}
            </span>
            <span className="text-white/25">·</span>
            <span>
              {en ? 'Peak' : 'Pico'} <strong className="text-white">{dynamicAura.peakHourStr}</strong>
            </span>
          </div>
        </div>

        {/* Right 6 cols: Covers on Repeat (Direct Play + Real Hover Canvas Video) */}
        <div className="md:col-span-6 flex flex-col justify-between py-1">
          <div className="flex items-baseline justify-between mb-3">
            <h3 className="spf-text-reveal text-xl font-extrabold tracking-tight text-white font-['SpotifyMixUITitle']">
              {en ? 'Covers on repeat' : 'Portadas en bucle'}
            </h3>
          </div>

          {topTracks.length === 0 ? (
            <div className="py-5 text-xs text-[#8a8a8a]">
              {en ? 'Your most replayed covers will appear here.' : 'Tus carátulas más repetidas aparecerán aquí.'}
            </div>
          ) : (
            <div className="spf-spotlight-row grid grid-cols-4 gap-3 items-center">
              {topTracks.slice(0, 4).map((trk, idx) => {
                const trackKey = trk.id || `${trk.name}_${trk.artist}`;
                const isCardHovered = hoveredTrackKey === `fan-${trackKey}`;
                const canvasUrl = canvasByKey[trackKey] || null;
                return (
                  <button
                    key={`fan-${trk.id || idx}-${period}`}
                    type="button"
                    onMouseEnter={() => {
                      setHoveredTrackKey(`fan-${trackKey}`);
                      ensureCanvasForTrack(trk);
                    }}
                    onMouseLeave={() => setHoveredTrackKey((prev) => (prev === `fan-${trackKey}` ? null : prev))}
                    onClick={() => handlePlayTrackObj(trk)}
                    className="spf-spotlight-item group text-left cursor-pointer"
                    title={en ? `Play ${trk.name}` : `Reproducir ${trk.name}`}
                  >
                    <div className="relative aspect-square w-full rounded-xl overflow-hidden shadow-lg bg-[#242424]">
                      <SeamlessCanvasVideo
                        videoUrl={isCardHovered ? canvasUrl : null}
                        fallbackImage={coverOrFallback(trk.image)}
                        fallbackAlt={trk.name}
                        active={isCardHovered}
                        baseImgClassName={`w-full h-full object-cover transition-transform duration-500 ${
                          isCardHovered && !canvasUrl ? 'spf-canvas-motion' : 'group-hover:scale-108'
                        }`}
                        videoClassName="absolute inset-0 w-full h-full object-cover"
                        readyOpacityClass="opacity-100"
                      />
                      <div className="absolute inset-0 bg-black/35 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                        <span className="w-9 h-9 rounded-full bg-white text-black flex items-center justify-center shadow-lg">
                          <PlayNativeIcon size={14} className="text-black ml-0.5" />
                        </span>
                      </div>
                    </div>
                    <div className="mt-2 text-xs font-bold text-white truncate">{trk.name}</div>
                    <div className="text-[10px] text-[#8a8a8a] truncate">{trk.artist}</div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
