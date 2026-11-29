import React, { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import {
  SpotifyLogoNativeIcon,
  HomeNativeIcon,
  HomeFilledNativeIcon,
  SearchNativeIcon,
  ExploreNativeIcon,
  ExploreFilledNativeIcon,
  InstallAppNativeIcon,
  BellNativeIcon,
  FriendsNativeIcon,
} from '../icons/SpotifyNativeIcons';
import { useUIStore } from '../../store/useUIStore';
import { useSpotifyDataStore } from '../../store/useSpotifyDataStore';
import { syncChromeSession } from '../../services/sessionSync';
import { ProfileDropdown } from './ProfileDropdown';
import { MessagesNotificationsModal } from '../modals/MessagesNotificationsModal';
import { addRecentSearch } from '../../utils/recentSearches';
import { useSharedSessionStore } from '../../services/sharedSessionService';

interface DesktopTopNavProps {
  onNavigateHome: () => void;
}

export const DesktopTopNav: React.FC<DesktopTopNavProps> = ({ onNavigateHome }) => {
  const {
    activeMainTab,
    toggleProfile,
    toggleRightSidebar,
    searchQuery,
    setSearchQuery,
    setActiveMainTab,
    openLoginModal,
  } = useUIStore();

  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const { isAuthenticated, isGuest, user } = useSpotifyDataStore();

  useEffect(() => {
    // Attempt local Chrome dev session synchronization only when developing locally (never on Capacitor APK)
    if (
      typeof window !== 'undefined' &&
      !Capacitor.isNativePlatform() &&
      (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
    ) {
      syncChromeSession().catch((err) => {
        console.warn('[DesktopTopNav] Auto session sync notice:', err);
      });
    }
  }, []);

  const handleSearchChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!isAuthenticated) {
      openLoginModal();
      return;
    }
    const val = e.target.value;
    setSearchQuery(val);
    setActiveMainTab('search');
  };

  const handleHomeClick = () => {
    setSearchQuery('');
    setActiveMainTab('home');
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('spotifree_navigate_home'));
    }
    onNavigateHome();
  };

  return (
    <header className="h-16 w-full bg-black px-4 flex items-center justify-between select-none shrink-0 z-50 relative">
      {/* Left: Spotify Circle Logo + Navigation arrows */}
      <div className="flex items-center gap-2 shrink-0 pl-1">
        <button
          onClick={handleHomeClick}
          className="text-white hover:scale-104 active:scale-96 transition-transform p-1 mr-1 cursor-pointer"
          title="Spotify"
        >
          <SpotifyLogoNativeIcon size={32} className="text-white" />
        </button>

        {/* Back and Forward history navigation buttons matching Spotify Desktop */}
        <div className="flex items-center gap-1.5 ml-1">
          <button
            type="button"
            onClick={() => {
              if (!isAuthenticated) {
                openLoginModal();
                return;
              }
              if (typeof window !== 'undefined' && window.history.length > 1) {
                window.history.back();
              } else if (activeMainTab !== 'home') {
                setActiveMainTab(activeMainTab === 'playlist' ? 'search' : 'home');
              }
            }}
            className="w-8 h-8 rounded-full bg-[#181818] hover:bg-[#282828] text-[#b3b3b3] hover:text-white flex items-center justify-center transition-all cursor-pointer active:scale-90 shadow-sm"
            title="Atrás"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
              <path d="M11.03.47a.75.75 0 0 1 0 1.06L4.56 8l6.47 6.47a.75.75 0 1 1-1.06 1.06L2.44 8 9.97.47a.75.75 0 0 1 1.06 0" />
            </svg>
          </button>
          <button
            type="button"
            onClick={() => {
              if (!isAuthenticated) {
                openLoginModal();
                return;
              }
              if (typeof window !== 'undefined') {
                window.history.forward();
              }
            }}
            className="w-8 h-8 rounded-full bg-[#181818] hover:bg-[#282828] text-[#b3b3b3] hover:text-white flex items-center justify-center transition-all cursor-pointer active:scale-90 shadow-sm"
            title="Adelante"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
              <path d="M4.97.47a.75.75 0 0 0 0 1.06L11.44 8 4.97 14.47a.75.75 0 1 0 1.06 1.06L13.56 8 6.03.47a.75.75 0 0 0-1.06 0" />
            </svg>
          </button>
        </div>
      </div>

      {/* Center: Home Button + Capsule Search Bar */}
      <div className="flex items-center gap-2 max-w-[480px] flex-1 justify-center px-2">
        {/* Circular Home Button with smooth morphing fill animation */}
        <button
          onClick={handleHomeClick}
          className="w-12 h-12 rounded-full bg-[#1f1f1f] hover:bg-[#282828] text-white flex items-center justify-center hover:scale-106 active:scale-95 transition-all shrink-0 shadow-sm relative overflow-hidden group cursor-pointer"
          title="Inicio"
        >
          {/* Outline house icon */}
          <span
            className={`absolute flex items-center justify-center transition-all duration-300 transform ${
              activeMainTab === 'home'
                ? 'opacity-0 scale-75 rotate-[-6deg]'
                : 'opacity-100 scale-100 rotate-0 text-[#b3b3b3] group-hover:text-white'
            }`}
          >
            <HomeNativeIcon size={24} />
          </span>

          {/* Filled white house icon */}
          <span
            className={`absolute flex items-center justify-center transition-all duration-300 transform ${
              activeMainTab === 'home'
                ? 'opacity-100 scale-100 rotate-0 text-white'
                : 'opacity-0 scale-75 rotate-[6deg] text-white'
            }`}
          >
            <HomeFilledNativeIcon size={24} />
          </span>
        </button>

        {/* Capsule Search Bar Matching Real Spotify */}
        <div className="h-12 flex-1 bg-[#1f1f1f] hover:bg-[#282828] focus-within:bg-[#1f1f1f] rounded-full flex items-center px-3.5 transition-colors border border-transparent focus-within:border-white/20 group min-w-[200px] relative">
          <div className="w-8 h-8 flex items-center justify-center shrink-0 mr-1.5 text-[#a7a7a7] group-hover:text-white transition-colors">
            <SearchNativeIcon size={24} />
          </div>
          <input
            type="text"
            value={searchQuery}
            onFocus={() => {
              if (!isAuthenticated) {
                openLoginModal();
                return;
              }
              setActiveMainTab('search');
            }}
            onChange={handleSearchChange}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && searchQuery.trim()) {
                addRecentSearch({
                  id: 'query-' + searchQuery.trim().toLowerCase(),
                  type: 'query',
                  title: searchQuery.trim(),
                  subtitle: 'Búsqueda',
                });
              }
            }}
            placeholder="¿Qué quieres reproducir?"
            className="w-full h-full bg-transparent text-white text-[15px] placeholder:text-[#a7a7a7] outline-none font-normal font-['SpotifyMixUI',-apple-system,BlinkMacSystemFont,system-ui,sans-serif] leading-[48px]"
          />
          <div className="h-6 w-px bg-[#3e3e3e] mx-2 shrink-0" />
          <button
            onClick={() => {
              if (!isAuthenticated) {
                openLoginModal();
                return;
              }
              setActiveMainTab('search');
            }}
            title="Explorar"
            className="text-[#a7a7a7] hover:text-white p-1 transition-colors shrink-0 relative w-8 h-8 flex items-center justify-center overflow-hidden cursor-pointer"
          >
            {/* Outline icon */}
            <span
              className={`absolute transition-all duration-300 transform ${
                activeMainTab === 'search'
                  ? 'opacity-0 scale-75'
                  : 'opacity-100 scale-100 text-[#a7a7a7] hover:text-white'
              }`}
            >
              <ExploreNativeIcon size={22} />
            </span>

            {/* Filled white icon matching Spotify Real Image 4 */}
            <span
              className={`absolute transition-all duration-300 transform ${
                activeMainTab === 'search'
                  ? 'opacity-100 scale-100 text-white'
                  : 'opacity-0 scale-75 text-white'
              }`}
            >
              <ExploreFilledNativeIcon size={22} />
            </span>
          </button>
        </div>
      </div>

      {/* Right: Descubrir Premium / Conectar, Instalar app, Bell, Friends, Avatar J */}
      <div className="flex items-center justify-end gap-2 shrink-0 relative">
        {/* Estado no autenticado o invitado: opciones limpias estilo Spotify */}
        {!isAuthenticated ? (
          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                openLoginModal();
              }}
              className="text-[#b3b3b3] hover:text-white text-sm font-bold px-3 py-1.5 transition-colors cursor-pointer"
            >
              Ayuda
            </button>
            <button
              onClick={() => openLoginModal()}
              className="bg-white hover:scale-104 active:scale-98 text-black text-xs font-bold px-4 py-2 rounded-full transition-transform shrink-0 shadow-sm flex items-center justify-center cursor-pointer"
              title="Iniciar sesión"
            >
              <span>Iniciar sesión</span>
            </button>
          </div>
        ) : isGuest && (
          <div className="flex items-center gap-2">
            <button
              onClick={() => openLoginModal()}
              className="bg-white hover:scale-104 active:scale-98 text-black text-xs font-bold px-3.5 py-2 rounded-full transition-transform shrink-0 shadow-sm flex items-center justify-center cursor-pointer"
              title="Crear cuenta para sincronizar tus listas y canciones"
            >
              <span>Crear cuenta</span>
            </button>
          </div>
        )}

        {/* Instalar app */}
        <a
          href="/instalar.html"
          className="flex items-center gap-2 text-[#b3b3b3] hover:text-white hover:scale-104 transition-all py-1 px-2 shrink-0 font-bold text-sm no-underline"
          title="Instalar app"
        >
          <InstallAppNativeIcon size={16} className="text-[#b3b3b3] group-hover:text-white" />
          <span>Instalar app</span>
        </a>

        {/* Novedades (Bell) */}
        <button
          onClick={() => {
            if (!isAuthenticated) {
              openLoginModal();
              return;
            }
            setIsNotificationsOpen(true);
          }}
          className="w-8 h-8 rounded-full flex items-center justify-center text-[#b3b3b3] hover:text-white hover:bg-white/10 hover:scale-104 transition-all shrink-0 cursor-pointer"
          title="Novedades y Mensajes"
        >
          <BellNativeIcon size={16} />
        </button>

        {/* Sesión compartida (3 humanitos) */}
        <button
          onClick={() => {
            if (!isAuthenticated) {
              openLoginModal();
              return;
            }
            toggleRightSidebar('friends');
          }}
          className={`w-8 h-8 rounded-full flex items-center justify-center transition-all shrink-0 relative cursor-pointer ${
            useSharedSessionStore((s) => s.isInSession)
              ? 'bg-[#1ed760] text-black shadow shadow-[#1ed760]/30 hover:scale-105'
              : 'text-[#b3b3b3] hover:text-white hover:bg-white/10 hover:scale-104'
          }`}
          title="Sesión compartida"
        >
          <FriendsNativeIcon size={16} />
          {useSharedSessionStore((s) => s.isInSession) && (
            <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-[#1ed760] border-2 border-black animate-pulse" />
          )}
        </button>

        {/* User avatar & Profile dropdown (rendered for authenticated, guest, and visitor users) */}
        <button
          onClick={() => {
            if (!isAuthenticated) {
              openLoginModal();
              return;
            }
            toggleProfile();
          }}
          className="w-12 h-12 rounded-full bg-[#1f1f1f] hover:scale-104 active:scale-96 transition-transform flex items-center justify-center p-2 relative cursor-pointer shrink-0"
          title={isGuest ? 'Modo Invitado / Ajustes' : isAuthenticated ? (user?.display_name || 'Perfil') : 'Iniciar sesión'}
        >
          {isAuthenticated && !isGuest && user?.images && user.images.length > 0 && user.images[0]?.url ? (
            <img
              src={user.images[0].url}
              alt={user?.display_name || 'Usuario'}
              className="w-8 h-8 rounded-full object-cover shadow"
            />
          ) : (
            <span className={`w-8 h-8 rounded-full ${isGuest ? 'bg-[#333] text-white font-bold' : isAuthenticated ? 'bg-[#ff6437] text-black font-bold' : 'bg-[#333] text-[#b3b3b3] hover:text-white'} flex items-center justify-center text-sm shadow`}>
              {isGuest ? 'I' : isAuthenticated ? (user?.display_name || 'U').charAt(0).toUpperCase() : (
                <svg width="18" height="18" viewBox="0 0 16 16" fill="currentColor">
                  <path d="M8 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm2-3a2 2 0 1 1-4 0 2 2 0 0 1 4 0zm4 8c0 1-1 1-1 1H3s-1 0-1-1 1-4 6-4 6 3 6 4zm-1-.004c-.001-.246-.154-.986-.832-1.664C11.516 10.68 10.289 10 8 10c-2.29 0-3.516.68-4.168 1.332-.678.678-.83 1.418-.832 1.664h10z" />
                </svg>
              )}
            </span>
          )}
        </button>

        {/* Profile Dropdown */}
        <ProfileDropdown />
      </div>

      <MessagesNotificationsModal
        isOpen={isNotificationsOpen}
        onClose={() => setIsNotificationsOpen(false)}
      />
    </header>
  );
};
