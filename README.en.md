<div align="center">

<a href="./README.md"><img src="https://img.shields.io/badge/Espa%C3%B1ol-2a2a2a?style=for-the-badge" alt="Español" /></a>&nbsp;<a href="./README.en.md"><img src="https://img.shields.io/badge/English-1ED760?style=for-the-badge" alt="English" /></a>

<br />
<br />

<a href="https://www.spotifree.es"><img src="./docs/media/banner.jpg" alt="Spotifree on desktop and mobile: your music, no ads, completely free" width="100%" /></a>

<br />
<br />

**A free music player with the Spotify experience, for the browser, Android and Android Auto.**<br />
DJ mode, karaoke, offline listening and shared sessions.

<br />

[![Open the web app](https://img.shields.io/badge/Open_the_web_app-1ED760?style=for-the-badge&logo=spotify&logoColor=black)](https://www.spotifree.es)
[![Download APK](https://img.shields.io/badge/Download_APK-181818?style=for-the-badge&logo=android&logoColor=3DDC84)](https://github.com/Gekamil/spotifree/releases/download/android-latest/Spotifree.apk)

[![Version](https://img.shields.io/github/package-json/v/Gekamil/spotifree?style=flat-square&label=version&labelColor=181818&color=1ED760)](./src/data/changelog.ts)
[![Build APK](https://img.shields.io/github/actions/workflow/status/Gekamil/spotifree/android-apk.yml?branch=main&style=flat-square&label=build%20apk&labelColor=181818)](https://github.com/Gekamil/spotifree/actions/workflows/android-apk.yml)
[![Last commit](https://img.shields.io/github/last-commit/Gekamil/spotifree?style=flat-square&label=last%20commit&labelColor=181818&color=2a2a2a)](https://github.com/Gekamil/spotifree/commits/main)
[![Stars](https://img.shields.io/github/stars/Gekamil/spotifree?style=flat-square&labelColor=181818&color=2a2a2a)](https://github.com/Gekamil/spotifree/stargazers)
[![License: AGPL v3](https://img.shields.io/badge/license-AGPL--3.0-1ED760?style=flat-square&labelColor=181818)](./LICENSE)

<br />

[**Demo**](#demo) &nbsp;·&nbsp; [**Features**](#features) &nbsp;·&nbsp; [**Screenshots**](#screenshots) &nbsp;·&nbsp; [**Architecture**](#architecture) &nbsp;·&nbsp; [**Installation**](#installation) &nbsp;·&nbsp; [**Videos**](#videos)

</div>

<br />

## Demo

<div align="center">

<img src="./docs/media/ordenador.webp" alt="Desktop demo: home, artist profile, synced lyrics and DJ" width="100%" />

<sub><b>Desktop</b> &nbsp;·&nbsp; <a href="./docs/media/ordenador.mp4">Watch as MP4</a></sub>

<br />
<br />

<img src="./docs/media/movil.webp" alt="Mobile demo: home, library, artist, player and search" width="320" />

<sub><b>Mobile</b> &nbsp;·&nbsp; <a href="./docs/media/movil.mp4">Watch as MP4</a></sub>

</div>

<br />

## Features

<table>
<tr>
<td width="50%" valign="top">
<h3>Unified catalogue</h3>
One search across Spotify, Deezer, iTunes, SoundCloud and YouTube. Albums, artist profiles with full discographies, HD covers and animated artwork. Official remixes come first.
</td>
<td width="50%" valign="top">
<h3>DJ mode</h3>
Harmonic mixing with the Camelot wheel and BPM matching, including half and double tempo. Seven transition styles, an animated orb and control by text or voice.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<h3>Lyrics and karaoke</h3>
Lyrics synced line by line on desktop and mobile, with a vocals-off mode and a volume control for the voice.
</td>
<td width="50%" valign="top">
<h3>Offline and library</h3>
Download songs and playlists, play local files, share collaborative playlists in real time, browse version history and sync with Firebase.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<h3>Audio and sessions</h3>
Equalizer, output picker (speaker, headphones, Bluetooth or USB), listen-together sessions with PeerJS and listening stats.
</td>
<td width="50%" valign="top">
<h3>Android Auto and widgets</h3>
Home, Recents, Your library and Browse tabs in the car, with lyrics and voice commands. Two widgets, including an animated turntable.
</td>
</tr>
</table>

<br />

## Screenshots

The screenshots are in Spanish. The app is also available in English and French.

### Desktop

<table>
<tr>
<td width="50%"><img src="./docs/media/ordenador-inicio.jpg" alt="Home" /></td>
<td width="50%"><img src="./docs/media/ordenador-artista.jpg" alt="Artist profile" /></td>
</tr>
<tr>
<td align="center"><sub>Home</sub></td>
<td align="center"><sub>Artist profile</sub></td>
</tr>
</table>

<table>
<tr>
<td width="50%"><img src="./docs/media/ordenador-letra.jpg" alt="Synced lyrics" /></td>
<td width="50%"><img src="./docs/media/ordenador-dj.jpg" alt="DJ mode" /></td>
</tr>
<tr>
<td align="center"><sub>Synced lyrics</sub></td>
<td align="center"><sub>DJ mode</sub></td>
</tr>
</table>

### Mobile

<table>
<tr>
<td width="20%"><img src="./docs/media/movil-inicio.jpg" alt="Home" /></td>
<td width="20%"><img src="./docs/media/movil-reproductor.jpg" alt="Player" /></td>
<td width="20%"><img src="./docs/media/movil-artista.jpg" alt="Artist" /></td>
<td width="20%"><img src="./docs/media/movil-buscar.jpg" alt="Search" /></td>
<td width="20%"><img src="./docs/media/movil-biblioteca.jpg" alt="Library" /></td>
</tr>
<tr>
<td align="center"><sub>Home</sub></td>
<td align="center"><sub>Player</sub></td>
<td align="center"><sub>Artist</sub></td>
<td align="center"><sub>Search</sub></td>
<td align="center"><sub>Library</sub></td>
</tr>
</table>

Spotifree detects the device and loads an interface made for it:

| | Desktop | Mobile |
| :--- | :--- | :--- |
| **Navigation** | Library in the sidebar, search at the top and a "Now playing" panel | Bottom bar: Home, Search, Your library and Create |
| **Player** | Fixed bottom bar with lyrics, queue and mini player | Mini player that expands to full screen |
| **Installation** | Runs in the browser | Browser, installable web app or Android APK |

<br />

## Architecture

```mermaid
flowchart TD
    C["Web, PWA and Android app"] --> B["Backend: Vercel or server.mjs"]
    B --> M["Metadata"]
    B --> A["Audio"]
```

Metadata and audio arrive through the backend. Sync uses Firebase, and shared sessions use PeerJS.

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React 19, TypeScript, Vite 8, Tailwind CSS, Zustand |
| **Audio and DSP** | Web Audio API (10-node chain, equalizer, resonant sweeps, synced delay), `hls.js`, Web Workers |
| **Backend** | Serverless functions on Vercel and a Node server (`server.mjs`) with `yt-dlp`, `youtubei.js`, `play-dl` and SoundCloud as fallback |
| **Android** | Capacitor 8, native Java plugins, `MediaBrowserService` for Android Auto, `AppWidgetProvider` widgets |
| **Data and real time** | Firebase, PeerJS |

<br />

## Installation

**Requirements:** Node.js 20 or later. For full audio on the local backend, also Python 3, `ffmpeg` and `yt-dlp`.

```bash
git clone https://github.com/Gekamil/spotifree.git
cd spotifree
npm install
npm run dev
```

To start the audio backend too, which listens on `http://localhost:10000` (set `PORT` to change it):

```bash
node server.mjs
```

<details>
<summary><b>Docker</b></summary>
<br />

The `Dockerfile` installs Node 20, Python 3, `ffmpeg` and `yt-dlp`, builds the frontend and starts `server.mjs` on port `10000`.

```bash
docker build -t spotifree .
docker run -p 10000:10000 spotifree
```

</details>

<details>
<summary><b>Build the Android APK</b></summary>
<br />

The app loads the deployed website, with `offline.html` as a fallback, and adds the native plugins. Building it locally requires the Android SDK or Android Studio:

```bash
npx cap add android
npm run build:apk
```

On GitHub Actions, [`android-apk.yml`](./.github/workflows/android-apk.yml) runs on every `push` to `main` that touches native code, the Capacitor config, dependencies or app resources. It builds, signs and publishes `Spotifree.apk` in the [`android-latest`](https://github.com/Gekamil/spotifree/releases/tag/android-latest) release.

On Vercel, the build downloads the latest APK to serve it from [`/instalar`](https://www.spotifree.es/instalar).

</details>

<details>
<summary><b>Tests and code quality</b></summary>
<br />

```bash
npm run build   # types and production build
npm run lint    # oxlint
npm test        # main suite

# Additional suites
node tests/e2e_spotifree_r1_r5.test.mjs
node tests/audio_output_and_covers.test.mjs
node tests/android_auto_and_widgets.test.mjs
```

</details>

<details>
<summary><b>Project structure</b></summary>
<br />

```text
spotifree/
├── api/                 # Serverless endpoints: search, playlists, audio, lyrics, auth, TTS
├── native/android/      # Java and Android resources, Android Auto and widgets
├── scripts/             # Audio resolution and Android project setup
├── src/
│   ├── components/      # Desktop, mobile, DJ, modal and player views
│   ├── services/        # APIs, audio engine, history, outputs and sessions
│   ├── store/           # Global state with Zustand
│   └── utils/           # Offline, lyrics, covers, links
├── tests/               # Unit, integration and E2E tests
├── Dockerfile
├── server.mjs           # Standalone HTTP server
└── vercel.json
```

</details>

<br />

## What's new in 1.9

- **Covers with their own colour:** each playlist or mix gets its own background colour and a larger title.
- **No repeats on Home:** playlists and photos no longer appear twice across sections.
- **Different daily mixes for each account:** pop, genre and era, plus playlists built from YouTube Music and Spotify.

## What's new in 1.8

- **Guest mode:** start listening without creating an account.
- **Lyrics you can sync:** a "Sync" button fixes lyrics that run early or late.
- **Artist tours:** a concert calendar on the artist profile.
- **38 categories in Browse all,** and an interface in English and French too.

[Full version history (in Spanish)](./src/data/changelog.ts) &nbsp;·&nbsp; [All APK releases](https://github.com/Gekamil/spotifree/releases)

<br />

## Videos

Recorded with the real app, in guest mode. Click any of them to watch it in full.

<table>
<tr>
<td width="60%">
<h3>How deep</h3>
A zoom that never stops: every feature is an album cover, and the camera dives into the next one. Search, lyrics, DJ, playlist import, remixes, offline listening, equalizer and sessions with friends.
<br /><br />
<a href="./docs/media/video-how-deep.mp4"><b>Watch the full video</b></a>
</td>
<td width="40%" align="center">
<a href="./docs/media/video-how-deep.mp4"><img src="./docs/media/video-how-deep.webp" alt="Video: How deep" width="270" /></a>
</td>
</tr>
<tr>
<td width="40%" align="center">
<a href="./docs/media/video-lights-out.mp4"><img src="./docs/media/video-lights-out.webp" alt="Video: Lights out" width="270" /></a>
</td>
<td width="60%">
<h3>Lights out</h3>
Real pieces of the app floating in the dark: live lyrics, the mix editor, playback speed and the playlist importer.
<br /><br />
<a href="./docs/media/video-lights-out.mp4"><b>Watch the full video</b></a>
</td>
</tr>
<tr>
<td width="60%">
<h3>Same logo</h3>
A quick tour of the features that ends with every icon you can give the app.
<br /><br />
<a href="./docs/media/video-same-logo.mp4"><b>Watch the full video</b></a>
</td>
<td width="40%" align="center">
<a href="./docs/media/video-same-logo.mp4"><img src="./docs/media/video-same-logo.webp" alt="Video: Same logo" width="270" /></a>
</td>
</tr>
</table>

<sub>Music in "Lights out": "Cardgage (Instrumental)" by N.SΔss, <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>, edited. "How deep" only has sound effects.</sub>

<br />

## License and authorship

Copyright (C) 2026 Jorge ([Gekamil](https://github.com/Gekamil/spotifree)).

This project is free software under the **[GNU Affero General Public License v3.0 (AGPL-3.0)](./LICENSE)**:

- **Open source with strong copyleft:** you may study, modify and distribute the code as long as you keep the copyright notices and the [NOTICE](./NOTICE) file.
- **Web deployments and forks:** any modified version, including one that only runs on a public server or website, must publish its full source code under `AGPL-3.0` and credit the original author.
- **Brand and official signature:** the project name, its own icons and the cryptographic signature of official releases are reserved, and may not be used to impersonate the original app.

<br />

## Contact

For questions, legal notices or content removal requests: [jorgeperezvk2018@gmail.com](mailto:jorgeperezvk2018@gmail.com). Please report security issues by email too, not in a public issue.

<br />

---

<div align="center">

<sub>Personal, independent project. <b>Not affiliated with, sponsored or endorsed by Spotify.</b><br />
"Spotify" and its logo, the music, the covers and all other content belong to their respective owners.</sub>

<br />
<br />

<a href="#demo">Back to top</a>

</div>
