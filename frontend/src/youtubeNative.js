/*
 * Acceso a la música según dónde se ejecute la app:
 *  - 'native'  (APK): CapacitorHttp directo a YouTube Music desde la IP del móvil. Sin servidores.
 *  - 'backend' (web): el backend FastAPI, si hay una URL guardada en Ajustes y responde.
 *  - 'embed'   (web): sin backend; busca en instancias públicas de Piped/Invidious (el navegador
 *                     no puede llamar a YouTube por CORS) y reproduce con el reproductor embebido.
 * Artistas y discos salen de iTunes, que sí permite llamadas desde el navegador.
 */
import { Capacitor, CapacitorHttp } from '@capacitor/core'

export const isNative = Capacitor.isNativePlatform()

export const isYtId = (id) => /^[A-Za-z0-9_-]{11}$/.test(id) && !/^(it|sc|au)-/.test(id)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ---------- modo ----------
export function savedBackend() {
  try { return (JSON.parse(localStorage.getItem('mu_backend')) || '').replace(/\/+$/, '') } catch { return '' }
}

let probe = { url: null, mode: null }
export function getMode() {
  if (isNative) return Promise.resolve('native')
  const url = savedBackend()
  if (probe.url !== url) {
    probe = {
      url,
      mode: !url
        ? Promise.resolve('embed')
        // un servidor dormido (Render) puede tardar en contestar
        : fetch(url + '/', { signal: AbortSignal.timeout(20000) })
            .then((r) => (r.ok ? 'backend' : 'embed'))
            .catch(() => 'embed'),
    }
  }
  return probe.mode
}

async function fromBackend(path) {
  const r = await fetch(savedBackend() + path)
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status)
  return j
}

// ---------- HTTP ----------
async function http({ url, method = 'GET', headers = {}, data, responseType }) {
  if (isNative) {
    const r = await CapacitorHttp.request({ url, method, headers, data, responseType, connectTimeout: 15000, readTimeout: 30000 })
    return { status: r.status, data: r.data }
  }
  const r = await fetch(url, { method, headers, body: data && JSON.stringify(data) })
  return { status: r.status, data: await r.text() }
}

const asJson = (d) => (typeof d === 'string' ? JSON.parse(d) : d)

// ---------- Innertube (solo en el APK) ----------
const WEB_REMIX = { clientName: 'WEB_REMIX', clientVersion: '1.20260707.12.00', hl: 'es', gl: 'ES' }
const SONGS_FILTER = 'EgWKAQIIAWoKEAkQBRAKEAMQBA%3D%3D'

// Clientes que entregan URL directa sin cookies ni PO token. Si YouTube cambia algo,
// es aquí donde hay que actualizar (yt-dlp mantiene estos valores al día).
const PLAYERS = [
  {
    id: 101,
    ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15',
    client: { clientName: 'VISIONOS', clientVersion: '1.02', deviceMake: 'Apple', deviceModel: 'RealityDevice17,1', osName: 'visionOS', osVersion: '26.5.23O471' },
  },
  {
    id: 28,
    ua: 'com.google.android.apps.youtube.vr.oculus/1.62.27 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip',
    client: { clientName: 'ANDROID_VR', clientVersion: '1.62.27', deviceMake: 'Oculus', deviceModel: 'Quest 3', androidSdkVersion: 32, osName: 'Android', osVersion: '12L' },
  },
]

let visitor = null
async function visitorData(refresh) {
  if (!visitor || refresh) {
    const r = await http({ url: 'https://music.youtube.com/sw.js_data' })
    const text = typeof r.data === 'string' ? r.data : JSON.stringify(r.data)
    visitor = (text.match(/"(Cg[A-Za-z0-9%_-]{20,})"/) || [])[1] || ''
  }
  return visitor
}

async function musicApi(endpoint, body) {
  const r = await http({
    url: `https://music.youtube.com/youtubei/v1/${endpoint}?prettyPrint=false`,
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://music.youtube.com', 'User-Agent': 'Mozilla/5.0' },
    data: { context: { client: WEB_REMIX }, ...body },
  })
  if (r.status !== 200) throw new Error('YouTube Music respondió ' + r.status)
  return asJson(r.data)
}

