import React, { useState } from 'react';
import { useSpotifyDataStore } from '../../store/useSpotifyDataStore';
import { useStatsStore } from '../../store/useStatsStore';
import { useShallow } from 'zustand/react/shallow';
import type { Playlist } from '../../types/spotify';
import { PlayNativeIcon } from '../icons/SpotifyNativeIcons';
import { resolveVibrantColor } from '../../utils/spotifyColor';
import { EditProfileModal } from '../common/EditProfileModal';
import { ListeningStatsExperience } from '../common/ListeningStatsExperience';
import { syncUserProfileToServer } from '../../utils/userAccounts';
import { syncSpotifreeAccount } from '../../services/spotifreeAuth';
import { getPlaylistCover, onPlaylistCoverError } from '../../utils/playlistCover';

interface DesktopProfileViewProps {
  onSelectPlaylist?: (playlist: Playlist) => void;
  onSelectArtist?: (artistName: string) => void;
}

export const DesktopProfileView: React.FC<DesktopProfileViewProps> = ({
  onSelectPlaylist,
  onSelectArtist,
}) => {
  const { user, playlists } = useSpotifyDataStore(
    useShallow((s) => ({
      user: s.user,
      playlists: s.playlists,
    }))
  );
  const totalSeconds = useStatsStore((s) => s.totalSeconds);

  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [profileTab, setProfileTab] = useState<'all' | 'stats' | 'playlists'>('all');

  const userPlaylists = playlists.filter(
    (p) => !p.id.includes('collection:tracks') && p.id !== 'liked-songs' && p.type !== 'folder'
  );

  const totalMinutes = Math.floor(totalSeconds / 60);
  const totalHours = (totalMinutes / 60).toFixed(1);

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

        {/* Listening Stats Experience ("Estadísticas de escucha") */}
        {(profileTab === 'all' || profileTab === 'stats') && (
          <section
            aria-label="Estadísticas de escucha: Esta semana, Últimos 7 días, Cuándo escuchas, Tu personalidad de escucha"
          >
            <ListeningStatsExperience onSelectArtist={onSelectArtist} variant="desktop" />
          </section>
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
