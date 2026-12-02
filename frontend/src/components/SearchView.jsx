import { useEffect, useState } from 'react'
import { useStore } from '../store.jsx'
import { useGet } from '../hooks.js'
import TrackCard from './TrackCard.jsx'
import AlbumView, { AlbumGrid } from './AlbumView.jsx'

export default function SearchView() {
  const { backend } = useStore()
  const [q, setQ] = useState('')
  const [results, setResults] = useState([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [picked, setPicked] = useState(null) // artista elegido manualmente
  const [album, setAlbum] = useState(null)

  const term = q.trim()
  const active = term.length >= 2

  // artistas que coinciden + discografía del primero (o del elegido)
  const artists = useGet(active ? `${backend}/artists?q=${encodeURIComponent(term)}` : null, [term, backend], 500)
  const top = picked && artists.data?.some((a) => a.id === picked.id) ? picked : artists.data?.[0]
  const albums = useGet(top ? `${backend}/albums?id=${top.id}` : null, [top?.id, backend], 0)

  // vídeos de YouTube (tiempo real con debounce)
  useEffect(() => {
    if (!active) {
      setResults([])
      setError('')
      return
    }
    const ctrl = new AbortController()
    const t = setTimeout(async () => {
      setLoading(true)
      setError('')
      try {
        const r = await fetch(`${backend}/search?q=${encodeURIComponent(term)}`, { signal: ctrl.signal })
        if (!r.ok) throw new Error('HTTP ' + r.status)
        setResults(await r.json())
      } catch (e) {
        if (e.name !== 'AbortError') setError('No se pudo buscar. Revisa la URL del servidor en Ajustes (⚙).')
      } finally {
        if (!ctrl.signal.aborted) setLoading(false)
      }
    }, 600)
    return () => {
      clearTimeout(t)
      ctrl.abort()
    }
  }, [term, active, backend])

  useEffect(() => setPicked(null), [term])

  if (album) return <AlbumView album={album} onBack={() => setAlbum(null)} />

  return (
    <div>
      <input
        autoFocus
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Busca un artista, disco o canción…"
        className="w-full max-w-2xl rounded-full bg-white/10 px-5 py-3 outline-none focus:ring-2 ring-neon"
      />

      {/* Artistas y sus discos */}
      {active && artists.data?.length > 0 && (
        <section className="mt-6">
          <div className="flex gap-2 overflow-x-auto pb-2">
            {artists.data.slice(0, 6).map((a) => (
              <button
                key={a.id}
                onClick={() => setPicked(a)}
                className={`flex items-center gap-2 shrink-0 rounded-full pr-4 p-1 transition ${top?.id === a.id ? 'bg-neon text-black' : 'bg-white/10 hover:bg-white/20'}`}
              >
                {a.image ? <img src={a.image} alt="" className="w-9 h-9 rounded-full object-cover" /> : <span className="w-9 h-9" />}
                <span className="text-sm font-semibold">{a.name}</span>
              </button>
            ))}
          </div>
          {top && (
            <>
              <h2 className="text-xl font-bold mt-3 mb-3">Discos de {top.name}</h2>
              {albums.loading && <p className="text-white/60">Cargando discos…</p>}
              {albums.data && <AlbumGrid albums={albums.data} onOpen={setAlbum} row />}
              {albums.data && !albums.data.length && <p className="text-white/50">Sin discos.</p>}
            </>
          )}
        </section>
      )}

      {/* Resultados de YouTube */}
      {active && (
        <h2 className="text-xl font-bold mt-6">En YouTube</h2>
      )}
      {loading && <p className="mt-3 text-white/60">Buscando…</p>}
      {error && <p className="mt-3 text-pink">{error}</p>}
      <div className="grid gap-4 mt-4 grid-cols-2 md:grid-cols-3 xl:grid-cols-4">
        {results.map((t) => (
          <TrackCard key={t.id} track={t} list={results} />
        ))}
      </div>
    </div>
  )
}
