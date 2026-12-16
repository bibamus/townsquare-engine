import {
  effectiveAlignment,
  type Alignment,
  type ResolvedRole,
  type ScriptView,
  type Team,
} from '@townsquare/shared';
import { RichText } from './RichText.js';
import { Token } from './Token.js';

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

export function RoleLine({ role }: { role: ResolvedRole }) {
  return (
    <li className="flex gap-3 py-1.5">
      <Token role={role} size="sm" />
      <div className="min-w-0">
        <p className={`font-medium ${teamColor(role.team)}`}>
          {role.name}
          {role.source === 'placeholder' && (
            <span className="ml-2 text-xs text-amber-300">(unknown)</span>
          )}
        </p>
        {role.ability && (
          <p className="text-sm text-slate-300">
            <RichText text={role.ability} />
          </p>
        )}
      </div>
    </li>
  );
}
/** Only http(s) links are rendered (scripts are user-supplied). */
function safeUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : undefined;
  } catch {
    return undefined;
  }
}

/** The public character sheet: characters by team, jinxes and night order. */
export function ScriptSheet({ script }: { script: ScriptView }) {
  const names = new Map(script.roles.map((r) => [r.id, r.name]));
  return (
    <section
      className="rounded-xl border border-slate-800 bg-slate-900/60 p-6"
      aria-label="Character sheet"
    >
      <header className="mb-4 flex flex-col items-center gap-2 text-center">
        {script.meta.logo && (
          <img src={script.meta.logo} alt="" className="max-h-32 max-w-full object-contain" />
        )}
        <h2
          className={
            script.meta.logo && script.meta.hideTitle ? 'sr-only' : 'text-xl font-semibold'
          }
        >
          {script.meta.name}
        </h2>
        {script.meta.author && <p className="text-sm text-slate-400">by {script.meta.author}</p>}
        {safeUrl(script.meta.almanac) && (
          <a
            href={safeUrl(script.meta.almanac)}
            target="_blank"
            rel="noopener noreferrer"
            className="text-sm text-indigo-300 underline"
          >
            Almanac
          </a>
        )}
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
                  <span className="text-slate-300">
                    <RichText text={j.reason} />
                  </span>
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
                <li key={rule}>
                  <RichText text={rule} />
                </li>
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
export function MyCharacter({
  role,
  alignment,
  alive,
}: {
  role: ResolvedRole | undefined;
  alignment?: Alignment;
  alive: boolean;
}) {
  const actual = effectiveAlignment(role, alignment);
  return (
    <section
      className="flex flex-col gap-3 rounded-xl border border-indigo-500/40 bg-indigo-500/10 p-4"
      aria-label="Your character"
    >
      <h2 className="text-sm uppercase tracking-widest text-indigo-200">Your character</h2>
      {role ? (
        <div className="flex gap-4">
          <Token role={role} alignment={alignment} size="lg" dead={!alive} />
          <div className="min-w-0">
            <p className={`text-lg font-semibold ${teamColor(role.team)}`}>{role.name}</p>
            <p className="text-sm text-slate-400" data-testid="own-status">
              {role.team.charAt(0).toUpperCase() + role.team.slice(1)}
              {actual && ` · ${actual === 'good' ? 'Good' : 'Evil'}`}
              {!alive && ' · Dead'}
            </p>
            {role.ability && (
              <p className="mt-1 text-sm text-slate-200">
                <RichText text={role.ability} />
              </p>
            )}
          </div>
        </div>
      ) : (
        <p className="text-slate-300">
          The storyteller has not assigned your character yet.
          {!alive && ' You are dead.'}
        </p>
      )}
    </section>
  );
}
