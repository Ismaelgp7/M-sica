import base64
import json
import os
import re
import shutil
import sys
import tempfile
import time
import asyncio
from pathlib import Path
from typing import Optional

import httpx
import yt_dlp
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse

app = FastAPI(title="Musica backend")

# ---------- Configuración de yt-dlp contra el bloqueo de IPs de datacenter ----------
# Clientes móviles/TV de YouTube: suelen saltarse el bloqueo que sufre el cliente web en Render.
# Se pueden cambiar sin tocar código con la variable YT_PLAYER_CLIENTS (p. ej. "mweb,tv").
# Con cookies, ios/android las ignoran y 'web' sola da errores de PO Token: se usa tv_embedded + web.
SECRET_COOKIE_PATHS = [
    os.getenv("YT_COOKIES_FILE", ""),
    "/etc/secrets/cookies.txt",  # Secret File de Render
    str(Path(__file__).with_name("cookies.txt")),  # local: backend/cookies.txt
    "cookies.txt",
]
MOBILE_UA = os.getenv(
    "YT_USER_AGENT",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 "
    "(KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
)


def _load_cookies() -> Optional[str]:
    """Busca las cookies en este orden: Secret File (/etc/secrets/cookies.txt), cookies.txt local,
    YOUTUBE_COOKIES_B64 y YOUTUBE_COOKIES. Devuelve la ruta de una COPIA escribible: los Secret Files
    de Render son de solo lectura y yt-dlp reescribe el cookiefile al cerrar."""
    raw = ""
    for p in SECRET_COOKIE_PATHS:
        if p and os.path.isfile(p):
            try:
                raw = Path(p).read_text(encoding="utf-8", errors="replace")
                print(f"Cookies de YouTube leídas de {p}")
                break
            except Exception as e:
                print(f"No se pudo leer {p}: {e}")
    if not raw.strip():
        raw = os.getenv("YOUTUBE_COOKIES", "")
        b64 = os.getenv("YOUTUBE_COOKIES_B64", "")
        if b64.strip():
            try:
                raw = base64.b64decode(b64).decode("utf-8")
            except Exception:
                print("YOUTUBE_COOKIES_B64 no es base64 válido; se ignora")
                return None
    raw = raw.strip().replace("\r\n", "\n").replace("\\n", "\n")
    if not raw:
        return None
    if not raw.startswith("# Netscape HTTP Cookie File"):
        raw = "# Netscape HTTP Cookie File\n" + raw
    # yt-dlp reescribe el archivo de cookies: usar una copia en un directorio temporal
    path = Path(tempfile.gettempdir()) / "yt_cookies.txt"
    path.write_text(raw + "\n", encoding="utf-8")
    print(f"Cookies de YouTube cargadas ({len(raw.splitlines())} líneas)")
    return str(path)


COOKIE_FILE = _load_cookies()

# Clientes de YouTube. Variable YT_PLAYER_CLIENTS para cambiarlos sin tocar código.
PLAYER_CLIENTS = [c.strip() for c in os.getenv("YT_PLAYER_CLIENTS", "web,tv_embedded,android").split(",") if c.strip()]


def _find_js_runtimes() -> dict:
    """Runtime de JavaScript para que yt-dlp resuelva los desafíos de YouTube (sin él, el cliente
    'web' pierde casi todos los formatos). Se instala con pip (paquete 'deno'); la ruta se pasa
    explícita porque el directorio de scripts del venv puede no estar en el PATH."""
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
    opts = {
        "quiet": True,
        "no_warnings": True,
        "skip_download": True,
        "user_agent": MOBILE_UA,
        "extractor_args": {"youtube": {"player_client": PLAYER_CLIENTS}},
        **extra,
    }
    if JS_RUNTIMES:
        opts["js_runtimes"] = JS_RUNTIMES
    if COOKIE_FILE:
        opts["cookiefile"] = COOKIE_FILE
    return opts


_ANSI = re.compile(r"\x1b\[[0-9;]*m")


def clean_error(e: Exception) -> str:
    """Mensaje real de yt-dlp, sin colores ni prefijo 'ERROR:'."""
    msg = _ANSI.sub("", str(e)).strip()
    return re.sub(r"^ERROR:\s*", "", msg)


def error_response(e: Exception, status: int = 502) -> JSONResponse:
    msg = clean_error(e)
    return JSONResponse(
        status_code=status,
        content={
            "error": msg,
            "detail": msg,
            "player_clients": PLAYER_CLIENTS,
            "cookies": bool(COOKIE_FILE),
        },
    )

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Content-Range", "Accept-Ranges", "Content-Length"],
)

