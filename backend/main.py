import asyncio
import json
import os
import re
import shutil
import sys
import time
from pathlib import Path
from typing import Optional
from urllib.parse import urljoin

import httpx
import yt_dlp
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response, StreamingResponse

app = FastAPI(title="IGP Sound backend")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Content-Range", "Accept-Ranges", "Content-Length"],
)


# ---------- Fuentes: Piped -> Invidious -> yt-dlp (sin cookies) ----------
def _env_list(name: str, default: str) -> list:
    return [u.strip().rstrip("/") for u in os.getenv(name, default).split(",") if u.strip()]


# Las instancias públicas caen a menudo: se pueden cambiar en Render sin tocar código
PIPED_APIS = _env_list(
    "PIPED_APIS",
    "https://api.piped.private.coffee,https://pipedapi.kavin.rocks,"
    "https://pipedapi.adminforge.de,https://pipedapi.leptons.xyz",
)
INVIDIOUS_APIS = _env_list("INVIDIOUS_APIS", "https://inv.nadeko.net,https://invidious.datura.network")

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36"
API_TIMEOUT = 8
COOLDOWN = 600  # una instancia caída no se vuelve a probar en 10 minutos
_down: dict = {}
_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")
_ANSI = re.compile(r"\x1b\[[0-9;]*m")


def clean_error(e: Exception) -> str:
    msg = _ANSI.sub("", str(e)).strip() or type(e).__name__
    return re.sub(r"^ERROR:\s*", "", msg)[:300]


def error_response(e: Exception, status: int = 502) -> JSONResponse:
    msg = str(e)
    return JSONResponse(status_code=status, content={"error": msg, "detail": msg})


def _alive(bases: list) -> list:
    """Instancias fuera de cuarentena (si todas están en cuarentena, se prueban todas)."""
    ok = [b for b in bases if time.time() - _down.get(b, 0) > COOLDOWN]
    return ok or bases


def _api_json(base: str, path: str, params: Optional[dict] = None):
    """GET a una instancia. Solo vale un 200 con JSON; si la instancia está rota, va a cuarentena."""
    try:
        r = httpx.get(base + path, params=params, headers={"User-Agent": UA}, timeout=API_TIMEOUT, follow_redirects=True)
    except httpx.HTTPError as e:
        _down[base] = time.time()
        raise RuntimeError(type(e).__name__)
    try:
        data = r.json()
    except ValueError:
        data = None
    if r.status_code != 200 or data is None:
        # un 500 con "error" es fallo de ese vídeo, no de la instancia
        detail = data.get("error") or data.get("message") if isinstance(data, dict) else None
        if not detail:
            _down[base] = time.time()
        raise RuntimeError(f"HTTP {r.status_code} {str(detail or '')[:120]}".strip())
    return data


# ---------- yt-dlp (último recurso) ----------
def _find_js_runtimes() -> dict:
    """Runtime de JavaScript que yt-dlp necesita para YouTube ('deno' se instala con pip)."""
    found = {}
    exe = "deno.exe" if os.name == "nt" else "deno"
    deno = shutil.which("deno") or next(
        (str(p) for p in (Path(sys.executable).parent / exe, Path(sys.prefix) / "bin" / exe) if p.is_file()), None
    )
    if deno:
        found["deno"] = {"path": deno}
    node = shutil.which("node")
    if node:
        found["node"] = {"path": node}
    return found


JS_RUNTIMES = _find_js_runtimes()


def ydl_opts(**extra) -> dict:
    opts = {"quiet": True, "no_warnings": True, "skip_download": True, **extra}
    opts.setdefault("extractor_args", {"youtube": {"player_client": ["web", "tv_embedded", "android"]}})
    if JS_RUNTIMES:
        opts["js_runtimes"] = JS_RUNTIMES
    return opts


# ---------- Búsqueda ----------
def _item(vid: str, title, channel, secs) -> dict:
    secs = int(secs) if secs and secs > 0 else 0
    return {
        "id": vid,
        "title": title,
        "channel": channel,
        "duration": _fmt_duration(secs),
        "seconds": secs,
        "thumbnail": f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg",
    }


def _search_piped(base: str, q: str) -> list:
    data = _api_json(base, "/search", {"q": q, "filter": "videos"})
    out = []
    for x in data.get("items", []):
        vid = (x.get("url") or "").partition("v=")[2][:11]
        if x.get("type") == "stream" and _ID.match(vid):
            out.append(_item(vid, x.get("title"), x.get("uploaderName"), x.get("duration")))
    return out


