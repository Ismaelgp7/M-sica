export default function TopBar({ query, setQuery, goSearch, openSettings }) {
  return (
    <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-white/10 bg-[#09090b]/60 px-4 py-3 backdrop-blur-xl md:px-8">
      <img src="./icon.svg" alt="" className="h-9 w-9 rounded-xl md:hidden" />
      <label className="relative block w-full max-w-2xl">
        <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-white/40">⌕</span>
        <input
          type="search"
          value={query}
          onFocus={goSearch}
          onChange={(e) => { setQuery(e.target.value); goSearch() }}
          placeholder="Busca un artista, disco o canción…"
          className="w-full rounded-full border border-white/10 bg-white/5 py-2.5 pl-10 pr-4 text-sm outline-none backdrop-blur-xl transition placeholder:text-white/40 focus:border-neon/60 focus:bg-white/10"
        />
      </label>
      <button onClick={openSettings} className="ml-auto hidden h-10 w-10 rounded-full border border-white/10 bg-white/5 text-white/70 hover:text-white md:block" title="Ajustes">⚙</button>
    </header>
  )
}
