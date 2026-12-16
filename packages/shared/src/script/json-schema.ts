import { z } from 'zod';
import { roleLibraryInputSchema } from './schema.js';

/** JSON Schema for role library files, generated from the Zod schema (editor support). */
export function roleLibraryJsonSchema(): Record<string, unknown> {
  const schema = z.toJSONSchema(roleLibraryInputSchema, {
    target: 'draft-2020-12',
    io: 'input',
  });
  return {
    ...schema,
    title: 'Townsquare Engine role library',
    description:
      'A role library: either an object with metadata, roles, editions, night order specials, jinxes and aliases, or a plain array of characters in the botc.app script character format.',
  };
}