def _search_invidious(base: str, q: str) -> list:
    data = _api_json(base, "/api/v1/search", {"q": q, "type": "video"})
    return [
        _item(x["videoId"], x.get("title"), x.get("author"), x.get("lengthSeconds"))
        for x in data
        if _ID.match(x.get("videoId") or "")
    ]


def _search_ytdlp(q: str, n: int) -> list:
    with yt_dlp.YoutubeDL(ydl_opts(extract_flat=True)) as ydl:
        info = ydl.extract_info(f"ytsearch{n}:{q}", download=False)
    return [
        _item(e["id"], e.get("title"), e.get("channel") or e.get("uploader"), e.get("duration"))
        for e in info.get("entries", []) or []
        if e and e.get("id")
    ]


def _search(q: str, n: int = 12) -> list:
    errors = []
    sources = [(b, lambda b=b: _search_piped(b, q)) for b in _alive(PIPED_APIS)]
    sources += [(b, lambda b=b: _search_invidious(b, q)) for b in _alive(INVIDIOUS_APIS)]
    sources.append(("yt-dlp", lambda: _search_ytdlp(q, n)))
    for name, fn in sources:
        try:
            res = fn()
            if res:
                return res[:n]
            errors.append(f"{name}: sin resultados")
        except Exception as e:
            errors.append(f"{name}: {clean_error(e)}")
    raise RuntimeError("Ninguna fuente pudo buscar. " + " | ".join(errors))


# ---------- Streams ----------
_cache: dict = {}
CACHE_TTL = 60 * 60 * 2


def _track(url: str, headers: Optional[dict] = None) -> dict:
    return {"url": url, "headers": headers or {"User-Agent": UA}}


def _choose(audio: list, combined: list, video: list) -> dict:
    """Cada lista: (puntuación, url). Audio solo si lo hay; para vídeo, mejor el combinado."""
    best = lambda lst: max(lst, key=lambda t: t[0])[1] if lst else None
    c = best(combined)
    a = best(audio) or c
    if not a:
        raise RuntimeError("sin flujos de audio utilizables")
    return {"audio": _track(a), "video": (_track(c or best(video)) if (c or video) else None)}


def _height(label) -> int:
    m = re.match(r"(\d+)", str(label or ""))
    return int(m.group(1)) if m else 0


def _video_score(mime: str, label) -> tuple:
    h = _height(label)
    return ("mp4" in mime, h <= 720, h if h <= 720 else -h)


def _streams_piped(base: str, vid: str) -> dict:
    data = _api_json(base, f"/streams/{vid}")
    audio, combined, video = [], [], []
    # se descartan HLS (Chrome no lo reproduce) y las copias LBRY (no son el archivo de YouTube)
    usable = lambda s: s.get("url") and "mpegurl" not in (s.get("mimeType") or "").lower() and "LBRY" not in str(s.get("format"))
    for s in filter(usable, data.get("audioStreams") or []):
        audio.append((("mp4" in (s.get("mimeType") or ""), s.get("bitrate") or 0), s["url"]))
    for s in filter(usable, data.get("videoStreams") or []):
        if "odycdn" in s["url"]:
            continue
        entry = (_video_score(s.get("mimeType") or "", s.get("quality")), s["url"])
        (video if s.get("videoOnly") else combined).append(entry)
    return _choose(audio, combined, video)


def _streams_invidious(base: str, vid: str) -> dict:
    # local=true: las URLs pasan por la propia instancia (no quedan ligadas a nuestra IP)
    data = _api_json(base, f"/api/v1/videos/{vid}", {"local": "true"})
    audio, combined, video = [], [], []
    for s in data.get("adaptiveFormats") or []:
        kind, url = s.get("type") or "", s.get("url")
        if not url:
            continue
        if kind.startswith("audio/"):
            audio.append((("mp4" in kind, int(s.get("bitrate") or 0)), urljoin(base, url)))
        elif kind.startswith("video/"):
            video.append((_video_score(kind, s.get("qualityLabel")), urljoin(base, url)))
    for s in data.get("formatStreams") or []:
        if s.get("url"):
            combined.append((_video_score(s.get("type") or "", s.get("qualityLabel")), urljoin(base, s["url"])))
    return _choose(audio, combined, video)


