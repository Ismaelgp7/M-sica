"""IGP Sound - backend.

Búsqueda y audio/vídeo de YouTube a través de instancias públicas de Piped y, como respaldo,
de Invidious. No usa yt-dlp ni cookies: las instancias ya hacen la extracción y sirven los
flujos desde su propio proxy, así que no dependen de la IP del servidor ni de ninguna sesión.
"""
import asyncio
import json
import os
import sys
import time
from pathlib import Path
from typing import Any, Awaitable, Callable, Optional
from urllib.parse import parse_qs, quote, urlparse

import httpx
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response, StreamingResponse

app = FastAPI(title="Musica backend")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Content-Range", "Accept-Ranges", "Content-Length"],
)

# ---------- Instancias públicas (Piped primero, Invidious de respaldo) ----------
# Se pueden cambiar sin tocar código: variables de entorno con URLs separadas por comas.
def _env_list(name: str, default: list[str]) -> list[str]:
    raw = os.getenv(name, "")
    items = [u.strip().rstrip("/") for u in raw.split(",") if u.strip()]
    return items or default


PIPED_INSTANCES = _env_list(
    "PIPED_INSTANCES",
    ["https://kavin.rocks", "https://adminforge.de", "https://private.coffee", "https://leptons.xyz"],
)
INVIDIOUS_INSTANCES = _env_list(
    "INVIDIOUS_INSTANCES",
    ["https://nadeko.net", "https://datura.network"],
)
# Segundos que se espera a cada instancia antes de pasar a la siguiente.
INSTANCE_TIMEOUT = float(os.getenv("INSTANCE_TIMEOUT", "7"))
UA = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36"

Instance = tuple[str, str]  # ("piped" | "invidious", url base)
_last_ok: Optional[Instance] = None  # la última que respondió bien se prueba primero


def _instances() -> list[Instance]:
    order: list[Instance] = [("piped", u) for u in PIPED_INSTANCES] + [("invidious", u) for u in INVIDIOUS_INSTANCES]
    if _last_ok in order:
        order.remove(_last_ok)
        order.insert(0, _last_ok)
    return order


class UpstreamError(RuntimeError):
    pass


async def _get_json(client: httpx.AsyncClient, url: str, **params) -> Any:
    """GET que solo da por buena una respuesta 200 con JSON válido."""
    r = await client.get(url, params=params or None)
    if r.status_code != 200:
        raise UpstreamError(f"HTTP {r.status_code}")
    try:
        return r.json()
    except ValueError:
        raise UpstreamError("respuesta no es JSON")


async def _first_ok(op: Callable[[httpx.AsyncClient, str, str], Awaitable[Any]]) -> Any:
    """Ejecuta `op(client, tipo, base)` contra cada instancia, una tras otra, y devuelve el primer
    resultado válido. Cualquier fallo (red, timeout, no-200, JSON raro) pasa a la siguiente."""
    global _last_ok
    errors: list[str] = []
    async with httpx.AsyncClient(timeout=INSTANCE_TIMEOUT, follow_redirects=True, headers={"User-Agent": UA}) as client:
        for kind, base in _instances():
            try:
                result = await op(client, kind, base)
            except Exception as e:  # noqa: BLE001 - queremos seguir con la siguiente instancia
                errors.append(f"{base} ({kind}): {type(e).__name__} {e}".strip())
                continue
            _last_ok = (kind, base)
            return result
    raise UpstreamError("Ninguna instancia de Piped/Invidious respondió. " + " | ".join(errors))


def error_response(e: Exception, status: int = 502) -> JSONResponse:
    msg = str(e)
    return JSONResponse(status_code=status, content={"error": msg, "detail": msg})


def _fmt_duration(sec: Optional[float]) -> str:
    if not sec or sec < 0:
        return ""
    sec = int(sec)
    h, rem = divmod(sec, 3600)
    m, s = divmod(rem, 60)
    return f"{h}:{m:02d}:{s:02d}" if h else f"{m}:{s:02d}"


# ---------- Búsqueda ----------
def _video_id_from_url(url: str) -> Optional[str]:
    """Piped devuelve '/watch?v=ID'."""
    return (parse_qs(urlparse(url or "").query).get("v") or [None])[0]


async def _search_op(client: httpx.AsyncClient, kind: str, base: str, q: str) -> list[dict]:
    out: list[dict] = []
    if kind == "piped":
        data = await _get_json(client, f"{base}/search", q=q, filter="videos")
        for it in data.get("items", []):
            vid = _video_id_from_url(it.get("url", ""))
            if vid and it.get("type", "stream") == "stream":
                out.append({"id": vid, "title": it.get("title"), "channel": it.get("uploaderName"), "seconds": it.get("duration")})
    else:
        data = await _get_json(client, f"{base}/api/v1/search", q=q, type="video")
        for it in data:
            if it.get("type") == "video" and it.get("videoId"):
                out.append({"id": it["videoId"], "title": it.get("title"), "channel": it.get("author"), "seconds": it.get("lengthSeconds")})
    if not out:
        raise UpstreamError("sin resultados")  # una instancia que devuelve vacío suele estar rota: probar otra
    return out


