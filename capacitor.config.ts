import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.spotifree.music',
  appName: 'Spotifree',
  webDir: 'dist',
  bundledWebRuntime: false,
  // The Android bridge and web API share the same trusted HTTPS origin.
  server: {
    url: 'https://www.spotifree.es',
    androidScheme: 'https',
    errorPath: 'offline.html',
  },
  plugins: {
    StatusBar: {
      style: 'DARK',
      backgroundColor: '#121212',
      overlaysWebView: true,
    },
    SplashScreen: {
      launchShowDuration: 1500,
      launchAutoHide: true,
      backgroundColor: '#121212',
      androidSplashResourceName: 'splash',
      androidScaleType: 'CENTER_CROP',
      showSpinner: false,
    },
  },
};

export default config;