// busca todos los objetos con esa clave, esté donde esté dentro de la respuesta
function findAll(node, key, out = []) {
  if (node && typeof node === 'object') {
    if (node[key]) out.push(node[key])
    else Object.values(node).forEach((v) => findAll(v, key, out))
  }
  return out
}

const runs = (t) => t?.runs?.map((r) => r.text).join('') || ''
const clock = (text) => String(text || '').split(':').reduce((a, p) => a * 60 + (+p || 0), 0)
const bigCover = (url, id) => (url ? url.replace(/=w\d+-h\d+/, '=w544-h544') : `https://i.ytimg.com/vi/${id}/hqdefault.jpg`)

function song(id, title, channel, duration, thumbs) {
  return { id, title, channel, duration, seconds: clock(duration), thumbnail: bigCover(thumbs?.at(-1)?.url, id) }
}

async function ytSearch(q, n = 12) {
  const j = await musicApi('search', { query: q, params: SONGS_FILTER })
  return findAll(j, 'musicResponsiveListItemRenderer')
    .filter((x) => x.playlistItemData?.videoId)
    .map((x) => {
      const cols = (x.flexColumns || []).map((c) => runs(c.musicResponsiveListItemFlexColumnRenderer?.text))
      const parts = (cols[1] || '').split(' • ')
      const duration = parts.find((p) => /^\d+(:\d\d)+$/.test(p)) || ''
      return song(x.playlistItemData.videoId, cols[0], parts[0], duration, x.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails)
    })
    .slice(0, n)
}

async function ytRadio(id, n = 20) {
  const j = await musicApi('next', { videoId: id, playlistId: 'RDAMVM' + id, isAudioOnly: true })
  return findAll(j, 'playlistPanelVideoRenderer')
    .filter((x) => x.videoId && x.videoId !== id)
    .map((x) => song(x.videoId, runs(x.title), runs(x.shortBylineText), runs(x.lengthText), x.thumbnail?.thumbnails))
    .slice(0, n)
}

async function playerFormat(id, p, refresh) {
  const vd = await visitorData(refresh)
  const r = await http({
    url: 'https://www.youtube.com/youtubei/v1/player?prettyPrint=false',
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': p.ua,
      Origin: 'https://www.youtube.com',
      'X-Youtube-Client-Name': String(p.id),
      'X-Youtube-Client-Version': p.client.clientVersion,
      'X-Goog-Visitor-Id': vd,
    },
    data: { videoId: id, contentCheckOk: true, racyCheckOk: true, context: { client: { ...p.client, userAgent: p.ua, hl: 'es', gl: 'ES', visitorData: vd } } },
  })
  const j = asJson(r.data)
  const audio = (j.streamingData?.adaptiveFormats || []).filter((f) => f.url && f.contentLength && f.mimeType?.startsWith('audio/'))
  // m4a (itag 140) y, si no está, el audio de más calidad (webm/opus)
  const f = audio.find((x) => x.itag === 140) || audio.sort((a, b) => b.bitrate - a.bitrate)[0]
  if (!f) throw new Error(j.playabilityStatus?.reason || j.playabilityStatus?.status || 'sin audio disponible')
  return { url: f.url, size: +f.contentLength, type: f.mimeType.split(';')[0], ua: p.ua }
}

const CHUNK = 512 * 1024
const MAX_SIZE = 80 * 1024 * 1024

const fromBase64 = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))

async function downloadChunk(f, start) {
  const end = Math.min(start + CHUNK, f.size) - 1
  const headers = { 'User-Agent': f.ua, Range: `bytes=${start}-${end}` }
  let status = 0
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await sleep(1500 * attempt)
    try {
      const r = await CapacitorHttp.request({ url: f.url, method: 'GET', headers, responseType: 'blob', connectTimeout: 15000, readTimeout: 30000 })
      status = r.status
      if (status === 206 || status === 200) {
        const bytes = fromBase64(r.data)
        if (bytes.length >= end - start + 1) return bytes.subarray(0, end - start + 1)
      }
    } catch {}
  }
  throw new Error('la descarga del audio falló (' + status + ')')
}

// El audio de YouTube no permite CORS: se descarga en nativo y se reproduce como blob local,
// así el ecualizador y la mesa de mezclas (Web Audio) pueden leerlo.
async function download(f) {
  if (f.size > MAX_SIZE) throw new Error('la pista es demasiado larga')
  const starts = Array.from({ length: Math.ceil(f.size / CHUNK) }, (_, i) => i * CHUNK)
  const parts = new Array(starts.length)
  let next = 0
  const worker = async () => {
    while (next < starts.length) {
      const i = next++
      parts[i] = await downloadChunk(f, starts[i])
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker))
  return new Blob(parts, { type: f.type })
}

