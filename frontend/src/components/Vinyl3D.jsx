// Vinilo inclinado en perspectiva (CSS 3D, sin segundo contexto WebGL: la app ya usa uno para el ecualizador).
// `spinning` hace girar el disco sobre su propio plano; la carátula es la etiqueta central.
export default function Vinyl3D({ cover, spinning, accent = '#9b5cff', className = '' }) {
  return (
    <div className={`relative aspect-square ${className}`} style={{ perspective: '650px' }}>
      <div
        className="absolute inset-0"
        style={{
          transform: 'rotateX(58deg) rotateZ(-18deg)',
          transformStyle: 'preserve-3d',
          filter: `drop-shadow(0 24px 22px ${accent})`,
          transition: 'filter 1.5s',
        }}
      >
        <div
          className={`vinyl-spin absolute inset-0 rounded-full ${spinning ? 'is-playing' : ''}`}
          style={{
            // surcos finos + brillo cónico que da la sensación de reflejo al girar
            background:
              'conic-gradient(from 20deg, rgba(255,255,255,0) 0deg, rgba(255,255,255,.16) 40deg, rgba(255,255,255,0) 90deg, rgba(255,255,255,0) 180deg, rgba(255,255,255,.12) 220deg, rgba(255,255,255,0) 270deg), repeating-radial-gradient(circle, #0b0b0e 0 2px, #1a1a20 3px 4px)',
            boxShadow: 'inset 0 0 0 2px #26262e, inset 0 0 18px rgba(0,0,0,.9)',
          }}
        >
          <div className="absolute inset-[33%] overflow-hidden rounded-full bg-zinc-800 ring-2 ring-black/60">
            {cover ? (
              <img src={cover} alt="" className="h-full w-full object-cover" />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-lg" style={{ background: accent }}>♪</div>
            )}
          </div>
          <div className="absolute inset-[47.5%] rounded-full bg-[#09090b] ring-1 ring-white/20" />
        </div>
      </div>
    </div>
  )
}
