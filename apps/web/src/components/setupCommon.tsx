import { useEffect, useState } from 'react';
import type { AckResponse, RoleCatalogResponse } from '@townsquare/shared';

export type SetupResult = AckResponse | AckResponse<unknown[]>;

export const inputClass =
  'rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 outline-none focus:border-indigo-400';

export const sectionHeading = 'text-sm uppercase tracking-wider text-slate-400';

export const fail = (message: string): SetupResult => ({
  ok: false,
  error: { code: 'VALIDATION_ERROR', message },
});

/** Runs storyteller actions one at a time and reports their result. */
export function useSetupRunner(onResult: (res: SetupResult) => void) {
  const [busy, setBusy] = useState(false);
  const run = async (action: () => Promise<SetupResult>) => {
    setBusy(true);
    try {
      onResult(await action());
    } catch (err) {
      onResult(fail(err instanceof Error ? err.message : 'Something went wrong'));
    } finally {
      setBusy(false);
    }
  };
  return { busy, run };
}

/** The role libraries' catalog (editions, fabled / loric); `undefined` while loading. */
export function useCatalog(load: () => Promise<RoleCatalogResponse>) {
  const [catalog, setCatalog] = useState<RoleCatalogResponse>();
  useEffect(() => {
    let cancelled = false;
    load().then(
      (c) => {
        if (!cancelled) setCatalog(c);
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [load]);
  return catalog;
}

export function Warnings({ label, items }: { label: string; items: readonly string[] }) {
  if (items.length === 0) return null;
  return (
    <ul
      className="list-disc rounded-md bg-amber-500/10 py-2 pl-8 pr-4 text-sm text-amber-200"
      aria-label={label}
    >
      {items.map((w, i) => (
        <li key={i}>{w}</li>
      ))}
    </ul>
  );
}
