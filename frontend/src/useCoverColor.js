import { useEffect, useState } from 'react'
import { api } from './youtubeNative.js'

const DEFAULT = '139, 92, 246'

// Color dominante (el más vivo) de la carátula, como "r, g, b".
// Para leer sus píxeles la imagen tiene que llegar con CORS o como datos (ver api.cover).
export function useCoverColor(backend, url) {
  const [color, setColor] = useState(DEFAULT)

  useEffect(() => {
    if (!url) return
    let cancelled = false
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      if (cancelled) return
      try {
        const size = 24
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = size
        const ctx = canvas.getContext('2d', { willReadFrequently: true })
        ctx.drawImage(img, 0, 0, size, size)
        const d = ctx.getImageData(0, 0, size, size).data
        let r = 0, g = 0, b = 0, total = 0
        for (let i = 0; i < d.length; i += 4) {
          const max = Math.max(d[i], d[i + 1], d[i + 2])
          const min = Math.min(d[i], d[i + 1], d[i + 2])
          const w = ((max - min) / 255) ** 2 * (max / 255) + 0.002 // pesan más los píxeles saturados
          r += d[i] * w
          g += d[i + 1] * w
          b += d[i + 2] * w
          total += w
        }
        // subir el brillo para que el halo se vea también con carátulas oscuras
        const boost = 220 / Math.max(r / total, g / total, b / total, 1)
        setColor([r, g, b].map((c) => Math.round((c / total) * boost)).join(', '))
      } catch {
        setColor(DEFAULT)
      }
    }
    img.onerror = () => !cancelled && setColor(DEFAULT)
    api.cover(url)
      .then((src) => { if (!cancelled) img.src = src })
      .catch(() => !cancelled && setColor(DEFAULT))
    return () => { cancelled = true }
  }, [backend, url])

  return color
}
