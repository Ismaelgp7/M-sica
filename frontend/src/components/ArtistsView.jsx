import { useState } from 'react'
import { useStore } from '../store.jsx'
import { useGet } from '../hooks.js'
import AlbumView, { AlbumGrid } from './AlbumView.jsx'

export function ArtistCard({ a, onOpen }) {
  return (
    <button onClick={() => onOpen(a)} className="rounded-xl p-3 bg-white/5 hover:bg-white/10 border border-white/10 text-left transition">
      <div className="aspect-square rounded-full overflow-hidden bg-gradient-to-br from-violet via-pink to-neon/70 flex items-center justify-center text-4xl">
        {a.image ? <img src={a.image} alt="" loading="lazy" className="w-full h-full object-cover" /> : '♪'}
      </div>
      <div className="mt-2 font-semibold truncate text-center">{a.name}</div>
      <div className="text-xs text-white/50 truncate text-center">{a.genre}</div>
    </button>
  )
}

export default function ArtistsView() {
  const { backend } = useStore()
  const [q, setQ] = useState('')
  const [artist, setArtist] = useState(null)
  const [album, setAlbum] = useState(null)

  const searching = q.trim().length >= 2
  const genres = useGet(`${backend}/genres`, [backend], 0)
  const [genre, setGenre] = useState('')
  const g = genre || genres.data?.[0] || ''
  const featured = useGet(!artist && !searching && g ? `${backend}/featured?genre=${encodeURIComponent(g)}` : null, [artist, searching, backend, g], 0)
  const found = useGet(!artist && searching ? `${backend}/artists?q=${encodeURIComponent(q.trim())}` : null, [q, artist, backend])
  const albums = useGet(artist && !album ? `${backend}/albums?id=${artist.id}` : null, [artist, album, backend], 0)

  const list = searching ? found : featured

  if (album) return <AlbumView album={album} onBack={() => setAlbum(null)} />

  return (
    <div>
      <h1 className="text-3xl font-bold">Artistas</h1>

      {artist ? (
        <>
          <button onClick={() => setArtist(null)} className="text-white/60 hover:text-white text-sm mt-2">← Todos los artistas</button>
          <h2 className="text-2xl font-bold mt-3">{artist.name}</h2>
          <p className="text-white/50 text-sm mb-4">Discografía</p>
          {albums.loading && <p className="text-white/60">Cargando discos…</p>}
          {albums.error && <p className="text-pink">{albums.error}</p>}
          {albums.data && <AlbumGrid albums={albums.data} onOpen={setAlbum} />}
          {albums.data && !albums.data.length && <p className="text-white/50">No se encontraron discos.</p>}
        </>
      ) : (
        <>
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Busca un artista o grupo…"
            className="w-full max-w-2xl mt-4 rounded-full border border-white/10 bg-white/5 px-5 py-3 backdrop-blur-xl outline-none focus:ring-2 ring-neon"
          />
          {!searching && genres.data && (
            <div className="flex gap-2 mt-5 overflow-x-auto pb-2">
              {genres.data.map((n) => (
                <button
                  key={n}
                  onClick={() => setGenre(n)}
                  className={`shrink-0 px-4 py-1.5 rounded-full text-sm font-semibold transition ${g === n ? 'bg-neon text-black' : 'border border-white/10 bg-white/5 hover:bg-white/10'}`}
                >
                  {n}
                </button>
              ))}
            </div>
          )}
          <h2 className="text-xl font-bold mt-4">{searching ? 'Resultados' : g}</h2>
          {list.loading && <p className="mt-3 text-white/60">Cargando…</p>}
          {list.error && <p className="mt-3 text-pink">{list.error}</p>}
          <div className="grid gap-4 mt-4 grid-cols-2 md:grid-cols-3 xl:grid-cols-5">
            {(list.data || []).map((a) => (
              <ArtistCard key={a.id} a={a} onOpen={setArtist} />
            ))}
          </div>
        </>
      )}
    </div>
  )
}