async function fetchAudio(id) {
  const errors = []
  for (const p of PLAYERS) {
    for (const refresh of [false, true]) {
      try {
        return await download(await playerFormat(id, p, refresh))
      } catch (e) {
        errors.push(`${p.client.clientName}: ${e.message}`)
      }
    }
  }
  throw new Error(errors.at(-1) + ' · ' + errors[0])
}

// las últimas canciones descargadas (la actual y la siguiente ya preparada)
const audioCache = new Map()
const KEEP = 3

function nativeAudio(id) {
  let entry = audioCache.get(id)
  if (entry) audioCache.delete(id)
  else {
    entry = fetchAudio(id).then((blob) => URL.createObjectURL(blob))
    entry.catch(() => audioCache.delete(id))
  }
  audioCache.set(id, entry)
  for (const [key, old] of audioCache) {
    if (audioCache.size <= KEEP) break
    audioCache.delete(key)
    old.then((u) => URL.revokeObjectURL(u)).catch(() => {})
  }
  return entry
}

// ---------- iTunes (artistas y discos) ----------
async function itunes(path, params) {
  const url = `https://itunes.apple.com/${path}?${new URLSearchParams(params)}`
  for (let attempt = 0; ; attempt++) {
    let r
    try { r = await http({ url }) } catch (e) { r = { status: 0 } }
    if (r.status === 200) return asJson(r.data).results || []
    // iTunes limita las peticiones seguidas: reintentar con espera
    if (attempt >= 3) throw new Error('iTunes no responde (' + r.status + ')')
    await sleep(1500 * (attempt + 1))
  }
}

const art = (url, size = 400) => (url ? url.replace('100x100', `${size}x${size}`) : '')