def _streams_ytdlp(vid: str, default_clients: bool = False) -> dict:
    if default_clients:  # clientes que elige yt-dlp: suelen dar dos pistas separadas
        fmt = "bestvideo[height<=720][vcodec^=avc1][ext=mp4]+bestaudio[ext=m4a]/bestaudio[ext=m4a]/bestaudio"
        extra = {"extractor_args": {}}
    else:
        fmt = "best[ext=mp4][acodec!=none][vcodec!=none]/bestaudio[ext=m4a]/bestaudio/best"
        extra = {}
    with yt_dlp.YoutubeDL(ydl_opts(format=fmt, ignore_no_formats_error=True, **extra)) as ydl:
        info = ydl.extract_info(f"https://www.youtube.com/watch?v={vid}", download=False)
    audio = video = None
    for f in info.get("requested_formats") or [info]:
        if not f.get("url") or not str(f.get("protocol", "")).startswith("http"):
            continue
        track = _track(f["url"], f.get("http_headers"))
        if f.get("acodec") not in (None, "none"):
            audio = track
        if f.get("vcodec") not in (None, "none"):
            video = track
    if not audio:
        raise RuntimeError("YouTube no devolvió ningún formato reproducible")
    return {"audio": audio, "video": video}


def _playable(track: dict) -> None:
    """Comprueba que la URL entrega bytes de verdad antes de darla por buena."""
    headers = {**track["headers"], "Range": "bytes=0-1"}
    with httpx.stream("GET", track["url"], headers=headers, timeout=API_TIMEOUT, follow_redirects=True) as r:
        ctype = r.headers.get("content-type", "")
        if r.status_code not in (200, 206) or ctype.startswith(("text/", "application/json")):
            raise RuntimeError(f"la URL de audio respondió {r.status_code} {ctype}".strip())


def _sources(vid: str) -> list:
    out = [(b, lambda b=b: _streams_piped(b, vid)) for b in _alive(PIPED_APIS)]
    out += [(b, lambda b=b: _streams_invidious(b, vid)) for b in _alive(INVIDIOUS_APIS)]
    out.append(("yt-dlp", lambda: _streams_ytdlp(vid)))
    out.append(("yt-dlp (por defecto)", lambda: _streams_ytdlp(vid, True)))
    return out


def _extract(vid: str) -> dict:
    cached = _cache.get(vid)
    if cached and time.time() - cached[0] < CACHE_TTL:
        return cached[1]
    if not _ID.match(vid):
        raise RuntimeError("id de vídeo no válido")
    errors = []
    for name, fn in _sources(vid):
        try:
            data = fn()
            _playable(data["audio"])
            data["source"] = name
            _cache[vid] = (time.time(), data)
            return data
        except Exception as e:
            errors.append(f"{name}: {clean_error(e)}")
    raise RuntimeError("Ninguna fuente pudo entregar el audio. " + " | ".join(errors))


def _fmt_duration(sec: Optional[float]) -> str:
    if not sec:
        return ""
    sec = int(sec)
    h, rem = divmod(sec, 3600)
    m, s = divmod(rem, 60)
    return f"{h}:{m:02d}:{s:02d}" if h else f"{m}:{s:02d}"


@app.get("/")
def root():
    return {"ok": True}


@app.get("/debug")
async def debug(id: str = "dQw4w9WgXcQ"):
    """Diagnóstico: prueba TODAS las fuentes con un vídeo y dice cuál funciona."""
    if not _ID.match(id):
        raise HTTPException(400, "id no válido")
    _down.clear()

    def run(fn):
        try:
            data = fn()
            _playable(data["audio"])
            return "OK"
        except Exception as e:
            return clean_error(e)

    sources = _sources(id)
    results = await asyncio.gather(*[asyncio.to_thread(run, fn) for _, fn in sources])
    return {"id": id, "fuentes": {name: res for (name, _), res in zip(sources, results)}}


COVER_HOSTS = re.compile(r"^https://(i\.ytimg\.com|[a-z0-9-]+\.mzstatic\.com)/")


@app.get("/cover")
async def cover(url: str):
    """Carátula con CORS, para que el frontend pueda leer su color. Solo YouTube e iTunes."""
    if not COVER_HOSTS.match(url):
        raise HTTPException(400, "url no permitida")
    async with httpx.AsyncClient(timeout=10) as c:
        r = await c.get(url)
    if r.status_code != 200:
        raise HTTPException(404, "sin carátula")
    return Response(r.content, media_type=r.headers.get("content-type", "image/jpeg"),
                    headers={"Cache-Control": "public, max-age=86400", "Access-Control-Allow-Origin": "*"})


