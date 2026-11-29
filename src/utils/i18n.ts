import { create } from 'zustand';

export type Language = 'es' | 'en' | 'fr';

export const TRANSLATIONS = {
  es: {
    // Navigation
    home: 'Inicio',
    search: 'Buscar',
    library: 'Tu biblioteca',
    create: 'Crear',
    recents: 'Recientes',
    playlists: 'Playlists',
    artists: 'Artistas',
    albums: 'Álbumes',
    downloaded: 'Descargas',
    downloads: 'Descargado',
    settings: 'Configuración',
    profile: 'Perfil',
    logout: 'Cerrar sesión',
    login: 'Iniciar sesión',
    back: 'Atrás',
    all: 'Todo',
    music: 'Música',

    // Library
    likedSongs: 'Canciones que te gustan',
    likedSongsSubtitle: 'Playlist • {count} canciones',
    playlist: 'Playlist',
    artist: 'Artista',
    album: 'Álbum',
    folder: 'Carpeta',
    searchInLibrary: 'Buscar en tu biblioteca',
    addToLibrary: 'Añadir a tu biblioteca',
    importMusicTitle: 'Importa tu música desde otras aplicaciones',
    importMusicSubtitle: 'Trae tus listas, canciones y artistas.',
    importLibraryBtn: 'Importar biblioteca',
    deleteFromLibrary: 'Eliminar de tu biblioteca',
    editPlaylist: 'Editar playlist',
    share: 'Compartir',
    confirmDelete: '¿Seguro que quieres eliminar esta lista?',
    deletedFromLibraryToast: 'Se ha eliminado de tu biblioteca',

    // DJ & Player
    djTitle: 'DJ',
    djMadeForYou: 'Playlist • Hecho para ti',
    djQueue: 'Cola del DJ',
    djSessionLive: 'Sesión en vivo',
    djQueueSongs: 'Cola del DJ • {count} canciones',
    djListening: 'Escuchando...',
    djVoiceSelectorTitle: 'Voz de la Inteligencia Artificial (DJ)',
    djVoiceSelectorSubtitle: 'Elige la personalidad y el modelo de voz que utilizará tu DJ personal para presentar tus sesiones.',
    testVoice: 'Probar voz',
    speaking: 'Hablando...',
    askDJPlaceholder: 'Pídeme lo que quieras escuchar: géneros, estados de ánimo o artistas.',
    djThinking: 'Sintonizando el ritmo...',
    nowPlaying: 'Sonando',
    queue: 'Cola',
    lyrics: 'Letras',
    officialVideo: 'Vídeo oficial',
    addToPlaylist: 'Añadir a playlist',
    newPlaylist: 'Nueva playlist',
    done: 'Hecho',
    savedToPlaylists: 'Guardado en tus playlists',
    removedFromPlaylists: 'Eliminado de tus playlists',

    // Settings
    languageTitle: 'Idioma',
    languageSubtitle: 'Selecciona tu idioma preferido para la interfaz.',
    storageTitle: 'Almacenamiento y Caché',
    storageSubtitle: 'Caché de canciones y portadas guardadas.',
    clearCache: 'Borrar caché',
    cacheCleared: '¡Caché borrada!',
    playbackTitle: 'Reproducción',
    normalizeVolume: 'Normalizar el volumen',
    normalizeVolumeSubtitle: 'Establece el mismo nivel sonoro para todas las canciones.',
    gaplessPlayback: 'Reproducción sin pausas',
    gaplessSubtitle: 'Transición continua sin silencios entre pistas.',
    crossfade: 'Fundido entre canciones',
    equalizer: 'Ecualizador de audio',
    musicVideos: 'Vídeos musicales',
    canvas: 'Canvas',
  },
  en: {
    // Navigation
    home: 'Home',
    search: 'Search',
    library: 'Your Library',
    create: 'Create',
    recents: 'Recents',
    playlists: 'Playlists',
    artists: 'Artists',
    albums: 'Albums',
    downloaded: 'Downloaded',
    downloads: 'Downloads',
    settings: 'Settings',
    profile: 'Profile',
    logout: 'Log out',
    login: 'Log in',
    back: 'Back',
    all: 'All',
    music: 'Music',

    // Library
    likedSongs: 'Liked Songs',
    likedSongsSubtitle: 'Playlist • {count} songs',
    playlist: 'Playlist',
    artist: 'Artist',
    album: 'Album',
    folder: 'Folder',
    searchInLibrary: 'Search in Your Library',
    addToLibrary: 'Add to Your Library',
    importMusicTitle: 'Import your music from other apps',
    importMusicSubtitle: 'Bring your playlists, tracks and artists.',
    importLibraryBtn: 'Import library',
    deleteFromLibrary: 'Remove from Your Library',
    editPlaylist: 'Edit playlist',
    share: 'Share',
    confirmDelete: 'Are you sure you want to delete this playlist?',
    deletedFromLibraryToast: 'Removed from Your Library',

    // DJ & Player
    djTitle: 'DJ',
    djMadeForYou: 'Playlist • Made for you',
    djQueue: 'DJ Queue',
    djSessionLive: 'Live session',
    djQueueSongs: 'DJ Queue • {count} songs',
    djListening: 'Listening...',
    djVoiceSelectorTitle: 'AI DJ Voice',
    djVoiceSelectorSubtitle: 'Choose the personality and voice model your personal DJ will use to introduce your sessions.',
    testVoice: 'Test voice',
    speaking: 'Speaking...',
    askDJPlaceholder: 'Ask me what you want to hear: genres, moods, or artists.',
    djThinking: 'Tuning the mix...',
    nowPlaying: 'Now Playing',
    queue: 'Queue',
    lyrics: 'Lyrics',
    officialVideo: 'Official video',
    addToPlaylist: 'Add to playlist',
    newPlaylist: 'New playlist',
    done: 'Done',
    savedToPlaylists: 'Saved to your playlists',
    removedFromPlaylists: 'Removed from your playlists',

    // Settings
    languageTitle: 'Language',
    languageSubtitle: 'Choose your preferred language for the interface.',
    storageTitle: 'Storage & Cache',
    storageSubtitle: 'Cached songs and offline album artwork.',
    clearCache: 'Clear cache',
    cacheCleared: 'Cache cleared!',
    playbackTitle: 'Playback',
    normalizeVolume: 'Normalize volume',
    normalizeVolumeSubtitle: 'Sets the same volume level for all tracks.',
    gaplessPlayback: 'Gapless playback',
    gaplessSubtitle: 'Continuous transition without silence between tracks.',
    crossfade: 'Crossfade',
    equalizer: 'Audio equalizer',
    musicVideos: 'Music videos',
    canvas: 'Canvas',
  },
  fr: {
    // Navigation
    home: 'Accueil',
    search: 'Rechercher',
    library: 'Votre bibliothèque',
    create: 'Créer',
    recents: 'Récents',
    playlists: 'Playlists',
    artists: 'Artistes',
    albums: 'Albums',
    downloaded: 'Téléchargé',
    downloads: 'Téléchargements',
    settings: 'Paramètres',
    profile: 'Profil',
    logout: 'Déconnexion',
    login: 'Se connecter',
    back: 'Retour',
    all: 'Tout',
    music: 'Musique',

    // Library
    likedSongs: 'Titres likés',
    likedSongsSubtitle: 'Playlist • {count} titres',
    playlist: 'Playlist',
    artist: 'Artiste',
    album: 'Album',
    folder: 'Dossier',
    searchInLibrary: 'Rechercher dans votre bibliothèque',
    addToLibrary: 'Ajouter à votre bibliothèque',
    importMusicTitle: 'Importez votre musique depuis d\'autres applications',
    importMusicSubtitle: 'Importez vos playlists, titres et artistes.',
    importLibraryBtn: 'Importer la bibliothèque',
    deleteFromLibrary: 'Supprimer de votre bibliothèque',
    editPlaylist: 'Modifier la playlist',
    share: 'Partager',
    confirmDelete: 'Voulez-vous vraiment supprimer cette playlist ?',
    deletedFromLibraryToast: 'Supprimé de votre bibliothèque',

    // DJ & Player
    djTitle: 'DJ',
    djMadeForYou: 'Playlist • Fait pour vous',
    djQueue: 'File d\'attente DJ',
    djSessionLive: 'Session en direct',
    djQueueSongs: 'File d\'attente DJ • {count} titres',
    djListening: 'À l\'écoute...',
    djVoiceSelectorTitle: 'Voix du DJ IA',
    djVoiceSelectorSubtitle: 'Choisissez la personnalité et le modèle vocal que votre DJ personnel utilisera pour présenter vos sessions.',
    testVoice: 'Tester la voix',
    speaking: 'En train de parler...',
    askDJPlaceholder: 'Demandez ce que vous souhaitez écouter : genres, ambiances ou artistes.',
    djThinking: 'Préparation du mix...',
    nowPlaying: 'En cours de lecture',
    queue: 'File d\'attente',
    lyrics: 'Paroles',
    officialVideo: 'Clip officiel',
    addToPlaylist: 'Ajouter à la playlist',
    newPlaylist: 'Nouvelle playlist',
    done: 'Terminé',
    savedToPlaylists: 'Enregistré dans vos playlists',
    removedFromPlaylists: 'Supprimé de vos playlists',

    // Settings
    languageTitle: 'Langue',
    languageSubtitle: 'Choisissez votre langue préférée pour l\'interface.',
    storageTitle: 'Stockage et Cache',
    storageSubtitle: 'Titres mis en cache et pochettes enregistrées.',
    clearCache: 'Vider le cache',
    cacheCleared: 'Cache vidé !',
    playbackTitle: 'Lecture',
    normalizeVolume: 'Normaliser le volume',
    normalizeVolumeSubtitle: 'Applique le même niveau sonore à tous les titres.',
    gaplessPlayback: 'Lecture en continu',
    gaplessSubtitle: 'Transition continue sans silence entre les morceaux.',
    crossfade: 'Fondu enchaîné',
    equalizer: 'Égaliseur audio',
    musicVideos: 'Clips musicaux',
    canvas: 'Canvas',
  },
} as const;

