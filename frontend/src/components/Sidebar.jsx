const ITEMS = [
  { id: 'home', label: 'Inicio', icon: '⌂' },
  { id: 'search', label: 'Buscar', icon: '⌕' },
  { id: 'artists', label: 'Artistas', icon: '♫' },
  { id: 'favs', label: 'Me gusta', icon: '♥' },
  { id: 'playlists', label: 'Playlists', icon: '☰' },
]

export default function Sidebar({ view, setView, openSettings }) {
  return (
    <>
      {/* Escritorio: menú lateral */}
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col gap-1 border-r border-white/10 bg-white/5 p-4 backdrop-blur-xl md:flex">
        <div className="mb-6 flex items-center gap-2.5 px-2">
          <img src="./icon.svg" alt="" className="h-9 w-9 rounded-xl" />
          <span className="neon-text text-xl font-black">IGP Sound</span>
        </div>
        {ITEMS.map((it) => (
          <button
            key={it.id}
            onClick={() => setView(it.id)}
            className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-left transition ${
              view === it.id ? 'border border-white/10 bg-white/10 text-neon' : 'border border-transparent text-white/70 hover:bg-white/5 hover:text-white'
            }`}
          >
            <span className="w-5 text-center text-lg">{it.icon}</span>
            {it.label}
          </button>
        ))}
        <div className="flex-1" />
        <button onClick={openSettings} className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-white/70 hover:bg-white/5 hover:text-white">
          <span className="w-5 text-center text-lg">⚙</span> Ajustes
        </button>
      </aside>

      {/* Móvil: menú inferior, siempre visible */}
      <nav
        className="fixed inset-x-0 bottom-0 z-40 flex justify-around border-t border-white/10 bg-[#09090b]/70 py-2 backdrop-blur-xl md:hidden"
        style={{ paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom))' }}
      >
        {ITEMS.map((it) => (
          <button key={it.id} onClick={() => setView(it.id)} className={`flex flex-col items-center text-[11px] ${view === it.id ? 'text-neon' : 'text-white/60'}`}>
            <span className="text-xl leading-none">{it.icon}</span>
            {it.label}
          </button>
        ))}
        <button onClick={openSettings} className="flex flex-col items-center text-[11px] text-white/60">
          <span className="text-xl leading-none">⚙</span>
          Ajustes
        </button>
      </nav>
    </>
  )
}
