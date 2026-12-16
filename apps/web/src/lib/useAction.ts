import { useCallback, useState } from 'react';
import type { AckResponse } from '@townsquare/shared';

/** Runs socket actions one at a time, reporting each result. */
export function useAction(onResult: (res: AckResponse) => void) {
  const [busy, setBusy] = useState(false);
  const run = useCallback(
    async (action: () => Promise<AckResponse>) => {
      setBusy(true);
      try {
        const res = await action();
        onResult(res);
        return res;
      } finally {
        setBusy(false);
      }
    },
    [onResult],
  );
  return { busy, run };
}

export const inputClass =
  'rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 outline-none focus:border-indigo-400';

export const panelClass =
  'flex flex-col gap-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4';