export type TranslationKey = keyof typeof TRANSLATIONS.es;

export const SPANISH_TIMEZONES = [
  'Europe/Madrid',
  'Atlantic/Canary',
  'Europe/Ceuta',
  'America/Mexico_City',
  'America/Cancun',
  'America/Merida',
  'America/Monterrey',
  'America/Mazatlan',
  'America/Chihuahua',
  'America/Hermosillo',
  'America/Tijuana',
  'America/Matamoros',
  'America/Ojinaga',
  'America/Bahia_Banderas',
  'America/Bogota',
  'America/Buenos_Aires',
  'America/Argentina',
  'America/Santiago',
  'Pacific/Easter',
  'America/Lima',
  'America/Caracas',
  'America/Guayaquil',
  'Pacific/Galapagos',
  'America/Montevideo',
  'America/Asuncion',
  'America/La_Paz',
  'America/Santo_Domingo',
  'America/Havana',
  'America/Guatemala',
  'America/Tegucigalpa',
  'America/El_Salvador',
  'America/Managua',
  'America/Costa_Rica',
  'America/Panama',
  'America/Puerto_Rico',
  'Africa/Malabo',
];

export const FRENCH_TIMEZONES = [
  'Europe/Paris',
  'Europe/Brussels',
  'Europe/Monaco',
  'Europe/Luxembourg',
  'Europe/Zurich',
  'Africa/Dakar',
  'Africa/Abidjan',
  'Africa/Casablanca',
  'America/Montreal',
  'America/Toronto',
  'Indian/Reunion',
  'Pacific/Noumea',
  'Pacific/Tahiti',
  'America/Guadeloupe',
  'America/Martinique',
  'America/Cayenne',
];

