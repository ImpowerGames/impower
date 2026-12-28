# `@impower/eslint-plugin-sparkdown-grammar`

ESLint rules that enforce sparkdown-grammar YAML conventions over the
grammar's sources: the topic files in `definitions/yaml/grammar/`, and
`definitions/yaml/sparkdown.language-grammar.yaml` and
`definitions/yaml/sparkdown-luau.language-grammar.yaml` for the topics that
have not moved there. The rules surface
mistakes _while authors are writing the grammar_, instead of at
build time (or worse, at runtime in the editor).

Each rule encodes a convention from
[`packages/sparkdown/docs/compiler/GRAMMAR.md`](../sparkdown/docs/compiler/GRAMMAR.md).
The rule's message includes the section reference so it doubles as a
pointer back to the rationale.

## Rules

| Rule                             | Level            | Encodes                                                                                                                                                                                                                                                                                                                                  |
| -------------------------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tag-name-symmetry`              | error, baselined | §8. A rule with `tag:` must also have `name:`, and a rule with `name:` must also have `tag:`.                                                                                                                                                                                                                                            |
| `parse-tag-valid`                | error            | §8. `tag:` values must parse and reference real `@lezer/highlight` tags.                                                                                                                                                                                                                                                                 |
| `no-raw-whitespace-class`        | error            | §12. `\s` outside character classes crosses newlines — use `{{WS}}` (or the right WS variable).                                                                                                                                                                                                                                          |
| `no-handwritten-alternation`     | warn             | §7.1. Inline `(?:a\|b\|c)` keyword alternations should live in `variables:` as a list.                                                                                                                                                                                                                                                   |
| `capturing-var-naming`           | error            | §7.4. Variables whose resolved values (after `{{NAME}}` substitution) have capture groups must be named `_NAME_`, and only those.                                                                                                                                                                                                        |
| `no-zero-width-in-patterns`      | error            | §12. A rule that can match zero characters must not be included in a `patterns:` list, directly or through a `Switch` rule.                                                                                                                                                                                                              |
| `no-newline-in-lookaround`       | error            | §11.5. In a rule's `match`/`begin`/`end`, with its `{{NAME}}` references expanded, no lookaround may read past its line's break, which VS Code's and the web editor's line-at-a-time tokenizers never show it: `\s` in a lookaround, a line break (`\n`, `\r`, `{{NL}}`, `[\r\n]`) in a lookbehind, or a line break (those, or a class holding `\s`) in a lookahead with more pattern after it or repeated (`(?=\n{2})`). A line break that ends its lookahead once (`(?=$\|{{NL}})`) passes. |
| `no-line-crossing-class`         | error            | §11.5. In a rule's `match`/`begin`/`end`, with its `{{NAME}}` references expanded, a negated character class that matches `\n` (`[^()]`, `[^"]`) may not be repeated, sit in a repeated group or have more pattern after it, since the pattern would then read the lines below its own: add `\r\n` to the class. A class inside a lookbehind, or one that can only match the line's own break, passes. No variable is exempt: since I-1283 neither engine lets a pattern read past its line. |
| `lookaround-needs-rival-comment` | error, baselined | §10, §10.2. Every `(?!…)`, `(?<=…)` and `(?<!…)`, and every `(?=…)` that is not a line-end or `{{BEAT}}` bail-out (positive lookaheads in `end:` are exempt), in a rule's `match`/`begin`/`end` or a variable (array entries included), needs a `# lookaround:` comment directly above its rule or variable that names an existing rival rule or variable. |
| `no-unreferenced-rule`           | error, baselined | §7. Every repository rule must be reachable from the top-level `patterns:` through `include`s. A rule TypeScript reads by name is exempt with a `# referenced-from: <file>` comment above it.                                                                                                                                         |
| `no-unreferenced-variable`       | error, baselined | §7. Every variable must be expanded by some `{{NAME}}` in a rule's `match`/`begin`/`end` or in another variable (a mention in `comment:` or other metadata does not count). A variable TypeScript reads from `GRAMMAR_DEFINITION.variables` is exempt with a `# referenced-from: <file>` comment above it.                                                                                                                                                 |
| `no-repeated-fragment`           | error, baselined | §7. A `(?:…)` group longer than 12 characters written verbatim more than once (in two patterns, or twice in one) should be a variable (the message names the variable when one already holds it).                                                                                                                                                                 |
| `name-long-pattern-parts`        | error, baselined | §7.2. A pattern with more than two `(?:…)` groups, or a lookaround nested inside another, should name its parts as variables.                                                                                                                                                                                                           |
| `scoped-end-has-bailout`         | error, baselined | §3.1, §18. A `begin`/`end` rule's `end:`, with its variables substituted, must be able to match without its closer: at a line end or the next unindented line (§11.1's indentation-block end) whatever the line holds, or at the start of every beat line the grammar's `BEAT` recognises (witness lines are generated per beat keyword with several indentations and payloads, and `BEAT` picks the ones that are beats). The rule runs the whole pattern against those probe lines, so `[)]$`, `(scene)` and `(?=\b{{BEAT}})` (which misses indented beats) fail while `$\|([)])` and `(?={{BEAT}}\|[a-z]+)` pass. A pattern JavaScript cannot compile, or a `BEAT` that recognises none of the witness lines, falls back to looking for a `$` or `{{BEAT}}` outside negative lookarounds.                                                                                                                                                            |
| `luau-unread-token`              | error            | §3.2, §17.2. A pure-Luau body or bracket tiles with `LuauUnreadToken`. A `Luau` rule whose `end:` consumes a closer (`end`, `until`, `)`, `]`, `}`, `>>`, a type's `>`) and no ordinary token, or that holds `#LuauBlockBody`, ends its `patterns:` with `#LuauUnreadToken`; a rule whose `end:` consumes nothing, or that has `applyEndPatternLast`, includes it neither directly nor through a `Switch` rule. The rule's `EXEMPT` list names the closer-bounded rules that are not pure Luau (story-scope rules, struct and interface blocks, Sparkdown's interpolations, a regex's character class) with the reason. |
| `luau-foreign-closer`            | error            | §3.2, §17.2. A closer-bounded `Luau` rule (as `luau-unread-token` finds them) ends, with nothing in its `_end`, before a closer it did not open, written at once or after whitespace: `end` and `until` for every such rule, and `)`, `]` and `}` for a bracket (an `end:` that consumes a bracket closer, a type's `>` or `>>`), so the rule that owns the closer reads it and the converter reports Luau's error for what is missing. A block is not checked at a bracket closer, which Luau's block parser does not stop at. Exempt: the rules `luau-unread-token` exempts, the outermost bodies of Luau code (a function's, a method's, a define's, a type function's and a sparkle handler's), which take only their own closer, and `applyEndPatternLast` rules. |
| `prefix-matches-file`            | error            | §1.4. A rule whose name starts with `Luau`, and a variable whose name starts with `LUAU_` once a leading underscore is set aside, lives in the Luau source; every other rule and variable lives in the story source. |
| `topic-file-builds`              | error            | §1.4. A topic file holds nothing the build refuses. The finding is the build's own message. Until it is fixed, the rules that read what the build writes report nothing. |

The root `eslint.config.js` enables every rule at the level shown, which
is also the plugin's `recommended` configuration.

### Topic files

A topic file is written in the short format (GRAMMAR.md §1.4). The rules
read each of its rules as the build does: a `{{#Rule}}` stands for that
rule's own pattern, a list for its alternatives, and `stopBefore` for the
part of the end that takes nothing. So a rule that names `end:` above
covers `stopBefore` too, and names in a `patterns:` list count as includes.
They read a set under `variants:` the same way: the patterns written in it,
and each copy's patterns that differ from its original's.

- `no-handwritten-alternation` reports any `|` between alternatives, which a
  topic file writes as a list, and a list of three or more alternatives that
  are all words, which it writes as `words:`. A list that is right as it is,
  since its words may follow a number directly, carries an
  `# eslint-disable-next-line` comment.
- `capturing-var-naming` and `prefix-matches-file` do not apply: a variable
  there never captures, and a topic holds its story and its Luau rules together.
- No topic file has a baseline. Every finding in one is an error.

### Writing a `# lookaround:` comment

Put it in the comment block directly above the rule's or set's key, the variable's
key, an inline rule's `- ` line or the pattern's own key; a blank line
ends the block. Name the rival rule (or variable) the lookaround steps
aside for and say why §10.1's structural fixes do not work. A comment
above a rule's key covers every lookaround in it, inline rules included;
when an inline rule or pattern carries a `# lookaround:` comment of its
own, that one is checked instead. For example, with
made-up rule names:

```yaml
# lookaround: steps aside for FunctionCall, which every Switch includes
# after this rule; including FunctionCall first would let it claim `f (`.
Variable:
  match: (?!{{FUNCTION_CALL_START}}){{IDENTIFIER}}
```

The rule checks only that the comment exists and names a rule or
variable other than its own; whether the reason holds is the reviewer's
call.

## Baseline

The rules marked _baselined_ were added after the grammar already broke
them. `baseline.json` records, per rule, how many findings each _owner_
(a repository rule `repository.Name` with every inline rule inside it, a
variable `variables.NAME`, or the top-level `patterns`) had when the
rule was added. The recommended configuration passes each rule its
section: an owner at or under its count reports nothing, and an owner
over it reports every one of its findings as an error, since the rule
cannot tell which one is new. So a new rule, variable or lookaround
fails CI, while the existing debt does not.

To list the baselined findings as warnings, override a rule with an
empty baseline (zero errors, one warning per existing finding):

```
npx eslint --rule '{"sparkdown-grammar/lookaround-needs-rival-comment": ["warn", {"baseline": {}}]}' definitions/yaml/sparkdown.language-grammar.yaml
```

To print every baselined rule's counts, with the owners whose findings
rose or fell, or to rewrite the file after fixing findings:

```
node packages/eslint-plugin-sparkdown-grammar/src/baseline-cli.ts
node packages/eslint-plugin-sparkdown-grammar/src/baseline-cli.ts --write
```

Lower the baseline in the change that fixes findings. A count that falls
is not an error, so concurrent fixes do not collide, but until the file
is lowered the debt could come back unnoticed. Raise it only for debt a
reviewer has accepted. The `no-unreferenced-*` entries name the same
rules and variables as the known-exception lists in
`packages/sparkdown/test/compiler/grammarReachability.test.ts`, and
`no-unreferenced-rule.test.ts` fails when the two disagree.

## Setup

The repo wires this plugin up automatically via the root
`eslint.config.js`. Install the recommended VS Code extension
(`dbaeumer.vscode-eslint`) and the rules show as squiggles in the
YAML files. The configuration names the sources in the plugin's
`sparkdown-grammar` settings (`story`, `luau` and the folder `topics`), so a
rule linting one file reads the others as well: an include, a `{{VAR}}`
reference or a repeated fragment across files counts, and each file reports
only its own rules and variables. A file outside those settings is linted
alone.

To run from the command line:

```
npx eslint --max-warnings 0 definitions/yaml/sparkdown.language-grammar.yaml definitions/yaml/sparkdown-luau.language-grammar.yaml definitions/yaml/grammar/*.yaml
```

The typecheck workflow (`.github/workflows/typecheck.yml`) runs that
command on every pull request that changes `definitions/yaml/**`, so a
warning fails CI as an error does. The same job runs the rule tests,
`node --test packages/eslint-plugin-sparkdown-grammar/test/rules/*.test.ts`.

## Implementation notes

- The plugin is loaded by ESLint with Node's native type stripping
  (Node 22+ `--experimental-strip-types`, on-by-default in Node 23).
  No build step.
- YAML is parsed via `yaml-eslint-parser` (provided by
  `eslint-plugin-yml`). The shared `utils/yaml-ast.ts` describes just
  the AST shape the rules depend on so we don't pull in private
  internals.
- Rule logic is conservative: false negatives are preferred over
  false positives. Anything flagged is meant to be a real concern, not
  a style nit.
