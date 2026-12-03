import { useState } from 'react'
import { useStore } from '../store.jsx'

export default function SettingsModal({ onClose }) {
  const { backend, setBackend, dmPlayer, setDmPlayer } = useStore()
  const [playerId, setPlayerId] = useState(dmPlayer)
  const [url, setUrl] = useState(backend)
  const [status, setStatus] = useState('')

  const clean = (u) => u.trim().replace(/\/+$/, '')

  const test = async () => {
    if (!clean(url)) return setStatus('Sin URL: se usa el reproductor de YouTube')
    setStatus('Probando…')
    try {
      const r = await fetch(clean(url) + '/')
      setStatus(r.ok ? '✔ Servidor accesible' : '✖ Respuesta ' + r.status)
    } catch {
      setStatus('✖ No se pudo conectar (¿Render dormido? espera ~1 min y reintenta)')
    }
  }

  const save = () => {
    setBackend(clean(url))
    setDmPlayer(playerId.replace(/[^A-Za-z0-9]/g, ''))
    onClose()
  }

  return (
    <div className="fixed inset-0 z-[60] bg-black/70 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-zinc-900/80 backdrop-blur-xl w-full max-w-md rounded-2xl border border-white/10 p-6" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-xl font-bold mb-1">Ajustes</h2>
        <p className="text-sm text-white/60 mb-4">URL de tu servidor backend (opcional). Sin ella, la web busca en servidores públicos y usa el reproductor de YouTube.</p>
        <input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="http://localhost:8000"
          className="w-full rounded-lg bg-white/10 px-3 py-2 outline-none focus:ring-2 ring-neon"
        />
        <div className="text-sm mt-2 min-h-5 text-white/70">{status}</div>
        <p className="text-sm text-white/60 mt-3 mb-2">Player ID de Dailymotion (opcional): activa la sincronización exacta del vídeo.</p>
        <input
          value={playerId}
          onChange={(e) => setPlayerId(e.target.value)}
          placeholder="p. ej. x1abc"
          className="w-full rounded-lg bg-white/10 px-3 py-2 outline-none focus:ring-2 ring-neon"
        />
        <div className="flex gap-2 mt-4 justify-end">
          <button onClick={test} className="px-4 py-2 rounded-lg bg-white/10 hover:bg-white/20">Probar</button>
          <button onClick={onClose} className="px-4 py-2 rounded-lg bg-white/10 hover:bg-white/20">Cancelar</button>
          <button onClick={save} className="px-4 py-2 rounded-lg bg-neon text-black font-semibold">Guardar</button>
        </div>
      </div>
    </div>
  )
}