@app.get("/search")
async def search(q: str):
    if not q.strip():
        return []
    try:
        return await asyncio.to_thread(_search, q.strip())
    except Exception as e:
        return error_response(e)


# ---------- Artistas / álbumes (iTunes Search API, gratis y sin clave) ----------
ITUNES = "https://itunes.apple.com"


def _art(url: Optional[str], size: int = 400) -> str:
    return url.replace("100x100", f"{size}x{size}") if url else ""


async def _itunes(path: str, **params):
    # iTunes limita las peticiones seguidas (403/429): reintentar con espera
    async with httpx.AsyncClient(timeout=20) as c:
        for attempt in range(4):
            r = await c.get(f"{ITUNES}/{path}", params=params)
            if r.status_code in (403, 429, 503):
                await asyncio.sleep(1.5 * (attempt + 1))
                continue
            r.raise_for_status()
            return r.json().get("results", [])
        r.raise_for_status()


@app.get("/artists")
async def artists(q: str):
    res = await _itunes("search", term=q, entity="musicArtist", limit=12, country="ES")
    out, names = [], set()
    for a in res:
        n = (a.get("artistName") or "").lower()
        if a.get("artistId") and n not in names:  # iTunes devuelve duplicados
            names.add(n)
            out.append({"id": a["artistId"], "name": a.get("artistName"), "genre": a.get("primaryGenreName")})
    return await asyncio.gather(*[_cover(a) for a in out])


async def _cover(a):
    """Carátula del artista: la del disco más reciente."""
    try:
        al = await _itunes("lookup", id=a["id"], entity="album", limit=1, country="ES")
        for x in al:
            if x.get("wrapperType") == "collection":
                a["image"] = _art(x.get("artworkUrl100"))
                break
    except Exception:
        pass
    return a


