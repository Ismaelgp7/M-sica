# IGP Sound

- `frontend/` → React + Vite + Tailwind + Three.js, empaquetado como app Android con Capacitor
- `backend/`  → opcional, solo para la versión web: FastAPI + YouTube Music + yt-dlp + PO Token

| Dónde se abre | De dónde sale la música |
|---|---|
| APK de Android | Directo a YouTube Music desde el móvil (`CapacitorHttp`), sin servidores |
| Web con URL de backend en Ajustes | A través del backend |
| Web sin backend | Búsqueda en instancias públicas de Piped/Invidious (`INSTANCES` en `youtubeNative.js`) y reproductor embebido de YouTube |

## Conseguir el APK
1. Sube los cambios a `main` (`git add -A; git commit -m "app Android"; git push`).
2. GitHub → pestaña **Actions** → **Build APK** → abre la ejecución → **Artifacts** → `igp-sound-apk`.
3. Descomprime el zip, pasa `app-debug.apk` al móvil e instálalo (permite "instalar apps desconocidas").

Cada compilación firma el APK con una clave de depuración nueva: para actualizar hay que
**desinstalar la versión anterior**, y se pierden favoritos y listas. Se evita con una clave de firma fija.

En algunos móviles (Xiaomi, Huawei, Samsung…) conviene quitar la restricción de batería
a la app para que no la cierren con la pantalla apagada.

## Si deja de sonar
YouTube cambia su API cada cierto tiempo. Los clientes que usa la app están en `PLAYERS`,
en `frontend/src/youtubeNative.js`; los valores vigentes se pueden mirar en yt-dlp
(`yt_dlp/extractor/youtube/_base.py`).

## Desarrollo
```powershell
cd frontend; npm install; npm run dev     # http://localhost:5173
npm run build; npx cap sync android       # tras cambiar la web, antes de compilar Android
```
Para compilar el APK en local hacen falta Java 17 y el SDK de Android: `cd android; .\gradlew assembleDebug`.

## Backend (opcional)
```powershell
cd backend; python -m venv .venv; .venv\Scripts\python -m pip install -r requirements.txt
.venv\Scripts\python -m uvicorn main:app --port 8000
```
El generador de PO Token es opcional en local (Node 22+):
```powershell
git clone --depth 1 --branch 2.0.2 https://github.com/Brainicism/bgutil-ytdlp-pot-provider.git
cd bgutil-ytdlp-pot-provider\server; npm ci; npx tsc; node build/main.js --host 127.0.0.1
```
Para publicarlo en Render: New → **Blueprint** (lee `render.yaml`).

La web se publica en GitHub Pages con `.github/workflows/deploy.yml`
(Settings → Pages → Source: **GitHub Actions**).