const fmtDuration = (secs) => {
  if (!secs) return ''
  const h = Math.floor(secs / 3600)
  const m = Math.floor((secs % 3600) / 60)
  const s = String(secs % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}

// Artistas ya metidos en la app (se pueden cambiar o añadir aquí)
const GENRES = {
  'Rap español': 'SFDK|Violadores del Verso|Kase.O|Nach|Natos y Waor|Ayax y Prok|Zatu|Elphomega|Mala Rodríguez|Rapsusklei|Tote King|Shotta|Juaninacka|Hard GZ|Lírico|Ana Tijoux|Dellafuente|Recycled J|Cruz Cafuné|Morad|Khaled|Foyone|Jarfaiter|Hijos de la Ruina',
  'Urbano / Latino': 'Bad Bunny|Quevedo|Bizarrap|Rauw Alejandro|Feid|J Balvin|Karol G|Anuel AA|Myke Towers|Duki|Nicky Jam|Daddy Yankee|Don Omar|Wisin & Yandel|Ozuna|Maluma|Mora|Saiko|Jhayco|Arcángel|Eladio Carrión|Peso Pluma|Natanael Cano|Becky G',
  Pop: 'Rosalía|C. Tangana|Aitana|Pablo Alborán|Melendi|Alejandro Sanz|Shakira|Enrique Iglesias|Dua Lipa|Taylor Swift|Ed Sheeran|The Weeknd|Ariana Grande|Billie Eilish|Harry Styles|Adele|Rihanna|Bruno Mars|Lady Gaga|Coldplay|Imagine Dragons|Olivia Rodrigo|Sabrina Carpenter|Lola Índigo',
  Rock: "Extremoduro|Fito & Fitipaldis|Platero y Tú|Marea|Barricada|Los Suaves|Héroes del Silencio|Estopa|Queen|AC/DC|Led Zeppelin|Pink Floyd|The Rolling Stones|The Beatles|Nirvana|Guns N' Roses|Red Hot Chili Peppers|Foo Fighters|Green Day|Linkin Park|Muse|Arctic Monkeys|U2|Oasis",
  Metal: 'Metallica|Iron Maiden|Black Sabbath|Megadeth|Slayer|Pantera|Judas Priest|Rammstein|Mägo de Oz|Barón Rojo|Ñu|Saratoga|Avalanch|Angelus Apatrida|Sepultura|System Of A Down|Slipknot|Metal Church|Opeth|Dream Theater|Gojira|Nightwish|Sabaton|Helloween',
  'Hip-hop internacional': 'Eminem|Kendrick Lamar|Drake|Jay-Z|Kanye West|Travis Scott|J. Cole|50 Cent|Snoop Dogg|Dr. Dre|2Pac|The Notorious B.I.G.|Nas|Wu-Tang Clan|Outkast|Lil Wayne|Post Malone|Tyler, The Creator|A$AP Rocky|Migos|Cypress Hill|Public Enemy|Run-D.M.C.|Lauryn Hill',
  'Electrónica': 'Daft Punk|David Guetta|Calvin Harris|Avicii|Martin Garrix|Deadmau5|The Chemical Brothers|Justice|Skrillex|Kygo|Swedish House Mafia|Tiësto|Armin van Buuren|Carl Cox|Paul Kalkbrenner|Fatboy Slim|Prodigy|Moby|Aphex Twin|Jamie xx|Disclosure|Fred again..|Peggy Gou|Charlotte de Witte',
  'Flamenco y rumba': 'Camarón de la Isla|Paco de Lucía|Estrella Morente|Diego el Cigala|Niña Pastori|Pitingo|Kiko Veneno|Los Chunguitos|Gipsy Kings|Los Chichos|Los Chiquitos de Algeciras|Tomatito|Vicente Amigo|Miguel Poveda|Remedios Amaya|El Barrio|Chambao|Ojos de Brujo|Jarabe de Palo|Manolo García|Lola Flores|Rocío Jurado|Antonio Orozco|Raimundo Amador',
  'Clásicos españoles': 'Joaquín Sabina|Joan Manuel Serrat|Mecano|Los Secretos|Radio Futura|Hombres G|Loquillo|Antonio Vega|Rosana|Luz Casal|Ana Belén|Miguel Ríos|Julio Iglesias|Raphael|Camilo Sesto|Nacha Pop|La Oreja de Van Gogh|El Canto del Loco|Amaral|Dani Martín|Alejandro Sanz|Fangoria|Siniestro Total|Los Planetas',
}

// ejecuta en paralelo, pero de pocos en pocos
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length)
  let next = 0
  await Promise.all(Array.from({ length: limit }, async () => {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i]).catch(() => null)
    }
  }))
  return out
}

async function itunesArtists(q) {
  const res = await itunes('search', { term: q, entity: 'musicArtist', limit: 12, country: 'ES' })
  const names = new Set()
  const out = res.filter((a) => {
    const n = (a.artistName || '').toLowerCase()
    if (!a.artistId || names.has(n)) return false
    names.add(n)
    return true
  }).map((a) => ({ id: a.artistId, name: a.artistName, genre: a.primaryGenreName }))
  await mapLimit(out, 3, async (a) => {
    // carátula del artista: la de uno de sus discos
    const al = await itunes('lookup', { id: a.id, entity: 'album', limit: 1, country: 'ES' })
    a.image = art(al.find((x) => x.wrapperType === 'collection')?.artworkUrl100)
  })
  return out
}

async function itunesFeatured(genre) {
  const name = GENRES[genre] ? genre : Object.keys(GENRES)[0]
  const key = 'mu_featured_' + name
  try {
    const cached = JSON.parse(localStorage.getItem(key))
    if (cached?.length) return cached
  } catch {}
  const wanted = GENRES[name].split('|')
  const found = await mapLimit(wanted, 3, async (term) => {
    const x = (await itunes('search', { term, entity: 'album', attribute: 'artistTerm', limit: 1, country: 'ES' }))[0]
    return x?.artistId ? { id: x.artistId, name: x.artistName, genre: x.primaryGenreName, image: art(x.artworkUrl100) } : null
  })
  const out = [...new Map(found.filter(Boolean).map((a) => [a.id, a])).values()]
  if (out.length >= wanted.length * 0.8) localStorage.setItem(key, JSON.stringify(out))
  return out
}

