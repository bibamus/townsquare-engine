import { Fragment } from 'react';

const MARKUP = /(\*[^*\n]+\*|:reminder:)/g;

/**
 * Renders the markup used in official character texts: `*bold*` and `:reminder:`
 * (a reminder token icon).
 */
export function RichText({ text }: { text: string }) {
  return (
    <>
      {text.split(MARKUP).map((part, i) => {
        if (part === ':reminder:') {
          return (
            <span
              key={i}
              role="img"
              aria-label="reminder token"
              className="mx-0.5 inline-block h-3 w-3 rounded-full border border-slate-400 bg-slate-200 align-middle"
            />
          );
        }
        if (part.length > 2 && part.startsWith('*') && part.endsWith('*')) {
          return <strong key={i}>{part.slice(1, -1)}</strong>;
        }
        return <Fragment key={i}>{part}</Fragment>;
      })}
    </>
  );
}
