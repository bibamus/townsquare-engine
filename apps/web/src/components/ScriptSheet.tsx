import type { ResolvedRole, ScriptView, Team } from '@townsquare/shared';

export const TEAM_LABELS: Record<Team, string> = {
  townsfolk: 'Townsfolk',
  outsider: 'Outsiders',
  minion: 'Minions',
  demon: 'Demons',
  traveller: 'Travellers',
  fabled: 'Fabled',
  loric: 'Loric',
};

const TEAM_COLORS: Record<Team, string> = {
  townsfolk: 'text-sky-300',
  outsider: 'text-cyan-200',
  minion: 'text-orange-300',
  demon: 'text-red-400',
  traveller: 'text-violet-300',
  fabled: 'text-amber-200',
  loric: 'text-lime-300',
};

export function teamColor(team: Team): string {
  return TEAM_COLORS[team];
}

export function groupByTeam(roles: readonly ResolvedRole[]): [Team, ResolvedRole[]][] {
  const groups = new Map<Team, ResolvedRole[]>();
  for (const team of Object.keys(TEAM_LABELS) as Team[]) groups.set(team, []);
  for (const role of roles) groups.get(role.team)?.push(role);
  return [...groups].filter(([, list]) => list.length > 0);
}

export function roleImage(role: ResolvedRole): string | undefined {
  return Array.isArray(role.image) ? role.image[0] : role.image;
}

export function RoleLine({ role }: { role: ResolvedRole }) {
  const image = roleImage(role);
  return (
    <li className="flex gap-3 py-1.5">
      {image ? (
        <img src={image} alt="" className="h-8 w-8 shrink-0 rounded-full object-cover" />
      ) : (
        <span className="h-8 w-8 shrink-0 rounded-full bg-slate-800" aria-hidden />
      )}
      <div className="min-w-0">
        <p className={`font-medium ${teamColor(role.team)}`}>
          {role.name}
          {role.source === 'placeholder' && (
            <span className="ml-2 text-xs text-amber-300">(unknown)</span>
          )}
        </p>
        {role.ability && <p className="text-sm text-slate-300">{role.ability}</p>}
      </div>
    </li>
  );
}

/** The public character sheet: characters by team, jinxes and night order. */
export function ScriptSheet({ script }: { script: ScriptView }) {
  const names = new Map(script.roles.map((r) => [r.id, r.name]));
  return (
    <section
      className="rounded-xl border border-slate-800 bg-slate-900/60 p-6"
      aria-label="Character sheet"
    >
      <header className="mb-4">
        <h2 className="text-xl font-semibold">{script.meta.name}</h2>
        {script.meta.author && <p className="text-sm text-slate-400">by {script.meta.author}</p>}
      </header>
      <div className="flex flex-col gap-4">
        {groupByTeam(script.roles).map(([team, roles]) => (
          <div key={team}>
            <h3 className="mb-1 text-sm uppercase tracking-wider text-slate-400">
              {TEAM_LABELS[team]} ({roles.length})
            </h3>
            <ul>
              {roles.map((role) => (
                <RoleLine key={role.id} role={role} />
              ))}
            </ul>
          </div>
        ))}
        {script.jinxes.length > 0 && (
          <div>
            <h3 className="mb-1 text-sm uppercase tracking-wider text-slate-400">Jinxes</h3>
            <ul className="flex flex-col gap-1 text-sm">
              {script.jinxes.map((j) => (
                <li key={`${j.a}|${j.b}`}>
                  <span className="font-medium">
                    {names.get(j.a) ?? j.a} & {names.get(j.b) ?? j.b}:
                  </span>{' '}
                  <span className="text-slate-300">{j.reason}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {(script.meta.bootlegger?.length ?? 0) > 0 && (
          <div>
            <h3 className="mb-1 text-sm uppercase tracking-wider text-slate-400">
              Bootlegger rules
            </h3>
            <ul className="list-disc pl-5 text-sm text-slate-300">
              {script.meta.bootlegger!.map((rule) => (
                <li key={rule}>{rule}</li>
              ))}
            </ul>
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          {(['firstNight', 'otherNight'] as const).map((night) => (
            <div key={night}>
              <h3 className="mb-1 text-sm uppercase tracking-wider text-slate-400">
                {night === 'firstNight' ? 'First night' : 'Other nights'}
              </h3>
              <ol className="list-decimal pl-5 text-sm text-slate-300">
                {script.nightOrder[night].map((entry) => (
                  <li key={entry.id}>{entry.name}</li>
                ))}
              </ol>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/** The viewer's own character (players only). */
export function MyCharacter({ role }: { role: ResolvedRole | undefined }) {
  return (
    <section
      className="rounded-xl border border-indigo-500/40 bg-indigo-500/10 p-6"
      aria-label="Your character"
    >
      <h2 className="mb-2 text-sm uppercase tracking-widest text-indigo-200">Your character</h2>
      {role ? (
        <ul>
          <RoleLine role={role} />
        </ul>
      ) : (
        <p className="text-slate-300">The storyteller has not assigned your character yet.</p>
      )}
    </section>
  );
}
