# API + generador de PO Token (bgutil) en el mismo contenedor.
# La versión del generador debe coincidir con bgutil-ytdlp-pot-provider de requirements.txt.
FROM node:24-bookworm-slim AS pot
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates
RUN git clone --depth 1 --branch 2.0.2 https://github.com/Brainicism/bgutil-ytdlp-pot-provider.git /src
WORKDIR /src/server
RUN npm ci --no-audit --no-fund && npx tsc && npm prune --omit=dev

FROM python:3.12-slim-bookworm
COPY --from=pot /usr/local/bin/node /usr/local/bin/node
COPY --from=pot /src/server /opt/pot
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY main.py .
CMD ["sh", "-c", "node /opt/pot/build/main.js --host 127.0.0.1 & exec uvicorn main:app --host 0.0.0.0 --port ${PORT:-8000}"]
