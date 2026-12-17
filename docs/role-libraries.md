# Scripts and role libraries

Townsquare Engine reads scripts in the **botc.app / Script Tool JSON format** and never
hard-codes characters. Everything the app knows about a character comes from:

1. the script itself (homebrew characters with a full definition), or
2. a **role library** – a JSON file that maps character IDs to their definitions.

## Scripts

A script is a JSON array. Each item is one of:

- `{"id": "_meta", "name": "…", "author": "…", "bootlegger": […], "firstNight": […], "otherNight": […]}`
- a character ID string, e.g. `"lanternbearer"`
- a full character object (`id`, `name`, `team`, `ability`, …) – used for homebrew characters
- a partial character object, e.g. `{"id": "lanternbearer", "ability": "…"}` – overrides
  fields of the library definition
- the deprecated `{"id": "…"}` form

IDs are normalised (lower case, everything except `a-z0-9` removed) and the legacy team spelling
`traveler` is accepted. Unknown IDs do not fail the import: they become **placeholders**
(listed with a warning, never put in the bag) until a library defines them.

`_meta.firstNight` / `_meta.otherNight` override the night order. Otherwise the numeric
`firstNight` / `otherNight` values of the characters and of the library's
`nightOrderSpecials` (e.g. dusk, minion info, demon info, dawn) are used.

### Export

The storyteller can export the loaded script:

- **Export script** reproduces the original items (IDs normalised).
- **Export with full definitions** writes every character with its full definition, so the
  file works without the role library (e.g. in other tools).

Scripts are loaded from URLs **in the browser**, so the remote host must allow CORS.

## Role libraries

A role library is either a plain array of character objects (for example an exported
homebrew script) or an object:

```json
{
  "$schema": "../schemas/role-library.schema.json",
  "id": "my-library",
  "name": "My library",
  "version": "1.0.0",
  "priority": 0,
  "imageBaseUrl": "https://example.com/icons/",
  "roles": [
    {
      "id": "lanternbearer",
      "name": "Lanternbearer",
      "team": "townsfolk",
      "ability": "…",
      "image": "lanternbearer.png",
      "firstNight": 30,
      "firstNightReminder": "…",
      "reminders": ["…"],
      "special": [{ "type": "selection", "name": "bag-disabled" }]
    }
  ],
  "editions": [{ "id": "my-edition", "name": "My edition", "roles": ["lanternbearer"] }],
  "nightOrderSpecials": [{ "id": "dusk", "name": "Dusk", "firstNight": 1, "otherNight": 1 }],
  "jinxes": [{ "a": "lanternbearer", "b": "nightmaw", "reason": "…" }],
  "aliases": { "lantern_bearer": "lanternbearer" }
}
```

Character fields are the same as in the official script format; unknown extra fields are
kept. The JSON schema is in [`config/schemas/role-library.schema.json`](../config/schemas/role-library.schema.json).
Validate files with `pnpm roles:validate path/to/file-or-dir`.

Supported `special` selections for setup:

| `name`           | Effect                                                         |
| ---------------- | -------------------------------------------------------------- |
| `bag-disabled`   | Never drawn for a random bag                                   |
| `bag-duplicate`  | May be drawn more than once                                    |
| `good-duplicate` | While in play, any good character may be drawn more than once  |
| `evil-duplicate` | While in play, any evil character may be drawn more than once  |

Setup-modifying characters (`"setup": true`) are not applied automatically: the storyteller
adjusts the assignments and gets a warning that the distribution differs from the setup table.

### Sources and precedence

| Source           | Configured by                                     | Rank    |
| ---------------- | ------------------------------------------------- | ------- |
| Room library     | Storyteller upload in the script dialog (per room)| highest |
| Operator library | `ROLE_LIBRARY_DIR` (`*.json`), `ROLE_LIBRARY_URLS` |         |
| Demo library     | Bundled `config/roles/*.json`                     | lowest  |

Within the same rank, a higher `priority` wins, then the later-loaded file. Definitions
with the same ID are merged field by field, so a library may override just the `ability`
or `image` of a character defined elsewhere. Inline script definitions override all
libraries.

Invalid operator libraries are skipped with a warning in the server log. Set
`ROLE_LIBRARY_WATCH=true` to reload `ROLE_LIBRARY_DIR` on changes. The merged catalog is
available at `GET /api/roles`.

### Docker

`docker compose` mounts `./data/roles` at `/data/roles` (read-only) and sets
`ROLE_LIBRARY_DIR=/data/roles`. Drop your library files there and restart the container.

### Providing official character data

Townsquare Engine does not ship, download or reproduce any official character texts or
icons; the repository only contains the original demo library. To use scripts that reference
official characters by ID, the operator supplies the definitions, for example:

- a role library you are allowed to use (in the format above), placed in `./data/roles/` or
  referenced via `ROLE_LIBRARY_URLS`;
- scripts with full character definitions (e.g. exported "with full definitions" from a tool
  you have the data in), which need no library at all;
- a per-room library uploaded by the storyteller in the script dialog.

Without such data, unknown IDs stay placeholders and can't be put in the bag. Make sure you
have the rights to the texts and images you host.

## Setup table

`config/rules/setup-table.json` defines the townsfolk/outsider/minion/demon counts per
player count (5–15). Additional seats beyond 15 are meant for travellers, which are never
part of the bag.