async def _search_raw(q: str) -> list[dict]:
    return await _first_ok(lambda c, k, b: _search_op(c, k, b, q))


# ---------- Flujos de audio / vídeo ----------
def _height(f: dict) -> int:
    if f.get("height"):
        return int(f["height"])
    for key in ("size", "resolution", "quality", "qualityLabel"):
        v = str(f.get(key) or "")
        if "x" in v and v.split("x")[-1].isdigit():
            return int(v.split("x")[-1])
        digits = "".join(ch for ch in v.split("p")[0] if ch.isdigit()) if "p" in v else ""
        if digits:
            return int(digits)
    return 0


def _bitrate(f: dict) -> int:
    try:
        return int(f.get("bitrate") or 0)
    except (TypeError, ValueError):
        return 0


def _pick_streams(audio: list[dict], video: list[dict], combined: list[dict]) -> tuple[Optional[str], Optional[str]]:
    """Mejor audio y mejor vídeo (<=720p). Cada dict lleva 'mime', 'url', 'bitrate'/'height'.
    Se prefiere MP4/M4A (el único contenedor que reproduce Safari/iPhone)."""
    audio = [f for f in audio if f.get("url")]
    video = [f for f in video if f.get("url") and 0 < _height(f) <= 720]
    combined = [f for f in combined if f.get("url")]
    is_mp4 = lambda f: str(f.get("mime", "")).startswith(("audio/mp4", "video/mp4"))
    audio.sort(key=lambda f: (is_mp4(f), _bitrate(f)), reverse=True)
    video.sort(key=lambda f: (is_mp4(f), _height(f), _bitrate(f)), reverse=True)
    combined.sort(key=lambda f: (is_mp4(f), _height(f)), reverse=True)
    a = audio[0]["url"] if audio else (combined[0]["url"] if combined else None)
    v = video[0]["url"] if video else (combined[0]["url"] if combined else None)
    return a, v


async def _streams_op(client: httpx.AsyncClient, kind: str, base: str, vid: str) -> dict:
    if kind == "piped":
        d = await _get_json(client, f"{base}/streams/{quote(vid)}")
        audio = [{"url": s.get("url"), "mime": s.get("mimeType", ""), "bitrate": s.get("bitrate")} for s in d.get("audioStreams") or []]
        video = [
            {"url": s.get("url"), "mime": s.get("mimeType", ""), "bitrate": s.get("bitrate"), "height": s.get("height")}
            for s in d.get("videoStreams") or []
            if s.get("videoOnly")
        ]
        combined = [
            {"url": s.get("url"), "mime": s.get("mimeType", ""), "height": s.get("height")}
            for s in d.get("videoStreams") or []
            if not s.get("videoOnly")
        ]
        title = d.get("title")
    else:
        # local=true: las URLs apuntan al proxy de la propia instancia (las de googlevideo van ligadas a su IP)
        d = await _get_json(client, f"{base}/api/v1/videos/{quote(vid)}", local="true")
        audio, video = [], []
        for s in d.get("adaptiveFormats") or []:
            t = str(s.get("type", ""))
            item = {"url": s.get("url"), "mime": t, "bitrate": s.get("bitrate"), "size": s.get("size"), "resolution": s.get("resolution")}
            if t.startswith("audio/"):
                audio.append(item)
            elif t.startswith("video/"):
                video.append(item)
        combined = [
            {"url": s.get("url"), "mime": str(s.get("type", "")), "qualityLabel": s.get("qualityLabel"), "size": s.get("size")}
            for s in d.get("formatStreams") or []
        ]
        title = d.get("title")
    a, v = _pick_streams(audio, video, combined)
    if not a:
        raise UpstreamError("la instancia no devolvió ningún audio")
    return {"audio": a, "video": v, "title": title}


_cache: dict[str, tuple[float, dict]] = {}
CACHE_TTL = 60 * 60 * 3  # las URLs de los flujos caducan en ~6h


async def _extract(video_id: str) -> dict:
    cached = _cache.get(video_id)
    if cached and time.time() - cached[0] < CACHE_TTL:
        return cached[1]
    data = await _first_ok(lambda c, k, b: _streams_op(c, k, b, video_id))
    _cache[video_id] = (time.time(), data)
    return data


@app.get("/")
def root():
    return {"ok": True}


