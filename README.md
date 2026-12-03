# IGP Sound

- `backend/`  → FastAPI + YouTube Music (ytmusicapi) + yt-dlp + generador de PO Token (bgutil). Sin cookies.
- `frontend/` → React + Vite + Tailwind + Three.js (GitHub Pages)

## Local
```powershell
cd backend; python -m venv .venv; .venv\Scripts\python -m pip install -r requirements.txt
.venv\Scripts\python -m uvicorn main:app --port 8000
cd frontend; npm install; npm run dev     # http://localhost:5173
```
El generador de PO Token es opcional en local. Para usarlo (Node 22+):
```powershell
git clone --depth 1 --branch 2.0.2 https://github.com/Brainicism/bgutil-ytdlp-pot-provider.git
cd bgutil-ytdlp-pot-provider\server; npm ci; npx tsc; node build/main.js --host 127.0.0.1
```

## Publicar
1. `.\subir.ps1 https://github.com/TU_USUARIO/TU_REPO.git`
2. Frontend: GitHub → Settings → Pages → Source: **GitHub Actions**.
3. Backend: Render → New → **Blueprint** (lee `render.yaml`) o New → Web Service con **Docker**,
   Dockerfile `backend/Dockerfile`, contexto `backend`.
   Un servicio Python antiguo no vale: el generador de PO Token necesita Docker.
4. Comprueba `https://TU-APP.onrender.com/debug`: `po_token_provider` debe ser `OK` y `audio` `OK`.
5. App → Ajustes → pega la URL nueva de Render.

Al actualizar `bgutil-ytdlp-pot-provider`, cambia la versión a la vez en `requirements.txt` y `Dockerfile`.
