import { useEffect, useState } from 'react'

// GET con debounce y cancelación. url=null -> no hace nada.
export function useGet(url, deps, delay = 400) {
  const [state, setState] = useState({ data: null, loading: false, error: '' })
  useEffect(() => {
    if (!url) return setState({ data: null, loading: false, error: '' })
    const ctrl = new AbortController()
    setState({ data: null, loading: true, error: '' })
    const t = setTimeout(() => {
      fetch(url, { signal: ctrl.signal })
        .then((r) => { if (!r.ok) throw new Error(r.status); return r.json() })
        .then((data) => setState({ data, loading: false, error: '' }))
        .catch((e) => e.name !== 'AbortError' && setState({ data: null, loading: false, error: 'No se pudo cargar. Revisa el servidor en Ajustes (⚙).' }))
    }, delay)
    return () => { clearTimeout(t); ctrl.abort() }
    // eslint-disable-next-line
  }, deps)
  return state
}