async function itunesAlbums(id) {
  const res = await itunes('lookup', { id, entity: 'album', limit: 200, country: 'ES' })
  const seen = new Set()
  return res
    .filter((x) => {
      const name = (x.collectionName || '').toLowerCase()
      if (x.wrapperType !== 'collection' || name.endsWith('- single') || seen.has(name)) return false
      seen.add(name)
      return true
    })
    .map((x) => ({ id: x.collectionId, name: x.collectionName, artist: x.artistName, year: (x.releaseDate || '').slice(0, 4), cover: art(x.artworkUrl100), tracks: x.trackCount }))
    .sort((a, b) => b.year.localeCompare(a.year))
}

async function itunesAlbum(id) {
  const res = await itunes('lookup', { id, entity: 'song', limit: 200, country: 'ES' })
  return res
    .filter((x) => x.wrapperType === 'track' && x.kind === 'song')
    .map((x) => {
      const seconds = Math.floor((x.trackTimeMillis || 0) / 1000)
      return { id: `it-${x.trackId}`, title: x.trackName, channel: x.artistName, duration: fmtDuration(seconds), seconds, thumbnail: art(x.artworkUrl100), query: `${x.artistName} - ${x.trackName}`, number: x.trackNumber, disc: x.discNumber }
    })
    .sort((a, b) => (a.disc || 1) - (b.disc || 1) || (a.number || 0) - (b.number || 0))
}

// ---------- coincidencia de títulos ----------
const words = (text) =>
  new Set((text || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\(.*?\)|\[.*?\]/g, ' ').match(/[a-z0-9]+/g) || [])

const match = (wanted, found) => {
  if (!wanted.size) return 0
  const have = words(found)
  return [...wanted].filter((w) => have.has(w)).length / wanted.size
}

// 'Artista - Canción' -> id de YouTube Music (por título y duración)
async function ytResolve(q, secs, search = ytSearch) {
  const [artist, ...rest] = q.split(' - ')
  const wanted = words(rest.join(' - ') || artist)
  const found = await search(q.replace(' - ', ' '), 10)
  const good = found.find((t) => match(wanted, t.title) >= 0.5 && (!secs || Math.abs(t.seconds - secs) <= Math.max(15, secs * 0.2)))
  if (!good) throw new Error('no se encontró esta canción en YouTube Music')
  return good.id
}

// ---------- Dailymotion (videoclip opcional) ----------
async function dailymotion(q, secs) {
  const params = new URLSearchParams({ search: q, limit: 15, fields: 'id,title,duration,thumbnail_480_url,allow_embed' })
  const r = await http({ url: `https://api.dailymotion.com/videos?${params}` })
  if (r.status !== 200) throw new Error('Dailymotion respondió ' + r.status)
  const wanted = words(q)
  const score = (v) =>
    match(wanted, v.title) * 3 +
    (['official', 'oficial', 'videoclip'].some((w) => words(v.title).has(w)) ? 0.5 : 0) +
    (secs ? Math.max(0, 1 - Math.abs((v.duration || 0) - secs) / 60) : 0)
  return (asJson(r.data).list || [])
    .filter((v) => v.allow_embed !== false && match(wanted, v.title) >= 0.5)
    .sort((a, b) => score(b) - score(a))
    .slice(0, 3)
    .map((v) => ({ id: v.id, title: v.title, duration: v.duration, thumbnail: v.thumbnail_480_url }))
}

// ---------- web sin backend ----------
// Buscadores públicos de terceros: van y vienen, así que se prueban en orden hasta que uno
// responda. Las primeras funcionaban con CORS en diciembre de 2026; las dos últimas, de reserva.
const INSTANCES = [
  ['piped', 'https://api.piped.private.coffee'],
  ['piped', 'https://pipedapi.ducks.party'],
  ['invidious', 'https://yt.chocolatemoo53.com'],
  ['piped', 'https://pipedapi.kavin.rocks'],
  ['invidious', 'https://inv.nadeko.net'],
]
let preferred = 0 // la última que respondió

// Piped sirve las carátulas a través de su proxy: se recupera la original de Google
function pipedCover(thumb, id) {
  try {
    const u = new URL(thumb)
    const host = u.searchParams.get('host') || ''
    if (host.endsWith('.googleusercontent.com')) return bigCover(`https://${host}${u.pathname}`, id)
  } catch {}
  return bigCover(null, id)
}

