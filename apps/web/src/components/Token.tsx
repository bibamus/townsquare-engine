import { useState } from 'react';
import {
  effectiveAlignment,
  teamAlignment,
  tokenImage,
  type Alignment,
  type Role,
  type Team,
} from '@townsquare/shared';
import { safeImageUrl } from '../lib/url.js';

const TEAM_RINGS: Record<Team, string> = {
  townsfolk: 'border-sky-400',
  outsider: 'border-cyan-300',
  minion: 'border-orange-400',
  demon: 'border-red-500',
  traveller: 'border-violet-400',
  fabled: 'border-amber-300',
  loric: 'border-lime-400',
};

const SIZES = {
  xs: 'h-7 w-7 text-[0.6rem]',
  sm: 'h-10 w-10 text-xs',
  md: 'h-16 w-16 text-sm',
  lg: 'h-24 w-24 text-base',
  /** Fills its container; the container sets the font size. */
  fill: 'h-full w-full',
};

export type TokenSize = keyof typeof SIZES;

function initials(name: string): string {
  const words = name.split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? words.slice(0, 2).map((w) => w[0]) : [...name.slice(0, 2)];
  return letters.join('').toUpperCase();
}

/** Font size (in em of the token) that fits the longest word of a name across the token. */
function nameScale(name: string): number {
  const longest = Math.max(...name.split(/\s+/).map((w) => w.length));
  return Math.min(0.6, 5.2 / longest);
}

/**
 * A round character token: the `image` (alignment-aware) or a generic fallback with the
 * character's initials. Without a role it renders a face-down token.
 */
export function Token({
  role,
  alignment,
  size = 'md',
  dead = false,
  showName = false,
  dashed = false,
}: {
  role: Pick<Role, 'name' | 'team' | 'image'> | undefined;
  alignment?: Alignment;
  size?: TokenSize;
  dead?: boolean;
  /** Print the character name on the token, like a physical token. */
  showName?: boolean;
  /** A player's own note rather than something the game shows. */
  dashed?: boolean;
}) {
  const image = role ? safeImageUrl(tokenImage(role, alignment)) : undefined;
  const [failed, setFailed] = useState<string>();
  const showImage = image !== undefined && failed !== image;

  const natural = role ? teamAlignment(role.team) : undefined;
  const actual = effectiveAlignment(role, alignment);
  // Highlight alignments that differ from the team (e.g. evil townsfolk, aligned travellers).
  const flipped = actual !== undefined && actual !== natural;
  const ring = role
    ? flipped
      ? actual === 'evil'
        ? 'border-red-500'
        : 'border-sky-400'
      : TEAM_RINGS[role.team]
    : 'border-slate-600';

  return (
    <span
      className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full border-2 bg-slate-800 font-semibold text-slate-100 ${ring} ${SIZES[size]} ${dead ? 'opacity-60 grayscale' : ''} ${dashed ? 'border-dashed opacity-80' : ''}`}
      data-alignment={actual}
      data-note={dashed || undefined}
      aria-hidden
    >
      {showImage ? (
        <img
          src={image}
          alt=""
          className="h-full w-full object-cover"
          onError={() => setFailed(image)}
        />
      ) : role && showName ? (
        <span
          className="px-[10%] text-center leading-none tracking-tight"
          style={{ fontSize: `${nameScale(role.name)}em` }}
        >
          {role.name}
        </span>
      ) : role ? (
        initials(role.name)
      ) : (
        '?'
      )}
      {showImage && showName && role && (
        <span className="absolute bottom-[8%] max-w-[80%] truncate rounded bg-slate-950/70 px-1 text-[0.45em] leading-tight">
          {role.name}
        </span>
      )}
      {flipped && size !== 'xs' && (
        <span
          className={`absolute bottom-0 h-1.5 w-full ${actual === 'evil' ? 'bg-red-500' : 'bg-sky-400'}`}
        />
      )}
    </span>
  );
}
