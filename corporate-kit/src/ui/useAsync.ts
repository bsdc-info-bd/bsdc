import { useCallback, useEffect, useRef, useState } from 'react';
import { messageOf, type AsyncState } from '../data/rpc';

/**
 * Loads something once and lets the caller reload it after a write. The
 * cleanup flag matters: a console tab can be switched while a query is in
 * flight, and a late answer must not overwrite a newer screen.
 *
 * A refetch never resets the screen: once data has arrived, later runs —
 * a poll, a manual refresh, a return to the tab — refresh *behind* the
 * visible content. A console that flashes back to a spinner on every poll
 * reads as a page that reloads itself, which is exactly what members and
 * operators report as "the screen keeps refreshing". The previous answer
 * stays until the newer one replaces it, and a failed background refresh
 * keeps the last good data rather than replacing it with an error box.
 */
export function useAsync<T>(
  load: () => Promise<T>,
  deps: readonly unknown[],
): { readonly state: AsyncState<T>; readonly reload: () => void } {
  const [state, setState] = useState<AsyncState<T>>({ status: 'loading' });
  const [nonce, setNonce] = useState(0);
  const hasData = useRef(false);

  // The loader is intentionally keyed on the caller's dependency list.
  const run = useCallback(load, deps);

  useEffect(() => {
    let active = true;
    if (!hasData.current) setState({ status: 'loading' });
    else
      setState((previous) =>
        previous.status === 'ready' ? { ...previous, refreshing: true } : previous,
      );
    run()
      .then((data) => {
        if (!active) return;
        hasData.current = true;
        setState({ status: 'ready', data, refreshing: false });
      })
      .catch((error: unknown) => {
        if (!active) return;
        if (hasData.current) {
          // The screen already shows good data; a failed refresh must not
          // throw that away. The next poll or the manual reload retries.
          setState((previous) =>
            previous.status === 'ready' ? { ...previous, refreshing: false } : previous,
          );
          return;
        }
        setState({ status: 'error', message: messageOf(error) });
      });
    return () => {
      active = false;
    };
  }, [run, nonce]);

  const reload = useCallback(() => {
    setNonce((value) => value + 1);
  }, []);

  return { state, reload };
}
