import React, { useMemo, useState } from 'react';
import { useSpotifyDataStore } from '../../store/useSpotifyDataStore';
import { useStatsStore } from '../../store/useStatsStore';
import { usePlayerStore } from '../../store/usePlayerStore';
import { useShallow } from 'zustand/react/shallow';
import type { Playlist, Track } from '../../types/spotify';
import { PlayNativeIcon } from '../icons/SpotifyNativeIcons';
import { formatDuration } from '../../utils/formatters';
import { resolveVibrantColor } from '../../utils/spotifyColor';
import { EditProfileModal } from '../common/EditProfileModal';
import { syncUserProfileToServer } from '../../utils/userAccounts';
import { syncSpotifreeAccount } from '../../services/spotifreeAuth';
import { getPlaylistCover, onPlaylistCoverError, EMPTY_PLAYLIST_COVER } from '../../utils/playlistCover';

const DAY_MS = 86400000;
const WEEKDAY = ['D', 'L', 'M', 'X', 'J', 'V', 'S'];
const dayKey = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function fmtMinutes(min: number): string {
  const m = Math.round(min);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
}

const DAY_PARTS = [
  { label: 'Madrugada', from: 0, to: 6 },
  { label: 'Mañana', from: 6, to: 12 },
  { label: 'Tarde', from: 12, to: 20 },
  { label: 'Noche', from: 20, to: 24 },
];

interface DesktopProfileViewProps {
  onSelectPlaylist?: (playlist: Playlist) => void;
  onSelectArtist?: (artistName: string) => void;
}

const ProfileArtistCard: React.FC<{
  artist: any;
  idx: number;
  onClick?: () => void;
}> = ({ artist, idx, onClick }) => {
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <div
      onClick={onClick}
      className="p-4 rounded-lg bg-[#181818] hover:bg-[#282828] transition-all cursor-pointer group flex flex-col items-center text-center shadow-md hover:shadow-xl relative"
    >
      <div className="w-28 h-28 rounded-full overflow-hidden mb-3 relative shadow-lg bg-[#242424] flex items-center justify-center">
        {!imgFailed && artist.image ? (
          <img
            src={artist.image}
            alt={artist.name}
            onError={() => setImgFailed(true)}
            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
          />
        ) : (
          <div className="w-full h-full rounded-full bg-gradient-to-tr from-[#5018f0] to-[#1ed760] flex items-center justify-center text-black font-black text-2xl shadow">
            {(artist.name || 'A').charAt(0).toUpperCase()}
          </div>
        )}
        <div className="absolute top-1 left-1 w-6 h-6 rounded-full bg-black/70 text-[#1ed760] font-black text-xs flex items-center justify-center">
          #{idx + 1}
        </div>
      </div>
      <span className="font-bold text-white text-sm truncate w-full">
        {artist.name}
      </span>
      <span className="text-xs text-[#b3b3b3] mt-1">Artista</span>
    </div>
  );
};