# YouTube ya no ofrece formatos combinados (video+audio): se piden dos pistas
# (vídeo H.264 <=720p sin audio + audio m4a) y el frontend las sincroniza.
FORMAT = (
    "best[ext=mp4][acodec!=none][vcodec!=none]"  # 1º: vídeo+audio juntos (itag 18 y similares)
    "/best[acodec!=none][vcodec!=none]"
    "/bestvideo[height<=720][vcodec^=avc1]+bestaudio[ext=m4a]"  # 2º: dos pistas
    "/bestvideo[height<=720]+bestaudio"
    "/bestaudio"  # 3º: solo audio
    "/best"
)


def _pick_manually(info: dict) -> dict:
    """Respaldo si ningún selector de yt-dlp coincide: elige a mano entre info['formats']."""
    fmts = [f for f in info.get("formats", []) if f.get("url") and str(f.get("protocol", "")).startswith("http")]
    has = lambda f, k: f.get(k) not in (None, "none")
    combined = [f for f in fmts if has(f, "vcodec") and has(f, "acodec")]
    audio = [f for f in fmts if has(f, "acodec") and not has(f, "vcodec")]
    video = [f for f in fmts if has(f, "vcodec") and not has(f, "acodec") and (f.get("height") or 0) <= 720]
    audio.sort(key=lambda f: (f.get("ext") == "m4a", f.get("abr") or 0), reverse=True)
    video.sort(key=lambda f: (str(f.get("vcodec", "")).startswith("avc1"), f.get("height") or 0), reverse=True)
    combined.sort(key=lambda f: (f.get("ext") == "mp4", f.get("height") or 0), reverse=True)
    if combined:
        return {"requested_formats": [combined[0]], "title": info.get("title")}
    if audio:
        return {"requested_formats": ([video[0]] if video else []) + [audio[0]], "title": info.get("title")}
    # sin nada reproducible: incluir en el error lo que YouTube SÍ devolvió, para diagnosticar
    raise RuntimeError(
        "YouTube no ofrece ningún formato reproducible para este vídeo. "
        f"Formatos recibidos: {_summarize(info.get('formats', []))}. "
        f"JS runtime: {list(JS_RUNTIMES) or 'ninguno'}. Cookies: {bool(COOKIE_FILE)}. Clientes: {PLAYER_CLIENTS}"
    )


def _summarize(formats: list, limit: int = 30) -> str:
    """Resumen corto de formatos: id/protocolo/vídeo-audio/si trae URL."""
    out = []
    for f in formats[:limit]:
        v = "v" if f.get("vcodec") not in (None, "none") else "-"
        a = "a" if f.get("acodec") not in (None, "none") else "-"
        out.append(f"{f.get('format_id')}:{f.get('protocol')}:{v}{a}:{'url' if f.get('url') else 'SIN-URL'}")
    more = f" (+{len(formats) - limit} más)" if len(formats) > limit else ""
    return (", ".join(out) or "ninguno") + more

_cache: dict[str, tuple[float, dict]] = {}
CACHE_TTL = 60 * 60 * 3  # las URLs de YouTube caducan en ~6h


def _fmt_duration(sec: Optional[float]) -> str:
    if not sec:
        return ""
    sec = int(sec)
    h, rem = divmod(sec, 3600)
    m, s = divmod(rem, 60)
    return f"{h}:{m:02d}:{s:02d}" if h else f"{m}:{s:02d}"


def _search(q: str):
    with yt_dlp.YoutubeDL(ydl_opts(extract_flat=True)) as ydl:
        info = ydl.extract_info(f"ytsearch12:{q}", download=False)
    out = []
    for e in info.get("entries", []) or []:
        if not e or not e.get("id"):
            continue
        out.append(
            {
                "id": e["id"],
                "title": e.get("title"),
                "channel": e.get("channel") or e.get("uploader"),
                "duration": _fmt_duration(e.get("duration")),
                "thumbnail": f"https://i.ytimg.com/vi/{e['id']}/hqdefault.jpg",
            }
        )
    return out


