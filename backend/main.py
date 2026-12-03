import asyncio
import json
import os
import re
import shutil
import sys
import threading
import time
import unicodedata
from pathlib import Path
from typing import Optional

import httpx
import yt_dlp
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response, StreamingResponse
from ytmusicapi import YTMusic

app = FastAPI(title="IGP Sound backend")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Content-Range", "Accept-Ranges", "Content-Length"],
)

# Catálogo: YouTube Music (ytmusicapi, sin cookies). Audio: yt-dlp + proveedor de PO Token (bgutil).
POT_URL = os.getenv("POT_PROVIDER_URL", "http://127.0.0.1:4416")
PLAYER_CLIENTS = [c.strip() for c in os.getenv("YT_PLAYER_CLIENTS", "mweb,ios").split(",") if c.strip()]
YT_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")


def error_response(e: Exception, status: int = 502) -> JSONResponse:
    msg = re.sub(r"\x1b\[[0-9;]*m", "", str(e))
    msg = re.sub(r"^ERROR:\s*", "", msg).strip()[:300] or type(e).__name__
    return JSONResponse(status_code=status, content={"error": msg, "detail": msg})


def _fmt_duration(sec: Optional[float]) -> str:
    if not sec:
        return ""
    sec = int(sec)
    h, rem = divmod(sec, 3600)
    m, s = divmod(rem, 60)
    return f"{h}:{m:02d}:{s:02d}" if h else f"{m}:{s:02d}"


# ---------- YouTube Music ----------
_ytm: Optional[YTMusic] = None


def ytm() -> YTMusic:
    global _ytm
    if _ytm is None:
        _ytm = YTMusic()
    return _ytm


def _clock(text) -> int:
    total = 0
    for part in str(text or "").split(":"):
        total = total * 60 + (int(part) if part.isdigit() else 0)
    return total


def _item(t: dict) -> Optional[dict]:
    vid = t.get("videoId")
    if not vid:
        return None
    secs = int(t.get("duration_seconds") or _clock(t.get("length") or t.get("duration")))
    thumbs = t.get("thumbnails") or t.get("thumbnail") or []
    cover = thumbs[-1]["url"] if thumbs else f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg"
    cover = re.sub(r"=w\d+-h\d+", "=w544-h544", cover)  # carátula cuadrada grande
    return {
        "id": vid,
        "title": t.get("title"),
        "channel": ", ".join(a["name"] for a in t.get("artists") or [] if a.get("name")),
        "duration": _fmt_duration(secs),
        "seconds": secs,
        "thumbnail": cover,
    }


def _search(q: str, n: int = 12) -> list:
    found = ytm().search(q, filter="songs", limit=n)
    return [x for x in map(_item, found) if x][:n]


def _recommend(vid: str, n: int = 20) -> list:
    """La 'radio' de YouTube Music a partir de una canción."""
    tracks = ytm().get_watch_playlist(videoId=vid, radio=True, limit=n + 1).get("tracks", [])
    return [x for x in map(_item, tracks) if x and x["id"] != vid][:n]


# ---------- Audio (yt-dlp + PO Token) ----------
class _Silent:
    def debug(self, msg): pass
    def warning(self, msg): pass
    def error(self, msg): pass


def _js_runtimes() -> dict:
    found = {name: {} for name in ("node", "deno") if shutil.which(name)}
    return found


def ydl_opts(clients: Optional[list]) -> dict:
    args = {"youtubepot-bgutilhttp": {"base_url": [POT_URL]}}
    if clients:
        args["youtube"] = {"player_client": clients}
    return {
        "quiet": True,
        "no_warnings": True,
        "logger": _Silent(),
        "skip_download": True,
        "socket_timeout": 15,
        "format": "bestaudio[ext=m4a]/best[ext=mp4][acodec!=none]/bestaudio/best",
        "extractor_args": args,
        "js_runtimes": _js_runtimes(),
    }


_cache: dict = {}
_locks: dict = {}
CACHE_TTL = 60 * 60 * 2


def _try_extract(vid: str, clients: Optional[list]) -> dict:
    with yt_dlp.YoutubeDL(ydl_opts(clients)) as ydl:
        info = ydl.extract_info(f"https://www.youtube.com/watch?v={vid}", download=False)
    f = (info.get("requested_formats") or [info])[0]
    if not f.get("url") or not str(f.get("protocol", "")).startswith("http"):
        raise RuntimeError("YouTube no devolvió ningún formato reproducible")
    # YouTube activa la URL unos segundos después: pedirla antes da 403
    wait = (f.get("available_at") or 0) - time.time()
    if wait > 0:
        time.sleep(min(wait, 15) + 0.5)
    headers = f.get("http_headers") or {}
    check = httpx.get(f["url"], headers={**headers, "Range": "bytes=0-1"}, timeout=15, follow_redirects=True)
    if check.status_code not in (200, 206):
        raise RuntimeError(f"la URL de audio respondió {check.status_code}")
    ctype = "audio/mp4" if f.get("ext") in ("m4a", "mp4") else check.headers.get("content-type", "audio/webm")
    return {"url": f["url"], "headers": headers, "type": ctype, "format": f.get("format_id")}


def _extract(vid: str) -> dict:
    with _locks.setdefault(vid, threading.Lock()):  # precarga y reproducción no extraen dos veces
        cached = _cache.get(vid)
        if cached and time.time() - cached[0] < CACHE_TTL:
            return cached[1]
        errors = []
        for name, clients in ((",".join(PLAYER_CLIENTS), PLAYER_CLIENTS), ("por defecto", None)):
            try:
                data = _try_extract(vid, clients)
                data["clients"] = name
                _cache[vid] = (time.time(), data)
                return data
            except Exception as e:
                errors.append(f"[{name}] {str(e)[:200]}")
        raise RuntimeError(" | ".join(errors))