export const DesktopProfileView: React.FC<DesktopProfileViewProps> = ({
  onSelectPlaylist,
  onSelectArtist,
}) => {
  const { user, playlists, topArtists: storeTopArtists, topTracks: storeTopTracks } = useSpotifyDataStore(
    useShallow((s) => ({
      user: s.user,
      playlists: s.playlists,
      topArtists: s.topArtists,
      topTracks: s.topTracks,
    }))
  );
  const { totalSeconds, totalTracksPlayed, audioPersonality, daily, hourly, artistsMap, getTopArtists, getTopTracks } = useStatsStore(
    useShallow((s) => ({
      totalSeconds: s.totalSeconds,
      totalTracksPlayed: s.totalTracksPlayed,
      audioPersonality: s.audioPersonality,
      daily: s.daily,
      hourly: s.hourly,
      artistsMap: s.artists,
      getTopArtists: s.getTopArtists,
      getTopTracks: s.getTopTracks,
    }))
  );
  const { playTrack } = usePlayerStore(
    useShallow((s) => ({ playTrack: s.playTrack }))
  );

  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [profileTab, setProfileTab] = useState<'all' | 'stats' | 'playlists'>('all');
  const [pickedDay, setPickedDay] = useState<number | null>(null);

  const userPlaylists = playlists.filter(
    (p) => !p.id.includes('collection:tracks') && p.id !== 'liked-songs' && p.type !== 'folder'
  );

  const statsTopArtists = getTopArtists(6);
  const statsTopTracks = getTopTracks(8);
  const topArtists = statsTopArtists.length > 0
    ? statsTopArtists
    : (storeTopArtists || []).slice(0, 6).map((a: any) => ({
        id: a.id || a.name,
        name: a.name,
        image: a.images?.[0]?.url || '',
        plays: 0,
        minutes: 0,
      }));
  const topTracks = statsTopTracks.length > 0
    ? statsTopTracks
    : (storeTopTracks || []).slice(0, 8).map((t: any) => ({
        id: t.id,
        name: t.name,
        artist: t.artists?.[0]?.name || 'Artista',
        image: t.album?.images?.[0]?.url || '',
        plays: 0,
      }));

  const minuteTick = Math.floor(totalSeconds / 60);
  const week = useMemo(() => {
    const today = new Date();
    const days = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(today.getTime() - (6 - i) * DAY_MS);
      return { key: dayKey(d), label: WEEKDAY[d.getDay()], date: d, min: (daily?.[dayKey(d)] || 0) / 60 };
    });
    const prev = Array.from({ length: 7 }, (_, i) => (daily?.[dayKey(new Date(today.getTime() - (13 - i) * DAY_MS))] || 0) / 60);
    const total = days.reduce((a, d) => a + d.min, 0);
    const prevTotal = prev.reduce((a, b) => a + b, 0);
    const max = Math.max(1, ...days.map((d) => d.min));
    return { days, total, prevTotal, max };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [minuteTick, daily]);

  const parts = useMemo(() => {
    const h = hourly || [];
    const list = DAY_PARTS.map((p) => ({ ...p, min: h.slice(p.from, p.to).reduce((a, b) => a + (b || 0), 0) / 60 }));
    const total = list.reduce((a, p) => a + p.min, 0);
    const top = total > 0 ? list.reduce((a, b) => (b.min > a.min ? b : a)) : null;
    return { list, total, top };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [minuteTick, hourly]);

  const totalMinutes = Math.floor(totalSeconds / 60);
  const totalHours = (totalMinutes / 60).toFixed(1);
  const weekDiff = week.prevTotal > 0 ? Math.round(((week.total - week.prevTotal) / week.prevTotal) * 100) : null;
  const shownDay = pickedDay !== null ? week.days[pickedDay] : null;
  const artistTotalCount = Math.max(Object.keys(artistsMap || {}).length, topArtists.length);

  const avatarUrl = user?.images?.[0]?.url;
  const bannerUrl = (user as any)?.bannerUrl;
  const displayName = user?.display_name || 'Usuario de Spotify';
  const followersCount = user?.followers?.total || 0;
  const profileColor = resolveVibrantColor(user?.id || 'profile', displayName);

  const handleSaveProfile = (data: { displayName: string; avatarUrl?: string; bannerUrl?: string }) => {
    const targetId = user?.id || 'active_user';
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(`spotifree_custom_profile_${targetId}`, JSON.stringify(data));
        window.localStorage.setItem('spotifree_custom_profile', JSON.stringify(data));
      } catch {}
    }

    const currentCookie = typeof window !== 'undefined' ? window.localStorage.getItem('user_spotify_cookie') || '' : '';

    syncUserProfileToServer({
      userId: targetId,
      displayName: data.displayName,
      avatarUrl: data.avatarUrl,
      bannerUrl: data.bannerUrl,
      cookie: currentCookie,
    });

    syncSpotifreeAccount({
      displayName: data.displayName,
      avatarUrl: data.avatarUrl,
      bannerUrl: data.bannerUrl,
    }).catch(() => {});



    if (user) {
      useSpotifyDataStore.setState({
        user: {
          ...user,
          display_name: data.displayName,
          images: data.avatarUrl ? [{ url: data.avatarUrl }] : user.images,
          bannerUrl: data.bannerUrl || (user as any).bannerUrl,
        } as any,
      });
    }
  };

  const handleTrackClick = (trk: any) => {
    const trackObj: Track = {
      id: trk.id,
      name: trk.name,
      duration_ms: trk.duration_ms || 180000,
      artists: [{ id: `art-${trk.artist}`, name: trk.artist }],
      album: {
        id: `alb-${trk.id}`,
        name: trk.name,
        images: [{ url: trk.image }],
      },
    };
    playTrack(trackObj);
  };

  return (
    <div className="select-none min-h-full pb-20 relative bg-[#121212] font-['SpotifyMixUI']">
      {/* Ambient Gradient Header */}
      <div
        className="px-8 pt-16 pb-8 flex items-end gap-6 relative overflow-hidden"
        style={{
          background: `linear-gradient(180deg, ${profileColor}CC 0%, ${profileColor}44 60%, #121212 100%)`,
        }}
      >
        {/* Banner image or gif if present */}
        {bannerUrl && (
          <div className="absolute inset-0 z-0 overflow-hidden">
            <img
              src={bannerUrl}
              alt="Banner de perfil"
              className="w-full h-full object-cover opacity-60"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#121212] via-black/40 to-transparent" />
          </div>
        )}

        {/* Glow */}
        <div
          className="absolute -top-32 -left-32 w-96 h-96 rounded-full opacity-35 blur-3xl pointer-events-none"
          style={{ backgroundColor: profileColor }}
        />

        {/* User Big Circular Avatar */}
        <div className="w-52 h-52 rounded-full overflow-hidden shrink-0 shadow-2xl bg-[#282828] border-4 border-black/30 flex items-center justify-center relative z-10">
          {avatarUrl ? (
            <img
              src={avatarUrl}
              alt={displayName}
              className="w-full h-full object-cover rounded-full"
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center bg-[#282828] text-white/60">
              <svg width="80" height="80" viewBox="0 0 24 24" fill="currentColor">
                <path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z" />
              </svg>
            </div>
          )}
        </div>

        {/* Profile Metadata */}
        <div className="flex flex-col gap-2 min-w-0 pb-2 relative z-10 flex-1">
          <span className="text-xs font-bold text-white uppercase tracking-wider">
            Perfil
          </span>
          <h1 className="text-5xl md:text-7xl font-black text-white tracking-tight truncate font-['SpotifyMixUITitle']">
            {displayName}
          </h1>
          <div className="flex items-center justify-between flex-wrap gap-4 mt-2">
            <div className="flex items-center gap-3 text-sm text-[#b3b3b3] font-medium">
              <span className="text-white font-semibold">{userPlaylists.length} listas públicas</span>
              <span>•</span>
              <span>{followersCount} seguidores</span>
              <span>•</span>
              <span className="text-[#1ed760] font-bold">
                {Number(totalHours) > 0 ? `${totalHours} horas escuchadas` : `${totalMinutes} min escuchados`}
              </span>
            </div>

            <button
              onClick={() => setIsEditingProfile(true)}
              className="px-4 py-1.5 rounded-full border border-white/30 text-white font-bold text-xs uppercase tracking-wider hover:border-white hover:scale-105 active:scale-95 transition-all cursor-pointer shadow-md flex items-center gap-2 bg-black/40 backdrop-blur-sm"
              title="Editar perfil"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                <path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04c.39-.39.39-1.02 0-1.41l-2.34-2.34a.9959.9959 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z" />
              </svg>
              <span>Editar perfil</span>
            </button>
          </div>
        </div>
      </div>

      {/* Main Body */}
      <div className="px-8 py-6 space-y-8">
        {/* Profile View Filter Tabs (All / Listening Stats / Public Playlists) */}
        <div className="flex items-center gap-2">
          {[
            { id: 'all', label: 'Todo' },
            { id: 'stats', label: 'Estadísticas de escucha' },
            { id: 'playlists', label: 'Listas públicas' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setProfileTab(tab.id as any)}
              className={`px-4 py-1.5 rounded-full text-xs font-bold transition-colors cursor-pointer ${
                profileTab === tab.id
                  ? 'bg-white text-black'
                  : 'bg-[#232323] text-white/90 hover:bg-[#2d2d2d]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Mobile-Parity Detailed Listening Stats Section ("Estadísticas de escucha") */}
        {(profileTab === 'all' || profileTab === 'stats') && (
          <div className="space-y-6">
            {/* Hero summary card + personality */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
              <div
                className="lg:col-span-2 relative overflow-hidden rounded-2xl p-6 flex flex-col justify-between"
                style={{ background: 'linear-gradient(135deg, #1ed760 0%, #0f7a37 48%, #0c2617 100%)' }}
              >
                <div>
                  <p className="text-xs font-bold text-black/75 uppercase tracking-wider">Esta semana</p>
                  <p className="mt-1 text-4xl md:text-5xl leading-none font-black tracking-tight text-black font-['SpotifyMixUITitle']">
                    {fmtMinutes(week.total)}
                  </p>
                  <p className="mt-2 text-xs font-semibold text-black/80">
                    {weekDiff === null
                      ? 'Tu actividad real de escucha en Spotifree'
                      : weekDiff >= 0
                      ? `+${weekDiff}% respecto a la semana pasada`
                      : `-${Math.abs(weekDiff)}% respecto a la semana pasada`}
                  </p>
                </div>
                <div className="mt-5 grid grid-cols-3 gap-3">
                  {[
                    {
                      v: totalMinutes < 60 ? `${totalMinutes} min` : `${totalHours.replace('.', ',')} h`,
                      l: 'Tiempo total',
                    },
                    { v: String(totalTracksPlayed), l: 'Canciones reproducidas' },
                    { v: String(artistTotalCount), l: 'Artistas escuchados' },
                  ].map((k) => (
                    <div key={k.l} className="rounded-xl bg-black/25 px-3.5 py-2.5">
                      <p className="text-lg font-black text-white truncate font-['SpotifyMixUITitle']">{k.v}</p>
                      <p className="text-[11px] text-white/75">{k.l}</p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-2xl bg-[#181818] border border-white/5 p-6 flex flex-col justify-between gap-4">
                <div>
                  <p className="text-[11px] font-bold text-[#b3b3b3] uppercase tracking-wider">
                    Tu personalidad de escucha
                  </p>
                  <p className="text-2xl font-black text-white mt-2 font-['SpotifyMixUITitle']">
                    {audioPersonality || 'Oyente Musical'}
                  </p>
                  <p className="text-xs text-[#b3b3b3] mt-2 leading-relaxed">
                    {parts.top
                      ? `Tu momento favorito para escuchar música es por la ${parts.top.label.toLowerCase()}.`
                      : 'Escucha canciones para descubrir tu horario y estilo dominante.'}
                  </p>
                </div>
                <div className="flex items-center gap-3 pt-2 border-t border-white/5">
                  <div className="w-10 h-10 rounded-full bg-[#1ed760]/15 text-[#1ed760] flex items-center justify-center shrink-0">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                      <path d="M12 3v10.55A4 4 0 1 0 14 17V7h4V3h-6z" />
                    </svg>
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-white truncate">Estadísticas sincronizadas</p>
                    <p className="text-[11px] text-[#a7a7a7] truncate">Guardadas en tu cuenta</p>
                  </div>
                </div>
              </div>
            </div>

            {/* 7-day interactive bars + 24-hour listening clock */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <div className="rounded-2xl bg-[#181818] border border-white/5 p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-lg font-bold text-white font-['SpotifyMixUITitle']">Últimos 7 días</h2>
                  <span className="text-xs text-[#a7a7a7]">
                    {shownDay
                      ? `${shownDay.date.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric' })}: ${fmtMinutes(shownDay.min)}`
                      : 'Haz clic en un día'}
                  </span>
                </div>
                <div className="h-40 flex items-end gap-2.5 pt-3">
                  {week.days.map((d, i) => {
                    const isToday = i === 6;
                    const pct = d.min > 0 ? Math.max(6, (d.min / week.max) * 100) : 3;
                    const picked = pickedDay === i;
                    return (
                      <button
                        key={d.key}
                        type="button"
                        onClick={() => setPickedDay(picked ? null : i)}
                        className="flex-1 h-full flex flex-col items-center justify-end gap-1.5 cursor-pointer group"
                        aria-label={`${d.label}: ${fmtMinutes(d.min)}`}
                      >
                        <div className="w-full flex-1 flex items-end">
                          <div
                            className={`w-full rounded-t-md transition-colors ${
                              picked
                                ? 'bg-white'
                                : isToday
                                ? 'bg-[#1ed760]'
                                : 'bg-[#383838] group-hover:bg-[#4c4c4c]'
                            }`}
                            style={{ height: `${pct}%` }}
                          />
                        </div>
                        <span className={`text-[11px] font-bold ${isToday ? 'text-white' : 'text-[#a7a7a7]'}`}>
                          {d.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="rounded-2xl bg-[#181818] border border-white/5 p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-lg font-bold text-white font-['SpotifyMixUITitle']">Cuándo escuchas</h2>
                  {parts.top && (
                    <span className="text-xs font-bold text-[#1ed760]">{parts.top.label}</span>
                  )}
                </div>
                <div className="flex items-end gap-1 h-16 pt-2">
                  {(hourly || new Array(24).fill(0)).map((s, h) => {
                    const max = Math.max(1, ...(hourly || [1]));
                    return (
                      <div
                        key={h}
                        className="flex-1 rounded-sm bg-[#1ed760]"
                        style={{
                          height: `${Math.max(8, (s / max) * 100)}%`,
                          opacity: s > 0 ? 0.35 + 0.65 * (s / max) : 0.14,
                        }}
                        title={`${h}:00 · ${Math.round(s / 60)} min`}
                      />
                    );
                  })}
                </div>
                <div className="flex justify-between text-[10px] text-[#727272]">
                  <span>0 h</span>
                  <span>6 h</span>
                  <span>12 h</span>
                  <span>18 h</span>
                  <span>24 h</span>
                </div>
                <div className="grid grid-cols-4 gap-2 pt-1">
                  {parts.list.map((p) => (
                    <div
                      key={p.label}
                      className={`rounded-lg px-2 py-2 text-center ${
                        parts.top?.label === p.label ? 'bg-[#1ed760]/15 text-white' : 'bg-white/[0.04] text-[#b3b3b3]'
                      }`}
                    >
                      <p className="text-[11px] font-bold">{p.label}</p>
                      <p className="text-[10px] text-[#a7a7a7]">
                        {parts.total > 0 ? `${Math.round((p.min / parts.total) * 100)}%` : '0%'}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 1. Artistas más escuchados */}
        {(profileTab === 'all' || profileTab === 'stats') && topArtists.length > 0 && (
          <div>
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-2xl font-bold text-white font-['SpotifyMixUITitle']">
                  Artistas más escuchados
                </h2>
                <p className="text-xs text-[#b3b3b3]">Visibles solo para ti en base a tu escucha real</p>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
              {topArtists.map((artist, idx) => (
                <ProfileArtistCard
                  key={artist.id || idx}
                  artist={artist}
                  idx={idx}
                  onClick={() => onSelectArtist?.(artist.name)}
                />
              ))}
            </div>
          </div>
        )}

        {/* 2. Canciones más escuchadas */}
        {(profileTab === 'all' || profileTab === 'stats') && topTracks.length > 0 && (
          <div>
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-2xl font-bold text-white font-['SpotifyMixUITitle']">
                  Canciones más escuchadas
                </h2>
                <p className="text-xs text-[#b3b3b3]">Tus temas reproducidos recientemente</p>
              </div>
            </div>

            <div className="space-y-1">
              {topTracks.map((track, idx) => (
                <div
                  key={track.id || idx}
                  onClick={() => handleTrackClick(track)}
                  className="group flex items-center justify-between p-2.5 rounded-lg hover:bg-white/10 cursor-pointer transition-colors"
                >
                  <div className="flex items-center gap-4 min-w-0">
                    <span className="text-sm font-bold text-[#b3b3b3] w-4 text-center group-hover:text-white">
                      {idx + 1}
                    </span>
                    <img
                      src={track.image || EMPTY_PLAYLIST_COVER}
                      alt={track.name}
                      onError={(e) => {
                        e.currentTarget.onerror = null;
                        e.currentTarget.src = EMPTY_PLAYLIST_COVER;
                      }}
                      className="w-11 h-11 rounded object-cover shadow bg-[#242424]"
                    />
                    <div className="flex flex-col min-w-0">
                      <span className="font-bold text-white text-sm truncate group-hover:text-[#1ed760] transition-colors">
                        {track.name}
                      </span>
                      <span className="text-xs text-[#b3b3b3] truncate mt-0.5">
                        {track.artist}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-4">
                    <span className="text-xs text-[#b3b3b3] font-['SpotifyMixUI'] tabular-nums pr-4">
                      {formatDuration(180000)}
                    </span>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleTrackClick(track);
                      }}
                      className="w-8 h-8 rounded-full bg-[#1ed760] hover:scale-106 text-black flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                      title={`Reproducir ${track.name}`}
                    >
                      <PlayNativeIcon size={14} className="text-black ml-0.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 3. Listas públicas */}
        {(profileTab === 'all' || profileTab === 'playlists') && (
        <div>
          <h2 className="text-2xl font-bold text-white mb-4 font-['SpotifyMixUITitle']">
            Listas públicas
          </h2>
          {userPlaylists.length > 0 ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
              {userPlaylists.map((pl) => {
                const cover = getPlaylistCover(pl);
                return (
                  <div
                    key={pl.id}
                    onClick={() => onSelectPlaylist?.(pl)}
                    className="p-3 rounded-md bg-[#181818] hover:bg-[#282828] transition-all cursor-pointer group flex flex-col shadow-sm hover:shadow-xl"
                  >
                    <div className="relative aspect-square w-full rounded-[4px] overflow-hidden mb-3 bg-[#242424] shadow-md">
                      {cover ? (
                        <img
                          src={cover}
                          alt={pl.name}
                          onError={onPlaylistCoverError(pl)}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-[#535353]">
                          <svg width="32" height="32" viewBox="0 0 24 24" fill="currentColor">
                            <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z" />
                          </svg>
                        </div>
                      )}
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectPlaylist?.(pl);
                        }}
                        className="absolute bottom-2 right-2 w-11 h-11 rounded-full bg-[#1ed760] hover:bg-[#1fdf64] hover:scale-106 active:scale-95 shadow-xl flex items-center justify-center opacity-0 group-hover:opacity-100 transition-all duration-200"
                        title={`Reproducir ${pl.name}`}
                      >
                        <PlayNativeIcon size={18} className="text-black ml-0.5" />
                      </button>
                    </div>
                    <p className="font-bold text-white text-sm truncate">{pl.name}</p>
                    <p className="text-xs text-[#b3b3b3] truncate mt-1">De {displayName}</p>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="text-sm text-[#b3b3b3]">No hay listas públicas todavía.</p>
          )}
        </div>
        )}
      </div>

      <EditProfileModal
        isOpen={isEditingProfile}
        onClose={() => setIsEditingProfile(false)}
        initialDisplayName={displayName}
        initialAvatarUrl={avatarUrl}
        initialBannerUrl={bannerUrl}
        onSave={handleSaveProfile}
      />
    </div>
  );
};
