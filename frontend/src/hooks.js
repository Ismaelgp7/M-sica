import { useEffect, useState } from 'react'

// GET con debounce y cancelación. url=null -> no hace nada.
export function useGet(url, deps, delay = 400) {
  const [state, setState] = useState({ data: null, loading: false, error: '' })
  useEffect(() => {
    if (!url) return setState({ data: null, loading: false, error: '' })
    const ctrl = new AbortController()
    setState({ data: null, loading: true, error: '' })
    const t = setTimeout(() => {
      fetch(url, { signal: ctrl.signal })
        .then((r) => { if (!r.ok) throw new Error(r.status); return r.json() })
        .then((data) => setState({ data, loading: false, error: '' }))
        .catch((e) => e.name !== 'AbortError' && setState({ data: null, loading: false, error: 'No se pudo cargar. Revisa el servidor en Ajustes (⚙).' }))
    }, delay)
    return () => { clearTimeout(t); ctrl.abort() }
    // eslint-disable-next-line
  }, deps)
  return state
}

// ---------- Color dominante de la carátula (para el halo ambiental) ----------
const accentCache = new Map()

// Color estable derivado del texto: respaldo cuando no se puede leer la imagen
function seedColor(seed = '') {
  let h = 0
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) % 360
  return `hsl(${h} 80% 55%)`
}

function dominant(img) {
  const N = 24
  const c = document.createElement('canvas')
  c.width = c.height = N
  const ctx = c.getContext('2d', { willReadFrequently: true })
  ctx.drawImage(img, 0, 0, N, N)
  const d = ctx.getImageData(0, 0, N, N).data
  let r = 0, g = 0, b = 0, w = 0
  for (let i = 0; i < d.length; i += 4) {
    const max = Math.max(d[i], d[i + 1], d[i + 2])
    const chroma = max - Math.min(d[i], d[i + 1], d[i + 2])
    if (max < 40) continue // negros de las bandas del vídeo
    const wt = chroma * chroma + 1 // los píxeles más saturados pesan más: el color "de la portada", no el gris medio
    r += d[i] * wt; g += d[i + 1] * wt; b += d[i + 2] * wt; w += wt
  }
  if (!w) return null
  r /= w; g /= w; b /= w
  // sube la luminosidad si salió muy oscuro, para que el halo se vea
  const lift = Math.max(1, 150 / Math.max(r, g, b, 1))
  return `rgb(${Math.min(255, Math.round(r * lift))}, ${Math.min(255, Math.round(g * lift))}, ${Math.min(255, Math.round(b * lift))})`
}

// La imagen pasa por el backend (/thumb, con CORS) porque YouTube/iTunes no garantizan CORS
// y sin él el canvas queda "contaminado" y no deja leer los píxeles.
export function useAccent(src, seed, backend) {
  const [color, setColor] = useState(() => seedColor(seed))
  useEffect(() => {
    const fallback = seedColor(seed)
    if (!src) return setColor(fallback)
    if (accentCache.has(src)) return setColor(accentCache.get(src))
    setColor(fallback)
    let alive = true
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      let c = fallback
      try { c = dominant(img) || fallback } catch { /* canvas bloqueado: se queda el respaldo */ }
      accentCache.set(src, c)
      if (alive) setColor(c)
    }
    img.src = `${backend}/thumb?u=${encodeURIComponent(src)}`
    return () => { alive = false; img.onload = null }
  }, [src, seed, backend])
  return color
}