@app.get("/debug")
async def debug():
    """Diagnóstico: abre https://TU-APP.onrender.com/debug para ver qué instancias responden ahora."""

    async def probe(client: httpx.AsyncClient, kind: str, base: str):
        url = f"{base}/streams/dQw4w9WgXcQ" if kind == "piped" else f"{base}/api/v1/videos/dQw4w9WgXcQ"
        t0 = time.time()
        try:
            r = await client.get(url)
            ok = r.status_code == 200
            status: Any = r.status_code
        except Exception as e:  # noqa: BLE001
            ok, status = False, type(e).__name__
        return {"instance": base, "kind": kind, "ok": ok, "status": status, "ms": int((time.time() - t0) * 1000)}

    async with httpx.AsyncClient(timeout=INSTANCE_TIMEOUT, follow_redirects=True, headers={"User-Agent": UA}) as client:
        results = await asyncio.gather(*[probe(client, k, b) for k, b in _instances()])
    return {"python": sys.version.split()[0], "last_ok": _last_ok, "instances": results}


@app.get("/search")
async def search(q: str):
    if not q.strip():
        return []
    try:
        items = await _search_raw(q)
    except Exception as e:  # noqa: BLE001
        return error_response(e)
    return [
        {
            "id": it["id"],
            "title": it["title"],
            "channel": it["channel"],
            "duration": _fmt_duration(it["seconds"]),
            "thumbnail": f"https://i.ytimg.com/vi/{it['id']}/hqdefault.jpg",
        }
        for it in items[:12]
    ]


# ---------- Miniaturas (solo para que el navegador pueda leer el color de la carátula) ----------
THUMB_HOSTS = ("ytimg.com", "mzstatic.com")  # YouTube e iTunes: evita que /thumb sea un proxy abierto


@app.get("/thumb")
async def thumb(u: str):
    host = (urlparse(u).hostname or "").lower()
    if urlparse(u).scheme not in ("http", "https") or not any(host == h or host.endswith("." + h) for h in THUMB_HOSTS):
        raise HTTPException(400, "host no permitido")
    async with httpx.AsyncClient(timeout=10, follow_redirects=False, headers={"User-Agent": UA}) as c:
        r = await c.get(u)
    if r.status_code != 200 or not r.headers.get("content-type", "").startswith("image/"):
        raise HTTPException(502, "no se pudo obtener la imagen")
    return Response(
        r.content,
        media_type=r.headers["content-type"],
        headers={"Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=86400"},
    )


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


@app.get("/resolve")
async def resolve(q: str, secs: int = 0):
    """Convierte 'artista - canción' en el id de YouTube más parecido (por duración)."""
    try:
        entries = (await _search_raw(f"{q} audio"))[:6]
    except Exception as e:  # noqa: BLE001
        return error_response(e)
    if secs:
        dist = lambda e: abs((e.get("seconds") if (e.get("seconds") or 0) > 0 else 10**6) - secs)
        best = min(entries, key=dist)
        if dist(best) <= max(15, secs * 0.2):
            return {"id": best["id"]}
    return {"id": entries[0]["id"]}


@app.get("/stream")
async def stream(id: str):
    """Devuelve la URL directa (url) y una URL proxificada (proxy_url).
    El reproductor usa proxy_url: el servidor reenvía los bytes con CORS, así el ecualizador 3D
    puede leer el audio real (Web Audio exige CORS) y funciona con la pantalla apagada."""
    try:
        data = await _extract(id)
    except Exception as e:  # noqa: BLE001
        return error_response(e)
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
    if kind not in ("audio", "video"):
        raise HTTPException(400, "kind debe ser audio o video")
    try:
        data = await _extract(id)
    except Exception as e:  # noqa: BLE001
        return error_response(e)
    target = data.get(kind)
    if not target:
        raise HTTPException(404, f"no {kind} track")

    headers = {"User-Agent": UA}
    if "range" in request.headers:
        headers["Range"] = request.headers["range"]

    client = httpx.AsyncClient(timeout=httpx.Timeout(15, read=None), follow_redirects=True)
    try:
        upstream = await client.send(client.build_request("GET", target, headers=headers), stream=True)
    except httpx.HTTPError as e:
        await client.aclose()
        _cache.pop(id, None)  # la instancia que dio esta URL puede haber caído: re-extraer la próxima vez
        return error_response(RuntimeError(f"no se pudo conectar con el flujo de {kind}: {type(e).__name__}"))

    if upstream.status_code >= 400:
        await upstream.aclose()
        await client.aclose()
        _cache.pop(id, None)
        return JSONResponse(
            status_code=upstream.status_code,
            content={"error": f"la instancia respondió {upstream.status_code} al reenviar el {kind} (URL caducada)"},
        )

    out_headers = {"Accept-Ranges": "bytes", "Access-Control-Allow-Origin": "*"}
    for h in ("Content-Length", "Content-Range"):
        if h in upstream.headers:
            out_headers[h] = upstream.headers[h]

    async def body():
        try:
            async for chunk in upstream.aiter_raw():
                yield chunk
        except httpx.HTTPError:
            pass  # el cliente cortó o la instancia cerró: no es un error del servidor
        finally:
            await upstream.aclose()
            await client.aclose()

    return StreamingResponse(
        body(),
        status_code=upstream.status_code,
        media_type=upstream.headers.get("content-type", "video/mp4"),
        headers=out_headers,
    )
