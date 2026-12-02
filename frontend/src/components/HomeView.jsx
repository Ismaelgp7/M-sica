import { useStore } from '../store.jsx'
import TrackCard from './TrackCard.jsx'
import Vinyl3D from './Vinyl3D.jsx'

export default function HomeView({ setView }) {
  const { favs, playlists, current, playing, accent, prev, next } = useStore()

  return (
    <div className="space-y-8">
      {/* Tarjeta compacta con el vinilo: gira mientras suena la música */}
      <section className="flex items-center gap-4 overflow-hidden rounded-3xl border border-white/10 bg-white/5 p-4 backdrop-blur-xl sm:gap-6 sm:p-5 md:max-w-2xl">
        <Vinyl3D cover={current?.thumbnail} spinning={playing} accent={accent} className="w-32 shrink-0 sm:w-44" />
        <div className="min-w-0 flex-1">
          <div className="text-[11px] font-semibold uppercase tracking-widest text-white/40">{current ? (playing ? 'Sonando ahora' : 'En pausa') : 'IGP Sound'}</div>
          <h1 className="mt-1 line-clamp-2 text-xl font-bold leading-tight sm:text-2xl">{current ? current.title : 'Tu música, sin anuncios'}</h1>
          <p className="mt-1 truncate text-sm text-white/50">{current ? current.channel : 'Busca una canción arriba para empezar.'}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            {current ? (
              <>
                <button onClick={prev} className="h-9 w-9 rounded-full border border-white/10 bg-white/5 hover:bg-white/10" title="Anterior">⏮</button>
                <button onClick={next} className="h-9 w-9 rounded-full border border-white/10 bg-white/5 hover:bg-white/10" title="Siguiente">⏭</button>
              </>
            ) : (
              <button onClick={() => setView('artists')} className="rounded-full bg-neon px-4 py-2 text-sm font-semibold text-black">♫ Explorar artistas</button>
            )}
            <button onClick={() => setView('playlists')} className="rounded-full border border-white/10 bg-white/5 px-4 py-2 text-sm hover:bg-white/10">☰ {playlists.length} playlists</button>
          </div>
        </div>
      </section>

      {playlists.length > 0 && (
        <section>
          <h2 className="text-lg font-bold">Tus playlists</h2>
          <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
            {playlists.map((p) => (
              <button key={p.id} onClick={() => setView('playlists')} className="shrink-0 rounded-full border border-white/10 bg-white/5 px-4 py-2 text-sm hover:bg-white/10">
                {p.name} <span className="text-white/40">· {p.tracks.length}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      <section>
        <h2 className="text-lg font-bold">Tus Me gusta</h2>
        {favs.length > 0 ? (
          <div className="mt-3 grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-4">
            {favs.slice(0, 8).map((t) => (
              <TrackCard key={t.id} track={t} list={favs} />
            ))}
          </div>
        ) : (
          <p className="mt-2 text-sm text-white/50">Pulsa ♡ en cualquier canción y aparecerá aquí.</p>
        )}
      </section>
    </div>
  )
}
