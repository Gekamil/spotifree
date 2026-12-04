import React from 'react';
import { useUIStore } from '../../store/useUIStore';
import { APP_VERSION } from '../../data/changelog';
import { InstallAppNativeIcon } from '../icons/SpotifyNativeIcons';

export const DesktopFooter: React.FC = () => {
  const { setActiveMainTab } = useUIStore();

  const openInternalPage = (tab: 'license' | 'guide' | 'settings' | 'local' | 'dj') => {
    setActiveMainTab(tab);
  };

  return (
    <footer
      aria-label="Pie de página de Spotifree"
      className="mt-14 pt-10 pb-8 font-['SpotifyMixUI',-apple-system,BlinkMacSystemFont,system-ui,sans-serif] select-none"
    >
      {/* Upper multi-column links + circular icon buttons on the right (Spotify Desktop layout) */}
      <div className="flex flex-col md:flex-row justify-between gap-10 pb-10">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-8 flex-1 max-w-[760px]">
          {/* Column 1: Spotifree */}
          <div className="space-y-2.5">
            <h3 className="text-[15px] font-bold text-white">Spotifree</h3>
            <ul className="space-y-2 text-[14px] text-[#a7a7a7]">
              <li>
                <button
                  type="button"
                  onClick={() => openInternalPage('license')}
                  className="hover:text-white hover:underline text-left cursor-pointer transition-colors"
                >
                  Acerca del proyecto
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => openInternalPage('settings')}
                  className="hover:text-white hover:underline text-left cursor-pointer transition-colors"
                >
                  Novedades y versiones
                </button>
              </li>
              <li>
                <a
                  href="https://github.com/Gekamil/spotifree"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:text-white hover:underline transition-colors inline-block"
                >
                  Código fuente
                </a>
              </li>
            </ul>
          </div>

          {/* Column 2: Descargas */}
          <div className="space-y-2.5">
            <h3 className="text-[15px] font-bold text-white">Descargas</h3>
            <ul className="space-y-2 text-[14px] text-[#a7a7a7]">
              <li>
                <a
                  href="/instalar.html#android"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:text-white hover:underline transition-colors inline-block"
                >
                  App para Android (APK)
                </a>
              </li>
              <li>
                <a
                  href="/instalar.html#pc"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:text-white hover:underline transition-colors inline-block"
                >
                  App para ordenador
                </a>
              </li>
              <li>
                <a
                  href="/instalar.html#iphone"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:text-white hover:underline transition-colors inline-block"
                >
                  Instalar en iPhone
                </a>
              </li>
              <li>
                <a
                  href="https://github.com/Gekamil/spotifree/releases/tag/android-latest"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:text-white hover:underline transition-colors inline-block"
                >
                  Último APK en GitHub
                </a>
              </li>
            </ul>
          </div>

          {/* Column 3: Recursos útiles */}
          <div className="space-y-2.5">
            <h3 className="text-[15px] font-bold text-white">Enlaces útiles</h3>
            <ul className="space-y-2 text-[14px] text-[#a7a7a7]">
              <li>
                <button
                  type="button"
                  onClick={() => openInternalPage('guide')}
                  className="hover:text-white hover:underline text-left cursor-pointer transition-colors"
                >
                  Conectar cuenta (sp_dc)
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => openInternalPage('local')}
                  className="hover:text-white hover:underline text-left cursor-pointer transition-colors"
                >
                  Archivos locales
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => openInternalPage('dj')}
                  className="hover:text-white hover:underline text-left cursor-pointer transition-colors"
                >
                  Tu DJ personal
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => openInternalPage('settings')}
                  className="hover:text-white hover:underline text-left cursor-pointer transition-colors"
                >
                  Ajustes y audio
                </button>
              </li>
            </ul>
          </div>

          {/* Column 4: Licencia */}
          <div className="space-y-2.5">
            <h3 className="text-[15px] font-bold text-white">Licencia</h3>
            <ul className="space-y-2 text-[14px] text-[#a7a7a7]">
              <li>
                <button
                  type="button"
                  onClick={() => openInternalPage('license')}
                  className="hover:text-white hover:underline text-left cursor-pointer transition-colors"
                >
                  Licencia AGPL-3.0
                </button>
              </li>
              <li>
                <a
                  href="https://github.com/Gekamil/spotifree/blob/main/LICENSE"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:text-white hover:underline transition-colors inline-block"
                >
                  Texto oficial LICENSE
                </a>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => openInternalPage('license')}
                  className="hover:text-white hover:underline text-left cursor-pointer transition-colors"
                >
                  Privacidad y datos
                </button>
              </li>
            </ul>
          </div>
        </div>

        {/* Top-Right Circular Action Buttons (matching Spotify's social circles) */}
        <div className="flex items-start gap-3 shrink-0">
          <a
            href="https://github.com/Gekamil/spotifree"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Repositorio de Spotifree en GitHub"
            title="GitHub · Gekamil/spotifree"
            className="w-10 h-10 rounded-full bg-[#292929] hover:bg-[#535353] text-white flex items-center justify-center transition-colors"
          >
            <svg width="18" height="18" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
              <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
            </svg>
          </a>

          <a
            href="/instalar.html"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Instalar o descargar Spotifree"
            title="Descargas e instalación"
            className="w-10 h-10 rounded-full bg-[#292929] hover:bg-[#535353] text-white flex items-center justify-center transition-colors"
          >
            <InstallAppNativeIcon size={17} />
          </a>

          <button
            type="button"
            onClick={() => openInternalPage('license')}
            aria-label="Licencia AGPL-3.0 de Spotifree"
            title="Licencia y privacidad"
            className="w-10 h-10 rounded-full bg-[#292929] hover:bg-[#535353] text-white flex items-center justify-center transition-colors cursor-pointer"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
              <path d="M8 1.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13M0 8a8 8 0 1 1 16 0A8 8 0 0 1 0 8m8.75-3.25a.75.75 0 1 1-1.5 0 .75.75 0 0 1 1.5 0M7.25 7h1.5v5h-1.5z" />
            </svg>
          </button>
        </div>
      </div>

      {/* Bottom Legal & Quick Links Row */}
      <div className="border-t border-white/10 pt-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-[13px] text-[#a7a7a7]">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <button
            type="button"
            onClick={() => openInternalPage('license')}
            className="hover:text-white cursor-pointer transition-colors"
          >
            Licencia AGPL-3.0
          </button>
          <button
            type="button"
            onClick={() => openInternalPage('license')}
            className="hover:text-white cursor-pointer transition-colors"
          >
            Privacidad y datos locales
          </button>
          <a
            href="/instalar.html"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-white transition-colors"
          >
            Descargas
          </a>
          <button
            type="button"
            onClick={() => openInternalPage('guide')}
            className="hover:text-white cursor-pointer transition-colors"
          >
            Guía sp_dc
          </button>
          <a
            href="https://github.com/Gekamil/spotifree"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-white transition-colors"
          >
            GitHub
          </a>
        </div>
        <span className="shrink-0 text-[#a7a7a7]">
          © 2026 Spotifree · Open Source (v{APP_VERSION})
        </span>
      </div>
    </footer>
  );
};
