# Generated files — edit the YAML source, never the JSON (silent-revert footgun)

These JSON files are **build artifacts**, generated from YAML sources at the
repo root. Editing them directly _works_ — tests pass, the change ships — and
then the next `definitions` build silently regenerates them and your change
vanishes:

| Generated (do NOT edit)                                             | Source of truth                                          |
| ------------------------------------------------------------------- | -------------------------------------------------------- |
| `packages/sparkdown/language/sparkdown.language-grammar.json`       | the files of `definitions/yaml/grammar/`                |
| `packages/sparkdown/language/sparkdown-luau.language-grammar.json`  | `definitions/yaml/grammar/sparkdown.yaml`                |
| `packages/sparkdown/language/sparkdown.language-config.json`        | `definitions/yaml/sparkdown.language-config.yaml` and `definitions/yaml/sparkdown.language-config-variables.yaml` |
| `packages/sparkdown/language/sparkdown-luau.language-config.json`   | `definitions/yaml/sparkdown-luau.language-config.yaml` and `definitions/yaml/sparkdown.language-config-variables.yaml` |
| `packages/sparkdown/language/sparkdown.language-snippets.json`      | `definitions/yaml/sparkdown.language-snippets.yaml`      |
| `packages/sparkdown/language/sparkdown-luau.language-snippets.json` | `definitions/yaml/sparkdown-luau.language-snippets.yaml` |
| `vscode-sparkdown/language/sparkdown.language-grammar.json`         | the files of `definitions/yaml/grammar/`                |
| `vscode-sparkdown/language/sparkdown-luau.language-grammar.json`    | `definitions/yaml/grammar/sparkdown.yaml`                |
| `vscode-sparkdown/language/sparkdown.language-config.json`          | `definitions/yaml/sparkdown.language-config.yaml` and `definitions/yaml/sparkdown.language-config-variables.yaml` |
| `vscode-sparkdown/language/sparkdown-luau.language-config.json`     | `definitions/yaml/sparkdown-luau.language-config.yaml` and `definitions/yaml/sparkdown.language-config-variables.yaml` |
| `vscode-sparkdown/language/sparkdown.language-snippets.json`        | `definitions/yaml/sparkdown.language-snippets.yaml`      |
| `vscode-sparkdown/language/sparkdown-luau.language-snippets.json`   | `definitions/yaml/sparkdown-luau.language-snippets.yaml` |
| `packages/sparkdown/language/sparkdown.stdlib.json`                 | `definitions/yaml/sparkdown.stdlib.yaml`                 |
| `vscode-sparkdown/language/sparkdown.stdlib.json`                   | `definitions/yaml/sparkdown.stdlib.yaml`                 |

(Each YAML source propagates to both `packages/sparkdown/language/` and
`vscode-sparkdown/language/`.)

`sparkdown.stdlib.yaml` declares the standard library: each function's name, argument count (`variadic` for a variable count, with `minArgs`), purity mark, deprecation message, `validatesArgs` mark and `params`, the type Luau names when each required argument is missing (`any` for an argument Luau reports without naming the function or a type), plus the constant names, the table method names and the ink aliases. The compiler reads these through `packages/sparkdown/src/program/stdlib/StdLibSignatures.ts`. `packages/sparkdown/src/ts-vm/StdLib.ts` holds only the function implementations and `packages/sparkdown/src/program/stdlib/stdLibConstants.ts` the constant values, and `test/runtime/StdLibDefinition.test.ts` fails when a function, constant or method is on one side only. Adding a function means adding its YAML entry, regenerating, and adding its implementation to `STDLIB_IMPLEMENTATIONS`.

The build turns the files of `definitions/yaml/grammar/`, one per topic, into
the one `sparkdown.language-grammar.json`. Read GRAMMAR.md §1.4
(`packages/sparkdown/docs/compiler/GRAMMAR.md`) before editing one or adding a
rule. `sparkdown.yaml` there holds the top-level keys and the root `patterns:`.
Rules and variables share one namespace across all the files, and a name
defined twice fails the build.
`sparkdown-luau.language-grammar.json` is the `.sdm` file grammar, written
from the `luauFile:` key of `sparkdown.yaml`; it holds no rules of its own.

The sources are easy to miss: they live under `definitions/yaml/` at the repo
root, NOT under `packages/`, and a grep for a rule's expanded regex won't find
them — the YAML uses `{{VARIABLE}}` templating (e.g. `{{WS}}` expands to
`(?:[^\S\n\r])`; the `variables:` blocks of the grammar YAML files define
them). Rule NAMES do match, so grep for the rule name instead.

A rule that has only a `tag` and a `name` gives a scope to text that another
rule's pattern spells out, and the build writes it with `match: .+`. Both
engines read a rule without a pattern as matching nothing, so a grammar handed
to the tree or to vscode-textmate without going through the build must spell
out the match itself.

A set under `variants:` makes copies of rules (GRAMMAR.md §9.3). Edit the
original or the set, never a generated copy.

To change a grammar/config/snippets rule:

```sh
# 1. edit the rule in definitions/yaml/<file>.yaml or definitions/yaml/grammar/<topic>.yaml
# 2. regenerate BOTH output locations (from the repo root):
cd definitions && npx tsx src/language.ts ../packages/sparkdown/language ../vscode-sparkdown/language
# (equivalent to `npm run language` from inside definitions/)
```

Passing only one output path regenerates only that location and leaves the
other stale — `definitions/package.json`'s `language`/`build` scripts always
pass both paths, so prefer `npm run language` over typing the paths by hand.

Commit the YAML **and** the regenerated JSON together. If your JSON diff
contains a change with no matching YAML diff, the change is doomed.
