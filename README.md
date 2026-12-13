<div align="center">

<a href="./README.md"><img src="https://img.shields.io/badge/Espa%C3%B1ol-1ED760?style=for-the-badge" alt="Español" /></a>&nbsp;<a href="./README.en.md"><img src="https://img.shields.io/badge/English-2a2a2a?style=for-the-badge" alt="English" /></a>

<br />
<br />

<a href="https://www.spotifree.es"><img src="./docs/media/banner.jpg" alt="Spotifree en ordenador y móvil: tu música, sin anuncios y totalmente gratis" width="100%" /></a>

<br />
<br />

**Reproductor de música gratuito con la experiencia de Spotify en el navegador, Android y Android Auto.**<br />
Modo DJ, karaoke, escucha sin conexión y sesiones compartidas.

<br />

[![Abrir la web](https://img.shields.io/badge/Abrir_la_web-1ED760?style=for-the-badge&logo=spotify&logoColor=black)](https://www.spotifree.es)
[![Descargar APK](https://img.shields.io/badge/Descargar_APK-181818?style=for-the-badge&logo=android&logoColor=3DDC84)](https://github.com/Gekamil/spotifree/releases/download/android-latest/Spotifree.apk)

[![Versión](https://img.shields.io/github/package-json/v/Gekamil/spotifree?style=flat-square&label=versión&labelColor=181818&color=1ED760)](./src/data/changelog.ts)
[![Build APK](https://img.shields.io/github/actions/workflow/status/Gekamil/spotifree/android-apk.yml?branch=main&style=flat-square&label=build%20apk&labelColor=181818)](https://github.com/Gekamil/spotifree/actions/workflows/android-apk.yml)
[![Último commit](https://img.shields.io/github/last-commit/Gekamil/spotifree?style=flat-square&label=último%20commit&labelColor=181818&color=2a2a2a)](https://github.com/Gekamil/spotifree/commits/main)
[![Stars](https://img.shields.io/github/stars/Gekamil/spotifree?style=flat-square&labelColor=181818&color=2a2a2a)](https://github.com/Gekamil/spotifree/stargazers)
[![Licencia: AGPL v3](https://img.shields.io/badge/licencia-AGPL--3.0-1ED760?style=flat-square&labelColor=181818)](./LICENSE)

<br />

[**Demo**](#demo) &nbsp;·&nbsp; [**Características**](#características) &nbsp;·&nbsp; [**Capturas**](#capturas) &nbsp;·&nbsp; [**Arquitectura**](#arquitectura) &nbsp;·&nbsp; [**Instalación**](#instalación) &nbsp;·&nbsp; [**Vídeos**](#vídeos)

</div>

<br />

## Demo

<div align="center">

<img src="./docs/media/ordenador.webp" alt="Demo en ordenador: inicio, perfil de artista, letra sincronizada y DJ" width="100%" />

<sub><b>Ordenador</b> &nbsp;·&nbsp; <a href="./docs/media/ordenador.mp4">Ver en MP4</a></sub>

<br />
<br />

<img src="./docs/media/movil.webp" alt="Demo en móvil: inicio, biblioteca, artista, reproductor y buscador" width="320" />

<sub><b>Móvil</b> &nbsp;·&nbsp; <a href="./docs/media/movil.mp4">Ver en MP4</a></sub>

</div>

<br />

## Características

<table>
<tr>
<td width="50%" valign="top">
<h3>Catálogo unificado</h3>
Una sola búsqueda en Spotify, Deezer, iTunes, SoundCloud y YouTube. Álbumes, perfiles de artista con discografía completa, carátulas HD y portadas animadas. Los remixes oficiales tienen prioridad.
</td>
<td width="50%" valign="top">
<h3>Modo DJ</h3>
Mezcla armónica con rueda Camelot y emparejamiento de BPM, incluido doble y mitad de tempo. Siete estilos de transición, orbe animado y control por texto o voz.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<h3>Letras y karaoke</h3>
Letra sincronizada línea a línea en ordenador y móvil, con modo sin voces y control del volumen de la voz.
</td>
<td width="50%" valign="top">
<h3>Offline y biblioteca</h3>
Descarga de canciones y listas, archivos locales, playlists colaborativas en tiempo real, historial de versiones y sincronización con Firebase.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<h3>Audio y sesiones</h3>
Ecualizador, selector de salida (altavoz, auriculares, Bluetooth o USB), sesiones para escuchar juntos con PeerJS y estadísticas de escucha.
</td>
<td width="50%" valign="top">
<h3>Android Auto y widgets</h3>
Pestañas de Inicio, Recientes, Tu biblioteca y Explorar en el coche, con letra y comandos de voz. Dos widgets, incluido un tocadiscos animado.
</td>
</tr>
</table>

<br />

## Capturas

### Ordenador

<table>
<tr>
<td width="50%"><img src="./docs/media/ordenador-inicio.jpg" alt="Inicio en ordenador" /></td>
<td width="50%"><img src="./docs/media/ordenador-artista.jpg" alt="Perfil de artista en ordenador" /></td>
</tr>
<tr>
<td align="center"><sub>Inicio</sub></td>
<td align="center"><sub>Perfil de artista</sub></td>
</tr>
<tr>
<td width="50%"><img src="./docs/media/ordenador-letra.jpg" alt="Letra sincronizada en ordenador" /></td>
<td width="50%"><img src="./docs/media/ordenador-dj.jpg" alt="Modo DJ en ordenador" /></td>
</tr>
<tr>
<td align="center"><sub>Letra sincronizada</sub></td>
<td align="center"><sub>Modo DJ</sub></td>
</tr>
</table>

### Móvil

<table>
<tr>
<td width="20%"><img src="./docs/media/movil-inicio.jpg" alt="Inicio en móvil" /></td>
<td width="20%"><img src="./docs/media/movil-reproductor.jpg" alt="Reproductor en móvil" /></td>
<td width="20%"><img src="./docs/media/movil-artista.jpg" alt="Artista en móvil" /></td>
<td width="20%"><img src="./docs/media/movil-buscar.jpg" alt="Buscador en móvil" /></td>
<td width="20%"><img src="./docs/media/movil-biblioteca.jpg" alt="Biblioteca en móvil" /></td>
</tr>
<tr>
<td align="center"><sub>Inicio</sub></td>
<td align="center"><sub>Reproductor</sub></td>
<td align="center"><sub>Artista</sub></td>
<td align="center"><sub>Buscar</sub></td>
<td align="center"><sub>Biblioteca</sub></td>
</tr>
</table>

Spotifree detecta el dispositivo y carga una interfaz propia para cada uno:

| | Ordenador | Móvil |
| :--- | :--- | :--- |
| **Navegación** | Biblioteca en barra lateral, buscador superior y panel «Sonando ahora» | Barra inferior: Inicio, Buscar, Tu biblioteca y Crear |
| **Reproductor** | Barra inferior fija con letra, cola y minirreproductor | Mini-reproductor que se amplía a pantalla completa |
| **Instalación** | Se usa desde el navegador | Navegador, web instalable o APK para Android |

<br />

## Arquitectura

```mermaid
flowchart TD
    C["Web, PWA y app Android"] --> B["Backend: Vercel o server.mjs"]
    B --> M["Metadatos"]
    B --> A["Audio"]
```

Los metadatos y el audio llegan a través del backend. La sincronización usa Firebase y las sesiones compartidas, PeerJS.

| Capa | Tecnologías |
| :--- | :--- |
| **Frontend** | React 19, TypeScript, Vite 8, Tailwind CSS, Zustand |
| **Audio y DSP** | Web Audio API (cadena de 10 nodos, ecualizador, barridos resonantes, delay sincronizado), `hls.js`, Web Workers |
| **Backend** | Funciones serverless en Vercel y servidor Node (`server.mjs`) con `yt-dlp`, `youtubei.js`, `play-dl` y SoundCloud como respaldo |
| **Android** | Capacitor 8, plugins nativos en Java, `MediaBrowserService` para Android Auto, widgets `AppWidgetProvider` |
| **Datos y tiempo real** | Firebase, PeerJS |

<br />

## Instalación

**Requisitos:** Node.js 20 o superior. Para el audio completo en el backend local, además Python 3, `ffmpeg` y `yt-dlp`.

```bash
git clone https://github.com/Gekamil/spotifree.git
cd spotifree
npm install
npm run dev
```

Para levantar también el backend de audio, que escucha en `http://localhost:10000` (configurable con `PORT`):

```bash
node server.mjs
```

<details>
<summary><b>Docker</b></summary>
<br />

El `Dockerfile` instala Node 20, Python 3, `ffmpeg` y `yt-dlp`, compila el frontend y arranca `server.mjs` en el puerto `10000`.

```bash
docker build -t spotifree .
docker run -p 10000:10000 spotifree
```

</details>

<details>
<summary><b>Compilar el APK de Android</b></summary>
<br />

La app carga la web desplegada, con `offline.html` como respaldo, y añade los plugins nativos. En local requiere Android SDK o Android Studio:

```bash
npx cap add android
npm run build:apk
```

En GitHub Actions, [`android-apk.yml`](./.github/workflows/android-apk.yml) se ejecuta con cada `push` a `main` que toque código nativo, la configuración de Capacitor, las dependencias o los recursos de la app. Compila, firma y publica `Spotifree.apk` en la release [`android-latest`](https://github.com/Gekamil/spotifree/releases/tag/android-latest).

En Vercel, el build descarga el último APK para servirlo desde [`/instalar`](https://www.spotifree.es/instalar).

</details>

<details>
<summary><b>Tests y calidad de código</b></summary>
<br />

```bash
npm run build   # tipos y build de producción
npm run lint    # oxlint
npm test        # suite principal

# Suites adicionales
node tests/e2e_spotifree_r1_r5.test.mjs
node tests/audio_output_and_covers.test.mjs
node tests/android_auto_and_widgets.test.mjs
```

</details>

<details>
<summary><b>Estructura del proyecto</b></summary>
<br />

```text
spotifree/
├── api/                 # Endpoints serverless: búsqueda, playlists, audio, letras, auth, TTS
├── native/android/      # Java y recursos de Android, Android Auto y widgets
├── scripts/             # Resolución de audio y preparación del proyecto Android
├── src/
│   ├── components/      # Vistas de ordenador, móvil, DJ, modales y reproductor
│   ├── services/        # APIs, motor de audio, historial, salidas y sesiones
│   ├── store/           # Estado global con Zustand
│   └── utils/           # Offline, letras, carátulas, enlaces
├── tests/               # Tests unitarios, de integración y E2E
├── Dockerfile
├── server.mjs           # Servidor HTTP independiente
└── vercel.json
```

</details>

<br />

## Novedades de la 1.9

- **Portadas con color propio:** cada lista o mix genera su color de fondo y muestra el título más grande.
- **Inicio sin repeticiones:** las listas y las fotos ya no se duplican entre secciones.
- **Mixes diarios distintos para cada cuenta:** pop, género y época, además de listas creadas a partir de YouTube Music y Spotify.

## Novedades de la 1.8

- **Modo invitado:** se puede entrar sin crear una cuenta.
- **Letras sincronizables:** botón «Sincronizar» para corregir el desfase de una letra.
- **Giras de artistas:** calendario de conciertos en el perfil.
- **38 categorías en Explorar todo** e interfaz también en inglés y francés.

<details>
<summary><b>Versiones anteriores</b></summary>
<br />

## Novedades de la 1.7.1

- **Menu de 3 puntos en artistas:** boton de tres puntos (...) en el perfil y cabecera de artistas con opciones de seguir/dejar de seguir, anadir sus temas destacados a la cola, ir a su radio y copiar su enlace.
- **Descargas predeterminadas en el dispositivo:** las canciones descargadas se asignan por defecto a la carpeta del dispositivo y se guardan directamente en el almacenamiento fisico del telefono (`Music/Spotifree`) mediante el plugin nativo.
- **Seleccion multiple y movimiento masivo de carpetas:** modo de seleccion con casillas para mover muchas canciones de una sola vez a otra carpeta o guardarlas en bloque en el dispositivo.
- **Correccion de aleatorio en canciones descargadas:** al pulsar el boton de aleatorio en "Descargas y Archivos locales", el reproductor ya no reinicia la lista en la pista 0, sino que rota correctamente los modos de aleatorio (normal, inteligente y desactivado) manteniendo la pista activa.

## Novedades de la 1.7

- **Eliminacion de previews de 30s en SoundCloud:** deteccion y descarte automatico de snippets recortados de 30 segundos tanto en backend como en frontend, asegurando siempre la reproduccion completa de estudio.
- **Transiciones y resolucion instantanea en SoundCloud:** ensamblado HLS fMP4 concurrente y conmutacion de deck precargado para pasar de una cancion a otra sin retardos de 4 segundos.
- **Restauracion integra de la cola en Aleatorio Inteligente:** al desactivar el modo aleatorio inteligente (modo normal), la cola recupera fielmente la lista y orden original de la playlist eliminando todas las canciones recomendadas.
- **Deteccion automatica de idioma y pais:** seleccion nativa de espanol o ingles en base al pais y zona horaria del usuario.
- **Inicio de sesion abierto:** textos clarificados para iniciar sesion o registrarse en Spotifree sin confusiones sobre cuentas externas.

## Novedades de la 1.6

- **Modal de vista previa e importación de playlists compartidas:** al abrir un enlace compartido (`?playlist=`, `?collab=` o `?share=`), la app muestra una ventana modal interactiva con la carátula, autor y canciones de la lista para aceptarla e importarla a tu biblioteca directamente o abrirla.
- **Recuperación automática tras llamadas en coche y móvil:** si te llaman mientras escuchas música en el coche o con el móvil bloqueado, la reproducción se pausa suavemente y se reanuda de forma automática al colgar la llamada.
- **Sincronización cloud bidireccional de estadísticas en Firestore:** tus horas de escucha, reproducciones y artistas del APK y de la web se combinan sin sobreescribirse con ceros, manteniendo sincronizado el perfil y alimentando las recomendaciones.
- **Continuidad de reproducción entre dispositivos pausada en escritorio:** al iniciar sesión en el ordenador, el tema se restaura donde lo dejaste pero pausado, para que empiece a sonar solo cuando tú lo decidas.
- **Rotación diaria dinámica de mixes y portadas:** los artistas de «Tus artistas, en mix» rotan a diario, las portadas incorporan el diseño clásico de Radio de 3 círculos y vinilos, y la pantalla de inicio alterna estantes temáticos día a día junto a la nueva sección «Inspiradas en tus playlists».
- **Listas de éxitos y Top 50 dinámicas:** listas como Top 50 España y Global se nutren de listas reales actualizadas a diario.

## Novedades de la 1.5

- **Detección automática Spotifree en todos los puntos:** tanto al importar playlists como en canciones guardadas o compartidas, si un tema ya está en Spotifree se reproduce directamente de nuestro catálogo sin pasar por SoundCloud, respetando remixes, slowed e inéditas exclusivas.
- **Arranque rápido en SoundCloud y APK:** streaming inicial ligero de 384 KB, obtención paralela de cliente SoundCloud y reutilización del deck precargado al cambiar de canción.
- **Sesión SoundCloud activa bajo demanda y sostenible:** preparación anticipada del siguiente tema y mantenimiento ligero limitado temporalmente mientras escuchas pistas exclusivas de SoundCloud, sin gasto extra en reproducción normal.
- **Versiones conservadas:** cada APK queda archivado en [Releases](https://github.com/Gekamil/spotifree/releases).

</details>

[Historial completo de versiones](./src/data/changelog.ts)

<br />

## Vídeos

Grabados con la app real, en modo invitado. Pulsa cualquiera para verlo entero.

<table>
<tr>
<td width="60%">
<h3>How deep</h3>
Un zoom que no para: cada función es una portada de disco y la cámara entra en la siguiente. Buscar, letras, DJ, importar listas, remixes, escucha sin conexión, ecualizador y sesiones con amigos. En inglés.
<br /><br />
<a href="./docs/media/video-how-deep.mp4"><b>Ver el vídeo completo</b></a>
</td>
<td width="40%" align="center">
<a href="./docs/media/video-how-deep.mp4"><img src="./docs/media/video-how-deep.webp" alt="Vídeo: How deep" width="270" /></a>
</td>
</tr>
<tr>
<td width="40%" align="center">
<a href="./docs/media/video-lights-out.mp4"><img src="./docs/media/video-lights-out.webp" alt="Vídeo: Lights out" width="270" /></a>
</td>
<td width="60%">
<h3>Lights out</h3>
Piezas reales de la app flotando en la oscuridad: la letra en directo, el editor de mezclas, la velocidad y el importador de listas. En inglés.
<br /><br />
<a href="./docs/media/video-lights-out.mp4"><b>Ver el vídeo completo</b></a>
</td>
</tr>
<tr>
<td width="60%">
<h3>El mismo logo</h3>
Un repaso rápido a las funciones que termina con todos los iconos que puedes poner a la app. En español.
<br /><br />
<a href="./docs/media/video-mismo-logo.mp4"><b>Ver el vídeo completo</b></a>
</td>
<td width="40%" align="center">
<a href="./docs/media/video-mismo-logo.mp4"><img src="./docs/media/video-mismo-logo.webp" alt="Vídeo: El mismo logo" width="270" /></a>
</td>
</tr>
</table>

<sub>Música de «Lights out»: «Cardgage (Instrumental)», de N.SΔss, <a href="https://creativecommons.org/licenses/by/4.0/deed.es">CC BY 4.0</a>, editada. «How deep» solo lleva efectos de sonido.</sub>

<br />

## Licencia y autoría

Copyright (C) 2026 Jorge ([Gekamil](https://github.com/Gekamil/spotifree)).

Este proyecto es software libre bajo licencia **[GNU Affero General Public License v3.0 (AGPL-3.0)](./LICENSE)**:

- **Código abierto con copyleft estricto:** puedes estudiar, modificar y distribuir el código manteniendo intactos los avisos de copyright y este archivo [NOTICE](./NOTICE).
- **Obligación en web y forks:** cualquier versión modificada —incluida una desplegada en servidor/web pública sin distribuir instaladores— debe publicar íntegro su código fuente bajo la misma licencia `AGPL-3.0` y acreditar al autor original.
- **Marca y firma oficial:** el nombre del proyecto, los iconos propios y la firma criptográfica de los lanzamientos oficiales permanecen reservados y no autorizan suplantar la aplicación original.

<br />

## Contacto

Para cualquier consulta, aviso legal o solicitud de retirada de contenido: [jorgeperezvk2018@gmail.com](mailto:jorgeperezvk2018@gmail.com). Los fallos de seguridad, también por correo y no en un issue público.

<br />

---

<div align="center">

<sub>Proyecto personal e independiente. <b>No está afiliado, patrocinado ni respaldado por Spotify.</b><br />
«Spotify» y su logotipo, la música, las carátulas y demás contenidos pertenecen a sus respectivos propietarios.</sub>

<br />
<br />

<a href="#demo">Volver arriba</a>

</div>
