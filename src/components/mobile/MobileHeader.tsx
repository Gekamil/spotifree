import React from 'react';
import { useSpotifyDataStore } from '../../store/useSpotifyDataStore';
import { useUIStore } from '../../store/useUIStore';
import { handleImageError } from '../../utils/imageFallback';
import { CloudSyncSpinnerIndicator } from '../common/CloudSyncSpinnerIndicator';

export type HomeFilterTab = 'todo' | 'musica';

interface MobileHeaderProps {
  activeTab: HomeFilterTab;
  onTabChange: (tab: HomeFilterTab) => void;
  onOpenProfile?: () => void;
  onOpenDrawer?: () => void;
  onOpenSettings?: () => void;
  onOpenNotifications?: () => void;
}

export const MobileHeader: React.FC<MobileHeaderProps> = ({
  activeTab,
  onTabChange,
  onOpenProfile,
  onOpenDrawer,
}) => {
  const { user, isAuthenticated } = useSpotifyDataStore();

  const handleAvatarClick = () => {
    if (!isAuthenticated) {
      useUIStore.getState().openLoginModal();
      return;
    }
    if (onOpenDrawer) onOpenDrawer();
    else if (onOpenProfile) onOpenProfile();
  };

  // Check user image, or custom profile image per active account
  const activeId = user?.id || (typeof window !== 'undefined' ? window.localStorage.getItem('spotifree_active_user_id') : '') || 'default';
  let customAvatar: string | undefined;
  if (typeof window !== 'undefined') {
    try {
      const saved = window.localStorage.getItem(`spotifree_custom_profile_${activeId}`) || window.localStorage.getItem('spotifree_custom_profile');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.avatarUrl) customAvatar = parsed.avatarUrl;
      }
    } catch {}
  }

  const avatarUrl = customAvatar || user?.images?.[0]?.url;
  const initial = (user?.display_name || 'J').charAt(0).toUpperCase();

  const pills: Array<{ id: HomeFilterTab; label: string }> = [
    { id: 'todo', label: 'Todos' },
    { id: 'musica', label: 'Música' },
  ];

  return (
    <header
      className="sticky top-0 z-30 px-3 sm:px-4 pt-0.5 pb-1 flex items-center gap-2.5 select-none font-['SpotifyMixUI'] w-full max-w-full overflow-hidden"
    >
      {/* 1. Left: Profile Avatar (Tapping opens the Spotify Left Drawer) */}
      <button
        type="button"
        onClick={handleAvatarClick}
        className="w-8 h-8 rounded-full bg-[#535353] text-white shrink-0 overflow-hidden flex items-center justify-center cursor-pointer active:scale-95 transition-transform"
        title={isAuthenticated ? user?.display_name : 'Menú de perfil y ajustes'}
        aria-label="Abrir perfil y configuración"
      >
        {avatarUrl ? (
          <img
            src={avatarUrl}
            alt={user?.display_name || 'Usuario'}
            onError={handleImageError}
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
        ) : (
          <span className="text-xs font-bold text-white leading-none">
            {initial}
          </span>
        )}
      </button>

      {/* 2. Center/Right: Spotify Filter Pills (Todos, Música - horizontally scrollable) */}
      <div className="flex items-center gap-2 min-w-0 flex-1 overflow-x-auto scrollbar-none py-0.5 pr-2">
        {pills.map((p) => {
          const isActive = activeTab === p.id;
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => onTabChange(p.id)}
              className={`h-8 px-3.5 rounded-full text-xs font-bold transition-all shrink-0 cursor-pointer ${
                isActive
                  ? 'bg-[#1ed760] text-black shadow-sm font-bold'
                  : 'bg-[#242424] text-white hover:bg-[#2e2e2e] font-semibold'
              }`}
            >
              {p.label}
            </button>
          );
        })}
      </div>

      <CloudSyncSpinnerIndicator className="ml-auto" />
    </header>
  );
};
