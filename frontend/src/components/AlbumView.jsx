import { useStore } from '../store.jsx'
import { useGet } from '../hooks.js'
import AddMenu from './AddMenu.jsx'

// Cuadrícula (o fila deslizable) de discos
export function AlbumGrid({ albums, onOpen, row }) {
  return (
    <div className={row ? 'flex gap-4 overflow-x-auto pb-3 -mx-1 px-1' : 'grid gap-4 grid-cols-2 md:grid-cols-3 xl:grid-cols-5'}>
      {albums.map((al) => (
        <button
          key={al.id}
          onClick={() => onOpen(al)}
          className={`rounded-xl p-3 bg-white/5 hover:bg-white/10 border border-white/10 text-left transition ${row ? 'w-40 shrink-0' : ''}`}
        >
          <img src={al.cover} alt="" loading="lazy" className="w-full aspect-square rounded-lg object-cover shadow-lg" />
          <div className="mt-2 text-sm font-semibold line-clamp-2">{al.name}</div>
          <div className="text-xs text-white/50">{al.year} · {al.tracks} canciones</div>
        </button>
      ))}
    </div>
  )
}

// Canciones de un disco
export default function AlbumView({ album, onBack }) {
  const { backend, play, current, isFav, toggleFav } = useStore()
  const tracks = useGet(`${backend}/album?id=${album.id}`, [album.id, backend], 0)

  return (
    <div>
      <button onClick={onBack} className="text-white/60 hover:text-white text-sm">← Volver</button>
      <div className="flex gap-4 mt-3 items-end">
        <img src={album.cover} alt="" className="w-32 h-32 md:w-44 md:h-44 rounded-xl object-cover shadow-xl" />
        <div className="min-w-0">
          <div className="text-xs uppercase text-white/50">Disco · {album.year}</div>
          <h2 className="text-2xl md:text-3xl font-bold line-clamp-2">{album.name}</h2>
          <div className="text-white/60">{album.artist}</div>
          {tracks.data?.length > 0 && (
            <button onClick={() => play(tracks.data[0], tracks.data)} className="mt-3 px-5 py-2 rounded-full bg-neon text-black font-semibold">
              ▶ Reproducir disco
            </button>
          )}
        </div>
      </div>
      {tracks.loading && <p className="mt-4 text-white/60">Cargando…</p>}
      {tracks.error && <p className="mt-4 text-pink">{tracks.error}</p>}
      <div className="mt-6 divide-y divide-white/5">
        {(tracks.data || []).map((t) => (
          <div key={t.id} className={`flex items-center gap-2 py-1 px-2 rounded-lg hover:bg-white/5 ${current?.id === t.id ? 'text-neon' : ''}`}>
            <button onClick={() => play(t, tracks.data)} className="flex-1 min-w-0 flex items-center gap-3 text-left py-2">
              <span className="w-6 text-right text-white/40 text-sm">{current?.id === t.id ? '♪' : t.number}</span>
              <span className="truncate">{t.title}</span>
            </button>
            <span className="text-xs text-white/40 hidden sm:block">{t.duration}</span>
            <button onClick={() => toggleFav(t)} className={`w-9 h-9 text-lg ${isFav(t.id) ? 'text-pink' : 'text-white/50'}`}>
              {isFav(t.id) ? '♥' : '♡'}
            </button>
            <AddMenu track={t} />
          </div>
        ))}
      </div>
    </div>
  )
}