def _check_id(vid: str):
    if not YT_ID.match(vid):
        raise HTTPException(400, "id no válido: vuelve a buscar la canción")


def _pot_status() -> str:
    try:
        return "OK " + httpx.get(f"{POT_URL}/ping", timeout=5).json().get("version", "")
    except Exception:
        return "NO RESPONDE (sin generador de PO Token)"


# ---------- Endpoints ----------
@app.get("/")
def root():
    return {"ok": True}


@app.get("/debug")
async def debug(id: str = "dQw4w9WgXcQ"):
    _check_id(id)
    out = {"yt_dlp": yt_dlp.version.__version__, "js_runtimes": list(_js_runtimes()),
           "po_token_provider": await asyncio.to_thread(_pot_status), "player_clients": PLAYER_CLIENTS}
    _cache.pop(id, None)
    try:
        d = await asyncio.to_thread(_extract, id)
        out["audio"] = f"OK (clientes {d['clients']}, formato {d['format']})"
    except Exception as e:
        out["audio"] = str(e)[:500]
    return out


@app.get("/search")
async def search(q: str):
    if not q.strip():
        return []
    try:
        return await asyncio.to_thread(_search, q.strip())
    except Exception as e:
        return error_response(e)


@app.get("/recommend")
async def recommend(id: str):
    _check_id(id)
    try:
        return await asyncio.to_thread(_recommend, id)
    except Exception as e:
        return error_response(e)


@app.get("/stream")
async def stream(id: str):
    _check_id(id)
    try:
        await asyncio.to_thread(_extract, id)
    except Exception as e:
        return error_response(e)
    return {"id": id, "proxy_audio": f"/proxy?id={id}"}


@app.get("/proxy")
async def proxy(id: str, request: Request):
    _check_id(id)
    try:
        d = await asyncio.to_thread(_extract, id)
    except Exception as e:
        return error_response(e)
    res = await _forward(d["url"], d["headers"], request, d["type"])
    if res.status_code >= 400:
        _cache.pop(id, None)
    return res


async def _forward(url: str, headers: dict, request: Request, ctype: str) -> Response:
    headers = {k: v for k, v in headers.items() if k.lower() not in ("accept-encoding", "range")}
    if "range" in request.headers:
        headers["Range"] = request.headers["range"]
    client = httpx.AsyncClient(timeout=httpx.Timeout(30, read=None), follow_redirects=True)
    try:
        upstream = await client.send(client.build_request("GET", url, headers=headers), stream=True)
    except httpx.HTTPError as e:
        await client.aclose()
        return error_response(RuntimeError(f"no se pudo conectar con la fuente: {type(e).__name__}"))
    if upstream.status_code >= 400:
        await upstream.aclose()
        await client.aclose()
        return error_response(RuntimeError(f"la fuente respondió {upstream.status_code}"))

    out = {"Accept-Ranges": "bytes", "Access-Control-Allow-Origin": "*"}
    for h in ("Content-Length", "Content-Range"):
        if h in upstream.headers:
            out[h] = upstream.headers[h]

    async def body():
        try:
            async for chunk in upstream.aiter_raw():
                yield chunk
        finally:
            await upstream.aclose()
            await client.aclose()

    return StreamingResponse(body(), status_code=upstream.status_code,
                             media_type=ctype, headers=out)


def _words(text: str) -> set:
    text = unicodedata.normalize("NFKD", text or "").encode("ascii", "ignore").decode().lower()
    text = re.sub(r"\(.*?\)|\[.*?\]", " ", text)
    return set(re.findall(r"[a-z0-9]+", text))


def _match(wanted: set, found: str) -> float:
    return len(wanted & _words(found)) / len(wanted) if wanted else 0


@app.get("/video")
async def video(q: str, secs: int = 0):
    """Videoclips de Dailymotion ordenados: coincidencia de título, 'oficial' y duración."""
    try:
        async with httpx.AsyncClient(timeout=10) as c:
            r = await c.get(DAILYMOTION, params={
                "search": q, "limit": 15, "fields": "id,title,duration,thumbnail_480_url,allow_embed"})
        r.raise_for_status()
        items = r.json().get("list", [])
    except Exception as e:
        return error_response(e)
    wanted = _words(q)

    def score(v):
        s = _match(wanted, v.get("title")) * 3
        if _words(v.get("title")) & {"official", "oficial", "videoclip"}:
            s += 0.5
        if secs:
            s += max(0, 1 - abs((v.get("duration") or 0) - secs) / 60)
        return s

    good = [v for v in items if v.get("allow_embed", True) and _match(wanted, v.get("title")) >= 0.5]
    good.sort(key=score, reverse=True)
    return [{"id": v["id"], "title": v.get("title"), "duration": v.get("duration"),
             "thumbnail": v.get("thumbnail_480_url")} for v in good[:3]]


COVER_HOSTS = re.compile(r"^https://([a-z0-9-]+\.googleusercontent\.com|i\.ytimg\.com|[a-z0-9-]+\.mzstatic\.com)/")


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
    """'Artista - Canción' -> id de YouTube Music (por título y duración)."""
    artist, _, title = q.partition(" - ")
    wanted = _words(title or artist)
    found = _search(q.replace(" - ", " "), 10)
    good = [t for t in found if _match(wanted, t["title"]) >= 0.5
            and (not secs or abs(t["seconds"] - secs) <= max(15, secs * 0.2))]
    if not good:
        raise RuntimeError("no se encontró esta canción en YouTube Music")
    return good[0]["id"]


@app.get("/resolve")
async def resolve(q: str, secs: int = 0):
    try:
        return {"id": await asyncio.to_thread(_resolve, q, secs)}
    except Exception as e:
        return error_response(e, 404)
