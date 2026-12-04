import React from 'react';
import { useUIStore } from '../../store/useUIStore';
import { APP_VERSION } from '../../data/changelog';

export const DesktopLicenseView: React.FC = () => {
  const { setActiveMainTab } = useUIStore();

  return (
    <div className="select-none min-h-full pb-24 bg-[#121212] px-8 pt-6 space-y-8 font-['SpotifyMixUI',-apple-system,BlinkMacSystemFont,system-ui,sans-serif] spf-page-enter">
      {/* Top Bar Navigation */}
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => setActiveMainTab('home')}
          className="w-8 h-8 rounded-full bg-black/60 hover:bg-black text-[#b3b3b3] hover:text-white flex items-center justify-center transition-all cursor-pointer"
          title="Volver al inicio"
          aria-label="Volver al inicio"
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
            <path d="M11.03.47a.75.75 0 0 1 0 1.06L4.56 8l6.47 6.47a.75.75 0 1 1-1.06 1.06L2.44 8 9.97.47a.75.75 0 0 1 1.06 0" />
          </svg>
        </button>
        <span className="text-xs font-bold text-[#b3b3b3] tracking-wider uppercase">
          Licencia, descargas y privacidad
        </span>
      </div>

      {/* Hero Header */}
      <div className="space-y-3 border-b border-white/10 pb-6">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#1ed760]/15 text-[#1ed760] text-xs font-bold tracking-wide">
          <span>AGPL-3.0-only</span>
          <span>•</span>
          <span>v{APP_VERSION}</span>
        </div>
        <h1 className="text-3xl lg:text-4xl font-black text-white tracking-tight font-['SpotifyMixUITitle']">
          Licencia y transparencia de Spotifree
        </h1>
        <p className="text-sm text-[#b3b3b3] max-w-3xl leading-relaxed">
          Spotifree es un proyecto de software libre desarrollado sin ánimo de lucro bajo la licencia{' '}
          <strong className="text-white">GNU Affero General Public License v3.0 (AGPL-3.0)</strong>. Todo el código fuente, las compilaciones de Android y la documentación están disponibles públicamente en GitHub.
        </p>
      </div>

      {/* Core Information Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* License Summary Card */}
        <section className="bg-[#181818] rounded-xl p-6 border border-white/[0.06] space-y-4">
          <div className="space-y-1">
            <h2 className="text-lg font-bold text-white font-['SpotifyMixUITitle']">
              GNU Affero General Public License v3.0
            </h2>
            <p className="text-xs text-[#a7a7a7]">
              Licencia oficial del repositorio Gekamil/spotifree
            </p>
          </div>
          <ul className="space-y-2.5 text-sm text-[#d4d4d4] leading-relaxed list-disc pl-5">
            <li>
              <strong className="text-white">Uso y estudio libres:</strong> puedes ejecutar, estudiar y adaptar el proyecto para uso personal o educativo sin coste ni suscripciones.
            </li>
            <li>
              <strong className="text-white">Copyleft en red (AGPLv3):</strong> si modificas el código y lo despliegas en un servidor público o lo redistribuyes, debes mantener la misma licencia AGPL-3.0 y ofrecer acceso al código fuente completo.
            </li>
            <li>
              <strong className="text-white">Sin garantía:</strong> el software se entrega tal cual, sin garantías explícitas ni implícitas conforme a los términos de la Free Software Foundation.
            </li>
          </ul>
          <div className="pt-2 flex flex-wrap gap-3">
            <a
              href="https://github.com/Gekamil/spotifree/blob/main/LICENSE"
              target="_blank"
              rel="noopener noreferrer"
              className="px-4 py-2 rounded-full bg-white text-black hover:scale-[1.03] active:scale-95 text-xs font-bold transition-transform no-underline inline-flex items-center gap-2"
            >
              <span>Ver archivo LICENSE en GitHub</span>
            </a>
            <a
              href="https://github.com/Gekamil/spotifree"
              target="_blank"
              rel="noopener noreferrer"
              className="px-4 py-2 rounded-full border border-white/25 hover:border-white text-white text-xs font-bold transition-colors no-underline inline-flex items-center gap-2"
            >
              <span>Repositorio completo</span>
            </a>
          </div>
        </section>

        {/* Privacy & Local Data Card */}
        <section className="bg-[#181818] rounded-xl p-6 border border-white/[0.06] space-y-4">
          <div className="space-y-1">
            <h2 className="text-lg font-bold text-white font-['SpotifyMixUITitle']">
              Privacidad y almacenamiento local
            </h2>
            <p className="text-xs text-[#a7a7a7]">
              Control total sobre tu sesión, listas y archivos offline
            </p>
          </div>
          <ul className="space-y-2.5 text-sm text-[#d4d4d4] leading-relaxed list-disc pl-5">
            <li>
              <strong className="text-white">Sesión local:</strong> tu cookie <span className="font-mono text-white">sp_dc</span>, cola, ajustes de ecualizador e historial reciente se guardan localmente en tu navegador o dispositivo.
            </li>
            <li>
              <strong className="text-white">Sin publicidad ni venta de datos:</strong> no hay anuncios ni perfiles comerciales sobre tu biblioteca musical.
            </li>
            <li>
              <strong className="text-white">Sincronización opcional:</strong> si conectas tu cuenta o usas caché sin conexión, puedes borrar tus datos locales o revisar la sesión en cualquier momento desde Ajustes.
            </li>
          </ul>
          <div className="pt-2 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => setActiveMainTab('settings')}
              className="px-4 py-2 rounded-full bg-[#242424] hover:bg-[#303030] text-white text-xs font-bold transition-colors cursor-pointer"
            >
              Abrir Ajustes y Almacenamiento
            </button>
            <button
              type="button"
              onClick={() => setActiveMainTab('guide')}
              className="px-4 py-2 rounded-full border border-white/25 hover:border-white text-white text-xs font-bold transition-colors cursor-pointer"
            >
              Guía de conexión sp_dc
            </button>
          </div>
        </section>

        {/* Downloads & Platforms Card */}
        <section className="bg-[#181818] rounded-xl p-6 border border-white/[0.06] space-y-4">
          <div className="space-y-1">
            <h2 className="text-lg font-bold text-white font-['SpotifyMixUITitle']">
              Descargas oficiales e instalación
            </h2>
            <p className="text-xs text-[#a7a7a7]">
              Android APK, Ordenador (PWA), iPhone y biblioteca offline
            </p>
          </div>
          <p className="text-sm text-[#b3b3b3] leading-relaxed">
            Accede a la guía paso a paso para instalar Spotifree en cualquier dispositivo o descarga la última versión compilada directamente desde GitHub Releases.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
            <a
              href="/instalar.html#android"
              target="_blank"
              rel="noopener noreferrer"
              className="p-3 rounded-lg bg-[#222222] hover:bg-[#2a2a2a] border border-white/5 transition-colors no-underline block"
            >
              <span className="block text-xs font-bold text-white">Android (APK y coche)</span>
              <span className="block text-[11px] text-[#a7a7a7] mt-0.5">Guía de instalación y Android Auto</span>
            </a>
            <a
              href="https://github.com/Gekamil/spotifree/releases/tag/android-latest"
              target="_blank"
              rel="noopener noreferrer"
              className="p-3 rounded-lg bg-[#222222] hover:bg-[#2a2a2a] border border-white/5 transition-colors no-underline block"
            >
              <span className="block text-xs font-bold text-[#1ed760]">Descarga directa APK</span>
              <span className="block text-[11px] text-[#a7a7a7] mt-0.5">Último lanzamiento en GitHub</span>
            </a>
            <a
              href="/instalar.html#pc"
              target="_blank"
              rel="noopener noreferrer"
              className="p-3 rounded-lg bg-[#222222] hover:bg-[#2a2a2a] border border-white/5 transition-colors no-underline block"
            >
              <span className="block text-xs font-bold text-white">Ordenador (Chrome / Edge)</span>
              <span className="block text-[11px] text-[#a7a7a7] mt-0.5">Aplicación independiente de escritorio</span>
            </a>
            <button
              type="button"
              onClick={() => setActiveMainTab('local')}
              className="p-3 rounded-lg bg-[#222222] hover:bg-[#2a2a2a] border border-white/5 transition-colors text-left cursor-pointer"
            >
              <span className="block text-xs font-bold text-white">Archivos locales</span>
              <span className="block text-[11px] text-[#a7a7a7] mt-0.5">Tu música almacenada en este equipo</span>
            </button>
          </div>
        </section>

        {/* Credits & Legal Notice Card */}
        <section className="bg-[#181818] rounded-xl p-6 border border-white/[0.06] space-y-4">
          <div className="space-y-1">
            <h2 className="text-lg font-bold text-white font-['SpotifyMixUITitle']">
              Autoría y aviso de marcas
            </h2>
            <p className="text-xs text-[#a7a7a7]">
              Proyecto independiente creado por Jorge Pérez (@Gekamil)
            </p>
          </div>
          <p className="text-sm text-[#b3b3b3] leading-relaxed">
            Spotifree no está afiliado, patrocinado ni respaldado por Spotify AB. Todos los nombres comerciales, carátulas, créditos musicales y fechas de gira mostrados pertenecen a sus respectivos autores y titulares de derechos.
          </p>
          <div className="pt-2 border-t border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs text-[#a7a7a7]">
            <span>Autor: Jorge Pérez (@Gekamil)</span>
            <span>Versión v{APP_VERSION} · AGPL-3.0</span>
          </div>
        </section>
      </div>
    </div>
  );
};
