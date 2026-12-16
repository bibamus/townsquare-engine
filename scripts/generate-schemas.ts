// Regenerates config/schemas/role-library.schema.json from the Zod schema in @townsquare/shared.
import { writeFileSync } from 'node:fs';
import { roleLibraryJsonSchema } from '@townsquare/shared';

const target = new URL('../config/schemas/role-library.schema.json', import.meta.url);
writeFileSync(target, `${JSON.stringify(roleLibraryJsonSchema(), null, 2)}\n`);
console.log(`Wrote ${target.pathname}`);
