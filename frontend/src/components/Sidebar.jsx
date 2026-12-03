import { isNative } from '../youtubeNative.js'

const ITEMS = [
  { id: 'home', label: 'Inicio', icon: '⌂' },
  { id: 'search', label: 'Buscar', icon: '⌕' },
  { id: 'artists', label: 'Artistas', icon: '♫' },
  { id: 'favs', label: 'Me gusta', icon: '♥' },
  { id: 'playlists', label: 'Playlists', icon: '☰' },
]

export default function Sidebar({ view, setView, openSettings }) {
  const go = (id) => {
    setView(id)
  }

  return (
    <>
      {/* Escritorio: barra lateral */}
      <aside className="hidden md:flex sticky top-0 h-screen w-60 shrink-0 flex-col gap-1 p-4 border-r glass">
        <div className="flex items-center gap-2.5 mb-6 px-2">
          <img src="./icon.svg" alt="" className="w-9 h-9 rounded-xl" />
          <span className="text-xl font-black neon-text">IGP Sound</span>
        </div>
        {ITEMS.map((it) => (
          <button
            key={it.id}
            onClick={() => go(it.id)}
            className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-left transition ${
              view === it.id ? 'bg-white/10 text-neon' : 'text-white/70 hover:text-white hover:bg-white/5'
            }`}
          >
            <span className="w-5 text-center text-lg">{it.icon}</span>
            {it.label}
          </button>
        ))}
        <div className="flex-1" />
        {!isNative && (
          <button onClick={openSettings} className="flex items-center gap-3 px-3 py-2.5 rounded-lg text-white/70 hover:text-white hover:bg-white/5">
            <span className="w-5 text-center text-lg">⚙</span> Ajustes
          </button>
        )}
      </aside>

      {/* Móvil: barra inferior */}
      <nav
        className="md:hidden fixed bottom-0 inset-x-0 z-40 glass border-t flex justify-around py-2"
        style={{ paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom))' }}
      >
        {ITEMS.map((it) => (
          <button key={it.id} onClick={() => go(it.id)} className={`flex flex-col items-center text-[11px] ${view === it.id ? 'text-neon' : 'text-white/60'}`}>
            <span className="text-xl leading-none">{it.icon}</span>
            {it.label}
          </button>
        ))}
        {!isNative && (
          <button onClick={openSettings} className="flex flex-col items-center text-[11px] text-white/60">
            <span className="text-xl leading-none">⚙</span>
            Ajustes
          </button>
        )}
      </nav>
    </>
  )
}