# Artistas ya metidos en la app (se pueden cambiar/añadir aquí)
GENRES = {
    "Rap español": [
        "SFDK", "Violadores del Verso", "Kase.O", "Nach", "Natos y Waor", "Ayax y Prok", "Zatu", "Elphomega",
        "Mala Rodríguez", "Rapsusklei", "Tote King", "Shotta", "Juaninacka", "Hard GZ", "Lírico", "Ana Tijoux",
        "Dellafuente", "Recycled J", "Cruz Cafuné", "Morad", "Khaled", "Foyone", "Jarfaiter", "Hijos de la Ruina",
    ],
    "Urbano / Latino": [
        "Bad Bunny", "Quevedo", "Bizarrap", "Rauw Alejandro", "Feid", "J Balvin", "Karol G", "Anuel AA",
        "Myke Towers", "Duki", "Nicky Jam", "Daddy Yankee", "Don Omar", "Wisin & Yandel", "Ozuna", "Maluma",
        "Mora", "Saiko", "Jhayco", "Arcángel", "Eladio Carrión", "Peso Pluma", "Natanael Cano", "Becky G",
    ],
    "Pop": [
        "Rosalía", "C. Tangana", "Aitana", "Pablo Alborán", "Melendi", "Alejandro Sanz", "Shakira", "Enrique Iglesias",
        "Dua Lipa", "Taylor Swift", "Ed Sheeran", "The Weeknd", "Ariana Grande", "Billie Eilish", "Harry Styles", "Adele",
        "Rihanna", "Bruno Mars", "Lady Gaga", "Coldplay", "Imagine Dragons", "Olivia Rodrigo", "Sabrina Carpenter", "Lola Índigo",
    ],
    "Rock": [
        "Extremoduro", "Fito & Fitipaldis", "Platero y Tú", "Marea", "Barricada", "Los Suaves", "Héroes del Silencio", "Estopa",
        "Queen", "AC/DC", "Led Zeppelin", "Pink Floyd", "The Rolling Stones", "The Beatles", "Nirvana", "Guns N' Roses",
        "Red Hot Chili Peppers", "Foo Fighters", "Green Day", "Linkin Park", "Muse", "Arctic Monkeys", "U2", "Oasis",
    ],
    "Metal": [
        "Metallica", "Iron Maiden", "Black Sabbath", "Megadeth", "Slayer", "Pantera", "Judas Priest", "Rammstein",
        "Mägo de Oz", "Barón Rojo", "Ñu", "Saratoga", "Avalanch", "Angelus Apatrida", "Sepultura", "System Of A Down",
        "Slipknot", "Metal Church", "Opeth", "Dream Theater", "Gojira", "Nightwish", "Sabaton", "Helloween",
    ],
    "Hip-hop internacional": [
        "Eminem", "Kendrick Lamar", "Drake", "Jay-Z", "Kanye West", "Travis Scott", "J. Cole", "50 Cent",
        "Snoop Dogg", "Dr. Dre", "2Pac", "The Notorious B.I.G.", "Nas", "Wu-Tang Clan", "Outkast", "Lil Wayne",
        "Post Malone", "Tyler, The Creator", "A$AP Rocky", "Migos", "Cypress Hill", "Public Enemy", "Run-D.M.C.", "Lauryn Hill",
    ],
    "Electrónica": [
        "Daft Punk", "David Guetta", "Calvin Harris", "Avicii", "Martin Garrix", "Deadmau5", "The Chemical Brothers", "Justice",
        "Skrillex", "Kygo", "Swedish House Mafia", "Tiësto", "Armin van Buuren", "Carl Cox", "Paul Kalkbrenner", "Fatboy Slim",
        "Prodigy", "Moby", "Aphex Twin", "Jamie xx", "Disclosure", "Fred again..", "Peggy Gou", "Charlotte de Witte",
    ],
    "Flamenco y rumba": [
        "Camarón de la Isla", "Paco de Lucía", "Estrella Morente", "Diego el Cigala", "Niña Pastori", "Pitingo", "Kiko Veneno", "Los Chunguitos",
        "Gipsy Kings", "Los Chichos", "Los Chiquitos de Algeciras", "Tomatito", "Vicente Amigo", "Miguel Poveda", "Remedios Amaya", "El Barrio",
        "Chambao", "Ojos de Brujo", "Jarabe de Palo", "Manolo García", "Lola Flores", "Rocío Jurado", "Antonio Orozco", "Raimundo Amador",
    ],
    "Clásicos españoles": [
        "Joaquín Sabina", "Joan Manuel Serrat", "Mecano", "Los Secretos", "Radio Futura", "Hombres G", "Loquillo", "Antonio Vega",
        "Rosana", "Luz Casal", "Ana Belén", "Miguel Ríos", "Julio Iglesias", "Raphael", "Camilo Sesto", "Nacha Pop",
        "La Oreja de Van Gogh", "El Canto del Loco", "Amaral", "Dani Martín", "Alejandro Sanz", "Fangoria", "Siniestro Total", "Los Planetas",
    ],
}
CACHE_FILE = Path(__file__).with_name("featured_cache.json")
try:
    _featured_cache: dict = json.loads(CACHE_FILE.read_text(encoding="utf-8"))
except Exception:
    _featured_cache = {}


def _save_cache():
    try:
        CACHE_FILE.write_text(json.dumps(_featured_cache, ensure_ascii=False), encoding="utf-8")
    except Exception:
        pass  # en Render el disco es efímero: no pasa nada, se recalcula


@app.get("/genres")
def genres():
    return list(GENRES.keys())


@app.get("/featured")
async def featured(genre: str = ""):
    genre = genre if genre in GENRES else next(iter(GENRES))
    FEATURED = GENRES[genre]
    if genre in _featured_cache:
        return _featured_cache[genre]

    sem = asyncio.Semaphore(3)

    async def one(name):
        # una sola llamada: el primer disco del artista da su id, nombre y carátula
        async with sem:
            try:
                res = await _itunes("search", term=name, entity="album", attribute="artistTerm", limit=1, country="ES")
                if res and res[0].get("artistId"):
                    x = res[0]
                    return {
                        "id": x["artistId"],
                        "name": x.get("artistName"),
                        "genre": x.get("primaryGenreName"),
                        "image": _art(x.get("artworkUrl100")),
                    }
            except Exception:
                pass
            return None

    got, seen = [], set()
    for a in await asyncio.gather(*[one(n) for n in FEATURED]):
        if a and a["id"] not in seen:
            seen.add(a["id"])
            got.append(a)
    if len(got) >= len(FEATURED) * 0.8:
        _featured_cache[genre] = got
        _save_cache()
    return got


