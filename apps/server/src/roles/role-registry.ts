import { readFileSync, readdirSync, watch, type FSWatcher } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import {
  RoleCatalog,
  parseRoleLibrary,
  setupTableSchema,
  formatIssues,
  type LibraryInfo,
  type LibraryLayer,
  type LibraryTier,
  type SetupTable,
} from '@townsquare/shared';

export const MAX_LIBRARY_BYTES = 5 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 10_000;

export interface RegistryLogger {
  info(msg: string): void;
  warn(msg: string): void;
}

export interface RoleRegistryOptions {
  /** Directory with bundled libraries (`<configDir>/roles`). */
  configDir: string;
  roleLibraryDir?: string;
  roleLibraryUrls?: string[];
  log?: RegistryLogger;
  fetch?: typeof fetch;
}

interface LoadedLibrary {
  layer: LibraryLayer;
  info: LibraryInfo;
}

function jsonFiles(dir: string): string[] {
  return readdirSync(dir)
    .filter((f) => extname(f).toLowerCase() === '.json')
    .sort()
    .map((f) => join(dir, f));
}

/**
 * Loads role libraries from the bundled config dir, the operator dir and URLs, and exposes
 * the merged {@link RoleCatalog}. Invalid operator libraries are skipped with a warning;
 * an invalid bundled library is a startup error.
 */
export class RoleRegistry {
  private loaded: LoadedLibrary[] = [];
  private merged = new RoleCatalog([]);
  private watcher: FSWatcher | undefined;

  private constructor(private readonly options: RoleRegistryOptions) {}

  static async create(options: RoleRegistryOptions): Promise<RoleRegistry> {
    const registry = new RoleRegistry(options);
    await registry.reload();
    return registry;
  }

  get catalog(): RoleCatalog {
    return this.merged;
  }

  get libraries(): LibraryInfo[] {
    return this.loaded.map((l) => l.info);
  }

  async reload(): Promise<void> {
    const { configDir, roleLibraryDir, roleLibraryUrls = [], log } = this.options;
    const loaded: LoadedLibrary[] = [];

    for (const file of jsonFiles(join(configDir, 'roles'))) {
      const result = this.parse(readFileSync(file, 'utf8'), file, 'demo');
      if ('error' in result) throw new Error(`Invalid bundled role library: ${result.error}`);
      loaded.push(result);
    }

    if (roleLibraryDir) {
      let files: string[] = [];
      try {
        files = jsonFiles(roleLibraryDir);
      } catch (err) {
        log?.warn(`Cannot read ROLE_LIBRARY_DIR ${roleLibraryDir}: ${(err as Error).message}`);
      }
      for (const file of files) {
        const text = await readFile(file, 'utf8');
        this.collect(loaded, this.parse(text, file, 'operator-library'));
      }
    }

    for (const url of roleLibraryUrls) {
      try {
        this.collect(loaded, this.parse(await this.download(url), url, 'operator-library'));
      } catch (err) {
        log?.warn(`Cannot load role library ${url}: ${(err as Error).message}`);
      }
    }

    this.loaded = loaded;
    this.merged = new RoleCatalog(loaded.map((l) => l.layer));
    log?.info(
      `Loaded ${loaded.length} role libraries with ${this.merged.roles().length} characters`,
    );
  }

  /** Reloads the operator directory on changes (debounced). Returns a stop function. */
  watch(): () => void {
    const dir = this.options.roleLibraryDir;
    if (!dir || this.watcher) return () => this.stopWatching();
    let timer: NodeJS.Timeout | undefined;
    try {
      this.watcher = watch(dir, () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          this.reload().catch((err: Error) =>
            this.options.log?.warn(`Role library reload failed: ${err.message}`),
          );
        }, 300);
      });
    } catch (err) {
      this.options.log?.warn(`Cannot watch ${dir}: ${(err as Error).message}`);
    }
    return () => {
      clearTimeout(timer);
      this.stopWatching();
    };
  }

  private stopWatching(): void {
    this.watcher?.close();
    this.watcher = undefined;
  }

  private collect(loaded: LoadedLibrary[], result: LoadedLibrary | { error: string }): void {
    if ('error' in result) {
      this.options.log?.warn(`Skipped role library: ${result.error}`);
      return;
    }
    if (loaded.some((l) => l.info.id === result.info.id && l.info.source === result.info.source)) {
      this.options.log?.warn(
        `Role library id "${result.info.id}" from ${result.info.origin} is used more than once`,
      );
    }
    loaded.push(result);
  }

  private parse(
    text: string,
    origin: string,
    tier: LibraryTier,
  ): LoadedLibrary | { error: string } {
    const name = /^https?:/i.test(origin) ? origin : basename(origin);
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch (err) {
      return { error: `${name}: invalid JSON (${(err as Error).message})` };
    }
    const fallbackId = basename(origin.split('?')[0] ?? origin, '.json') || 'library';
    const result = parseRoleLibrary(json, { id: fallbackId });
    if (!result.ok) return { error: `${name}: ${result.errors.slice(0, 5).join('; ')}` };
    for (const warning of result.warnings) this.options.log?.warn(`${name}: ${warning}`);
    const library = result.value;
    return {
      layer: { tier, library },
      info: {
        id: library.id,
        name: library.name,
        version: library.version,
        source: tier,
        origin: name,
        roleCount: library.roles.length,
        warnings: result.warnings,
      },
    };
  }

  private async download(url: string): Promise<string> {
    const fetchImpl = this.options.fetch ?? fetch;
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    if (text.length > MAX_LIBRARY_BYTES) throw new Error('file is too large');
    return text;
  }
}

export function loadSetupTable(configDir: string): SetupTable {
  const file = join(configDir, 'rules', 'setup-table.json');
  const parsed = setupTableSchema.safeParse(JSON.parse(readFileSync(file, 'utf8')));
  if (!parsed.success) {
    throw new Error(`Invalid ${file}: ${formatIssues(parsed.error.issues).join('; ')}`);
  }
  return parsed.data;
}
