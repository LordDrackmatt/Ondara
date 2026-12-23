# Ondara

Aplicación web de música sin anuncios con biblioteca personal, importación de listas públicas desde Spotify, radio en directo, letras sincronizadas, modo sin conexión y calidad de audio configurable.

## Requisitos previos

- **Node.js** 20 o superior (recomendado Node.js 22)
- **npm**
- **ffmpeg** instalado en el sistema (necesario para el proxy de audio del servidor en `/api/audio/dm/:id` y `/api/audio/download`)

## Instalación y ejecución local

1. Instala las dependencias:

   ```bash
   npm install
   ```

2. (Opcional) Crea tu archivo `.env` tomando como plantilla `.env.example` si necesitas configurar variables de entorno:

   ```bash
   cp .env.example .env
   ```

3. Inicia el servidor en modo desarrollo (puerto `3000`):

   ```bash
   npm run dev
   ```

4. Abre `http://localhost:3000` en el navegador.

## Scripts disponibles

- `npm run dev` — Inicia el servidor Express con Vite en modo desarrollo (`tsx server.ts`).
- `npm run build` — Compila el frontend para producción en `dist/`.
- `npm run start` — Arranca el servidor en producción (`node server.ts`).
- `npm run lint` — Comprueba tipos con TypeScript (`tsc --noEmit`).
- `npm run clean` — Elimina archivos compilados (`dist` y `server.js`).

## Cómo subir este proyecto a GitHub

1. Descomprime `ondara-app.zip` en una carpeta local.
2. Abre una terminal dentro de esa carpeta y ejecuta:

   ```bash
   git init
   git add .
   git commit -m "Versión inicial de Ondara"
   git branch -M main
   git remote add origin https://github.com/TU_USUARIO/TU_REPOSITORIO.git
   git push -u origin main
   ```

> **Nota:** No subas archivos `.env` con claves privadas ni `node_modules/`. El archivo `.gitignore` incluido ya excluye esos directorios.

## Generar y actualizar el APK de Android sin desinstalar

1. Sube los archivos del proyecto a tu repositorio en GitHub (rama `main`).
2. Ve a la pestaña **Actions** → **Build Android APK** (se ejecuta automáticamente en cada `push` a `main`, o manualmente con **Run workflow**).
3. Cuando termine en verde, entra en **Releases → Última versión** en la página principal del repositorio para descargar **`ondara-android.apk`** directamente (sin ZIP), o desde **Actions → la ejecución → Artifacts → `ondara-android-apk`**.