@app.get("/albums")
async def albums(id: int):
    res = await _itunes("lookup", id=id, entity="album", limit=200, country="ES")
    seen, out = set(), []
    for x in res:
        if x.get("wrapperType") != "collection":
            continue
        if (x.get("collectionName") or "").endswith("- Single"):
            continue  # solo discos (CDs) y EPs
        key = (x.get("collectionName") or "").lower()
        if key in seen:
            continue
        seen.add(key)
        out.append(
            {
                "id": x["collectionId"],
                "name": x.get("collectionName"),
                "artist": x.get("artistName"),
                "year": (x.get("releaseDate") or "")[:4],
                "cover": _art(x.get("artworkUrl100")),
                "tracks": x.get("trackCount"),
            }
        )
    out.sort(key=lambda a: a["year"], reverse=True)
    return out


@app.get("/album")
async def album(id: int):
    res = await _itunes("lookup", id=id, entity="song", limit=200, country="ES")
    out = []
    for x in res:
        if x.get("wrapperType") != "track" or x.get("kind") != "song":
            continue
        secs = int((x.get("trackTimeMillis") or 0) / 1000)
        out.append(
            {
                "id": f"it-{x['trackId']}",
                "title": x.get("trackName"),
                "channel": x.get("artistName"),
                "duration": _fmt_duration(secs),
                "seconds": secs,
                "thumbnail": _art(x.get("artworkUrl100")),
                "query": f"{x.get('artistName')} - {x.get('trackName')}",
                "number": x.get("trackNumber"),
                "disc": x.get("discNumber"),
            }
        )
    out.sort(key=lambda t: (t["disc"] or 1, t["number"] or 0))
    return out


def _resolve(q: str, secs: int) -> str:
    entries = _search(f"{q} audio", 6)
    if secs:
        best = min(entries, key=lambda e: abs((e["seconds"] or 10**6) - secs))
        if abs((best["seconds"] or 10**6) - secs) <= max(15, secs * 0.2):
            return best["id"]
    return entries[0]["id"]


@app.get("/resolve")
async def resolve(q: str, secs: int = 0):
    """Convierte 'artista - canción' en el id de YouTube más parecido (por duración)."""
    try:
        return {"id": await asyncio.to_thread(_resolve, q, secs)}
    except Exception as e:
        return error_response(e)


@app.get("/stream")
async def stream(id: str):
    """Busca una fuente que funcione y devuelve las rutas /proxy (con CORS) para el reproductor."""
    try:
        data = await asyncio.to_thread(_extract, id)
    except Exception as e:
        return error_response(e)
    return {
        "id": id,
        "source": data["source"],
        "proxy_audio": f"/proxy?id={id}&kind=audio",
        "proxy_video": f"/proxy?id={id}&kind=video" if data["video"] else None,
    }


@app.get("/proxy")
async def proxy(id: str, request: Request, kind: str = "audio"):
    if kind not in ("audio", "video"):
        raise HTTPException(400, "kind no válido")
    try:
        data = await asyncio.to_thread(_extract, id)
    except Exception as e:
        return error_response(e)
    track = data.get(kind)
    if not track:
        raise HTTPException(404, f"no {kind} track")

    headers = {k: v for k, v in track["headers"].items() if k.lower() not in ("accept-encoding", "range")}
    if "range" in request.headers:
        headers["Range"] = request.headers["range"]

    client = httpx.AsyncClient(timeout=httpx.Timeout(30, read=None), follow_redirects=True)
    try:
        upstream = await client.send(client.build_request("GET", track["url"], headers=headers), stream=True)
    except httpx.HTTPError as e:
        await client.aclose()
        _cache.pop(id, None)
        return error_response(RuntimeError(f"no se pudo conectar con la fuente: {type(e).__name__}"))

    if upstream.status_code >= 400:
        await upstream.aclose()
        await client.aclose()
        _cache.pop(id, None)
        return JSONResponse(
            status_code=upstream.status_code,
            content={"error": f"la fuente respondió {upstream.status_code} al reenviar el {kind}"},
        )

    out_headers = {"Accept-Ranges": "bytes", "Access-Control-Allow-Origin": "*"}
    for h in ("Content-Length", "Content-Range"):
        if h in upstream.headers:
            out_headers[h] = upstream.headers[h]

    async def body():
        try:
            async for chunk in upstream.aiter_raw():
                yield chunk
        finally:
            await upstream.aclose()
            await client.aclose()

    return StreamingResponse(
        body(),
        status_code=upstream.status_code,
        media_type=upstream.headers.get("content-type", "video/mp4"),
        headers=out_headers,
    )
