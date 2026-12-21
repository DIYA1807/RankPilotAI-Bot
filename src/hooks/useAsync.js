import { useCallback, useEffect, useRef, useState } from "react";

// Runs an async function on mount (and when deps change) and tracks loading / error / data.
// A newer call always wins, so a slow old response can never overwrite a newer one.
export function useAsync(fn, deps = []) {
  const [state, setState] = useState({ data: null, loading: true, error: null });
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const seq = useRef(0);

  const load = useCallback(() => {
    const id = ++seq.current;
    setState((s) => ({ ...s, loading: true, error: null }));
    return fnRef.current().then(
      (data) => { if (id === seq.current) setState({ data, loading: false, error: null }); },
      (error) => { if (id === seq.current) setState((s) => ({ ...s, loading: false, error })); },
    );
  }, []);

  useEffect(() => {
    load();
    return () => { seq.current += 1; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return { ...state, reload: load };
}
