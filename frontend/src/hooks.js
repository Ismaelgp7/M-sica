import { useEffect, useState } from 'react'

// Carga asíncrona con debounce y cancelación. task=null -> no hace nada.
export function useGet(task, deps, delay = 400) {
  const [state, setState] = useState({ data: null, loading: false, error: '' })
  useEffect(() => {
    if (!task) return setState({ data: null, loading: false, error: '' })
    let cancelled = false
    setState({ data: null, loading: true, error: '' })
    const t = setTimeout(() => {
      task()
        .then((data) => !cancelled && setState({ data, loading: false, error: '' }))
        .catch((e) => !cancelled && setState({ data: null, loading: false, error: `No se pudo cargar: ${e.message}` }))
    }, delay)
    return () => { cancelled = true; clearTimeout(t) }
    // eslint-disable-next-line
  }, deps)
  return state
}
