// Bandas de la mesa de mezclas (se aplican de verdad al audio con filtros de Web Audio)
export const BANDS = [
  { label: '60', type: 'lowshelf', freq: 60 },
  { label: '230', type: 'peaking', freq: 230 },
  { label: '910', type: 'peaking', freq: 910 },
  { label: '3.6k', type: 'peaking', freq: 3600 },
  { label: '14k', type: 'highshelf', freq: 14000 },
]

const PRESETS = {
  Plano: [0, 0, 0, 0, 0],
  Graves: [8, 5, 0, 0, 0],
  Voz: [-3, 0, 4, 3, 0],
  Agudos: [0, 0, 0, 4, 7],
}

export default function Mixer({ gains, setGains, volume, setVolume }) {
  return (
    <div className="px-3 pt-3">
      <div className="flex gap-2 overflow-x-auto pb-2">
        {Object.entries(PRESETS).map(([name, values]) => (
          <button
            key={name}
            onClick={() => setGains(values)}
            className={`px-3 py-1 rounded-full text-xs font-semibold shrink-0 ${
              values.every((v, i) => v === gains[i]) ? 'bg-neon text-black' : 'bg-white/10 hover:bg-white/20'
            }`}
          >
            {name}
          </button>
        ))}
      </div>
      <div className="flex justify-between md:justify-start md:gap-8">
        {BANDS.map((b, i) => (
          <label key={b.label} className="flex flex-col items-center gap-1 text-[11px] text-white/60">
            <span>{gains[i] > 0 ? '+' : ''}{gains[i]} dB</span>
            <input
              type="range"
              min={-12}
              max={12}
              step={1}
              value={gains[i]}
              onChange={(e) => setGains(gains.map((g, j) => (j === i ? +e.target.value : g)))}
              className="h-24 w-6"
              style={{ writingMode: 'vertical-lr', direction: 'rtl' }}
              aria-label={`${b.label} Hz`}
            />
            <span>{b.label}</span>
          </label>
        ))}
      </div>
      <label className="flex items-center gap-2 mt-2 text-xs text-white/60 max-w-md">
        Volumen
        <input type="range" min={0} max={1} step={0.01} value={volume} onChange={(e) => setVolume(+e.target.value)} className="flex-1" />
        <span className="w-9 text-right">{Math.round(volume * 100)}%</span>
      </label>
    </div>
  )
}