export function isSpanishTimeZone(tz?: string): boolean {
  if (!tz) return false;
  const lower = tz.toLowerCase();
  return SPANISH_TIMEZONES.some((stz) => lower.startsWith(stz.toLowerCase()));
}

export function isFrenchTimeZone(tz?: string): boolean {
  if (!tz) return false;
  const lower = tz.toLowerCase();
  return FRENCH_TIMEZONES.some((ftz) => lower.startsWith(ftz.toLowerCase()));
}

export function isSpanishLocale(localeStr?: string): boolean {
  if (!localeStr) return false;
  const clean = localeStr.trim().toLowerCase();
  return clean === 'es' || clean.startsWith('es-') || clean.startsWith('es_');
}

export function isFrenchLocale(localeStr?: string): boolean {
  if (!localeStr) return false;
  const clean = localeStr.trim().toLowerCase();
  return clean === 'fr' || clean.startsWith('fr-') || clean.startsWith('fr_');
}

export function detectUserLanguage(): Language {
  if (typeof window === 'undefined') return 'es';

  // 1. If user previously chose a language manually, respect it
  try {
    const isManual = window.localStorage.getItem('spotifree_language_manual') === 'true';
    if (isManual) {
      const saved = window.localStorage.getItem('spotifree_language');
      if (saved === 'en' || saved === 'es' || saved === 'fr') return saved;
      if (saved && saved.startsWith('en')) return 'en';
      if (saved && saved.startsWith('fr')) return 'fr';
      if (saved && saved.startsWith('es')) return 'es';
    }
  } catch {}

  // 2. Browser preferred languages
  let primaryLang = '';
  const allLanguages: string[] = [];
  try {
    if (Array.isArray(navigator.languages) && navigator.languages.length > 0) {
      for (const l of navigator.languages) {
        if (l) allLanguages.push(l.trim().toLowerCase());
      }
      primaryLang = allLanguages[0] || '';
    } else if (navigator.language) {
      primaryLang = navigator.language.trim().toLowerCase();
      allLanguages.push(primaryLang);
    }
  } catch {}

  // 3. User geographic timezone
  let userTimeZone = '';
  try {
    userTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  } catch {}

  const inFrenchZone = isFrenchTimeZone(userTimeZone);
  const speaksFrench = allLanguages.some((l) => isFrenchLocale(l));

  // If user speaks French or resides in a French zone:
  if (isFrenchLocale(primaryLang) || inFrenchZone || speaksFrench) {
    return 'fr';
  }

  const inSpanishZone = isSpanishTimeZone(userTimeZone);
  const speaksSpanish = allLanguages.some((l) => isSpanishLocale(l));

  // If user is located in a Spanish-speaking region or uses Spanish in browser:
  if (inSpanishZone || isSpanishLocale(primaryLang) || speaksSpanish) {
    return 'es';
  }

  // Universal international default for all other regions (US, UK, Europe, Asia, etc.)
  return 'en';
}

