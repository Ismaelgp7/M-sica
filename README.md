# Musica

- `backend/`  → FastAPI + instancias públicas de Piped / Invidious, sin cookies (Render.com)
- `frontend/` → React + Vite + Tailwind + Three.js (GitHub Pages)

## Local
```powershell
cd backend; python -m venv .venv; .venv\Scripts\python -m pip install -r requirements.txt
.venv\Scripts\python -m uvicorn main:app --port 8000
cd frontend; npm install; npm run dev     # http://localhost:5173
```

## Publicar (un solo repo con todo)
1. Instala git y crea un repo vacío en GitHub (p. ej. `musica`).
2. Desde la carpeta `Musica`:
   ```powershell
   git init; git add .; git commit -m "musica"; git branch -M main
   git remote add origin https://github.com/TU_USUARIO/musica.git
   git push -u origin main
   ```
3. **Frontend (GitHub Pages):** repo → Settings → Pages → Source: **GitHub Actions**.
   El workflow `.github/workflows/deploy.yml` lo compila y publica en cada push.
   URL: `https://TU_USUARIO.github.io/musica/`
4. **Backend (Render):** render.com → New → **Blueprint** → elige el repo (lee `render.yaml`).
   O bien New → Web Service: Root Directory `backend`, Build `pip install -r requirements.txt`,
   Start `uvicorn main:app --host 0.0.0.0 --port $PORT`, plan Free.
5. En la app → ⚙ Ajustes → pega la URL de Render (`https://xxxx.onrender.com`) → Probar → Guardar.
6. Móvil: abre la URL de Pages → menú del navegador → "Instalar app".

Notas: Render gratis se duerme a los 15 min (primera petición ~1 min).

## Backend sin cookies (Piped / Invidious)
`/search`, `/resolve` y `/stream` consultan instancias públicas de Piped y, si ninguna responde,
de Invidious, probándolas una tras otra hasta obtener un 200 OK válido (la última que funcionó se
prueba primero). `/proxy` reenvía el audio/vídeo con CORS, así el ecualizador 3D lee el audio real y
la reproducción sigue con la pantalla apagada. No hace falta `cookies.txt` ni ningún Secret File.

- Instancias por defecto: Piped `kavin.rocks`, `adminforge.de`, `private.coffee`, `leptons.xyz`;
  Invidious `nadeko.net`, `datura.network`.
- Cambiarlas sin tocar código (Render → Environment): `PIPED_INSTANCES` e `INVIDIOUS_INSTANCES`,
  URLs separadas por comas. `INSTANCE_TIMEOUT` (segundos por instancia, 7 por defecto).
- Las instancias públicas cambian o caen con frecuencia: abre `https://TU-APP.onrender.com/debug`
  para ver cuáles responden desde Render y sustituye las caídas.