async function instanceSearch([kind, base], q) {
  const get = async (path) => {
    const r = await fetch(base + path, { signal: AbortSignal.timeout(6000) })
    if (!r.ok) throw new Error('HTTP ' + r.status)
    return r.json()
  }
  const item = (id, title, channel, secs, thumbnail) =>
    ({ id, title, channel, duration: fmtDuration(secs), seconds: secs, thumbnail })
  if (kind === 'invidious') {
    const list = await get(`/api/v1/search?q=${encodeURIComponent(q)}&type=video`)
    return list
      .filter((x) => x.videoId && x.lengthSeconds > 0)
      .map((x) => item(x.videoId, x.title, x.author, x.lengthSeconds, bigCover(null, x.videoId)))
  }
  // primero solo canciones de YouTube Music; si no hay, vídeos
  for (const filter of ['music_songs', 'videos']) {
    const found = ((await get(`/search?q=${encodeURIComponent(q)}&filter=${filter}`)).items || [])
      .map((x) => ({ ...x, id: (x.url || '').split('v=')[1] }))
      .filter((x) => x.id && isYtId(x.id) && x.duration > 0)
      .map((x) => item(x.id, x.title, x.uploaderName, x.duration, pipedCover(x.thumbnail, x.id)))
    if (found.length) return found
  }
  return []
}

async function publicSearch(q, n = 12) {
  for (let k = 0; k < INSTANCES.length; k++) {
    const i = (preferred + k) % INSTANCES.length
    try {
      const found = await instanceSearch(INSTANCES[i], q)
      if (found.length) {
        preferred = i
        return found.slice(0, n)
      }
    } catch {}
  }
  throw new Error('ningún buscador público responde ahora. Prueba más tarde, pega un enlace de YouTube o configura tu backend en Ajustes (⚙).')
}

const linkId = (text) =>
  (text.trim().match(/(?:youtu\.be\/|[?&]v=|\/shorts\/|\/embed\/)([A-Za-z0-9_-]{11})/) || [])[1]

// ---------- API que usa la interfaz ----------
export const api = {
  async search(q) {
    const mode = await getMode()
    if (mode === 'native') return ytSearch(q)
    if (mode === 'backend') return fromBackend(`/search?q=${encodeURIComponent(q)}`)
    const id = linkId(q)
    if (!id) return publicSearch(q)
    return [{ id, title: 'Vídeo de YouTube', channel: id, duration: '', seconds: 0, thumbnail: bigCover(null, id) }]
  },

  async recommend(id) {
    const mode = await getMode()
    if (mode === 'native') return ytRadio(id)
    if (mode === 'backend') return fromBackend(`/recommend?id=${id}`)
    return []
  },

  // id de YouTube para canciones de discos (iTunes) o favoritos antiguos
  async resolve(track) {
    if (isYtId(track.id)) return track.id
    const q = track.query || track.title
    const mode = await getMode()
    if (mode === 'native') return ytResolve(q, track.seconds || 0)
    if (mode === 'backend') return (await fromBackend(`/resolve?q=${encodeURIComponent(q)}&secs=${track.seconds || 0}`)).id
    return ytResolve(q, track.seconds || 0, publicSearch)
  },

  // URL reproducible en <audio> (no se usa en modo 'embed')
  async audio(id) {
    if (isNative) return { src: await nativeAudio(id), crossOrigin: null }
    const j = await fromBackend(`/stream?id=${id}`)
    return { src: savedBackend() + j.proxy_audio, crossOrigin: 'anonymous' }
  },

  async prefetch(id) {
    const mode = await getMode()
    if (mode === 'native') await nativeAudio(id)
    else if (mode === 'backend') await fromBackend(`/stream?id=${id}`)
  },

  async video(q, secs) {
    return (await getMode()) === 'backend'
      ? fromBackend(`/video?q=${encodeURIComponent(q)}&secs=${secs || 0}`)
      : dailymotion(q, secs)
  },

  // carátula legible desde un canvas (para el color del halo)
  async cover(url) {
    const mode = await getMode()
    if (mode === 'backend') return `${savedBackend()}/cover?url=${encodeURIComponent(url)}`
    if (mode === 'embed') return url
    const r = await CapacitorHttp.request({ url, method: 'GET', responseType: 'blob' })
    if (r.status !== 200) throw new Error('sin carátula')
    return `data:image/jpeg;base64,${r.data.replace(/\s/g, '')}`
  },

  genres: async () => Object.keys(GENRES),
  featured: itunesFeatured,
  artists: itunesArtists,
  albums: itunesAlbums,
  album: itunesAlbum,
}