interface LanguageStore {
  language: Language;
  setLanguage: (lang: Language, isManual?: boolean) => void;
}

export const useLanguageStore = create<LanguageStore>((set) => {
  const initial: Language = detectUserLanguage();
  return {
    language: initial,
    setLanguage: (lang: Language, isManual = true) => {
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem('spotifree_language', lang);
          if (isManual) {
            window.localStorage.setItem('spotifree_language_manual', 'true');
          }
        } catch {}
      }
      set({ language: lang });
    },
  };
});

export function initAutoLanguageDetection(): void {
  if (typeof window === 'undefined') return;

  try {
    if (window.localStorage.getItem('spotifree_language_manual') === 'true') return;
  } catch {}

  // Non-blocking query to backend locale endpoint to check IP headers (Vercel, Cloudflare, proxies)
  fetch('/api/locale')
    .then((res) => (res.ok ? res.json() : null))
    .then((data) => {
      if (!data || !data.detectedLanguage) return;
      try {
        if (window.localStorage.getItem('spotifree_language_manual') === 'true') return;
      } catch {}

      const current = useLanguageStore.getState().language;
      const target: Language = data.detectedLanguage === 'es' ? 'es' : data.detectedLanguage === 'fr' ? 'fr' : 'en';
      if (current !== target) {
        useLanguageStore.getState().setLanguage(target, false);
      }
    })
    .catch(() => {});
}

export function t(key: TranslationKey, params?: Record<string, string | number>): string {
  const lang = useLanguageStore.getState().language;
  let text: string = (TRANSLATIONS[lang] as any)?.[key] || (TRANSLATIONS.es as any)[key] || key;
  if (params) {
    Object.entries(params).forEach(([k, v]) => {
      text = text.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
    });
  }
  return text;
}

export function useTranslation() {
  const language = useLanguageStore((s) => s.language);
  const translate = (key: TranslationKey, params?: Record<string, string | number>) => {
    let text: string = (TRANSLATIONS[language] as any)?.[key] || (TRANSLATIONS.es as any)[key] || key;
    if (params) {
      Object.entries(params).forEach(([k, v]) => {
        text = text.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
      });
    }
    return text;
  };
  return { t: translate, language };
}
