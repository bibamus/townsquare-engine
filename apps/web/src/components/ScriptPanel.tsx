import { useState, type ChangeEvent } from 'react';
import type { AckResponse, RoleCatalogResponse, RoomState } from '@townsquare/shared';
import { api, fetchJson, parseJsonText } from '../lib/api.js';
import type { SetupActions } from '../lib/useRoomConnection.js';
import {
  Warnings,
  inputClass,
  sectionHeading,
  useCatalog,
  useSetupRunner,
  type SetupResult,
} from './setupCommon.js';
import { Button } from './ui.js';

export interface ScriptPanelProps {
  state: RoomState;
  actions: Pick<SetupActions, 'loadScript' | 'loadEdition' | 'setRoomLibrary' | 'exportScript'>;
  /** Reports the result of an action (shows its error message, if any). */
  onResult: (res: SetupResult) => void;
  /** Injectable for tests. */
  loadCatalog?: () => Promise<RoleCatalogResponse>;
}

const readFile = (file: File) => file.text().then(parseJsonText);

function download(name: string, data: unknown) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

/** Storyteller controls for loading the script and the room's role library. */
export function ScriptPanel({
  state,
  actions,
  onResult,
  loadCatalog = api.getRoles,
}: ScriptPanelProps) {
  const { setup } = state;
  const catalog = useCatalog(loadCatalog);
  const [chosenEdition, setEdition] = useState('');
  const edition = chosenEdition || catalog?.editions[0]?.id || '';
  const [pasted, setPasted] = useState('');
  const [url, setUrl] = useState('');
  const { busy, run } = useSetupRunner(onResult);

  const onFile =
    (load: (json: unknown) => Promise<AckResponse>) => (e: ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (file) void run(async () => load(await readFile(file)));
    };

  const exportAs = (mode: 'original' | 'full') =>
    run(async () => {
      const res = await actions.exportScript({ mode });
      if (res.ok) {
        const base = (setup.script?.meta.name ?? 'script').replace(/[^\w-]+/g, '_');
        download(`${base}${mode === 'full' ? '.full' : ''}.json`, res.data);
      }
      return res;
    });

  const st = setup.storyteller;

  return (
    <section
      className="flex flex-col gap-6 rounded-xl border border-slate-800 bg-slate-900/60 p-6"
      aria-label="Script"
      aria-busy={busy}
    >
      <p className="text-sm text-slate-300">
        {setup.script ? (
          <>
            Current script: <span className="font-semibold">{setup.script.meta.name}</span> (
            {setup.script.roles.length} characters)
          </>
        ) : (
          'No script loaded yet.'
        )}
      </p>

      <div className="flex flex-col gap-3">
        <h3 className={sectionHeading}>Load a script</h3>
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-slate-300">Edition</span>
            <select
              className={inputClass}
              value={edition}
              onChange={(e) => setEdition(e.target.value)}
              aria-label="Edition"
            >
              {catalog?.editions.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
          </label>
          <Button
            disabled={!edition || busy}
            onClick={() => void run(() => actions.loadEdition(edition))}
          >
            Load edition
          </Button>
          <label className="cursor-pointer rounded-md bg-slate-800 px-4 py-2 text-sm hover:bg-slate-700">
            Upload script JSON
            <input
              type="file"
              accept="application/json,.json"
              className="sr-only"
              onChange={onFile(actions.loadScript)}
            />
          </label>
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            className={`${inputClass} min-w-0 flex-1`}
            placeholder="https://… script JSON URL"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            aria-label="Script URL"
          />
          <Button
            variant="secondary"
            disabled={!url || busy}
            onClick={() => void run(async () => actions.loadScript(await fetchJson(url)))}
          >
            Load URL
          </Button>
        </div>
        <textarea
          className={`${inputClass} h-20 font-mono`}
          placeholder='Paste script JSON, e.g. [{"id":"_meta","name":"My script"}, "…"]'
          value={pasted}
          onChange={(e) => setPasted(e.target.value)}
          aria-label="Script JSON"
        />
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            disabled={!pasted.trim() || busy}
            onClick={() => void run(async () => actions.loadScript(parseJsonText(pasted)))}
          >
            Load pasted script
          </Button>
          {setup.script && (
            <>
              <Button variant="secondary" onClick={() => void exportAs('original')}>
                Export script
              </Button>
              <Button variant="secondary" onClick={() => void exportAs('full')}>
                Export with full definitions
              </Button>
            </>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <h3 className={sectionHeading}>Room role library</h3>
        <p className="text-sm text-slate-400">
          {st?.roomLibrary
            ? `${st.roomLibrary.name} (${st.roomLibrary.roleCount} characters)`
            : 'Optional: upload character definitions that only apply to this room.'}
        </p>
        <div className="flex gap-2">
          <label className="cursor-pointer rounded-md bg-slate-800 px-4 py-2 text-sm hover:bg-slate-700">
            Upload library JSON
            <input
              type="file"
              accept="application/json,.json"
              className="sr-only"
              onChange={onFile(actions.setRoomLibrary)}
            />
          </label>
          {st?.roomLibrary && (
            <Button variant="danger" onClick={() => void run(() => actions.setRoomLibrary(null))}>
              Remove
            </Button>
          )}
        </div>
      </div>

      <Warnings label="Script warnings" items={st?.scriptWarnings ?? []} />
    </section>
  );
}