def _extract(video_id: str) -> dict:
    cached = _cache.get(video_id)
    if cached and time.time() - cached[0] < CACHE_TTL:
        return cached[1]
    url = f"https://www.youtube.com/watch?v={video_id}"
    # ignore_no_formats_error: si ningún selector coincide, yt-dlp devuelve igualmente la lista
    # completa de formatos (info["formats"]) en vez de lanzar "Requested format is not available".
    with yt_dlp.YoutubeDL(ydl_opts(format=FORMAT, ignore_no_formats_error=True)) as ydl:
        info = ydl.extract_info(url, download=False)
    if not info.get("requested_formats") and not info.get("url"):
        info = _pick_manually(info)  # nunca fallar por formato: elegir a mano el mejor disponible
    video_url = audio_url = None
    video_h = audio_h = {}
    for f in info.get("requested_formats") or [info]:
        # cada cliente (ios/android/tv) exige sus propias cabeceras al descargar: guardarlas
        if f.get("vcodec") not in (None, "none"):
            video_url, video_h = f["url"], f.get("http_headers") or {}
        if f.get("acodec") not in (None, "none"):
            audio_url, audio_h = f["url"], f.get("http_headers") or {}
    if not audio_url:
        raise RuntimeError("no audio format")
    data = {
        "audio": audio_url,
        "video": video_url,
        "audio_headers": audio_h,
        "video_headers": video_h,
        "title": info.get("title"),
    }
    _cache[video_id] = (time.time(), data)
    return data


@app.get("/")
def root():
    return {"ok": True}


@app.get("/debug")
async def debug(id: str = "dQw4w9WgXcQ"):
    """Diagnóstico: abre https://TU-APP.onrender.com/debug en el navegador. No expone cookies."""
    info_ = {
        "yt_dlp": yt_dlp.version.__version__,
        "python": sys.version.split()[0],
        "js_runtimes": list(JS_RUNTIMES),
        "cookies_loaded": bool(COOKIE_FILE),
        "player_clients": PLAYER_CLIENTS,
    }

    def run():
        with yt_dlp.YoutubeDL(ydl_opts(format="all", ignore_no_formats_error=True)) as ydl:
            return ydl.extract_info(f"https://www.youtube.com/watch?v={id}", download=False)

    try:
        info = await asyncio.to_thread(run)
        info_["formatos"] = _summarize(info.get("formats", []), limit=60)
        info_["titulo"] = info.get("title")
    except Exception as e:
        info_["error"] = clean_error(e)
    return info_


@app.get("/search")
async def search(q: str):
    if not q.strip():
        return []
    try:
        return await asyncio.to_thread(_search, q)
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


def _resolve(q: str, secs: int):
    with yt_dlp.YoutubeDL(ydl_opts(extract_flat=True)) as ydl:
        info = ydl.extract_info(f"ytsearch6:{q} audio", download=False)
    entries = [e for e in info.get("entries", []) if e and e.get("id")]
    if not entries:
        raise RuntimeError("sin resultados")
    if secs:
        best = min(entries, key=lambda e: abs((e.get("duration") or 10**6) - secs))
        if abs((best.get("duration") or 10**6) - secs) <= max(15, secs * 0.2):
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
    """Devuelve la URL directa (url) y una URL proxificada (proxy_url).
    Las URLs de googlevideo van ligadas a la IP del servidor que las extrae,
    por eso el reproductor usa proxy_url (el servidor reenvía los bytes con CORS)."""
    try:
        data = await asyncio.to_thread(_extract, id)
    except Exception as e:
        return error_response(e)  # incluye el mensaje real de YouTube/yt-dlp
    return {
        "id": id,
        "title": data["title"],
        "audio_url": data["audio"],
        "video_url": data["video"],
        "proxy_audio": f"/proxy?id={id}&kind=audio",
        "proxy_video": f"/proxy?id={id}&kind=video" if data["video"] else None,
    }


@app.get("/proxy")
async def proxy(id: str, request: Request, kind: str = "audio"):
    try:
        data = await asyncio.to_thread(_extract, id)
    except Exception as e:
        return error_response(e)
    target = data.get(kind)
    if not target:
        raise HTTPException(404, f"no {kind} track")

    # mismas cabeceras (User-Agent, etc.) que yt-dlp usó al extraer la URL con ese cliente
    headers = {k: v for k, v in (data.get(f"{kind}_headers") or {}).items() if k.lower() not in ("accept-encoding", "range")}
    headers.setdefault("User-Agent", MOBILE_UA)
    if "range" in request.headers:
        headers["Range"] = request.headers["range"]

    client = httpx.AsyncClient(timeout=None, follow_redirects=True)
    req = client.build_request("GET", target, headers=headers)
    upstream = await client.send(req, stream=True)

    if upstream.status_code >= 400:
        await upstream.aclose()
        await client.aclose()
        _cache.pop(id, None)
        return JSONResponse(
            status_code=upstream.status_code,
            content={"error": f"googlevideo respondió {upstream.status_code} al reenviar el {kind} (URL caducada o IP bloqueada)"},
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
