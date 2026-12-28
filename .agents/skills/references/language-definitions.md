# Generated files — edit the YAML source, never the JSON (silent-revert footgun)

These JSON files are **build artifacts**, generated from YAML sources at the
repo root. Editing them directly _works_ — tests pass, the change ships — and
then the next `definitions` build silently regenerates them and your change
vanishes:

| Generated (do NOT edit)                                             | Source of truth                                          |
| ------------------------------------------------------------------- | -------------------------------------------------------- |
| `packages/sparkdown/language/sparkdown.language-grammar.json`       | the files of `definitions/yaml/grammar/`, `definitions/yaml/sparkdown.language-grammar.yaml` and `definitions/yaml/sparkdown-luau.language-grammar.yaml` |
| `packages/sparkdown/language/sparkdown-luau.language-grammar.json`  | `definitions/yaml/sparkdown.language-grammar.yaml`       |
| `packages/sparkdown/language/sparkdown.language-config.json`        | `definitions/yaml/sparkdown.language-config.yaml` and `definitions/yaml/sparkdown.language-config-variables.yaml` |
| `packages/sparkdown/language/sparkdown-luau.language-config.json`   | `definitions/yaml/sparkdown-luau.language-config.yaml` and `definitions/yaml/sparkdown.language-config-variables.yaml` |
| `packages/sparkdown/language/sparkdown.language-snippets.json`      | `definitions/yaml/sparkdown.language-snippets.yaml`      |
| `packages/sparkdown/language/sparkdown-luau.language-snippets.json` | `definitions/yaml/sparkdown-luau.language-snippets.yaml` |
| `vscode-sparkdown/language/sparkdown.language-grammar.json`         | the files of `definitions/yaml/grammar/`, `definitions/yaml/sparkdown.language-grammar.yaml` and `definitions/yaml/sparkdown-luau.language-grammar.yaml` |
| `vscode-sparkdown/language/sparkdown-luau.language-grammar.json`    | `definitions/yaml/sparkdown.language-grammar.yaml`       |
| `vscode-sparkdown/language/sparkdown.language-config.json`          | `definitions/yaml/sparkdown.language-config.yaml` and `definitions/yaml/sparkdown.language-config-variables.yaml` |
| `vscode-sparkdown/language/sparkdown-luau.language-config.json`     | `definitions/yaml/sparkdown-luau.language-config.yaml` and `definitions/yaml/sparkdown.language-config-variables.yaml` |
| `vscode-sparkdown/language/sparkdown.language-snippets.json`        | `definitions/yaml/sparkdown.language-snippets.yaml`      |
| `vscode-sparkdown/language/sparkdown-luau.language-snippets.json`   | `definitions/yaml/sparkdown-luau.language-snippets.yaml` |
| `packages/sparkdown/language/sparkdown.stdlib.json`                 | `definitions/yaml/sparkdown.stdlib.yaml`                 |
| `vscode-sparkdown/language/sparkdown.stdlib.json`                   | `definitions/yaml/sparkdown.stdlib.yaml`                 |

(Each YAML source propagates to both `packages/sparkdown/language/` and
`vscode-sparkdown/language/`.)

`sparkdown.stdlib.yaml` declares the standard library: each function's name, argument count (`variadic` for a variable count, with `minArgs`), purity mark, deprecation message, `validatesArgs` mark and `params`, the type Luau names when each required argument is missing (`any` for an argument Luau reports without naming the function or a type), plus the constant names, the table method names and the ink aliases. The compiler reads these through `packages/sparkdown/src/program/stdlib/StdLibSignatures.ts`. `packages/sparkdown/src/ts-vm/StdLib.ts` holds only the function implementations and `packages/sparkdown/src/program/stdlib/stdLibConstants.ts` the constant values, and `test/runtime/StdLibDefinition.test.ts` fails when a function, constant or method is on one side only. Adding a function means adding its YAML entry, regenerating, and adding its implementation to `STDLIB_IMPLEMENTATIONS`.

The build merges the grammar's sources into the one
`sparkdown.language-grammar.json`. The files of `definitions/yaml/grammar/`,
one per topic, are written in a short format; read GRAMMAR.md §1.4
(`packages/sparkdown/docs/compiler/GRAMMAR.md`) before editing one or adding a
rule. The topics that have not moved there are in two older files, in the
format §1.4 describes last: every `Luau*` rule and every `LUAU_*` (or
`_LUAU_*`) variable of those topics lives in
`sparkdown-luau.language-grammar.yaml`, and every other rule and variable, the
top-level keys and the root `patterns:` live in
`sparkdown.language-grammar.yaml`. Rules and variables share one namespace
across all the files, a name defined twice fails the build, and in the two older
files the grammar lint fails a name whose prefix and file disagree.
`sparkdown-luau.language-grammar.json` is the `.luau` file grammar, written
from the story file's `luauFile:` key; it holds no rules of its own.

The sources are easy to miss: they live under `definitions/yaml/` at the repo
root, NOT under `packages/`, and a grep for a rule's expanded regex won't find
them — the YAML uses `{{VARIABLE}}` templating (e.g. `{{WS}}` expands to
`(?:[^\S\n\r])`; the `variables:` blocks of the grammar YAML files define
them). Rule NAMES do match, so grep for the rule name instead.

A repository rule, or a rule in a `patterns` list, that has a `name`, `tag` or
`captures` but no `match`, `begin`, `include` or `patterns` is a shorthand of
the generator, which writes it out with `match: "(.+)"` (`applyDefaultMatch` in
`definitions/src/language.ts`). An entry under `captures` is not a rule and is
left as it is.
Both engines read an unexpanded rule like that as matching nothing, so a grammar
handed to the tree or to vscode-textmate without going through the generator
must spell out the match itself.

In the two older files, a repository rule that holds `variantOf` and `replace` is a variant: the generator writes it out as a copy of the rule `variantOf` names, with every `include` of a `replace` key naming its value instead, any other key it gives replacing the original's, and `node` set to the original's name, so the tree parser builds the original's nodes for it (`expandGrammarVariants` in `definitions/src/grammarVariants.ts`; GRAMMAR.md §9.3). Edit the original, never the generated copy.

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