### Cómo actualizar sin desinstalar la app ni perder tus listas
- **Actualización instantánea (sin descargar nuevos APK):** Publica Ondara en una URL HTTPS pública y añade esa URL en **GitHub → Settings → Secrets and variables → Actions → Variables** con el nombre `CAPACITOR_SERVER_URL` (sin `/` final). Así cada cambio que publiques aparecerá automáticamente al abrir la app y utilizará la misma transcodificación MP3 del servidor (`ffmpeg`) que la vista previa web.
- **Actualización de APK encima del anterior:** El workflow incrementa automáticamente `versionCode` y `versionName`. Si además guardas una firma fija en **Secrets** (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` y `ANDROID_KEY_PASSWORD`), Android instalará cada nuevo APK **encima** del anterior sin pedir desinstalar.
- **Nota sobre `VITE_API_BASE_URL`:** En la versión web **no hace falta configurarla** (déjala vacía). Solo sirve para indicar la URL del servidor si compilas el APK en modo local sin `CAPACITOR_SERVER_URL`. Sin servidor externo, el APK funciona de forma autónoma mediante `CapacitorHttp` y descarga HLS nativa.

## Rutas exactas de todos los archivos del proyecto

### Raíz del proyecto
- `.env.example` — Plantilla de variables de entorno (sin secretos).
- `.gitignore` — Exclusiones para Git (`node_modules`, `dist`, `.env`, etc.).
- `capacitor.config.ts` — Configuración de Capacitor para empaquetar Ondara como app Android.
- `index.html` — Punto de entrada HTML con título, icono y metadatos OpenGraph.
- `LEEME.md` — Esta guía con instrucciones y el inventario completo de rutas.
- `metadata.json` — Metadatos del proyecto (`Ondara`).
- `package.json` — Dependencias y scripts de npm.
- `server.ts` — Servidor backend Express (proxy y resolución de audio, importación pública de Spotify sin login y servicio de Vite/dist).
- `tsconfig.json` — Configuración de TypeScript.
- `vite.config.ts` — Configuración de Vite.

### GitHub Actions (`.github/workflows/`)
- `.github/workflows/android-apk.yml` — Workflow automático que genera el APK de Android (`ondara-android.apk`) con Capacitor y lo publica como artefacto descargable.
- `.github/workflows/ci.yml` — Workflow automático de integración continua (instala dependencias, comprueba tipos con TypeScript y compila la app en cada `push` o `pull_request` a `main`).

### Recursos públicos (`public/`)
- `public/favicon.svg` — Icono SVG principal de Ondara (anillos de onda y botón de reproducción).

### Aplicación principal (`src/`)
- `src/App.tsx` — Componente principal, navegación, vistas (Inicio, Buscar, Biblioteca, Radio, Artista, Álbum, Lista, Calidad, Descargas) y estado persistido en `localStorage`.
- `src/index.css` — Estilos globales con Tailwind CSS v4, fuentes, barras de desplazamiento y controles deslizantes.
- `src/main.tsx` — Punto de entrada de React envuelto en `ErrorBoundary`.

### Imágenes y recursos (`src/assets/images/`)
- `src/assets/images/cover_cafe_lofi_1797696889117.jpg` — Portada de categoría Jazz & Lo-Fi.
- `src/assets/images/cover_costa_solar_1797696887319.jpg` — Portada de categoría Indie.
- `src/assets/images/cover_cuerdas_indie_1797696889067.jpg` — Portada de categoría Rock.
- `src/assets/images/cover_noche_urbana_1797696888541.jpg` — Portada de categoría Pop.
- `src/assets/images/cover_pulso_electronico_1797696888432.jpg` — Portada de categoría Urbano / Electrónica.
- `src/assets/images/hero_studio_hifi_1797696890020.jpg` — Recurso gráfico Hi-Fi.

### Componentes (`src/components/`)
- `src/components/AudioQualityView.tsx` — Vista de calidad de audio y ecualizador.
- `src/components/CoverArt.tsx` — Renderizador de portadas con respaldo tipográfico y degradados.
- `src/components/DownloadsView.tsx` — Vista de pistas descargadas para uso sin conexión.
- `src/components/ErrorBoundary.tsx` — Límite de errores React con pantalla de recuperación.
- `src/components/LyricsView.tsx` — Vista de letras sincronizadas.
- `src/components/MobileNowPlaying.tsx` — Reproductor a pantalla completa para móvil con controles de avance/retroceso rápido (-10s / +10s).
- `src/components/PlayerBar.tsx` — Barra de reproducción inferior (escritorio y móvil) con progreso interactivo, anterior/siguiente y salto de 10 segundos.
- `src/components/PlaylistModal.tsx` — Modal para crear y editar listas de reproducción.
- `src/components/RadioView.tsx` — Sección de emisoras de radio en directo.
- `src/components/RightPanel.tsx` — Panel lateral derecho (cola de reproducción, detalles y letras).
- `src/components/Sidebar.tsx` — Barra lateral de navegación y componente `OndaraLogo`.
- `src/components/SpotifyImportModal.tsx` — Modal sin inicio de sesión para importar listas desde un perfil público de Spotify, enlaces directos o CSV, añadiendo artistas seguidos únicamente si el usuario los indica explícitamente.
- `src/components/TrackRow.tsx` — Fila reutilizable de canción con menú de acciones.

### Datos, servicios, tipos y utilidades
- `src/data/catalog.ts` — Calidades de audio, preajustes de ecualizador, temas de listas, géneros de exploración y estado inicial vacío.
- `src/services/audioEngine.ts` — Motor de reproducción de audio (streaming HLS/MP3, radio en directo dedicada, búsqueda con `?start=`, ecualizador Web Audio y reproducción local/offline).
- `src/services/audioNative.ts` — Resolución directa de pistas completas de estudio mediante CapacitorHttp dentro del APK Android (con verificación de playlist HLS y preferencia de MP3 progresivo).
- `src/services/backgroundAudio.ts` — Integración con el servicio Android `OndaraMediaService` para reproducción en segundo plano y controles multimedia.
- `src/services/musicSearchApi.ts` — Búsqueda de música, letras (sincronizadas y en texto plano), descarga offline (incluida HLS nativa en APK) y resolución de versiones completas de estudio.
- `src/services/offlineStore.ts` — Almacenamiento IndexedDB para archivos locales y descargas sin conexión.
- `src/services/radioApi.ts` — Catálogo de emisoras de radio en directo.
- `src/services/spotifyImportApi.ts` — Cliente sin registro para leer enlaces públicos de Spotify y armar listas y artistas importados.
- `src/services/spotifyNative.ts` — Lector directo de Spotify mediante CapacitorHttp para que la importación funcione dentro del APK Android sin necesidad de servidor externo.
- `src/types/music.ts` — Definiciones de tipos TypeScript para pistas, álbumes, artistas, listas, ajustes y vistas.
- `src/utils/apiBase.ts` — Utilidad para resolver rutas `/api/*` en web y en el APK Android (Capacitor).
- `src/utils/format.ts` — Utilidades de formato de tiempo, pluralización, mezcla aleatoria y utilidades de UI.
- `src/utils/trackMatching.ts` — Normalización, puntuación estricta por artista/título/duración/ISRC y detección de directos, covers y audio no musical.
