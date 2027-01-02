# Sparkdown Grammar Guide

This guide is for anyone adding, modifying, or debugging a rule in the grammar's source, the YAML files in `definitions/yaml/grammar/` (§1.4) — the files that tell sparkdown's parser how to turn `.sd` source into a syntax tree. It assumes no prior experience with TextMate grammars, Lezer, or this codebase's pipeline.

> **Companion docs:** [`LOWERING.md`](./LOWERING.md) covers the next stage (tree → ParsedObject). [`RUNTIME.md`](../runtime/RUNTIME.md) covers the binary-program interpreter.

## How to read this guide

The guide is built for two passes:

- **First pass — orientation.** Read Parts I–III in order (about 20 min). You'll come away knowing what the grammar is, what the YAML files look like, what the three rule shapes are, and the principle that ties everything together.
- **Second pass — playbook.** When you actually have a change to make, the rest of the guide is reference material organized by what you're trying to do. The "adding a new feature" checklist (§14) is the natural starting point for any new construct.

The grammar is the **first** stage of sparkdown's pipeline. Everything downstream — the lowerer, the runtime, syntax highlighting, the formatter — consumes the tree this grammar produces. Get the grammar right and the rest of the pipeline is mostly mechanical translation. Get it wrong and you fight downstream code forever. That's why the first-pass orientation is worth doing properly.

---

# Part I — Orientation

## 1. The grammar at a glance

### 1.1 What's a TextMate grammar?

A **TextMate grammar** is a set of regex-based rules for slicing source code into named tokens. The format was invented for syntax highlighting in macOS's TextMate editor and is now the standard format VS Code, Sublime Text, GitHub, and most modern code editors use to colorize code.

Conceptually a grammar is just three things:

- **Patterns** — regular expressions that match pieces of the source.
- **Names** — labels attached to each match (`keyword.control.if`, `string.quoted`, etc.) that themes turn into colors.
- **Nesting** — rules can contain other rules, producing a tree of tokens rather than a flat list.

That's the whole conceptual model. No backtracking semantics to learn, no separate AST grammar to design. Just "regexes with names and nesting."

### 1.2 The sparkdown pipeline

Here's what happens to `.sd` source between the keystroke and the running game. Each arrow is a different stage with its own document; this guide covers stage 1.

```
.sd source
    │  (TextMate grammar — definitions/yaml/grammar/, §1.4)
    ▼
Syntax tree (Lezer-shaped)              ← what printTree shows
    │  (lowerers — src/compiler/lower/, see LOWERING.md)
    ▼
inkjs ParsedHierarchy
    │  (EmitProgram methods + program/BinaryProgramWriter.ts)
    ▼
Binary program (ProgramRoot with typed-array chunks)
    │  (ts-vm/ProgramStory.ts interpreter, see RUNTIME.md)
    ▼
Output stream + state
```

The grammar runs as an **incremental parser** (`@impower/textmate-grammar-tree`, a fork of cm-tarnation). When the user edits a line, the parser re-reads from just before the edit until its state matches the previous parse again, and keeps the rest of the existing tree. You usually don't have to think about incrementality; §16 covers the places where it leaks into design.

### 1.3 What this grammar drives

The same grammar file is consumed by five different systems. If the grammar names a piece of source, all five agree on what it is. If meaning lives somewhere else (say, in the lowerer), three of the five silently disagree.

| Consumer                                   | What it reads on each rule                                                                                                                                          |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **CodeMirror** syntax highlighting         | The `tag` property                                                                                                                                                  |
| **VS Code** syntax highlighting            | The `name` property                                                                                                                                                 |
| **Auto-formatter** (`FormattingAnnotator`) | Whitespace-class node names like `Whitespace`, `OptionalWhitespace`, `RequiredWhitespace`, `ExtraWhitespace`; position (line-start, line-end) for indent / trailing |
| **Auto-close brackets, smart indent**      | `brackets: true`, `openedBy` / `closedBy` properties                                                                                                                |
| **Lowerer** (compile pipeline)             | The tree shape — every meaningful construct gets its own named node                                                                                                 |

### 1.4 The grammar format, in short

The grammar is one YAML file per topic in `definitions/yaml/grammar/`: `selectors.yaml` holds the selectors, and so on. The build (`definitions/src/language.ts`) turns the files into one generated grammar, `sparkdown.language-grammar.json`. Each file has up to three sections, in this order:

| Section       | Holds                                 |
| ------------- | ------------------------------------- |
| `variables:`  | pieces of pattern, and lists of words |
| `repository:` | the rules                             |
| `variants:`   | copies of rules, with changes         |

A variable or rule that more than one file uses goes in `shared.yaml`. Any file may use a name from any other file. The build refuses a name that two files declare.

One file is no topic. `sparkdown.yaml` holds the grammar's top-level keys, such as `scopeName`, and the root `patterns:`, the rules a script's line can start on. A new top-level construct is added to that list. The file has none of the three sections.

#### A rule

```yaml
repository:
  Include:
    tag: meta
    name: meta.import.include.sd
    begin: ^{{#OptionalWhitespace}}{{#IncludeKeyword}}(?<#RequiredWhitespace>{{EOK}})
    patterns: [Annotation, IncludeContent]
    stopBefore: $

  IncludeKeyword:
    tag: controlKeyword
    name: keyword.control.definition.include.sd
    match: include
```

- `{{EOK}}` is a variable.
- `{{#IncludeKeyword}}` is a rule. Its own pattern is inserted here, and the rule reads the text it matched, so `include` gets its colour and its own node in the tree.
- `(?<#RequiredWhitespace>…)` is also read by a rule, but its pattern is written here instead of taken from the rule.

##### Inside a pattern

| Write                                 | Meaning                                                                           |
| ------------------------------------- | --------------------------------------------------------------------------------- |
| `{{NAME}}`                            | Insert a variable. It counts as one unit, so `{{WS}}*` repeats all of it.         |
| `{{#Rule}}`                           | Insert that rule's own pattern, and let the rule read the text.                   |
| `(?<#Rule>…)`                         | Let a rule read text whose pattern you write here.                                |
| `(?<#RuleA\|#RuleB>…)`                | The same, with the rules tried in order.                                          |
| `{{#Rule}}?`                          | A part that may be missing.                                                       |
| `(?<level#Rule>…)`, later `\k<level>` | Label a piece of text, then match the same text again.                            |
| `(…)`                                 | Group without capturing. The build writes it as `(?:…)`.                          |

The `#` is only for rule names inside a pattern. In a list of rules the names are bare. `$self` in such a list stands for the rules a script starts on.

A rule reads text that the pattern takes. A look-around and `stopBefore` take none, so no rule's name goes in them; write the text they look for with variables.

A rule that only gives a colour to text another rule's pattern spells out needs no `match`: `tag` and `name` are enough, as long as every use is `(?<#Rule>…)`.

##### Where a rule ends

```yaml
repository:
  LuauDoBlock:
    begin: '{{#OptionalWhitespace}}{{#LuauDoKeyword}}{{#OptionalWhitespace}}'
    patterns: [LuauBlockBody, LuauUnreadToken]
    end: '{{#OptionalWhitespace}}{{#LuauEndKeyword}}'
    stopBefore:
      - '{{BEAT}}'
      - '{{WS}}*{{LUAU_BRANCH_OR_UNTIL}}'
```

`end` is the rule's own closer. `stopBefore` lists the places where the rule gives up without one and leaves the text to the rules around it.

`end` and `stopBefore` are tried before the rules in `patterns`. A rule that has to read its contents first sets `applyEndPatternLast: true` (§9.2).

#### Variables and lists

```yaml
variables:
  EOL:
    - $
    - '{{WS}}*$'
    - '{{WS}}*{{TAG_START}}.*$'

  LUAU_FLOW_BLOCK_KEYWORDS:
    words: [do, if, for, while, repeat]

  IMAGE_CLAUSE_KEYWORDS:
    words: [over, after, with, using, wait, ease, morph, at]
```

- **Alternatives** are always a list with `-`, one per line. That goes for variables and for `match`, `begin`, `end` and `stopBefore`.
- **`words:`** is a list of whole words. The build adds the checks that keep `over` from matching inside `overlay`. It uses Luau's rules for names when the list's own name starts with `LUAU_`, and the story's rules otherwise. Inside a look-behind the build writes only the words, because VS Code's engine refuses those checks there, so the pattern around the list checks the words' edges.
- `patterns`, `of` and `words` are written with `[ ]`.

Write every list that holds only words as `words:`. Two kinds of list stay lists of alternatives, because the edge check would refuse the word where it stands: words that may follow a number directly, as `then` does in `1then`, and the state names of a selector key, whose `@` may follow a letter directly (`(:hover@is(card))`).

##### Nesting

A rule with `begin` and an ending nests as deep as the script does, so use one wherever a rule can start. Only a pattern that has to look ahead past nested brackets, before any rule has started, needs a variable that includes itself:

```yaml
variables:
  SKIP_BRACES: '[{]{{SKIP_BRACES_PIECE}}*[}]'

  SKIP_BRACES_PIECE:
    - '{{SKIP_BRACES_CHARACTER}}'
    - '{{SKIP_BRACES}}'
```

The build writes this as a group that calls itself. It follows 20 levels of brackets, in VS Code and in our own parser alike. The levels of all the self-including variables open at one place count together.

#### Groups of rules

```yaml
repository:
  Marks:
    patterns: [Underline, Bold, Italic, Strikethrough, Centered, EmphasisTilde, EmphasisColon]
```

A rule that has only `patterns` stands for the rules it lists. Include `Marks` like any other rule.

#### Copies of rules

TextMate can't tell a rule which place included it. When a rule's contents have to read differently in one place, that place needs its own copy, and `variants:` makes it:

```yaml
variants:
  StoryText:
    of: [...Marks, Nested*]
    with:
      SPAN_END: '{{STORY_TEXT_SPAN_END}}'
      SPAN_SCAN_PIECE: '{{STORY_TEXT_SCAN_PIECE}}'
    replace:
      SpanContent: StoryTextSpanContent
      Raw: ~
```

This makes `StoryTextMarks`, `StoryTextBold`, `StoryTextNestedItalic` and the rest. Copies in one set include each other without being told to: where `Bold` includes `NestedItalic`, `StoryTextBold` includes `StoryTextNestedItalic`.

| Field                | Meaning                                                                                                             |
| -------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `of`                 | The rules to copy: names, `Prefix*`, or `...Umbrella` for a group rule and every rule it lists.                      |
| `from`               | The start of each original's name that the set's name takes the place of. Without it, the set's name goes in front. |
| `with`               | Variables that the copies read differently.                                                                         |
| `replace`            | What the copies include instead: another rule, `~` for nothing, or changed fields for a copy of that rule.          |
| `node: $original`    | The copies build the original's nodes, so the compiler reads both alike.                                            |
| any other rule field | That field for every copy. `{{$original}}` stands for the original's text.                                          |

A set that uses the other fields:

```yaml
variants:
  LuauConfig:
    from: Luau
    node: $original
    of: [
      LuauPropertyDefinition, LuauHyphenatedKeyAssignment, LuauDefineBlockAssignment, LuauDefineBlock,
      LuauBracketKeyAssignment, LuauVariableAssignment, LuauAssignmentOperation
    ]
    replace:
      LuauDefineVariableAssignment: LuauConfigVariableAssignment
      LuauDefineAssignmentOperation: LuauConfigAssignmentOperation
      LuauTypeAnnotationOperation: LuauDefineTypeAnnotationOperation
      LuauExpression: LuauConfigValue
      LuauDefineBody:
        begin: \G{{LUAU_CONFIG_DEFINE_HEADER_BEHIND}}{{LUAU_DEFINE_BODY_OPEN}}
      LuauDoubleQuotedString:
        begin: '{{$original}}{{LUAU_CONFIG_QUOTED_VALUE_AHEAD}}'
        replace:
          Color: ConfigValueShape
      LuauTable:
        begin: '{{$original}}{{LUAU_DEFINE_LINE}}'
        stopBefore:
          - '{{NAMED_BEAT}}'
          - '{{LUAU_DEFINE_BLOCK_FOREIGN_CLOSER}}'
        replace:
          LuauExpression: LuauConfigTableEntry
```

`LuauPropertyDefinition` gets the copy `LuauConfigPropertyDefinition`, and so on. The last three entries of `replace` change fields, so they make copies too, such as `LuauConfigTable`, and a `replace` inside one of them counts for that copy alone.

The set `StoryText` is in `flow.yaml`. In `luau-define.yaml`, beside `LuauConfig`, other sets make the type rules of a definition's field (`LuauDefine`), the statements of a block (`LuauDefineBlock`) and the methods whose parameters go over the line (`LuauMethodDefinitionOverLines`, §11.9). The nested copies of the marks (`NestedBold` and the rest) are the set `Nested` in `marks.yaml`, and an option's three stretches of text are the sets `ChoiceStart`, `ChoiceOnly` and `ChoiceInner` in `choices.yaml`, where `SuppressionStart` makes the rules of a suppression that opens on an alternator (§17.5). In `display.yaml`, the sets `MidLine`, `MidLineAction` and `MidLineDialogue` make the blocks that open after other text on their line (§11.1), and `Parenthetical` makes the text of a cue's direction. In `luau-alternators.yaml`, `Arm` and `GluedArm` make the marks of an alternator's arm (§11.8), `LuauArm` and `LuauSparkdownExplicitArm` its statements (§11.5), and `LuauKeyless` makes the arms of the alternators whose arms have no names (§10.1). In `luau-expressions.yaml`, `LuauUnfinishedPicture` makes the path of a picture reference with nothing after its `:`. In `luau-statements.yaml`, the set `LuauSparkdownExplicit` makes the statements of an `&` line, which end at their line, and `LuauSparkdownFollowing` those that follow another one on a story line (§11.5). In `luau-attributes.yaml`, `LuauSparklePicture` makes the attribute of a picture prop whose value is a picture reference.

The sets `LuauArmValue` and `LuauSparkdownExplicitArmValue`, in `luau-alternators.yaml` too, make an `if` expression that is the value of an alternator's arm (§10.1).

#### Which one to use

| You have                                          | Use                                                |
| ------------------------------------------------- | -------------------------------------------------- |
| the same piece of pattern in two places           | a variable                                         |
| text that only one rule ever reads                | that rule's own `match`, inserted with `{{#Rule}}` |
| the same rule in two places                       | its name in both lists                             |
| the same rule with different contents in one place | a copy, under `variants:`                          |

#### Coming from a TextMate grammar

| Instead of                                 | Write                                       |
| ------------------------------------------ | ------------------------------------------- |
| `captures`, `beginCaptures`, `endCaptures` | `{{#Rule}}` or `(?<#Rule>…)` in the pattern |
| `- { include: "#Rule" }`                   | `Rule` in the `patterns` list               |
| `(?:a\|b)`                                 | a list of alternatives                      |
| `(?:…)`                                    | `(…)`                                       |
| `end: closer\|(?=next)`                    | `end: closer` with `stopBefore: next`       |
| `\1`                                       | a label, then `\k<label>`                   |

The build refuses everything in the left column, and a rule that has no pattern, `tag` or `name`. Its message says what to write instead. It also refuses a grammar file outside the folder.

#### Building

Run `npm run language` in `definitions/`, then commit the YAML together with the JSON it writes to `packages/sparkdown/language/` and `vscode-sparkdown/language/`.

To check that a change to the YAML changed no reading, run `node definitions/scripts/compare-readings.mjs <base revision>`. It reads every script of the repository, and pairs of lines from `compare-readings/lines.txt`, with the grammar of that revision and with yours, in both engines, and lists each script that is coloured or compiled differently or that has other nodes in our parser's tree. A rule's node that stands where the other tree has a numbered group's (`…_c1`) is no difference; those names are listed once, each with its count. `node definitions/scripts/compare-grammar.mjs <base revision>` lists the rules and variables whose built patterns differ. Patterns that differ only in brackets that change nothing, such as `(?:[*])` and `[*]`, are counted and not listed.

> **About `flags: mu`.** This top-level key is documentary only. Neither parser reads it. It tells human authors what regex flags every pattern is implicitly run under: `u` for Unicode-aware matching, `m` for multiline `^`/`$`. Changing it doesn't change parse behavior.

### 1.5 Two roots: `.sd` scripts and `.sdm` files

The grammar has two roots, one per kind of document. The rules and node names are the same for both.

- **A `.sd` script** starts on the top-level `patterns:`. Its top level is story: a line is a scene, a branch, a declaration that ends at its line, or display text.
- **A `.sdm` file** starts on the rule its `luauFile:` block names, `LuauFile`. A `.sdm` file is Luau from its first line to its last, so that root holds what a function body holds: `LuauBlockBody`, `LuauStrayCloser` and the `LuauUnreadToken` catch-all (§13.2), plus the top level's `@attribute` lines. A `local` list therefore continues after a trailing comma, and `print(b)` is a call statement, not an action line. Before those, `LuauFileSparkdownWord` takes a word that would begin a Sparkdown construct in a Luau body (`define`, `store`, `layout`, `component`) or a divert's `->` as an unread token, so Luau's reading reports that line in Luau's words (I-1385).
- **The document's uri selects the root.** `isLuauFile` in `compiler/syntax/parser.ts` is the one decider, the same one the type checker uses. It reads the extension in `src/program/luauExtensions.ts`. A `run` wrapper's document (`?run…`) is not a `.sdm` file: `run "util"` still wraps the file's text in a function, which the `.sd` root reads.
- **Each host selects it the same way:**
  - The build writes `sparkdown-luau.language-grammar.json` beside the grammar. Its scope is `source.sparkdown.luau` and its root includes `text.source.sparkdown#LuauFile`, so it copies no rule. Both engines read a `.sdm` document through it: the extension's `sparkdown-luau` language, which claims `.sdm`, is highlighted with it, and the tree loads it beside the Sparkdown grammar (§17.1).
  - `sparkdownGrammarFor(uri)` (`packages/sparkdown/src/compiler/syntax/parser.ts`) returns the Sparkdown grammar for a script and, for a `.sdm` file, a `GrammarRegistry` of the Sparkdown grammar and `sparkdown-luau.language-grammar.json` that starts from `source.sparkdown.luau`. `createSparkdownParser(uri)` builds a parser on it, and the compiler's `SparkdownDocumentRegistry.parserFor(uri)` keeps one parser per root. The language server uses the compiler's registry.
  - The web editor's `sparkdownLanguageExtension` passes the document's grammar to CodeMirror.
- **The reachability walks treat both roots as roots.** The `no-unreferenced-rule` lint and `grammarReachability.test.ts` start from the top-level `patterns:` and from `luauFile.rule`.

---

# Part II — The three rule shapes

Every rule in `repository:` takes one of three shapes. Picking the right shape is the first decision when writing a rule.

| Shape    | Used for                                        | Emits a tree node?          |
| -------- | ----------------------------------------------- | --------------------------- |
| `Match`  | A single atomic token matched by one regex      | Yes, always                 |
| `Scoped` | A region bounded by `begin:` and `end:` markers | Yes, wraps the whole region |
| `Switch` | Pure dispatch — a named bag of `include`s       | No (unless `emit: true`)    |

Each of the next three sections walks through one shape with a worked example. The examples are real rules from the grammar, with the source they parse and the tree they produce.

## 2. `Match` — a single token

A `match` rule fires once at its match position and produces a single node spanning the match. If you want to break the match into sub-tokens, name the rules that read its parts inside the pattern (see §6).

**Source:**

```sparkdown
end
```

**Tree (relevant portion):**

```
LuauEndKeyword [13..16]: "end"
```

**Rule:**

```yaml
LuauEndKeyword:
  tag: controlKeyword # → CodeMirror highlighting (§8)
  name: keyword.control.end.luau # → VS Code highlighting (§8)
  match: end{{LUAU_NAME_END}} # so `endless`, `end_x` and `end@x` don't false-match
```

Use `Match`s for atomic tokens — keywords, operators, literals, anything that's a single named blip in the source.

## 3. `Scoped` — a bounded region

A `Scoped` rule is the right tool **when you need to match a region bounded by two specific markers (an opener and a closer), the body between them can contain whatever the rule's `patterns:` list recognizes, and the body has no length guarantee** — it might be one line, it might be many.

Canonical examples: an `if … end` block, a `( … )` parenthesized expression, a `[[ … ]]` multiline string, a function body.

**Source**, the `do` block in this function:

```sparkdown
function tally()
  do
    count = 1
  end
end
```

**Tree:**

```
LuauDoBlock [17..41]
 ├─ LuauDoBlock_begin [17..21]
 │   ├─ OptionalWhitespace [17..19]: "  "
 │   └─ LuauDoKeyword [19..21]: "do"
 ├─ LuauDoBlock_content [21..36]
 │   ├─ Newline [21..22]: "\n"
 │   ├─ LuauReassignment [22..35]
 │   └─ Newline [35..36]: "\n"
 └─ LuauDoBlock_end [36..41]
     ├─ OptionalWhitespace [36..38]: "  "
     └─ LuauEndKeyword [38..41]: "end"
```

**Rule:**

```yaml
LuauDoBlock:
  # Opens at `do`, with the indent before it and the whitespace after it.
  begin: '{{#OptionalWhitespace}}{{#LuauDoKeyword}}{{#OptionalWhitespace}}'
  # Tried in this order against the body. `LuauBlockBody` (§13.2) holds the
  # statements, comments and whitespace of a Luau body.
  patterns: [LuauBlockBody, LuauUnreadToken]
  # Closes at `end`.
  end: '{{#OptionalWhitespace}}{{#LuauEndKeyword}}'
  # Gives up at the next scene or branch, so a forgotten `end` doesn't take the
  # rest of the document, and at a closer that belongs to a block around it.
  stopBefore:
    - '{{BEAT}}'
    - '{{WS}}*{{LUAU_BRANCH_OR_UNTIL}}'
```

Walk-through:

- **`begin:`** fires when the parser sees `do` at a valid position. It names three rules: `OptionalWhitespace` reads the leading whitespace (the formatter detects the line-start position and treats it as indent), `LuauDoKeyword` the keyword, and `OptionalWhitespace` again the whitespace after it, which the formatter makes one space. These named children are what the formatter, highlighter, and lowerer address.
- **`patterns:`** is the set of rules the parser tries inside the body, in the order they are listed, until one matches.
- **`end:`** is the rule's own closer, the `end` keyword with the whitespace before it.
- **`stopBefore:`** lists the places where the rule ends without its closer and takes no text. `BEAT` is a grammar variable meaning "start of the next scene or branch" — see the worked use in §11.

> **About the auto-named `_begin` / `_content` / `_end` wrappers in the tree.** These are structural wrappers the parser adds: `_begin` and `_end` for what those patterns took, `_content` for the body between them, and `_begin_cN` for the Nth part of a pattern that a rule reads. `printTree` shows them, but **they are not a stable contract**. Don't reference the `_cN` ones from the lowerer. The lowerer should reach for `LuauDoKeyword` or `OptionalWhitespace`, not `LuauDoBlock_begin_c2`. See §6.4 for the rationale.

### 3.1 Two critical properties of `Scoped` rules

**Property 1: Once `begin:` matches, the parser commits.** There's no backtracking. The parser doesn't try alternative rules if the body misbehaves or if the close doesn't show up where expected. It will keep consuming input as body content until `end:` or `stopBefore:` matches (or until end-of-input — the failure case in §3.2).

Two consequences flow from this:

- Make your `begin:` pattern **specific enough** that it doesn't false-match input that wasn't meant to open this scope. A loose opener locks the parser into the wrong scope for a long stretch of input.
- Make your `stopBefore:` list cover **every place where the scope must end without its closer**. Most existing `Scoped` rules list `{{BEAT}}` there, so a forgotten closer doesn't cause the rule to eat the rest of the document.

The rest of this guide calls the pattern that ends a rule its `end:`, and means both fields: the build writes them as one pattern, the closer first and each stop as a lookahead after it.

**Property 2: An edit that moves where the scope closes re-reads the text whose scope changes.** Typing a character inside a scope re-reads the lines around it, whatever the scope's size. Adding or removing an opener or a closer re-reads as far as the scope's new or old end, because everything up to there now sits in a different scope. The compiler also lowers each statement of a script as one unit, and a `Scoped` rule at the document root is one statement unless `cstTraversal.ts` reads through it. See §16 for both costs.

**A region that can cover a large part of the document** (a whole scene, a whole branch, a top-level document section) can be one `Scoped` rule, as `SceneBlock` and `BranchBlock` are. An edit that opens or closes it re-reads the text up to its end, and its statements stay units of their own for the compiler only when `cstTraversal.ts` reads through the region to them. See §16.3.

### 3.2 The biggest gotcha: text a rule passes over

This is the single biggest landmine in writing scoped rules.

> **If a `Scoped` rule's `patterns:` list doesn't cover something it encounters in the body, AND the rule's `end:` pattern can't match either, the rule stays open and passes over that character.** Both engines do this (§17.1): the character keeps the rule's scopes, and matching tries the rule's `end:` and `patterns:` again at the next character. The rule closes only where its `end:` matches, which may be much later than intended, and a pattern can match in the middle of a word whose first character was passed over.

The tree records each run of passed-over characters on a line as one `ERROR_UNRECOGNIZED` leaf in the open rule's content (a line break it passes over is plain text in the rule). `printTree` renders these in red (the node type has `isError: true`). The converter lexes such a leaf as Luau, from its start through the end of the Luau token that begins it, so Luau's error is reported at the text the grammar could not read (§13.2); the struct header validator reports a header that holds one as unreadable past the text before it.

**A worked example.** The story `if` condition has no rule for `do`:

```sparkdown
if x do then
  Hi.
end
```

The condition passes over the `d`, and the name rule then reads `o`:

```
LuauSparkdownExplicitIfCondition [3..12]
 ├─ LuauSparkdownExplicitIfCondition_content [3..7]
 │   ├─ LuauSparkdownExplicitAccessPath [3..4]      ← `x`
 │   ├─ ExtraWhitespace [4..5]
 │   ├─ ERROR_UNRECOGNIZED [5..6]: "d"              ← passed over
 │   └─ LuauSparkdownExplicitAccessPath [6..7]      ← `o`, read as a name
 └─ LuauSparkdownExplicitIfCondition_end [7..12]    ← `then`
```

The converter lexes `do` from the unrecognized leaf, so the error is Luau's, `Expected 'then' when parsing if statement, got 'do'`, at `do`.

**Two rules for avoiding this:**

1. **When you add a new statement type, audit every block that should accept it.** If/elseif/else, for, while, repeat, do, function-body, alternator-arm, etc. There is no inheritance — each block's `patterns:` list must include the new rule explicitly. The shared `LuauBlockBody` / `LuauSparkdownBlockBody` Switch rules (§13.2) cut this audit down to two places for most cases.
2. **When a feature "doesn't work" with no error, dump the tree first.** `ERROR_UNRECOGNIZED` nodes inside a rule are the signal. The fix is in the parent's `patterns:` list, not in the lowerer.

**A pure-Luau body never passes over text.** Since #1905 every pure-Luau body and bracket tiles: a rule whose `end:` consumes a closer (`end`, `until`, `)`, `]`, `}`, `>>`, a type's `>`) or that holds `LuauBlockBody` ends its `patterns:` with `LuauUnreadToken`, the catch-all that takes one token none of the patterns before it read (a comment, a string, a number, a name, or a symbol or other character, never a line break). It reads whole tokens, so no pattern starts again in the middle of a word, as one does after a passed-over character. So such a rule closes only at its own closer, at a bail-out its own `end:` has, or at the end of the input. A body's `end:` bails out at a beat; a bracket's does not, so `scene` written as a name on its own line inside parentheses stays Luau (`return (` then `scene` then `)`), and an unclosed bracket reads on to its closer or to an `end` it refuses. A function body has no `&` statement marker: everything in a function body is Luau, and a line there that starts with `&` continues a type as an intersection member (`LuauTypeOperatorLineContinuation`, §11.5), which Luau reports when the line before it ends in no type.

The catch-all refuses `end`, `else`, `elseif` and `until`, since each can close a block around the rule that the rule cannot see: `print(1` then `end` closes the call's parameters there, and the function's `end` reads the `end`. The converter reads the tokens the grammar left unread as Luau's lexer reads them, and Luau's errors for their statement are reported as Luau reports them (§13.2).

**Closers only close (#1906).** No expression or statement rule reads one of the four closers either, as Luau's lexer has them: a `repeat` loop takes its own `until` into its `_end`, as a block takes its `end`, and its condition is the `LuauUntilCondition` after it (which opens only right after a loop's `until`); only an `if` reads its `elseif` and `else` branches (`LuauControlBlock` holds neither); and `LUAU_IDENTIFIER` refuses Luau's reserved words. Two names are Sparkdown's own and take any word: a `#` or `@` attribute's name (`#for`, `LUAU_WORD`), and a define's key (`repeat = 3`, `local = 3`, `LUAU_DEFINE_KEYWORD_KEY`, which only `LuauPropertyDefinition`'s begin reads, as `LuauDefineKeywordKey`). A member's name written right after its `.` takes any word too (`LuauPropertyName`), since Luau reads a reserved word there as the name, in error (`t.end` closes nothing); a `local` before a reserved word is Luau's error at the word, as the converter marks it. Each closer-bounded body and bracket ends, with nothing in its `_end`, before a closer it does not own (`LUAU_BRANCH_OR_UNTIL`, `LUAU_UNTIL`, `LUAU_END_OR_BRANCH`, `LUAU_CLOSER`, each after `{{WS}}*` in a lookahead), and the block around it takes the closer, as Luau's parser recovers: `repeat` then `if c then` then `until x` closes the `if` and gives the `until` to the `repeat`. Both engines close there, which they would not if the body only refused the closer: vscode-textmate closes a rule only where its `end:` matches, and would pass over the closer inside the body (§17.2). An operation, an assignment and an `until` condition end the same way before a keyword written right after an operand (`(n + 1)until`, `(1)then`, `LUAU_GLUED_KEYWORD`). A function body takes only its `end`: a function, method, `define`, type function or handler closure reads any other closer as `LuauStrayCloser`, an unread token, so a stray `until` stays in the body it stands in instead of closing the outermost function, and Luau's error is at it. A story block ends before an `until` too, which its `repeat` takes; a story `until` that no loop takes is `LuauStrayUntilStatement`, a line of Luau rather than story text. The converter marks such a closer like an unread token, so Luau's error for the block it closed (`Expected 'end' (to close 'then' at line 3), got 'until'`) is reported at it, and `validateBlockEnds` leaves that block to it. A grammar test (`luauTokenClasses.test.ts`) tries every rule a Luau body or expression reaches at each closer and requires that none begins there.

**A construct yields at a closer it does not own (I-1318).** The catch-all refuses closers, so a construct that lacks its own closer can end only where its `end:` lets it: every closer-bounded rule's `end:` therefore has one shared alternative, a lookahead (consuming nothing) on a closer it did not open, and the rule that owns the closer reads it while the converter reports Luau's error for what is missing. A block or loop ends before `end` or `until` it does not own (`LUAU_CLOSER` and its narrower forms above), and a bracket before those and before the two bracket closers of other kinds (`LUAU_NOT_PARENTHESIS_CLOSER`, `LUAU_NOT_SQUARE_BRACKET_CLOSER`, `LUAU_NOT_BRACE_CLOSER`; a type's brackets also before a generic's `>`, `LUAU_NOT_TYPE_PARENTHESIS_CLOSER` and the like), as Luau's expression parser stops at any of them: `{ f(1 }` closes the call before the `}` and Luau's `Expected ')' (to close '(' at column 16), got '}'` is reported there, and `while true` before the function's `end` ends at its line, so the function keeps its `end` and the error is `Expected 'do' when parsing while loop, got 'end'`. A loop with no `do` has no `LuauDoBlock` to take its `end`, so the loop takes the `end` itself where that `end` is its own (I-3944): one at the indentation of the loop's line, or one on the line the loop begins (`LUAU_LOOP_OWN_END_AHEAD`). Luau gives a loop the next `end` whatever its indentation, but a loop still being typed has none, and taking the function's would run the function on over the rest of the file; so an `end` at another indentation, and one at the start of its line, where a function's stands, is left to the block around the loop. So a loop written at the start of its line with no `do` still leaves its `end` to the function, which closes there, where Luau closes the loop (`function run()`, `while a`, `b()`, `end`, `end`, each at the start of its line: the second `end` is reported). The loop's body begins at the first indented line whose first word only a statement begins with (`LUAU_LOOP_BODY_LINE_WITHOUT_DO`, `LuauLoopBodyWithoutDo`), or at such a word after a complete value on the header's own line (`LUAU_LOOP_BODY_ON_HEADER_LINE`, `while a if b then c() end end`), so a block in it keeps its own `end`; the lines before that one read as more of the header, since a header may go on over them. An `if` there begins the body unless its line shows a value (`LUAU_LOOP_BODY_IF`), and a value after a line break that `for`, `while`, `in`, `,` or `=` carries is read by the rule that carries it. A block never ends at a bracket closer, which Luau's block parser reads as a statement's error. The outermost bodies (a function's, a method's, a define's, a type function's and a sparkle handler's) take only their own closer, as above. The converter marks a closer right after a block or bracket the tree closed before it as an unread token, so the error there is reported (`readLuauAst.ts`, `closedBefore`), and the `luau-foreign-closer` grammar lint requires the lookahead of every closer-bounded `Luau` rule. A statement ends before a `;` too (`until x >= 3;`), which the body reads as `LuauSemicolonSeparator`. A method access whose name is a reserved word on the `:`'s line, with spaces or block comments of level up to eight between, each closing only at its own level (`a:end`, `a: --[[c]] end`, `a: --[====[c]====] end`, `LUAU_METHOD_TRIVIA`, `LUAU_EXACT_LEVEL_BLOCK_COMMENT`; a longer comment's close cannot be matched to its level by a variable, and the approximate close would decide on a word inside the comment, so a comment of level nine or more is read by the rule that reads the `:`, below), reads the word as the method's name (`LuauKeywordMethodAccessor`, `LuauKeywordMethodName`), as Luau reads it, in error, so it opens and closes no block; the validator reports Luau's first error at it. `do` and `then` may end a loop's or an `if`'s header, so an access path ends before a `:` that one of them follows (`LUAU_COLON_BEFORE_HEADER_END`), and the rule around the path decides. A header's condition reads the `:` alone first before its own keyword (`LuauLoopHeaderMethodColon` before a loop's `do`, `LuauIfHeaderMethodColon` before an `if`'s `then`, which the validator reports as Luau's missing method name) and ends at the keyword, so `while t: do` and `while not t: do` still open the loop's block (an operation's operand ends before that `:` too). An expression reads the keyword after a value as the name (`LuauExpressionKeywordMethodAccessor`: `local b = a:  do`, `a:then()`, `(t):do()`, and the other header's keyword, `if t:do() then`), so it opens no block. After a value no access path holds, it takes every other reserved word no type can begin too (I-1344): a bracketed receiver (`(t):end`, `f():function`, `(t)[1]:end`), a string, a table or a number (`1:end`, where Luau's first error is the `:`), or a type that ended before the `:` (`t :: T:end`). The begin's lookbehind finds the value's last character among those a type can end with (`LUAU_TYPE_END`), and refuses a `for` loop's variable, whose `:` is its type's (`for k: in t`, `LUAU_SHARED_FOR_BINDING_BEHIND`); there only `do` and `then` are taken, as before, and the validator leaves their missing type to the type checker (`for k: then`). `nil`, `true` and `false` are types and are left to the annotation. `LuauTypeLiteral` reads such a `:` and the word after a complete type itself (I-1447, below), and ends before one only where `do`, `then` or a comment of level nine or more follows, which a header may hold (`LUAU_COLON_BEFORE_HEADER_END`, `LUAU_COLON_BEFORE_LONG_COMMENT`); the rules around a type (`LuauTypeBinaryOperation`, which holds a union's, an intersection's or a function type's operand, and `LuauTypeCastOperation`) keep `LUAU_COLON_BEFORE_RESERVED_WORD` in their `end:` for a `:` their type has left. No type begins at such a `:` right after a complete type (`LUAU_TYPE_ENDS_BEFORE_RESERVED_WORD`), so a type opened there never ends where it began. An if expression and its `else` arm end before a `:` that `do` or `then` follows, as the access path does, so a header reads it (`while if t then a else b:do end` keeps the loop's `do`, I-1351). The same `:` after any complete type is a method's too, wherever the type stands: after a declaration's annotation (`local x: T:end`, `local x: {a: {b: T}}:end`, `local x: T --[[c]] :end`, I-1447), a function's return type (`function f(): T:end`) or a cast. Luau ends the type and the statement before it, and the `:` begins the next statement, whose method name is the word. No type goes on at a `:`, so `LuauTypeLiteral` reads that `:` and the word itself with the method accessors among its patterns (`LuauExpressionKeywordMethodAccessor` after a complete type, as when the type ended before it, then `LuauKeywordMethodAccessor` and `LuauNextLineMethodAccessor`, all tried before `LuauTypeStrayColon`), and its end no longer stops before them. A trailing block comment's code lookahead (`LUAU_TYPE_CODE_AHEAD`) counts no such `:` as code, so the type reads on past the comment to it.

The type still ends before a `:` that `do` or `then` follows (`LUAU_COLON_BEFORE_HEADER_END`), or whose trivia reaches a comment of level nine or more (`LUAU_COLON_BEFORE_LONG_COMMENT`), since a header may hold it, and the rule around decides. A type alias, which no header holds, reads such a `:` with the expression's accessor (`LuauTypeAssignment`, `type A = T:do`). In an annotation, whose begin reads nothing, the annotation's own `:` and this one both follow a name, and no state tells them apart. So `LuauTypeAnnotationMissingType` and `LuauTypeAnnotationOperator` step aside at that one `:` only where the text since the annotation's `:` on the line is a complete type (`LUAU_METHOD_COLON_AFTER_TYPE_AHEAD`, `LUAU_TYPE_AFTER_COLON_BEHIND`: a run of tokens with no space, comma, `;`, `=` or `:` outside its brackets, which nest three levels deep, joined by `|`, `&` or `->`, with block comments that close on the line around its tokens), and `LuauExpressionKeywordMethodAccessor`, tried after them, reads it. A type with brackets four levels deep, or a word after a space that no type operator joins, followed by `:do`, `:then` or such a comment, leaves the `:` to the annotation, as before: no rule around the type holds the state that a type was read, which only a phase of the annotation that opens after its operator could (I-1511).

**A loop ends after the `end` of its `LuauDoBlock`.** The block takes the `end`, so the loop ends where an `end` stands right behind it, and it cannot tell that `end` from one that closes a value in its header (`for a in f, function() end do`, `while cycle | true | false end do`). The header therefore never ends right behind an `end`: `LUAU_LOOP_DO_AHEAD`, which every loop condition ends at, holds before the whitespace that comes before the `do`, except after an `end`, where the condition reads that whitespace itself and ends at the `do`. A comment or a line break there is the condition's in any case.

A `for` loop's variable is a name in the list right after `for`, before the header's `in` or `=` (`LUAU_SHARED_FOR_BINDING_BEHIND`), so a name after a comma past them is a value's, whose `:` is a method's (`for k in a, b:end do end`, `for i = 1, n:end do end`, I-1448).

A word written directly after a complete type begins the next statement (`local v: {}a = 9`, `function f(): number?return 1 end`, I-1647). The type rules read a name wherever they stand, so every rule a type can end in, and the declaration or return type around it, ends there with `LUAU_STATEMENT_AFTER_TYPE`: the word follows a closing character, or a `?` that a type precedes. `LuauTypeLiteral` refuses to begin there too, or a bracket that holds a type and then a word (`({}a)`) would open a type with nothing to read, which takes the rest of the line and the bracket's closer. A function's body begins at the word (`LUAU_FUNCTION_BODY_AT_ADJACENT_STATEMENT`). On a story line a declaration ends there only before a word that begins a statement (`LUAU_STORY_STATEMENT_AFTER_TYPE`) and keeps any other as unread tokens, and `LuauSparkdownFollowingStatement` reads a call, a `return` or a `then` there (`LUAU_STORY_FOLLOWING_AFTER_TYPE`), so `local v: {}f(9)` and `local v: {}he left.` read as they do with a space after the type.

A word written directly after a complete value begins the next statement as well (`local s = "x"while n < 2 do … end`, `local c = f()a = 9`, I-4308). `LUAU_STATEMENT_GLUED_TO_VALUE` finds the place by the value's last character: a closing bracket or quote, `...`, the `?` of an optional type, or the `>` that closes a cast's type arguments. An operator that waits for its operand ends in none of these (`a >b`), a name and a number go on with the word (`1while` is a malformed number, as in Luau), and a comment's `]` completes no value. Every rule that stays open past a value ends there: the operations, the assignments, the declarations, an access path, an `until` condition and an `if` expression. The `>` counts only where the text from the cast's `::` to it is one type (`LUAU_CAST_WITH_ARGUMENTS_BEHIND`), with type arguments up to four levels deep, so `(b :: number) < c >n` stays a comparison. On a story line `LUAU_STORY_STATEMENT_AFTER_TYPE` ends a declaration and an assignment at the same place, but only before a word that begins a statement, so `n = "x"He left.` stays an error, and `LuauSparkdownFollowingStatement` reads the call that `Action` would otherwise show as text. After whitespace, `LUAU_STATEMENT_AFTER_VALUE` ends an assignment and an `until` condition before a keyword, an assignment, a call (by a string or a table too) and a `type` statement. In a value `type` is always a name, so `s = type n = 2` is two assignments, and only `LuauDeclarations` offers the `type` statements.

**An `if` expression ends after its else value.** TextMate returns to the same rule after the then arm and after the else arm, so `LuauTernaryExpression` cannot tell the `else` it waits for from one that belongs to the `if` block around it. The arms leave the difference in the text: the then arm's end takes the whitespace before its own `else` or `elseif`, and takes the keyword itself where it touches the value (`then (1)else (2)`), as the condition takes a glued `then`. So whitespace and then a word, or a word that touches a value, can only follow the else value, and the expression ends there (`LUAU_WORD_AFTER_TERNARY`): `if c then x = if d then 1 else 2 else x = 3 end` gives the second `else` to the block, and `s = if a then 1 else 2 if b then … end` begins a block at the second `if`. A reader of the arms finds a glued `else` or `elseif` in the then arm's `_end`; `LuauElseExpression` or `LuauTernaryElseifClause` then begins right after it.

After a type operator with no right operand (`t :: T | :end`, `t :: () -> :end`, I-1450), Luau reports the missing type at the `:` and reads the `:` again as a statement's start, whose method name is the word. The same accessors in `LuauTypeLiteral` read it, before `LuauTypeStrayColon`, so the word opens and closes no block; any other `:` and every `::` there is still the stray-colon token. A stray `:` that `do`, `then` or a level-9 comment follows keeps base's reading, and the word is left to the rule around: a header's bracket or an if expression's arm may hold it (`while t :: {a: T | :do end`, `if t then t :: T | :then else a`, `if {t :: T |: --[=========[c]=========] do end`), and no lookahead tells that from a statement (`t :: T & :do`), so `LuauExpressionKeywordMethodAccessor` takes such a `:` only after a value (`LUAU_TYPE_END`), and the type ends before it only after a complete type. Before `do` or `then` the stray-colon token reads it; before the comment, `LuauNextLineMethodAccessor` does, as before any comment, and leaves the word to the rule around, so Luau's errors and the function's extent are base's. Luau reads the word there as the method's name, which needs the type to know whether a header holds it (I-1526). The missing type at that `:` is the checker's to report, since the code around it is Luau the converter reads.

A block comment of level nine or more between the `:` and the word (I-1459) is read by the rule that reads the `:`, with `LuauBlockComment`, whose end matches its begin's level, and that rule decides on the token after it. Where a lookahead would decide, the comment decides as `do` and `then` do: an access path, a type, a type operation, a cast and a return type end before such a `:` after a value or a complete type (`LUAU_COLON_BEFORE_LONG_COMMENT`, `LUAU_COLON_BEFORE_RESERVED_WORD`), and the rule around reads it.
- A loop's condition tries `LuauLoopHeaderLongCommentMethodColon`, and an `if`'s `LuauIfHeaderLongCommentMethodColon`, before the expression. Each ends before its header's own keyword, which the header takes as `LuauLoopHeaderMethodColon` leaves it, and reads any other reserved word as the method's name.
- An expression reads it with `LuauExpressionKeywordMethodAccessor`, after any value (`LUAU_TYPE_END`), and takes any reserved word after the comment as the name, `do` and `then` included, since no header holds the access there (`local b = (t): --[=========[c]=========] do`). An operation, an if expression and its `else` arm end before such a `:` as they do before `LUAU_COLON_BEFORE_HEADER_END`, so a header's condition reaches it through them (`while not t: --[=========[c]=========] do end`).
- Each of these reads a reserved word only on the `:`'s line (`LUAU_KEYWORD_ON_COLON_LINE_AHEAD`, `LUAU_METHOD_COLON_LINE_BEHIND`): past a comment that closes on a later line, the word is left to the block or statement it begins there, as Luau leaves it. The line test reads each comment between the `:` and the word as closing at the first close of its own level, whatever its text holds (`LUAU_LEVEL_BLOCK_COMMENT_BEHIND`, each level up to sixteen spelled out, since a lookbehind holds no backreference; `--[=========[a]b]=========]`). So the text of a comment that opened on an earlier line never passes for the `:`'s line (`--[=========[a` then `: --[[c ]=========] end`).

The rule-level reading replaces `LUAU_EXACT_LEVEL_BLOCK_COMMENT` only for levels nine and above, not for every use. The decisions it serves are taken before the `:` is read: whether a path or a type ends before the `:` (`LUAU_COLON_BEFORE_HEADER_END`, `LUAU_COLON_BEFORE_RESERVED_WORD`), and whether a header's colon rule takes it. Up to level eight a lookahead takes each of them exactly, as it always has. Past a longer comment, the path and the type end at every such `:`, and the header or expression rules above decide on the word after reading the comment, so a word inside such a comment is never decided on.

A reserved word as a method's name on the line after its receiver (`(t)` then `:end`) is I-1449, which needs the previous line's statement to carry the line break.

**A string ends at its line (I-1318).** A quoted string whose closing quote is not on its line ends there (`$`), as Luau's lexer ends it, and Luau's malformed-string error is reported at it; only a `\` at the end of the line, or a `\z` with the whitespace after it, line breaks included, carries it on (`LuauEscapeLine`, `LuauEscapeSkipWhitespace`). Each takes the continued line's first character as the string's text too (`LUAU_STRING_CARRIED_CHARACTER`), so the string never stands at the start of that line. A backtick string's interpolation may go on over lines, as in Luau, and ends before a closer it did not open, or by taking into its end a string its line ends inside (`` `a {b`) ``, `LUAU_UNFINISHED_LINE_STRING`), after which Luau reads nothing of it; a nested string a `\` or `\z` carries on, or a nested backtick string whose own interpolation is open at the line's end, is not one, and stays the interpolation's expression (a `}` in a quoted string, a long string or a comment inside that interpolation does not close it). When the interpolation ends before a closer that begins a later line, the backtick string ends there too, which is the only way it stands at a line's start. So an open string never takes in the function's `end` and the code after it. A long string (`[[...]]`) spans lines by Luau's rules and is unchanged.

Two kinds of rule never include it. A rule whose `end:` is zero-width (an operation, an access path, a value, a statement that ends at whitespace, a line end or a keyword) ends only where that `end:` matches, so its `end:` is written to match wherever the next construct can begin (whitespace, a closer, a separator, a keyword); tiling it would make it eat the next construct (`if a == (1)then` would read `then` into the parenthetical). Where it meets a token its `end:` does not stop before and its content cannot read, both engines keep it open and pass over the token with the rule's scopes, and the converter lexes the passed-over text, which is why `LuauUnreadCharacter` has no scope of its own; a construct that must not be passed over needs its own stop in the `end:` (§17.2). A rule with `applyEndPatternLast` tries its content before its end, so a catch-all there would take the closer and the end would never match. The `luau-unread-token` grammar lint enforces all three conditions; its `EXEMPT` list names the closer-bounded rules that are not pure Luau (story-scope rules, struct and layout blocks, Sparkdown's interpolations, a regex's character class).

## 4. `Switch` — pure dispatch

A `Switch` rule has no `begin`, `end`, or `match`. It's just a list of rules — a named bag of alternatives.

```yaml
LuauComment:
  patterns: [LuauBlockComment, LuauDocLineComment, LuauLineComment]
```

The parser tries each rule in the order it is listed; first match wins.

**It doesn't emit a tree node.** The matching inner rule appears directly under whatever parent included the `Switch`. So `printTree` won't show `LuauComment` — only the rule inside it that actually matched. This is usually what you want (the dispatcher is implementation detail), but it has two consequences worth knowing:

- **`getDescendent` walks transparently through them.** A lookup like `getDescendent("LuauFunctionName", parent)` doesn't care whether `LuauFunctionName` was an immediate child of `parent` or several levels deep through skipped Switch wrappers. Usually what you want — but when position-in-parent matters (e.g. "the LuauFunctionName must be the first significant child"), walk children manually with `firstChild` / `nextSibling`.
- **The grammar tree and the printed tree don't visually match the YAML hierarchy.** A reader of `printTree` output sees `Scene → SceneDeclarationName → LuauFunctionName` even when the YAML routes through several `Switch` includes along the way. When debugging by tree-staring, expect this — the absent intermediate levels are pure-`patterns` includes that did their dispatch and got out of the way.

**If you want a `Switch` to _also_ appear as a wrapper node**, set `emit: true`:

```yaml
Color:
  emit: true
  patterns: [HEXColor, RGBColor, HSLColor]
```

Now whichever inner rule fires, the result is wrapped in a `Color` parent. Useful when a reader wants to find "any colour" without enumerating the three forms separately.

---

# Part III — The principle

## 5. The Golden Rule

Now that you've seen what rules actually look like, the principle that drives every design decision in this grammar:

> **Encode structure in the grammar before reaching for descendent or parent checks in the lowerer.**

This is the single most important guideline in this guide. Everything else flows from it.

**What it means in practice.** The lowerer walks the syntax tree and turns each node into a `ParsedObject`. It needs to find specific pieces inside each construct — a function's name, an if-block's condition, a divert's target. There are two ways to make that information findable:

- **In the grammar (right).** The grammar captures the name / condition / target as its own distinctly-named tree node. The lowerer calls `getDescendent("LuauFunctionName", node)` and trusts the answer.
- **In the lowerer (wrong).** The grammar emits one undifferentiated blob of text. The lowerer scans tokens, applies heuristics, checks `parent.name`, asks "am I inside an if-block?" to disambiguate.

The wrong approach works — but it puts the language's semantics in a place no other consumer can see. The syntax highlighter doesn't know what a "function name" is because the grammar didn't say. The formatter can't normalize whitespace around it. The auto-complete machinery can't suggest names in scope. Only the lowerer knows, and only at compile time.

**A useful test.** Open a fixture, parse it, and run `printTree` (§15.1). If you can tell what every construct means just by reading the node names in the printed tree — without cross-referencing the lowerer source — the grammar is doing its job. If you can't, you're designing backwards.

**Two corollaries.**

1. **A construct with distinct meaning gets a distinct node name.** A choice's suppressed text is its own scope (`ChoiceSuppression`, holding `ChoiceOnlyText` and `ChoiceInnerText`) beside `ChoiceStartText`, not one text node with a `hasBrackets` flag. `Divert` and `ArmDivert` are separate rules because their end boundaries differ, and so are `Tunnel` and `ArmTunnel`.
2. **Begin and end captures should give every meaningful sub-token its own child.** Don't lump "the operator + the trailing space" into one capture if the formatter or lowerer wants to address them separately.

### 5.1 The clearest symptom of a violation: a regex (or string scan) in a lowerer

This deserves its own subsection because it's the easiest violation to catch in review and by far the most common — every time the grammar is "designed backwards," it shows up here.

> **A regex (or structural string scan) in a lowerer is a red flag for a Golden Rule violation. Treat every occurrence as a defect until proven otherwise.**

When a lowerer reaches for a regex over a node's text — `/^(\w+)\s*=/`, `text.match(...)`, `.exec(...)`, `.test(...)`, `new RegExp(...)` — or for string-scanning methods that **classify or split** that text — `text.indexOf("=")`, `text.startsWith("- ")`, `text.endsWith(":")`, `text.split(":")` — it is almost always re-deriving structure the grammar should have named. The grammar already ran a regex over that exact text once; running another in the lowerer puts the construct's shape in two places, and only the grammar's copy is visible to the formatter, highlighter, and auto-complete. **The fix is never "tune the regex" — it's "add the missing grammar node and call `getDescendent(...)`."**

**The narrow, legitimate use** is *transforming an already-isolated value*, not *discovering structure*: unescaping `\n` in a string the grammar already delimited, trimming whitespace, parsing `"42"` into a number. The test:

- If the regex decides **what kind of node this is**, or **where one part ends and the next begins** → it's a violation. The grammar should have made that distinction.
- If it only interprets **the meaning of a single value the grammar already handed you whole** → it's fine, and worth a one-line comment saying so.

A borderline case — splitting an already-isolated `Type.name` reference into `{$type, $name}` — leans toward "promote to a grammar node" the moment the two halves need to highlight, complete, or validate differently.

**To re-audit a body of lowerer work:** grep everything under `src/compiler/lower/` for regex literals (`/.../`, `new RegExp`, `.match(`, `.exec(`, `.test(`) and the classify/split string methods above. Each hit is either a value-level interpretation (rare — it should carry a comment) or a missing grammar rule (fix it). For example, `sparkle/sparkleStructBody.ts`, which builds the static `context` struct of a layout or component body, dispatches on the names of the grammar's shape nodes and reads brace blocks (§11.7) by the block that holds each entry, so the struct's nesting comes only from explicit block ownership and source columns classify no entry. `node scripts/check-lowerer-conventions.mjs` runs this audit, and `scripts/lowerer-conventions-baseline.json` counts, per file, the hits not yet marked as value-level or fixed.

---

# Part IV — Building blocks

Now that the three rule shapes and the Golden Rule are in place, the rest of this part covers the smaller building blocks every rule uses: captures (§6), variables (§7), highlighting properties (§8), and the handful of optional rule properties that come up most often (§9). §10 covers the rule-ordering convention.

## 6. Captures

A **capture** is a part of a pattern that a rule reads. In `^{{#OptionalWhitespace}}{{#SceneKeyword}}(?<#RequiredWhitespace>{{EOK}})` there are three: the text each part matched is parsed by the rule it names and produces its own tree node. `{{#Rule}}` takes the part's pattern from the rule, and `(?<#Rule>…)` spells it out (§1.4).

Captures are how you avoid the anti-pattern of "one big regex blob that the lowerer has to re-parse." If the grammar can name a piece of text, name it.

### 6.1 Why captures matter for the lowerer

The lowerer often needs to find a specific piece of text. The cleanest way is to give it its own named node:

```yaml
LuauFunctionName:
  tag: function(name)
  name: entity.name.function.luau
  match: '{{LUAU_IDENTIFIER}}'
```

A rule that reads a function's name writes `{{#LuauFunctionName}}` in its pattern. The lowerer does `getDescendent("LuauFunctionName", node)` and trusts the grammar to have isolated the right text. Without the capture, the lowerer would have to scan tokens — and any other consumer (formatter, highlighter, etc.) would have no way to find the name at all.

### 6.2 Captures that may be empty

A captured part always has one wrapper node, `_cN`, around whatever its rule reads. The wrapper is there even when the part's text is empty and, at the top level of the pattern, when the part takes no part in the match (§6.5 has the exception for a group inside another group).

The rule's own node is inside the wrapper if the rule's pattern matches the text, and an empty text is no exception: `OptionalWhitespace` reads `{{WS}}*`, so it leaves an empty node where there is no whitespace, and `ExtraWhitespace` reads `{{WS}}+`, so it leaves none. Use `{{#OptionalWhitespace}}` for the whitespace after a keyword, as `LuauDoBlock`'s `begin` in §3 does, and the formatter can normalize it to one space even when the author wrote none.

`emit: true` is a field of a rule that has only `patterns`, and gives it a node of its own (§4).

### 6.3 Don't lump captures together

Bad:

```yaml
LumpedScene:
  begin: (?<#SceneLine>{{WS}}*scene{{STORY_NAME_END}}{{WS}}+) # one capture for indent + keyword + separator
  stopBefore: $

SceneLine:
  match: .+
```

Good:

```yaml
NamedScene:
  begin: '{{#OptionalWhitespace}}(?<#SceneKeyword>scene){{STORY_NAME_END}}{{#RequiredWhitespace}}' # three captures the formatter and highlighter can address
  stopBefore: $
```

The first form makes the leading indent and the trailing separator invisible to the formatter. The second gives each piece its own named node.

### 6.4 Never reference auto-generated `_cN` names from the lowerer

The parser emits structural wrapper nodes for each capture position: `{RuleName}_begin_cN` for the Nth begin capture, `{RuleName}_end_cN` for end captures, and `{RuleName}_content` for the inter-begin/end body. **These exist for the parser's bookkeeping; they are visible in `printTree` but they are not a stable contract.** Their indices shift the moment you add, remove, or reorder a capture.

Code like `getDescendent("LuauFunctionDefinition_begin_c4", node)` is broken-on-arrival — the next person who adds a capture before that one will silently break your lowerer.

**The right pattern: if a capture is semantically important, give it a proper named rule.** That stable name becomes the lowerer's handle.

```yaml
Include:
  tag: meta
  name: meta.import.include.sd
  begin: ^{{#OptionalWhitespace}}{{#IncludeKeyword}}(?<#RequiredWhitespace>{{EOK}}) # ← named keyword
  patterns: [Annotation, IncludeContent]
  stopBefore: $

IncludeKeyword:
  tag: controlKeyword
  name: keyword.control.definition.include.sd
  match: include

IncludeContent:
  tag: invalid
  name: invalid.deprecated.include.sd
  match: .+?(?={{EOL}})
```

Now the lowerer does `getDescendent("IncludeKeyword", node)` or `getDescendent("IncludeContent", node)` — names that won't drift if you later add an annotation capture in front of the include keyword.

**Rule of thumb:** the auto-generated `_cN` wrappers are a parser implementation detail; named rules are the public surface. If you find yourself reaching for a `_cN` name, stop and add a named wrapper instead.

### 6.5 An optional part costs a node only when it is there

A capture at the top level of a pattern always gets its wrapper node, even when it took no part in the match, so `{{#LuauScopeModifier}}?` leaves an empty `_cN` node in every match without the word. A capture that sits inside another capturing group gets no node when it takes no part in the match. The format has no spelling for a capturing group that no rule reads, since its `(…)` never captures, so `LuauLayout`'s begin leaves an empty node for the comments of a header without one, and `LuauPropertyDefinition`'s begin leaves an empty node for each of its modifiers and its keyword key in a field written without them. A rule with nested groups is matched through the regex's `d` flag (`RegExpMatcher.flatGroups` is false), which costs a little more per match than the flat path, so nest only where an absent part is the common case and the rule's nodes are many. A group the regex never leaves empty gains nothing from this, and a part that is always empty where its rule is reached is better removed: `LuauAssignmentOperator` is reached only where the operation's begin has already taken the whitespace before the operator, so its begin starts at the operator.

## 7. Variables

Real grammars repeat the same regex fragments everywhere — whitespace patterns, identifier shapes, keyword lists. Without a way to share them, you'd copy-paste the same regex into a hundred rules and silently drift out of sync the first time one of them needed to change.

The `variables:` sections of the grammar files (§1.4) solve this: every fragment defined in one file can be referenced as `{{NAME}}` from any pattern in any file, and the build pipeline expands the reference before the grammar runs.

**Rule of thumb: every regex fragment used in more than one place should be a variable.** Don't repeat patterns inline.

### 7.1 Three kinds of variable

**A. A pattern** is inserted as one unit:

```yaml
variables:
  WS: '[^\S\n\r]' # one whitespace char (not newline)
```

Reference it with `{{NAME}}`:

```yaml
RequiredWhitespace:
  tag: definition(content)
  name: punctuation.whitespace.required.sd
  match: '{{WS}}+'
```

**B. A list of alternatives** matches any one of them, tried in order:

```yaml
variables:
  NL: # any newline form
    - \r\n
    - \r
    - \n
```

**C. A list of words** matches any one of them as a whole word:

```yaml
variables:
  FLOW_BEAT_KEYWORDS:
    words: [scene, branch]

  LUAU_FLOW_BLOCK_KEYWORDS:
    words: [do, if, for, while, repeat]
```

The build puts the checks for a name's edges around the words: `{{LUAU_NAME_START}}` and `{{LUAU_NAME_END}}` when the variable's name starts with `LUAU_`, and `{{STORY_NAME_START}}` and `{{STORY_NAME_END}}` otherwise. `{{LUAU_FLOW_BLOCK_KEYWORDS}}` expands to `(?<!(?:[a-zA-Z0-9_]|[a-zA-Z0-9_]@))(?:do|if|for|while|repeat)(?!(?:[a-zA-Z0-9_]|(?:[@][a-zA-Z0-9_])))`, so a name character, or an `@` and one, on either side makes the word part of a longer name (`do_x`, `x@if`). Use `words:` whenever you mean "any of these keywords". Inside a lookbehind, where VS Code's engine refuses a lookaround, the build writes the words alone; start the lookbehind with `{{LUAU_NAME_START_BEHIND}}`, which consumes the character before the word instead of looking at it. Every keyword boundary is one of these variables; never write `\b`.

### 7.2 Composing variables

Variables can reference other variables, regardless of declaration order. An undefined name is a build error, not a silently-passed literal. A variable may include itself only to follow nested brackets (§1.4, "Nesting").

```yaml
LUAU_VALUE_BINARY_OPERATORS:
  - '{{LUAU_LOGICAL_KEYWORDS}}'
  - '{{LUAU_ASSIGNMENT_OPERATORS}}'
  - '{{LUAU_COMPARE_OPERATORS}}'
  - '{{LUAU_ARITHMETIC_OPERATORS}}'
  - '{{LUAU_CONCAT_OPERATOR}}'
  - '{{LUAU_TYPECAST_OPERATOR}}'

LUAU_BINARY_OPERATORS:
  - '{{LUAU_TYPE_OPTIONAL_OPERATOR}}'
  - '{{LUAU_TYPE_BINARY_OPERATORS}}'
  - '{{LUAU_VALUE_BINARY_OPERATORS}}'
  - '{{LUAU_ALTERNATOR_OPERATOR}}'
```

Build small named pieces, then compose them.

**If a regex is too long to read in one go, give its parts names — even if those names are only used once.** A good rule: if the regex has more than two `(...)` groups or any nested lookahead, name something.

### 7.3 A variable is one unit

A variable keeps its own edges: `{{WS}}*` repeats all of `WS`, and a list of alternatives stays together, so its text needs no group around it. A plain group in it captures nothing.

A variable may also let a rule read part of its text, with `{{#Rule}}` or `(?<#Rule>…)`, as `SPARKLE_WS_BEFORE_PART` does with `{{#RequiredWhitespace}}`. The build counts the groups, so nothing changes where the variable is used.

## 8. `tag` vs `name` — the two highlighters

Both attach to the same node, both control highlighting, but they target **different downstream consumers**:

- **`name`** — a TextMate scope name like `meta.scene.sd` or `keyword.control.end.luau`. This is what **VS Code** highlights against (via its TextMate engine). VS Code themes match against these scope names. Follow TextMate conventions (`keyword.control.*`, `string.quoted.*`, `meta.*`, etc.) so themes Just Work.
- **`tag`** — a Lezer/CodeMirror style tag like `keyword`, `string`, `controlKeyword`, `definition(content)`. This is what **CodeMirror** highlights against. The allowed values are defined by `@lezer/highlight`'s `tags`. CodeMirror themes (e.g. `@codemirror/theme-one-dark`) bind colors to these tags.

> **Rule of thumb:** every rule that should highlight needs _both_. They aren't redundant — they target two different rendering paths. The build pipeline can't infer one from the other reliably; we declare both explicitly.

`tag` accepts a mini-syntax for modifiers:

- `tag: keyword` — plain
- `tag: definition(content)` — definition role over content. A name before `(` must be one of `tags`' functions and the innermost name one of its tags; `parseTag` and the `parse-tag-valid` lint refuse anything else through the same reader.
- `tag: special(content)` — special role
- `tag: local(content)` — local scope
- `tag: (Parent_content/) keyword` — only where the node's parent is `Parent_content`. A parent path lists node names separated by `/`, with `*` for any node, and may end in `/...` or `/!`. A tag styles its node and the nodes inside it, which `/...` states explicitly; a path ending in `!` (`(Parent_content/!)`, or `(!)` alone) styles the node as one span and leaves the nodes inside it unstyled. Write a name holding `/`, `!`, `"` or whitespace as a JSON string (`("Block/part_content"/) keyword`). A path that cannot be read unambiguously, such as an empty name between slashes, a `!` glued to a name, or a bare name ending in `...`, is refused with an error.

See `parseTag` in `packages/codemirror-vscode-language/src/utils/parseTag.ts` for the parser, and `@lezer/highlight`'s `tags` for the full vocabulary.

### 8.1 Luau regions: the language at a position

A `.sd` script holds two languages, story (`sparkdown`) and Luau (`sparkdown-luau`). An editor picks comment markers, snippets, Enter rules and pairs by the language at a position, and learns it only from a scope that the manifest's `embeddedLanguages` maps to a language. A position takes the language of the body it sits in, not of the statement it belongs to.

- **Luau:** the lines of a function body, through the line that closes it, from its indentation through its `end` and a comment after it; a brace body (a `define`, `layout` or `component`) through its `}`; and, within a story line, the expression part of a statement: after `&`, after `store`, `const` or `local`, a story-level assignment after its targets, the condition of a narrative `if`, `elseif`, `for`, `while` or `until`, and inside `{…}` in display text. A multi-line table or bracket in such an expression carries the expression's region through the line that closes it.
- **Story:** everything else, including the first token of a statement that opens on a story line (`store`, `&`, `function`, `define`, `layout`, `if`), whitespace after a body's closing `end` or `}`, which no longer sits in the body, and every line of a narrative block's body, its closing `end` included. The header of a `define` or a function stays story up to the token that opens its body: a `define` header up to the `{` that opens its body, or through its line's end without one, and a function header through its parameter list's `)` and the `:` that opens a return type. The parameter list's inside and the return type are Luau, so a parameter list or a return type that spans lines is Luau on its later lines, comment lines included.
- **A `.sdm` document** is Luau at every position through its document language (§1.5). Its root carries no mark.

Two scopes mark the Luau regions, and `vscode-sparkdown/package.json` maps both to `sparkdown-luau` on the `text.source.sparkdown` grammar:

| Scope | Marks | Placed on |
| --- | --- | --- |
| `meta.embedded.block.luau` | a body that spans lines | the rule's `contentName`, and a rule with that `name` for each part of its `end`, so the closing line is Luau and the header's first token is not; a function's body is marked on `LuauFunctionBody`'s `contentName` and its `end` by the rules `LuauBlockEndSpace`, `LuauBlockEndWord` and `LuauBlockEndComment`, its parameter list's inside on `LuauFunctionParameters`' `contentName`, its return type on `LuauFunctionReturnType`'s `contentName`, and `LuauDefine`'s begin takes the header (`LUAU_DEFINE_BRACE_HEADER`, read by `LuauDefineNameAndInheritance` in its capture), so its `contentName` begins at the header's `{` |
| `meta.embedded.line.luau` | the expression part of a statement on a story line, and an interpolation | the rule's `contentName` |

A header stays story so that Enter reads it whole. VS Code hands the indentation and Enter rules only the run of one language that holds the cursor when that run neither starts the line nor shares the line's first language, and the web editor does the same; with the text after `define` or `function` marked Luau, the story rules never saw the keyword and Enter after a `define` or `function f()` header did not indent (I-2090). With the header story, the cursor at its end is in the line's first language and the rules read the whole line. Whitespace that ends the header's line is story for the same reason: `LuauFunctionHeaderEndWhitespace`, tried before `LuauFunctionHeaderLineBreak`, reads it after the parameter list, and `LuauFunctionParameters`' begin takes it after the `(`. Both sit outside the `contentName` that begins at the line break. A return type is Luau because a type goes on past its line, past a `|` or `&` that begins the next line and past comment lines between them, and every such line must be Luau for `--` to comment it out and for toggling it twice to give it back. The cursor at the end of `function f(): T` is therefore in Luau, the rules read only `T`, and Enter there keeps the header's indentation.

`LuauDefine`'s begin reads the header as `LuauDefineNameAndInheritance` alone could: a name, `KIND.NAME` when the name is dotted (`LuauDefineKindPrefix`, which holds `LuauDefineKindName` and the dot), `as` parents and whitespace. A character it cannot read ends the header there, and the text from it on up to the body's `{` (`:`, `extra`, `.more`) is `LuauDefineUnreadHeader` (§11.9), which the define structure checks report. In it a dot and the name after it are one `LuauDefineUnreadKey`, so the checks read a path (`override ware.lamp.size {`) from the nodes. Inside a capture vscode-textmate holds no `\G`, so `LuauDefineNameAndInheritance` begins without one, and opens only in that capture.

The marks satisfy one rule about lines: **the line-comment marker of the language at a line's first column, written at the start of that line, makes the grammar read the line as a comment.** The markers are `//` for story and `--` for Luau. A whole `Luau*` rule is never marked: the first column of `store x = 1`, `& x = 1` and a top-level `function` header is story, since only `//` comments those lines out.

Three more invariants hold:

- **No story text inside a Luau region.** No rule with a `string.display` scope, and none of `SparkdownStatement`, `DisplayStatements` and `Choice`, is reachable from a marked region or from the `.sdm` root. Only the narrative block rules reach display text, and they are story, so one mark is enough and nothing maps back to story.
- **A mark adds no node.** It goes on an existing rule's `contentName`, `name` or capture names. A new wrapping rule would add a node to the tree the lowerer reads.
- **A marked rule reads a character Luau never reads as an unread token** rather than passing over it (§17.1). Each marked statement, condition and interpolation rule that does not end with `LuauUnreadToken` ends its `patterns:` with `LuauUnreadableCharacter`, which reads one character of `LUAU_UNREADABLE_CHARACTER` (`$`, `!`, `?`, `%`, `^`, `|`, `~`, `[`, an `@` before neither an identifier nor `[`, a non-ASCII character) as an unread token. The class holds only characters that begin no construct that can follow a statement on its line; a wider catch-all such as `LuauUnreadCharacter` would take the `&` of `local a = 0 & a = 2`, whose statement the declaration has to leave to the line. The interpolations and call shorthands read `,` and `;` as separators, the narrative conditions read `;` (and `until` a `,`). The interpolations, call shorthands and the `if`, `while` and `for` conditions, where no statement can follow, read an `&` as `LuauUnreadStatementMark`, an unread token. The condition of a story block (`if`, `elseif`, `for`, `while`, `until`) reads a `)`, `]` or `}` that none of its brackets opened as `LuauUnreadCloser`, an unread token, so Luau's error lands on it and the header goes on to its `then` or `do`. No bracket can be open around a story block, but one can be around a block on an `&` line or in an interpolation, so the story blocks read their conditions with variants (`LuauSparkdownIfCondition`, `LuauSparkdownLoopCondition`, `LuauSparkdownUntilCondition`; §9.3) and the other blocks' conditions end before a closer. A story declaration, reassignment and `until` condition, and the story operations, assignment and if expression in their values, end before an `&` instead (`(?={{WS}}*[&])`, or `&` in the class of characters their `end:` stops before), so the `&` opens the next statement on the line in both engines; without that end both engines would pass over the `&` inside the declaration and the second statement would be lost (I-2038). A `define` header ends at its line, so that a header typed incomplete opens the same body in both engines.

`createLanguageReader` in `packages/textmate-grammar-tree/src/tree/utils/createLanguageReader.ts` reads the language from the tree, the document's language and an `embeddedLanguages` map, by vscode-textmate's rule: walking out from the innermost node, the first scope that equals a key of the map, or extends it at a dot, decides, and with none the document's language applies. `character` gives the language of the character at an offset. `cursor` gives the language at a cursor position as VS Code's `getLanguageIdAtPosition` does: the character after the cursor, the line's last character at the end of a line, and on an empty line the line break that ends it (on an empty last line, the one before it), which the tree places in the rules still open at that line's start. A `\r` counts as part of a line break. Four checks in `test/compiler/` hold the regions:

- `languageEquality.test.ts` compares the reader's `cursor` with vscode-textmate's token language ids at every cursor position of every grammar fixture, ends of lines and of the document included, for the `.sd` and `.sdm` roots, and at the end of open regions, past unreadable characters and after an incomplete `define` header in sources of its own. It also holds the two engines equal on an `&` after a declaration's, reassignment's or `until` condition's value (I-2038) and on a structural word (`end`, `then`, `do`, `until`, `else`, `elseif`) inside a marked interpolation or call shorthand, or inside the wrong narrative condition (I-2048). A known difference is pinned by its positions and tracked by its ticket; a pin may shrink and may not grow, so a case fails on a position its pin does not list and passes, reporting the stale pin and its ticket, when a pinned position is gone.
- `languageContext.test.ts` asserts the language at each position of the feature's sample script (I-2019).
- `lineComments.test.ts` writes the marker of each line's language at its start and requires the line to read as a comment; the classes of line it skips are named in the test with their reasons.
- `languageReachability.test.ts` walks the generated grammar from every marked region and from the `.sdm` root.

### 8.2 Editor rules by language

Each language has its own config: `definitions/yaml/sparkdown.language-config.yaml` for story and `definitions/yaml/sparkdown-luau.language-config.yaml` for Luau. An entry goes to the language whose syntax it serves, and an entry that serves both is in both.

| Entry | Story | Luau |
| --- | --- | --- |
| Comments | `//`, `/* */` | `--`, `--[[ ]]` |
| Auto-closing pairs | `~~`, `::`, `/*` | `--[[`, `--[=[`, `--[==[` |
| Surrounding pairs | | `--[[ ]]` |
| Enter rules | bullets (`+`, `*`, `-`), `->`, `Label:`, a function header | `--[[` comments, `---` doc comments, `function`, `then`, `do`, `else`, `repeat` |
| Indentation | after a block header only (`if`/`elseif … then`, `for`/`while … do`, `else`, `do`, `repeat`, `scene`, `branch`, a `function` that opens, an open bracket); never after prose that ends in one of those words | after a line ending in `then`, `do`, `else`, `repeat`, an open `function` or an open bracket |

Both files hold the bracket, quote and backtick pairs and the brace, bracket and paren Enter rules.

The web editor (`packages/codemirror-vscode-language`) takes every entry from the config of the language at the cursor (§8.1), and Enter and indentation rules see the cursor's run of one language on the line when that run neither starts the line nor shares the line's first language, as VS Code's `createScopedLineTokens` does. VS Code takes comments and Enter rules from the language at the cursor too, but reads auto-closing and surrounding pairs from the document's language (`CursorConfiguration` is built from `model.getLanguageId()`), and the indentation patterns it inherits from the line above from the document's language (`getInheritIndentForLine` in `autoIndent.ts`). So the story patterns also indent the Luau block headers a `.sd` document holds.

No config can make VS Code choose pairs by the embedded language: a pair's `notIn` names token types (`string`, `comment`), which story text and a Luau expression share, and an opening sequence is matched literally. The extension therefore chooses them itself, in the `type` command it registers while `sparkdown.editor.autoCloseAngleBrackets` is on (`vscode-sparkdown/src/utils/activateAutoFormatting.ts`). The decision follows VS Code's own rule (`getAutoClosingPair` in `cursorTypeEditOperations.ts`, mirrored by `vscodeAutoClose` in `vscode-sparkdown/src/utils/closesByLanguage.ts`). For one config and a set of cursors, that rule makes four choices:

- **Opener.** It takes the longest opener the typed character completes at every cursor.
- **Setting.** It applies `editor.autoClosingQuotes` to a typed quote, `editor.autoClosingComments` to an opener holding the config's block-comment start, and `editor.autoClosingBrackets` otherwise.
- **Next character.** It closes only where the next character passes that setting's test or begins a closer of the config. A single-character quote does not close after a word character unless quote closing is `always`.
- **Contained pair.** It drops a contained pair's closer when that closer already follows every cursor.

For each keystroke in a `.sd` document with every selection empty, the extension first applies the rule to each cursor alone under each language's config. When no cursor's result depends on the config, the language cannot matter, and VS Code types the key itself under its own rule; that covers quotes and the brackets both configs share. Otherwise the extension groups the cursors by the language at each one, reading that language from the document manager's tree, which is reparsed for the current document version. It applies the rule to each group with that language's config. Where every cursor's result equals VS Code's own result for all cursors under the story config, VS Code types the key itself; otherwise the extension inserts the key and each group's closer. On those keystrokes, VS Code's bracket-balance and token checks are not repeated for the extension's cursors. As VS Code does, it makes a multi-character opener's closer its own undo step, so the first undo removes the closer.

Typing `::` then closes in story text and not in a Luau expression, and `--[=[` closes with `]=]` in a function body and as brackets in story text, in both editors. A `.sdm` document takes its pairs from the Luau config in both editors.

Four limits remain in VS Code:

- With `sparkdown.editor.autoCloseAngleBrackets` off, the extension does not own `type`. An editor emulator that owns `type` needs that, since only one extension can own it. VS Code then chooses every pair in a `.sd` document from the story config: `::` gets a closing `::` in a Luau expression, and `--[=[` in a function body closes as brackets.
- VS Code types over only the closers it inserted itself. Typing a closer's character in front of a closer the extension inserted, such as the `]` of `]=]`, adds the character instead of stepping over it. The web editor's handler behaves the same way.
- A keystroke whose closer is the same in both languages is left to VS Code, which then groups its undo by the story pair. Typing `--[[` in a function body gives `--[[]]`. One undo then gives `--[]`, removing the typed `[` with its `]`. A `.sdm` document gives `--[[]`, removing only the `]`.
- A keystroke whose closer the extension suppresses is its own undo step. Typing `::` after `local x = y ` in a function body gives `local x = y ::`. One undo then gives `local x = y :`. A `.sdm` document gives `local x = y `, since VS Code groups the two colons as typing.

The indentation patterns skip comments with a scanner that steps over strings, so a `--` or `//` inside a string does not hide a `then`, a `do` or an open bracket. It runs in the Luau `increaseIndentPattern`, in both files' `indentNextLinePattern`, and in the story `increaseIndentPattern`'s `function` and open-bracket alternatives. The story `if`, `elseif`, `for` and `while` alternatives are anchored at the line start, so a commented-out header cannot match them; they do not scan for comments. A `then` or `do` written inside a trailing comment (`if x -- then`) therefore indents there. The scanner reads:

- double- and single-quoted strings that close on their line;
- backtick strings that close on their line, including interpolations that hold no brace outside a string, where a string inside them is any of the forms in this list;
- long-bracket strings of level 0, 1 and 2 (`[[…]]`, `[=[…]=]`, `[==[…]==]`) that close on their line.

Beyond that reach, a comment marker inside a string reads as a comment, and the line does not indent. Both limits are pinned in `indentation.test.ts`:

- a long bracket of level 3 or more (`call([===[a--b]===], (`);
- an interpolation that holds its own braces (`` `{ {1} }--` ``).

The story `increaseIndentPattern`'s `function` alternative must tell a header from prose that contains the word `function`, using only the text of the line (I-2128). A named header (`function f(`, `local function f(`) counts only at the start of the line. An anonymous `function(` counts only in two cases. First, it must follow `=`, `(`, `,`, `{`, `[`, `return`, `and`, `or`, `not`, `then` or `else`. Second, its parameter list must reach the end of the line. That means identifiers or `...` separated by commas, then one of three endings: nothing (the list goes on at the next line), `)` with only a return type or a comment after it, or a parameter with a type. A type can nest parentheses to any depth, which a regex cannot count, so once a parameter has a type the rest of the line counts as the header. A regex over the line cannot do better than that, so two limits remain. Both are pinned in `indentation.test.ts`:

- prose that ends in a parameter list after one of those words indents (`He walked in and function (x)`), and so does prose with a name and a colon right after the parenthesis (`and function (note: the old one) began`);
- an anonymous header followed by a statement on the same line does not indent (`call(function(x) print(x)`).

Telling these apart needs the syntax tree: only a line the grammar reads as Luau holds a header.

VS Code inherits indentation from the line above only when the line below the cursor starts in the same language as the cursor's line (`getPrecedingValidLine` in `autoIndent.ts`); otherwise the new line keeps the line's indentation, unless an Enter rule or an open bracket at the end of the line indents it. The web editor does the same. A function header stays story (§8.1), and the line below it is Luau: its body or its `end`. So the story config holds an Enter rule that indents after a function header whose parameter list closes, with no `end` after the cursor on the line (I-2090). Brace-body headers, a `define`'s among them, indent by their open bracket, and `scene`, `branch` and narrative `if`, `for` and `while` headers by the story indentation pattern, since the line below them is story.

An anonymous function header (`local greet = function()`) is Luau from the expression on, so Enter reads the Luau config there, and the line below it is Luau while the line starts in story. The Luau config therefore holds an Enter rule that indents after an anonymous header with no `end` after the cursor on the line (I-2136). It recognises the header by the story `increaseIndentPattern`'s anonymous alternative, with the same limits. Both configs take that alternative, the named header and the comment scanner from `definitions/yaml/sparkdown.language-config-variables.yaml`, where each `{{NAME}}` in a config resolves to the variable of that name.

## 9. Other rule properties

Beyond `tag` and `name`, rules accept optional properties that opt into specific editor behaviors — bracket matching, smart indent, end-pattern timing. None are required to make a rule "work"; each is an opt-in. The two that come up most often:

### 9.1 `brackets: true`

Marks the rule as a highlighted bracket. Used by CodeMirror to highlight matching brackets:

```yaml
ImageCommand:
  tag: macroName
  name: meta.image.sd
  brackets: true
  begin: '{{#ImageBeginMark}}(?={{SPAN_DOUBLE_BRACKET_TEXT}}*\]\])(?<#ExtraWhitespace>{{DIRECTIVE_SPACE}}*)'
  patterns: [ImageCommandContent]
  end: (?<#ExtraWhitespace>{{DIRECTIVE_SPACE}}*){{#ImageEndMark}}{{#OptionalWhitespace}}
  stopBefore: $
```

Don't set it on rules whose "begin" isn't actually a bracket-style delimiter that should be highlighted.

### 9.2 `applyEndPatternLast: true`

By default a `begin`/`end` rule checks the `end` pattern **before** every inner-pattern iteration — as soon as `end` matches, the rule closes. With `applyEndPatternLast: true`, the rule tries the inner patterns first and only checks `end` if none of them match.

You need this when:

- An inner pattern would _also_ satisfy the end pattern (e.g. inner pattern matches "any whitespace", end pattern is "end of line whitespace"). Without the flag, `end` always wins and you never get inside.
- A rule must consume content the end pattern would otherwise greedily claim.

Real example:

```yaml
LuauTypeofFunction:
  begin: '{{#LuauTypeofFunctionName}}{{LUAU_NAME_END}}{{#ExtraWhitespace}}?(?=[(])'
  patterns: [LuauTypeofFunctionParameters]
  applyEndPatternLast: true
  stopBefore:
    - '{{BEAT}}'
    - $
    - .

LuauTypeofFunctionName:
  tag: function(typeName)
  name: support.function.luau
  match:
    - typeof
    - type
```

The end pattern matches at every position. Checked first, it would close the rule straight after its `begin:`. Checked last, the parameters are read first, and the rule closes as soon as they have closed.

**Rule of thumb:** if you find yourself reaching for negative lookaheads in the end pattern, ask first whether `applyEndPatternLast: true` would let you drop them.

**The limit:** with `applyEndPatternLast`, any inner pattern that matches wins over the end, including at the start of a line. A rule that has to close at the start of the next line (§11.5, "A construct that may go on at the next line") cannot use it when one of its patterns can match there. The two declaration rules (`LuauVariableDefinition` and `LuauSparkdownVariableDefinition`) are such rules: their value patterns would read the next line's call or assignment as another value, so their shared end pattern states where a declaration goes on instead, and stops at `LUAU_DECLARATION_STOP` where a comma's line break reaches a statement. After a trailing comma, the declaration reads an indented value itself, since the line break's rule then ends past the line start; an unindented one ends the declaration at that line's start, and the lowerer carries that line in as the value (`collectLineContinuation`). An unindented `if` there cannot be carried in, since the enclosing block would already have read it as an if statement, and the declaration's line-start end cannot tell a comma's line break from a type's; so the line break's rule reads it as an if expression itself, keeping its comments and line breaks in a `LuauCommaLineBreakGap` scope so that it meets the end of a line only after that value. A define's field (`LuauPropertyDefinition`) is another: its patterns read a key, so the next line's field would be read into a field left at `color =`. Its end is checked first and matches anywhere past the key (`(?!\G)`) that no comment, assignment operator or `:` follows, so the next field starts a rule of its own and the unfinished one has no value.

**A value on a later line (#1247).** An assignment's operator may be the last token of its line, or have only comments after it; Luau reads the value from the next token, on any line. No pattern can tell that from the line it stands on: whether a comment ends the line, or what a multi-line comment closes before, is known only once the comment has been read. So the scope that knows a value is pending is opened at the `=`: right after the operator (`LUAU_AFTER_ASSIGNMENT_OPERATOR`), which may stand in column 0, `LuauAssignmentOperation` reads the line end and any comments with `LuauAssignmentLineBreak`, a begin/end scope that `LuauComment` reads the comments in and that ends at the value's first token, on that line or a later one. The operation stays open meanwhile, so neither tokenizer ever stands at a line end with the value pending, and the statement around it sees a line end only once the operation has closed: `local x = 0 -- note =` ends at its line, since the operation ends before the comment and never stands behind its text (§11.5). On a later line an `if` begins the if expression the operation reads, at any indentation; before any other token the operation ends (`LUAU_AT_LATER_LINE_TOKEN`), and the statement decides: the Luau declaration and reassignment read an indented value and end at an unindented line. This scope exists only in Luau bodies. A narrative declaration or reassignment ends at its line, so it reads its names and `=` with its own rules, `LuauSparkdownVariableAssignment` and `LuauSparkdownAssignmentOperation`: the Luau ones without `LuauAssignmentLineBreak` and without the ends it needs, so an `=` that ends a narrative line is missing its value there (#1906; a block comment carrying a narrative statement on is #1907's). Consumers read the twins as the Luau rules (`explicitRuleNames`), and `luauVariableDefinitionValue.test.ts` holds them together. The same holds wherever `LuauAssignmentOperation` stands (a table field, a `define` property), so an `=` with no value before a `define`'s `}` leaves the `}` to the `define`.

### 9.3 A copy of a rule: `variants:` and `node`

TextMate gives a rule context only through the rules around it: a name in a `patterns:` list means the same rule wherever it is written, so a construct read differently inside one body needs its own copy of every rule between that body and the construct. `variants:` makes such a set of copies (§1.4, "Copies of rules"). A copy follows every later edit of its original and cannot drift from it.

With `node: $original` the copies carry `node: <original>`. The tree parser names every node a rule with `node` builds after that name instead of its own: the rule's node, its `_begin`, `_content` and `_end`, and their `_cN` captures. A copy's tree is therefore its original's, and every reader of the original reads the copy without knowing it exists; only what its replacements build differs. vscode-textmate ignores `node`, and both engines give a copy's tokens the same scopes. A copy that overrides `name` or `tag` keeps its original's node name and takes its own scope and editor colour, as `ParentheticalTextDirective` does for a parenthetical alone on its line, so read a node's scope from its type, not its name. The reachability lint (`no-unreferenced-rule`) and `grammarReachability.test.ts` follow a copy through its original's rules with its replacements.

A define whose header names one of the six config kinds reads its body with copies (`LuauConfigDefineBody` and the member rules below it, down to `LuauConfigDoubleQuotedString`), so a quoted value there colours its shapes (§11.9). A definition's field reads its type with copies (`LuauDefineTypeAnnotationOperation` and the type rules beside it), so a bracket left open there ends at the field's `=` (§11.9).

The full list of rule properties lives in `packages/textmate-grammar-tree/src/grammar/types/GrammarDefinition.ts`.

## 10. Ordering, not lookaheads

When writing a grammar, there will often be situations where multiple rules can match the same input. (Example: a function call `foo()` is also a valid expression — both `FunctionCall` and `GenericExpression` could match it.) You need a way to tell the parser which one should win.

There are two ways to disambiguate, and one is much better than the other.

- **Rule order (good).** Within a `patterns:` list, the parser tries each include in declaration order and uses the first that matches. Put the more specific rule before the more general one and the right one wins.
- **Lookaheads (bad).** Lookaheads can make a general rule "step aside" when a more specific rule would also match. They work, but they're regex-heavy, hard to read, easy to break, and require the general rule to know about every specific rule that might compete with it — a maintenance nightmare.

**Rule of thumb: reorder first, lookahead only as a last resort.**

Bad — disambiguate with a lookahead:

```yaml
ExampleExpressions:
  patterns: [ExampleExpression, ExampleCall] # the first also matches `foo()`, so the second needs a lookahead to win

ExampleExpression:
  match: '{{LUAU_IDENTIFIER}}'

ExampleCall:
  match: '{{LUAU_IDENTIFIER}}[(][)]'
```

Good — reorder:

```yaml
ExampleExpressions:
  patterns: [ExampleCall, ExampleExpression] # most specific first, then the general fallback

ExampleExpression:
  match: '{{LUAU_IDENTIFIER}}'

ExampleCall:
  match: '{{LUAU_IDENTIFIER}}[(][)]'
```

**The wider lesson:** the order of the names in a `patterns:` list is a parsing decision. Specific before general, statement before expression, declaration before reassignment. When grammar rules conflict, almost always the fix is to reorder, not to add a lookahead.

### 10.1 Structural fixes come in more shapes than "reorder a list"

"Reorder, don't lookahead" extends past the literal act of reordering items in a `patterns:` list. Before reaching for a lookahead, walk through this menu of structural alternatives:

- **Reorder a `patterns:` list.** The base case above.
- **Split a rule into narrower rules and include each separately.** If a `Switch` rule (e.g. `LuauKeyword`) is matching a keyword in contexts where that keyword should be a structural boundary instead, the answer is usually to _take the keyword out of the Switch_ and re-include it from a narrower rule that only fires in the contexts that should actually tokenise it. Example from this codebase: `then` / `else` / `elseif` are scope-enders for `if`-blocks, so they live in `LuauTernaryKeyword` (included only by `LuauTernaryExpression` for inline-ternary highlighting) rather than in the general `LuauKeyword` bag that every expression rule picks up. The split makes the keyword _structurally unavailable_ where it shouldn't tokenise — no lookahead, no maintenance trap.
- **Let an `end:` pattern carry the load.** A scoped rule that needs to stop at a specific token (`then`, `do`, a closing delimiter) should bound itself in its own `end:` pattern. Adding a lookahead to a sibling rule's `begin:` to "make room" for the terminator is doing the parent's job in the child's regex.
- **Tighten what a variable matches.** If an `IDENTIFIER`-style variable is greedily eating a keyword, exclude the keyword from the variable's definition (§10.2's `LUAU_IDENTIFIER` is exactly this). The exclusion lives in one place; every rule that uses the variable benefits.
When you find yourself writing a lookahead, run through this list first. The lookahead is the last resort, not the first reach.

A child that opens only right after its parent's keyword (`layout NAME`, `component NAME`, `if COND`, `for COND do`) begins with `\G`. The parent's begin takes the keyword, and the parent tries its whole patterns list again at every position of its body; `\G` holds only where that begin ended, so the child opens there once, and never over the body's tokens, before `do`, or at a character a condition cannot read. Both engines read `\G` alike: it holds at the end of the innermost open scope's begin, returns to the enclosing scope's when a scope closes, and holds on a later line only at its start, and only while the open scope's begin took its own line break. A header name also reads past block comments that close on its line (`layout --[[ note ]] banner {`, #1343). Once a comment rule has read a comment the position is past the anchor, so the parent's begin takes the comments itself, after the whitespace that follows the keyword: `(?<#LuauComment>{{LUAU_LEVEL_BLOCK_COMMENT}}+)?`. The begin then ends at the name's first character, and the name rule (`LuauLayoutNameHeader`, `LuauComponentNameAndInheritance`, `LuauTypeFunctionName`) begins with `\G` alone. `LuauDefine`'s begin goes on to take the name and its parents itself (§8.1). The whitespace keeps its own `OptionalWhitespace` capture, which Format Document reads as the separator after the keyword. The tree parser gives every top-level capture a node even when it matched nothing, so a header without a comment has an empty numbered node there. The comments' pattern matches each comment's close with a label for its own level, as `LuauBlockComment`'s end does, so the begin never stops at a close of another level and reads the comment's text as code. `LUAU_STRUCTURE_NAME_AHEAD`, which decides whether the keyword opens a header at all, looks past the same comments, and `LuauFunctionDeclarationName` reads them with a lookbehind (below). A lookbehind holds no lookaround in VS Code's regex engine, so `LUAU_PLAIN_BLOCK_COMMENT` spells `LUAU_BLOCK_COMMENT_ON_LINE` without one: for each level up to three, the same limit, its text takes a `]` only together with the next character when that character does not go on to the level's close, and may end with the part of the close a longer close holds (`--[=[a]]=]`). So it closes only at brackets of its own level, and never runs past one comment's close into the next. A comment of level four or more (`--[====[c]====]`) is read only when its text holds no `]`, so it too closes at its first close, and that close's level is not checked against the opening's, since a lookbehind holds no backreference. The costs that remain: a comment that spans lines between the keyword and the name hides the name, since a begin and a lookbehind each read one line, and so, where `LUAU_STRUCTURE_NAME_AHEAD` decides whether a header opens and in `LuauFunctionDeclarationName`'s lookbehind, does a comment of level four or more whose text holds a `]`, a documented limit. A condition begins before such a comment and reads it (fixture flow/for-comment-before-condition).

A ternary's clause `elseif` (`if a then 1 elseif b then 2 else 3`) opens `LuauTernaryElseifClause` (and its explicit twin), whose begin takes the keyword and whose only pattern is the condition, so the condition begins with `\G` after `elseif` as it does after `if`. The clause tries its end after its patterns (`applyEndPatternLast` with `end: (?=$|.)`), so it ends as soon as the condition has closed or has declined to open, before a line end or `then`, and leaves the rest of the ternary to it as before. The readers of a ternary's clauses (`tryLowerInlineConditional` in `lowerDisplay.ts`, `missingIfExpressionPart` in `ValidationAnnotator.ts`, `reportInlineIfReading`, and `isIfExpressionKeyword` in `readLuauAst.ts`) find the keyword and the condition inside the clause. Two keyword lookbehinds read context rather than a parent's begin, and stay: `LuauFunctionDeclarationName`, which `LuauAccessPart` also includes, where `\G` would hold at the first name of every access path; and a conditional alternator's condition (`LuauConditionalAlternatorCondition` and its explicit twin), whose head rules (`LuauAlternatorHead`, `LuauAlternatorLineStartHead`, `LuauSparkdownExplicitAlternatorHead`) also open after a sequential keyword, where `\G` would read the comment in `queue -- note` as a condition. So do the two `until` conditions, whose keyword the repeat loop's end takes: a closing scope restores the enclosing anchor, so no `\G` holds after it.

`LuauFunctionDeclarationName` keeps `(?!{{LUAU_ACCESSOR_OPERATOR}})` too, which leaves a dotted or method name (`function a.b()`, `function a:m()`) to `LuauBlockBody`'s access path, where `LuauPropertyAccessor` and `LuauFunctionAccessor` read its parts and `lowerLuauFunctionDefinition` reads it as a path. Tried first, the access path would also take a plain name, which must stay this rule's; `a` in `a.b` and a plain name are the same identifier, so no tightened variable separates them; and a name has no end that could stop before a `.` it has not reached. Only the character after the name tells the two apart.

`INLINE_LEADING_GLUE` excludes the opening `..` of an inline glued alternator with a lookahead (`BUNNY: .. queue | Hi | Hello ..`), and `\G` does not replace it. The mark is the last capture of the inline display rules' begins (`InlineTitle`, `InlineHeading`, `InlineTransitional`, `InlineWrite`, `InlineDialogue`), because the display lowerer reads `LeadingGlue` from `<rule>_begin` (`leadingGlue` in `lowerDisplay.ts`). Read from the body instead, behind `\G`, it would still have to refuse the alternator's `..`, since the alternators are read inside `LineEnd`, which the body tries after it; tried after `LineEnd` it is never reached. `LEADING_GLUE` cannot refuse the mark by itself, since `.. Wait.` is leading glue.

Both dialogue begins read their cue with `DIALOGUE_CHARACTER_HEAD`: leading directives, then the name's characters. A leading directive holds no closing bracket and reads a backslash as plain text, which is how the interpreter reads the cue's directives when it closes each at the first closer; each character then has one reading, and an unclosed opener is given up without trying every split. Two bounds keep the cue from reaching past where a dialogue begin ends it. No character of a directive may begin the cue's separator (`DIALOGUE_CHARACTER_SEPARATOR`, an unescaped colon followed by whitespace, a tag or the line end). Directives followed by a tag, or by another directive the cue can read, lead no cue through the directives branch. When a mixed picture and sound line's tag holds a variant colon, as in `[[show a:night]] ((play rain)) # note: later`, the name characters cannot pass the variant's colon either, so the line stays an `ImageAndAudioLine`. When no directive holds a colon, as in `[[show a]] # note: later` or `[[open hud]] ((stop music)) # note: later`, the name characters reach the tag's colon and the line is dialogue, as it is on main; `DialogueCharacter` then splits the directives from the name `# note`. Trying `AssetLine` before the dialogue begins would settle every tagged line by order, but it would also take those lines from dialogue. An opener the cue cannot read, such as `[[RADIO` in `[[show a:night]] [[RADIO as ada: Incoming.`, does not refuse the directives before it, so it begins the name. `DialogueCharacter` splits the cue the same way, and the compiler reads the cue from those nodes (`readCueNode`). The leading-directive tests check that each leading directive tokenizes as the same directive does on its own line. Reading leading directives this way has three consequences:

- A directive whose text holds the separator leads no cue. In `[[show a # note: later]] ADA:` the begin ends the cue at the annotation's colon, as it would for any cue. Escape that colon (`note\: later`) to keep the directive.
- An audio directive holding a lone `)`, such as `((stop music # x) y))`, is no directive on an asset line, so it leads no cue either.
- A `[[` inside a directive's text is text, so `[[Draft [[show a]] ADA:` reads the leading directive `[[Draft [[show a]]` and the name `ADA`, as the line `[[Draft [[show a]]` reads on its own.

After its directives the head holds the name's characters (`DIALOGUE_CHARACTER_NAME_CHARACTER`, which hold no `(` and no unescaped colon) and closed brackets, and **a cue's brackets close before its colon**. A bracket's characters (`DIALOGUE_CHARACTER_PAREN_CHARACTER`) are any but an unescaped colon that could end the cue, so `BUNNY (at 10:30): Hi.` is a cue, and `BUNNY (Score: 42)` is text with a bare `(text)` directive in it. Brackets nest once: `HERO (sighs (deeply)):` is a cue, and `BUNNY (a (b (c))):` is not. The head may start with a bracket, as in `(V.O.) BUNNY:`, but not with `((`, which opens a sound: a `((...))` the cue can read is one of its leading directives, and `((stop music # wait) here)) ADA:` is no cue. The head's last part keeps `BUNNY (quiet: hello` a cue while the author has yet to type the `)`: after a name, a bracket may stay open at the colon when no `)` follows on the line.

> **Debugging anecdotes that motivated this section.**
>
> _The `then` case (split a Switch rule)._ A multi-line `if` block in scene context wasn't parsing — `then` was being consumed by `LuauKeyword` (inside `LuauExpression`) before the surrounding `LuauIfBlockCondition`'s `end:` pattern could see it. The first instinct was `(?!then\b)` inside `LuauKeyword` — a textbook anti-pattern. The right answer was the second bullet above: split `then`/`else`/`elseif` out of `LuauKeyword` into a narrower `LuauTernaryKeyword` rule, and re-include only from the inline-ternary expression where those tokens are genuinely keyword-shaped.
>
> _The `queue` / `cycle` / `chain` / `shuffle` case (structural words are names)._ These sequential-alternator keywords, the conditional ones (`match`, `plural`), the tree keywords (`layout`, `component`) and `continue` are not reserved in Luau, so they are names wherever their construct's shape does not follow (#984). A tree keyword's begin carries its shape: it opens only before a name (`LUAU_STRUCTURE_NAME_AHEAD`). The declaration words are not reserved in Luau either, and carry the same shape (I-1328): `define` opens a define before its name (`LUAU_DECLARATION_NAME_AHEAD`, which also lets `LuauAccessPath` read it as a name anywhere else; `const` is a keyword to `LUAU_TERMINATOR_KEYWORDS` and `LuauConstKeyword` only there too, so `const .x = 3`, `const["x"] = 3` and `a + const + 1` read the name, #1432), and in Luau code `store` and `const` begin a declaration only before a name or `function` (`LUAU_CODE_SCOPE_MODIFIER` in `LuauVariableDefinition`, and the list's `LUAU_DECLARATION_STOP`). A `define` with no name it can read is a define only in a narrative body, whose statements reach `LuauDefine` first, so a top-level define written without its name or with a quoted one is still one its validation reports (`LUAU_DEFINE_WITHOUT_NAME_AHEAD`). Pure-Luau bodies (`LuauBlockBody`) try `LuauDefineAsName`, and expressions `LuauDeclarationWordAsName`, before their declarations, which read it as the name, whatever its column. So in a function body `local store = 1`, `return define`, `define()`, `define "abc"`, `define.x = 1`, `{store = 4}` and `local a,` then `const = 1, 2` read names and the function keeps its `end`. The token that decides is the one right after the word, which the begin sees, so no candidate is needed. The line's end or a comment after `store` or `const` hides that token, so the context decides, not the word's place on its line: where a statement begins (the dispatch through `LuauControlBlock`'s declarations), the word begins its declaration (`store` then `tally = 2` on the next line, `store --[[ note` then `]] tally = 2`, `LUAU_DECLARATION_NAME_HIDDEN_AHEAD`), which the converter reads as a store only when a name or `function` follows, and otherwise as the name (`store --[[ c`, then `]] = 3`; `luauCodeStore` in `readLuauAst.ts`; `const` by its contextual `const`), and where an expression stands, `LuauDeclarationWordAsName` reads it first as the name (`return` then `store --[[ note`, `local a,` then `const --[[ note`). A define's block cannot be read again once it has taken its closer, so in Luau code a define opens only before a visible name, and a `define` before a comment is the name (`define --[[ c`, then `]] = 3`). The narrative-body declaration rules (`LuauSparkdownVariableDefinition` and its explicit twin) keep their begins. A Luau alternator's word is decided after the grammar, as the next paragraph describes. `continue` is a statement only where one begins, in `LuauDeclarations`, which `LuauExpression` does not reach (it reaches `LuauExpressionDeclarations`), and only as Luau reads it (`LUAU_CONTINUE_STATEMENT_AHEAD`: not before `=`, `,`, a call or an index). So `local y = queue`, `if match then` and `{continue}` read names, and a zero-width condition no longer opens after a keyword nothing follows (#1102).
>
> _The alternator's word (I-1310)._ In Luau code, whether `queue`, `cycle`, `chain`, `shuffle`, `match` or `plural` opens an alternator or names a value is not decided by the grammar. A scan of the rest of the line for a `|` misjudged every input it had not been taught: an unrelated `|` later on the line, a cast's union, a `|` in a quoted string, in a long string and in a long string of level 4 or more that holds a lower-level closer (`queue([====[a]=]|b]====])`), which no grammar variable can match without a back-reference, and a call of a local named `match` (`match(1)`, I-1304), which took the function's `end`. The grammar now opens a **candidate** at the word, `LuauConditionalAlternatorBlock` or `LuauSequentialAlternatorBlock` in an expression (and their `LuauSparkdownExplicit*` twins) and `LuauConditionalAlternatorLineStart` or `LuauSequentialAlternatorLineStart` when the word begins its line, in a body or inside a bracket, and opens the candidate's arms, `LuauAlternatorArms`, at a `|` at the word's own level. The arms hold the separators and the arm bodies and take the `end`; the candidate owns no closer. **The single decider is `opensAlternator` (`compiler/syntax/alternators.ts`): a candidate is an alternator exactly when it holds an arm separator, in a `LuauAlternatorArms` node or as the first arm's separator its head took (`headSeparator`, I-1408).** It rests on one invariant: a `|` at the word's own level is never valid Luau. Luau has `|` only in a type, and the grammar reads a type (a cast, an annotation), a string of any level (`LuauMultilineString` matches its own level with a back-reference), a comment and a bracket whole, so the `|` the arms open at is always an arm separator, and the local scope need not be read. The converter reads a candidate that holds an arm separator as one Sparkdown expression and one that holds none as Luau, through its children, so `match(1)` is a call of `match`; the lowerer, the validation and semantic annotators, the formatter's inline test and the lints ask the same predicate. A table written right after a conditional word's condition (`plural(n){one="is",other="are"}`) is no alternator's arms: it is Luau's call with a table, and the formatter leaves it as written. The grammar reads no further than the token after the word: a token that carries a name on (`LUAU_EXPRESSION_GOES_ON`: an operator, a separator, a closer, a reserved word, `.`, `:`, `=` or an index's `[`) leaves the word to `LuauAccessPath`, and so, in an expression, does a line end or a comment (`LUAU_ALTERNATOR_CANDIDATE_AHEAD`; `LUAU_ALTERNATOR_LINE_START_AHEAD` for the line-start rules, which a line-start `match` or `plural` also opens before any token an expression can begin with, so `match true` and `match not x` keep their block form, `LUAU_CONDITIONAL_LINE_START_AHEAD`). An index's `[` (`LUAU_INDEXER_START`) names the word in a story's own alternator rules too, as a member's `.` does (`LUAU_SHARED_ALTERNATOR_NON_MEMBER`, `LUAU_STORY_CONDITIONAL_ALTERNATOR_NON_MEMBER`): no expression begins with a lone `[`, so no head does, and `queue[1] | a end` is an index followed by a stray bar, as it is after any other name. A long string's `[[` or `[=[` begins a value, so it still begins a head (`match [[k]] | k => 1 end`). A candidate in an expression ends at its line unless its arms opened on it. A line-start candidate goes on past its line, through blank and comment lines, to arms that begin a later line (`match n`, then `| a => ...` lines and `end`, or `return (`, then `chain` and its arms), and ends at the first line that begins with anything else (`LUAU_LINE_WITHOUT_ALTERNATOR_ARMS`), so `match(1)` leaves the function its `end`. Every candidate ends right after its arms' `end` (`LUAU_AFTER_ALTERNATOR_ARMS`) and before a closer it does not own. Its value ends the same way before the `then` or `do` of the header it stands in, so in `if queue(1) then` and `for i = 1, queue(1) do` the header reads its own keyword, and before a word that begins the next statement on its line, so `queue(1) break` keeps its `break` (`LUAU_AFTER_CANDIDATE_KEYWORD`, I-4019). A block comment before either word is left outside the candidate with it. An `if`, a `continue`, a declaration, an attribute, an assignment or a call begins that statement too (`local v = queue(1) if v then ... end`, `queue(1) s = 3`, `LUAU_STATEMENT_AFTER_CANDIDATE`), except where a value is still to come: right after the alternator's word (`match if a then 1 else 2` at a line's start, then its `| ...` lines), after a `::` whose type a comment stands before, after a member's `.`, or after the `[` of an index that a comment parts from the word. An operator reads its operand inside its own rule, comments and all, so no list of the ways a value can end is needed there. A call right before a `|` at its own level is an alternator's head, so as the last thing in an arm it is written in parentheses (`| 0 => (queue(1)) | ...`). Known limit: such a statement on the line where a long string or block comment from an earlier line closes (`queue[[`, then `text]] if a then ... end`) is read as part of the call's candidate, since that line does not show whether its `]]` closes a string, which is a value, or a comment. The line does show whether it holds the closer's opener (`LUAU_EARLIER_LINE_COMMENT_END_BEHIND`); a comment whose text holds one (`match --[[`, then `see [[a ]] if b then 1 else 2`) is taken for a string of that line, and the head ends there. A `;` before the `if` or a line break ends the call there. The candidate reads the word's bare argument, a string or a table, as its own value, so the members and indexes after it are read by `LuauChainedPropertyAccess`, which finds that argument in the text behind it on the line (`LUAU_WORD_ARGUMENT_BEHIND`, `queue[[x]][1]`). Known limit: in a header, an index is not read as part of the call after a long string over several lines or one whose text holds a close of another level (`queue[==[a]=]b]==][1]`), after a string that follows an argument in parentheses (`cycle(1)[[b]][1]`), or after a comment (`match(1)--[[c]][1]`). None of this holds right after a separator the head took (`match match(x) | a => 1 end| b => return 2 end`), where the word begins the first arm. A stray `then` or `do` (`LUAU_CANDIDATE_STRAY_KEYWORD`) heads no block, so the candidate keeps it and its arms, and the error names that one word: one right before a `|` (`match x then | ... end`), and one that ends a line holding only the word and a name, path or number (`match x then`, then its `| ...` lines), since Luau reads no value in two such words. `match(x) then` at a line's start is a call that a header may go on with from the line before, so there the header's reading stands. Its only children are its head and its arms: the head (`LuauAlternatorHead`, `LuauAlternatorLineStartHead` for a line-start candidate, and the bounded twin) holds the condition, a call's arguments or a first value, and never ends right after its own text. Before the arms' `|` it takes the whitespace, or ends right before the `|` where no `end` stands against it (`LUAU_ALTERNATOR_HEAD_BEFORE_ARMS`). Where one does (`match match(x) | a => 1 end| b => 2 end`, or a function value's `end`), the head takes the `|` itself, with what `LuauAlternatorSeparator` reads after it (the whitespace and the first arm's key, `b =>`), as that separator, and the arms open right after it (`LUAU_AFTER_HEAD_SEPARATOR`, I-1408). TextMate keeps no state that tells the inner candidate, whose arms just took that `end`, from the outer one, whose head holds it: both are the same rule and see the same text there, so only text the head consumes can keep the outer candidate's end (`LUAU_AFTER_ALTERNATOR_ARMS`) from reading that `end` as its arms'. Where that first arm is empty, the candidate does not end before it: before the arms' own `end` (`end| end`), and in the Luau rules before the line's end, past which the arms go on, its end steps aside (`LUAU_EMPTY_ARM_AFTER_HEAD_SEPARATOR`, through `LUAU_CANDIDATE_END` and `LUAU_LINE_START_CANDIDATE_END`; in an `&` line's copies `LUAU_EMPTY_ARM_END` is the `end` alone) and the arms open there. Before a closer, a separator or a bounded line's end (`{cycle match(x) | a end|}`), arms that opened there would end where they opened, which vscode-textmate stops the line on, so the candidate ends and holds no arms, and `opensAlternator` counts the separator its head took as its one empty arm. The arms never open inside a head, and the readers of a candidate's arms start its first arm from the separator its head took (`headSeparator`, `lowerArms`, `reportAlternatorValue`), so the two spellings read alike: code after the alternator on its line (`local v = match match(x) | a => 1 end| b => 2 end local after = 7`) is the code around it in both. A line-start head ends at the start of the first line that is neither blank nor a comment (`LUAU_LINE_AFTER_ALTERNATOR_HEAD`), and anywhere else it ends where the candidate does. So the `end` the candidate's end follows is its own arms', never a comment's last word (`match n -- end`) or the `end` of an alternator in its condition (`match match(x) | a => 1 end | b => 2 end`), which closes that inner candidate alone. **Highlighting lag:** a TextMate rule cannot know at the word whether arms will follow, so the word carries the alternator keyword's scope (`keyword.control`) wherever a candidate opens; the `SemanticAnnotator` emits a `variable` or `function` token over the word of a candidate that holds no arms, which both editors apply over the TextMate scope, and none over an alternator's word. Until the first semantic-token response arrives, a candidate without arms (`match(1)`) shows the keyword's colour.
>
> _A story set's form (I-2501)._ A story `match` or `plural` is a one-line set or a multi-line set, and no rule decides which at the keyword, since only a bar after the value on the keyword's line tells them apart (#2498) and finding where a value ends takes Luau's own string, comment, bracket and number rules. `LuauSparkdownConditionalAlternatorBlock` opens at the keyword. Its patterns try `LuauSparkdownAlternatorArmLines`, then `LuauSparkdownSingleLineAlternatorArms`, which takes a bar right after the keyword, then `LuauSparkdownConditionalAlternatorHead`, which opens right after the keyword (`\G`) and reads the value with `LuauConditionalAlternatorCondition`, the same rule every reader of the value reads. **A bar right after the value, on the line where the value ends, makes a one-line set.** For a value on one line that is the keyword's line (#2498). A value that spans lines (a long string, a block comment, a bracket) and is followed by a bar on its last line also makes a one-line set, since no rule can tell after the value's own line break that the keyword's line has passed without reading the value's text. A line that begins with a bar always begins an arm line: a value operator waiting for its operand (`match x +`, then `| 1 => ...`) ends at that line's start (`LUAU_ARM_LINE_AHEAD`), since no operand begins with a bar, and a path goes on past the block comments on its line before its accessor (`player --[[c]] . mood`, `LUAU_PATH_BLOCK_COMMENTS`). **Known limit:** a block comment spanning lines between a name and its accessor still splits the value, since the path's end looks ahead through the comment on one line only. The head ends before that bar, where the one-line arms open, or takes the line break after the value, after which the arm lines open at the next line's start and hold the arm lines. A value's own rules end before a bar, since a bar at the value's level is a separator (I-1310's invariant); the ternary (`LuauTernaryExpression` and its explicit twin) ends there too. The one exception is a type cast, whose type reads a bar as a union (`match mood :: string | happy => A. end`), so a value that ends in a cast needs brackets on one line. The set takes the `end` itself after either; the one-line arms take the space before it, and the set's other end at a line end (`(?!\G)(?!^)(?={{NL}})`) is never the keyword's own or the head's, only the one-line arms'. **The single decider is `isOneLineStorySet` (`compiler/syntax/alternators.ts`): a story set is one-line exactly when it holds `LuauSparkdownSingleLineAlternatorArms`;** `storyAlternatorArms` and `storyArmsContent` give its arms to the lowerer, the formatter's inline test, the screenplay's separators and the keyword help. In an arm of a one-line set, `LuauSparkdownSingleLineConditionalAlternatorBlock` opens where its condition does (`LUAU_EXPRESSION_START`), holds the same one-line arms when a bar follows the value, and otherwise ends after the value with no arms, which the lowerer reports as a set that needs an arm. A one-line set whose bare value is not a name, a dotted name or a number holds its arms like any other, and the lowerer asks for brackets around the value (`oneLineValueNeedsBrackets`, `lower/display/alternators.ts`), the one place that limit lives (#2489, #2503).

> _An option's end (I-1470)._ In Luau code an option holds the statements of `LuauArmBlockBody` (§11.5) and a value, and ends at the next `|` or at the alternator's `end`. A `;` separates two of its statements (`cycle | local a = 1; a | 2 end`), and `armParts` reads it with the statement or the value before it. A `,` or a closer ends the arms too, as in `f(cycle | a | b)`, where the `end` may be left out. An `if` begins both a statement and a value, and the option holds either. `LuauArmValueTernaryExpression`, a copy of `LuauArmTernaryExpression` that `LuauAlternatorArms` tries before `LuauArmBlockBody`, opens where the rest of the line shows a value (`LUAU_ARM_VALUE_IF_AHEAD`): text after `then` or `else` that no statement begins with, or no `end` of the `if`'s own before the next `|`, a closer or the line's end. Where the only `end` could be the `if`'s or the alternator's (`cycle | 1 | if c then f() else g() end`), it is the alternator's when the alternator's word is on that line without beginning it and the line is whole after the `end`: the closer of the bracket around the alternator, an operator or other statements follow, with no `|` or `end` left over (`LUAU_ARM_IF_AFTER_LAST_END`). An alternator that begins its line is a statement, whose options go on over the lines after it, so there the `end` is the `if`'s. Every other `if` is `LuauIfBlock`'s. Known limits: a value `if` of two calls is read as a statement, and is written in parentheses, where it ends the last option of an alternator inside another one's option (`cycle | cycle | 1 | if c then f() else g() end | 2 end`) or follows a block that ended in the same option (`cycle | 1 | if a then b() end if c then f() else g() end`); the line does not show what comes after a `then` that ends it, so a value written that way (`| if c then`, then `1`, `else` and `2` on their own lines) is read as a statement, and is written in parentheses; a comma that ends the line goes on with a statement's list of targets, so a value `if` that could be a statement is closed by the alternator's `end` before it (`{ cycle | if c then f() else n end,`, then `3 }`).

> _An option's name (I-1507)._ Only `match` and `plural` options have a name. Their separator, `LuauAlternatorSeparator`, reads it with its `=>` (`LuauAlternatorAssignmentOperator`): a word is a `LuauAlternatorAssignmentName`, and a number, quoted text, `true` or `false` is a `LuauAlternatorKeyValue` holding the literal's own node, with a number's `-` as a capture of its own so that no arithmetic rule is reached from a scene's code. `=>` is the only marker (`LUAU_ALTERNATOR_ARROW`), so an `=` after a bar has no meaning of its own: `| n = 2` and `| n == 2` are read as the same text is read anywhere else in that place, and name nothing. A `match` option that names nothing is an error the lowerer reports at that option (`lowerSparkdownConditionalAlternatorBlock.ts`). `queue`, `cycle`, `chain` and `shuffle` include `LuauKeylessAlternatorSeparator`, which builds the same node and reads the bar alone, so what follows the bar is read by the option's own body, as the same text is anywhere else in that place. Their arms and heads in Luau code are copies, the set `LuauKeyless` (§9.3), whose head reads the bar without a name too (`LUAU_HEAD_SEPARATOR`). A divert mark with no target in an option read as Luau is a `LuauEmptyDivert`, tried before the body, whose arithmetic rule would otherwise take the `-`. An assignment or a declaration ends before a `|` (the `{{WS}}*[|]` in its `stopBefore`), so on one line the next option's separator is read by the arms; outside a set the body around the statement reads the bar as an unread token.

### 10.2 Recognise lookahead-shaped thinking

Before you reach for any fix, notice when your _description_ of the problem already implies a lookahead. These verbal framings are warning signs:

- "Match `X` **only when followed by** `Y`."
- "Match `X` **except when next to** `Z`."
- "Match `X` **unless we're inside** `<context>`."
- "Match `X` **but not when it looks like** `Y`."

They read naturally — that's how people describe disambiguation in English — but each one translates directly into `(?=...)` / `(?!...)`. If your problem statement sounds like one of these, you've already half-written the wrong fix.

**The reframe.** Drop the "only when" / "except when" qualifier and ask the symmetric question instead: _two rules can both match this input — which one should the parser try first?_ That lands on ordering, which puts §10.1's menu (reorder, split a rule, end-pattern, tighten a variable) back in reach.

The same translation applies at review time. A diff that adds a `(?=...)` or `(?!...)` deserves the question: _what is the rival rule, and could we reorder so this rule doesn't have to know about it?_ Either there is one and the lookahead is removable, or there isn't and you've learned something concrete about the actual constraint.

Sometimes the constraint is a language decision no rule can make. Top-level attributes are the example (#1924, deciding the question #921 left open). For four review rounds, a lookahead tried to tell story text that begins with `@` from a function's attributes, by finding the function after them on the line. That meant reading every string, comment and long bracket in an attribute list. Each correction missed another lexical form, and one matched in exponential time. The maintainer then decided that a top-level line beginning with an attribute (`@` glued to a name or to `[`) is Luau wherever its function stands, and that story text may not begin with an attribute.

`LuauFunctionAttributes` now opens at the attribute and holds the function wherever it follows. When no function follows, it ends at the next other token, where Luau reports the missing function. The only check left is a fixed one after the name, `LUAU_ATTRIBUTE_LINE_START`. An unspaced write whose target is one word of letters, digits, `_`, `.`, `#` and `-` (`@hud: text`, `@hud.panel: text`, `@hud#left: text`) stays a write, since Luau never follows an attribute with one of those marks or a `:`. Any other unspaced write target needs the spaced form (`@ my target: text`). The rule is the same wherever a line of story can stand: in a scene or a branch, in a block (`LuauSparkdownBodyStatements`), in an option of an alternator and in `choose` (`LuauSparkdownChooseBlock`, `LuauSparkdownChooseThenClause`).

---

# Part V — Patterns the codebase uses

This part covers three sets of patterns that come up everywhere in the existing grammar. §11 covers indentation-sensitive blocks (the workhorse pattern). §12 covers the whitespace-class taxonomy the formatter cares about. §13 covers the LuauX / LuauSparkdownX pairing that lets the same construct work in two different contexts.

## 11. Indentation-sensitive blocks

Sparkdown is indentation-significant in many places (block dialogue, block action, etc.). TextMate grammars are line-oriented and don't directly understand "an indented block" — but the engine **does** support back-references in the end pattern, which gives us exactly what we need.

### 11.1 Capture the indent, end when indentation drops

**Goal:** parse a block-dialogue construct (`@NAME:` followed by an indented body) so the indented body is _inside_ the block node, and the first non-indented line ends the block.

**Source:**

```sparkdown
@NARRATOR:
  Hello.
  How are you?
This is a new line outside the block.
```

**Tree (relevant portion):**

```
BlockDialogue [0..…]              ← contains the body lines
 ├─ BlockDialogue_begin [..]      ← `@NARRATOR:` header
 │   ├─ OptionalWhitespace        ← leading WS (position-detected as indent)
 │   ├─ ...character name pieces...
 │   └─ ColonOperator: ":"
 ├─ BlockLineContinue [..]        ← "  Hello."
 ├─ BlockLineContinue [..]        ← "  How are you?"
                                  ← block ends HERE (no `end` token)
This is a new line outside…       ← sibling of BlockDialogue
```

**Rule**, cut down to its shape and with made-up names:

```yaml
ExampleBlock:
  begin: ^(?<indent#OptionalWhitespace>{{WS}}*){{#ExampleMark}}{{#ExtraWhitespace}}?$
  patterns: [Newline, BlockLineContinue]
  stopBefore: ^(?!$)(?!\k<indent>{{WS}})

ExampleMark:
  match: ':'
```

Reading the stop:

- `^` — only at the start of a line.
- `(?!$)` — but **not** if the line is empty.
- `(?!\k<indent>{{WS}})` — and **not** if it starts with the text that `indent` labels, followed by more whitespace.
- `\k<indent>` is a **back-reference** to the part of the begin pattern labelled `indent` — the leading indent the block opened at.

In plain English: "this block stays open as long as every following non-blank line is indented deeper than the line that opened it." The first line that is not ends the block (and crucially, doesn't consume that line — the parent rule gets it).

This is the **canonical way** to express "indented block" in a TextMate grammar. Every block construct in sparkdown that needs indentation scoping (`BlockHeading`, `BlockAction`, `BlockTitle`, `BlockWrite`, `BlockTransitional`, `BlockDialogue`) uses this shape when it opens at a line's start, and shares its stop (`BLOCK_DISPLAY_END`, which also lets a line that begins with a comment stay). **Copy it; don't invent variations.**

**A block that opens after other text on its line (I-4054).** A cue or mark that ends its line also opens a block after an arm's `|` or `=>`, after `then`, `else`, `do` or `repeat`, after a comment, and after `choose` and a block's `end`. It does not open after a `label` on the same line, whatever the label's name (`label friend GUIDE:`, `label choose GUIDE:`), or after more than 40 blanks. Without such a block, the `Inline*` rule of the same mark would read a line with no text. The lines after such a block are often indented past the line it opened on, so that line's indent cannot end it:

```sparkdown
cycle
  | GUIDE:
      Welcome.
    Narration.
  | Other.
end
```

The first line under the cue sets the block's indent instead, and a line indented less than it ends the block. A begin cannot see the next line, so `MidLineBlockDialogue` and its siblings (each a copy of the `Block*` rule of the same mark, whose node name it keeps, §9.3) read only the cue's line, and these rules read the rest:

- `MidLineBlockBody` begins at the line break after the cue and captures the indent of the cue's line. Until the block has a line, `\G` holds at each line's start, and a line no deeper than the cue's line ends the block without any.
- `MidLineBlockLines` begins at the first line that is not blank and holds more than comments, and captures its indent in a lookahead. It ends before a line that lacks that indent. `\G` no longer holds there, which ends the body and the block too.
- `MidLineBlockCommentedBody` takes the place of `MidLineBlockBody` where the cue's line ends in a comment that runs on to a later line. It begins at that comment and captures the indent of the cue's line there, since no later line holds it. A line no deeper than the cue's line ends the block.
- `MidLineBlockCommentLines` does the same for a block whose first text follows a comment of several lines, on the comment's last line. It begins at the line the comment starts on and captures that line's indent. Each line of text, or later comment of several lines, with the blanks and comments after it, is a `MidLineBlockCommentText`, so that a comment further down can't end the rule. Where no text follows the comment (`MID_LINE_BLOCK_COMMENT_ALONE`), the rule ends and the block still has no line.

A blank line or one that holds only comments, at any indent, neither sets the indent nor ends the block. Every block reads its comments with `BlockLineComment`, which also takes a `//` comment or blanks after a `*/`, so that `BlockLineContinue` does not read them as text. A comment of several lines is judged by the line it starts on (`MID_LINE_BLOCK_JUDGED_LINE`), because the text after it has no line start of its own: one indented less than the block's first line, or before that no deeper than the cue's line, ends the block, as it does for a block that opens at a line's start. One at column 0 stays in the block and gives it no indent, so when the block's first text follows such a comment, the next line of text sets the indent (a known limit). A line with text after a comment (`/* A note. */ Welcome.`) does both, by the indent it begins with, and a line indented further than the first one stays in it. A line that begins with `|` ends the block at any indent, because it may open the next arm. A block of dialogue also ends where `BLOCK_DIALOGUE_STATEMENT_END` says, as one that opens at a line's start does. An option's cue (`* GUIDE:`) is a `ChoiceCue` and an arm of a one-line alternator is plain text, so neither opens a block.

**A `define`'s method (I-1454).** `LuauMethodDefinition` opens at `name(` where a line of a define's body starts, after optional whitespace and block comments that close on the line (`--[[c]] f()`, `LUAU_LINE_LEADING_BLOCK_COMMENTS`, which also reads a comment of level four or more that holds a `]`, at the cost of passing over code between two such comments), or right after a brace body's `{` (`(?<=[{])`, so `define X { f() … end }` opens the method; the begin labels that `{` as `brace`, `LUAU_AFTER_BRACE_BODY_OPEN`, and the line-start stop holds only while the label is empty, so that method ends at its own `end` or before the body's `}`, whatever the indentation of its body's lines). A method's indentation, the one its end compares later lines with, is the whitespace its header's line begins with (`LUAU_LINE_INDENTATION_BEHIND`, the label `indentation`, read behind the name), whatever stands between that whitespace and the name: block comments (`  --[[c]] f()` has the indentation of `  f()`) or the body's `{`. The whitespace right before the name is a separate group that `OptionalWhitespace` formats to one space, and it never decides where the method ends (I-3156). A `name(` after other code on its line (`y = 1; print(1)`) is `LuauBlockBody`'s call statement, since the define's body tries its patterns again at every position, so an unanchored begin would let that call take the `end` of a method on a later line. No pattern on that line can tell a method's header from a call written as a line of the body (`print("x")`). Besides its own `end`, a method ends before any `}` it reaches, which closes the define's body: a table in the method takes its own `}`. A method that begins its line also ends before a code line at its indentation (the define's next member, `LUAU_METHOD_SAME_INDENT_CODE_LINE`), including one that begins with block comments of levels 0 to 8, each read to the close of its own level (`--[[c]] g()`, which then opens its own method), but not before `--[[c]] end`, which is its own `end`; a blank line, or one that holds only a comment, decides nothing. The build tries `end` before `stopBefore`, so the method takes its own `end` before that code-line stop is tried: order, not a lookahead, keeps a plain `end` at the method's indentation from ending it there. Any other line stays in the method: one indented deeper, and one written left of the header that is not `end`, so a body written less indented than its header is still the method's and the formatter indents it (fixture `format/luau/define-methods`). No code line ends a method on the header's line, so its body may be written at any indentation, the header line's included; a member written below a header-line call (`define X { print()`, then `value = 1`) is therefore read into it, since no indentation tells a body line from the define's next member there. A method its body leaves open (an `if` that the method's `end` closes) ends there without its `end`, and reports the official parser's error for the function it stands for, while the define keeps its `}` and the story line after it stays story (I-1402). A candidate that holds no line below its header and takes no `end` is a call, a statement of the define's body; the grammar cannot rename it, so `isDefineMethodCall` (`compiler/syntax/defineSyntax.ts`) decides it from the tree, and the define's lowering reads it as a statement (I-1411). Within the method, Luau's rules decide which block an `end` closes; indentation decides only where the method stops. **Known limits:** indentation is compared as text, so whitespace that mixes tabs and spaces within one line's indentation can be judged deeper or shallower than it looks. A block comment of level 9 or more at the start of a member line is not passed over, so that line ends no method.

### 11.2 Back-references for bracket balancing

The same back-reference trick works for any pair of delimiters that come in matching-length variants. Luau's `--[==[ ... ]==]` block comments (the number of `=`s must match):

```yaml
variables:
  LUAU_LONG_COMMENT_CLOSE: (?<#LuauCommentMark>\])(?<#LuauCommentMark>\k<level>)(?<#LuauCommentMark>\])

repository:
  LuauBlockComment:
    tag: blockComment
    name: comment.block.luau
    begin: '{{#Whitespace}}?(?<#LuauCommentMark>--\[)(?<level#LuauCommentMark>=*)(?<#LuauCommentMark>\[)'
    patterns: [LuauDocCommentTags, LuauBlockCommentContent, Newline]
    end: '{{LUAU_LONG_COMMENT_CLOSE}}{{#OptionalWhitespace}}'
```

`\k<level>` in `LUAU_LONG_COMMENT_CLOSE`, the variable the comment rules' ends share, back-references the `=*` that the begin labels `level`. For a well-formed `--[==[hello]==]`, the back-reference forces the parser to close on `]==]` (two `=`s — matching the begin) and not on `]=]` (one) or `]]` (zero).

> **Caveat (same property as §3.1, viewed differently):** once `--[==[` matches as begin, the parser commits to `LuauBlockComment`. A source like `--[==[hello]=]` does not "fail to match" — `hello]=]` and everything after it is consumed as body text until the parser finds `]==]` somewhere ahead (or hits end-of-file and emits an incomplete scope, §3.2). A `Scoped` rule that opens _will_ close somewhere, and how aggressively it eats input depends entirely on what the `end` pattern matches.

### 11.3 Leave whitespace for the parent

A subtle but important pattern: **when a child wants to signal "I'm done" but the parent's end pattern keys off whitespace, the child can stop short and leave that whitespace behind.**

Example: an alternator arm in inline form (`{chain | A | B | C end}`) ends at `|`, `end`, or the closing `}`. The arm rule _doesn't consume_ the `|`: it lists it in `stopBefore`, not in `end`. That leaves the separator for the enclosing alternator block's own pattern set to pick up as a `LuauAlternatorSeparator`.

If the arm consumed the `|`, the enclosing block would have to re-emit it from a different rule, and the parent's children would no longer be in source order.

Whenever you write a child rule's end pattern, consciously choose:

- **Lookahead** (`(?=...)`) if the terminating token belongs to the parent's structural vocabulary.
- **Consuming match** (`(...)`) if the terminator is the child's own closing delimiter (the matching `]]`, `end`, etc.).

### 11.4 What back-references can't do

Back-references work because they look at _captured text_ from earlier in the same regex match. They do **not** work across line boundaries inside a single regex. So while you can match an indented block (line-anchored end pattern that re-checks indent at each new line), you can't match arbitrary multi-line lookaheads.

When you need cross-line reconciliation, the grammar can't fully express it. Pick what it _can_ express (e.g. emit a `LuauEndKeyword` marker) and let the lowerer or annotator do the cross-line work.

### 11.5 Spanning newlines inside a scope

VS Code's TextMate engine tokenizes one line at a time. The trailing `\n` _is_ part of the line input — `Newline` and friends match it explicitly — but **no single `begin:`, `end:`, or `match:` pattern can extend past that `\n` into the next line's content.** Lookbehinds and lookaheads in those patterns are equally line-bound: a lookbehind to `if` on a previous line will not succeed on a continuation line.

The compiler's parser is handed far more than one line, but textmate-grammar-tree matches each regex against the current line and its line break only, as vscode-textmate does (I-1283), so in both engines a consuming part or a lookaround cannot read past the current line's break. Before I-1283 the tree matched against its whole input window, and the grammar had to keep each pattern on its line itself; the lint rules below still hold a pattern to its line, so it says what both engines read. `LUAU_LINE_TRIVIA_AHEAD` skips only the whitespace and comments on its own line to the next token. A binary operator that ends its line takes the break, and its operand begins on the next line; where that line begins with a statement keyword, the type checker reports the missing operand for the Luau it reads, and `ValidationAnnotator` for a `store` declaration in a function, which the checker does not read. A negated class such as `[^()]` or `[^"]` matches a line break, so write it `[^()\r\n]` wherever the pattern repeats it or reads on after it. Such a class stops at the line's end in both engines, so a pattern written to read further only fails to match what its author meant. The `no-line-crossing-class` lint rule refuses such a class, and `no-newline-in-lookaround` refuses a lookaround that holds a line break (`\n`, `\r`, `{{NL}}`) with more of the lookaround after it, both with the rule's variables expanded.

**Once `begin:` opens a scope, the rule's `patterns:` list is iterated line by line.** Inside the open scope, a `Newline` include consumes the line terminator; the next iteration starts at the next line; a whitespace include consumes the leading indent there; and the next pattern picks up content on whatever line it sits on. This is the trick that lets a scope span newlines even though no individual regex ever crosses one.

Sparkdown uses this pattern wherever a Luau construct needs to tolerate `\n` between its keyword and the next token — `if\n  cond\n  then`, `for\n  k, v in iter()\n  do`, `and\n  rhs`. The cleanest expression of it is the two-rule **Operation / Operator** split, used by every binary-operator rule in the grammar. Cut down to what carries the operand over the line, and with made-up names, it is:

```yaml
ExampleOperation:
  # Lookahead-only begin — opens a scope without consuming the keyword.
  begin: '{{#ExtraWhitespace}}?(?={{LUAU_LOGICAL_KEYWORDS}})'
  patterns: [ExampleOperator, LuauComment, LuauExpression] # keyword, then the RHS operand
  stopBefore:
    - '{{BEAT}}'
    - $
    - '{{WS}}'
    - '[,;)\]}]'

ExampleOperator:
  begin: '{{#OptionalWhitespace}}(?<#ExampleWord>{{LUAU_LOGICAL_KEYWORDS}}){{#OptionalWhitespace}}'
  # The next line's leading whitespace gets consumed iteratively here.
  patterns: [ExtraWhitespace, Newline]
  # Ends at the first character that is no whitespace — that's the RHS.
  stopBefore:
    - '{{BEAT}}'
    - (?!$)(?!{{WS}})

ExampleWord:
  tag: keyword
  name: keyword.operator.logical.luau
```

`LuauLogicalOperation` and `LuauLogicalOperator` are this pair in the source, with more stops and the comments that may stand between the operator and its operand.

Walk through `and\n  rhs`:

1. The operation's lookahead-only `begin:` fires (it takes only the whitespace before the keyword).
2. Its first inner pattern, the operator, matches `and` + trailing WS (single-line).
3. Inside the operator's scope we sit at end-of-line.
4. The operator's patterns iterate: `Newline` consumes `\n` (advance to next line), `ExtraWhitespace` consumes `  ` (the next line's indent), and we land on `r` of `rhs`.
5. The operator stops (`(?!$)(?!{{WS}})` — we're at non-WS) and the scope closes.
6. Back in the operation, the next pattern `LuauExpression` matches `rhs`.

The same trick works inside a single rule when you don't need a separate Operator-level node. `LuauIfBlockCondition` is the simpler shape:

```yaml
LuauIfBlockCondition:
  # Opens where the `if` block's begin ended, whether the condition
  # starts on the same line or on a continuation.
  begin: \G
  # `Newline` and `ExtraWhitespace` span lines once the scope is open.
  patterns: [..., LuauExpression, LuauCommaSeparator, ExtraWhitespace, Newline]
  end: '{{#OptionalWhitespace}}{{#LuauThenKeyword}}'
  stopBefore:
    - '{{BEAT}}'
    - '{{END}}'
    - '[)\]}]'
    # A line that neither goes on with the condition nor holds only a comment.
    - ^(?!{{LUAU_CONDITION_LINE_GOES_ON}})
```

For `if\n  a == 1 and\n  b == 2\n  then …`, the begin fires right after `if`, the body iterates `Newline` → `ExtraWhitespace` → `LuauExpression` → `Newline` → `ExtraWhitespace` → ... until `then` matches the end. No single regex ever crossed a newline.

**Two corollaries.**

- **If a `begin:` / `end:` / `match:` pattern needs to consume past the trailing `\n` of the current line, stop and restructure.** Neither engine follows it: VS Code tokenizes one line at a time, and textmate-grammar-tree matches each regex against its line alone (I-1283), so the pattern fails in both. Matching the `\n` itself is fine (and is what `Newline` does); reaching past it into the next line's content is not. Open the scope on a single line and let `Newline` + a whitespace class inside the `patterns:` array do the cross-line work.
- **A scope-end pattern like `(?=$|{{WS}})` is a single-line bound.** It terminates the scope as soon as the first whitespace or end-of-line is hit on the opening line — useful for "one-line construct" rules, fatal for "spans newlines" rules. When making a rule newline-flexible, drop the `$|{{WS}}` half of the end pattern and replace with a specific terminator (a keyword, a BEAT, a closing delimiter) so the scope can survive intermediate whitespace.

> IMPORTANT: textmate-grammar-tree, the runtime parser we use for compiling scripts, enforces the line bound too. It is handed whole documents or slices of them, but `MatchRule` runs each regex against the current line and its break (`GrammarState.line`), with positions shifted back by the line's start, so a `begin:` like `if\b\s*` stops at the `\n` as it does in VS Code, and the tree is the same whatever its input window. Before I-1283 the tree matched against its whole window and such a pattern consumed past the `\n` there.

**The story-body line rule (#1907).** Everything above that carries a construct past its line break is Luau code's: a function body and the blocks inside it read Luau as Luau does. In a scene, a branch or the file's top level, a Luau statement ends at its physical line unless an open `(`, `[` or `{`, a long string or a block comment carries it on. That holds for every story statement: a declaration (`local`, `store`, `const`), a reassignment, an `&` line, and the header of a story `if`, `elseif`, `for` or `while`, or a story `repeat` loop's `until`. Nothing else continues one: not a trailing operator, comma or `=`, not an if expression's `then` or `else`, not a condition or `do` on the line after `for` or `while`, not a type that a `|` or `&` line could go on with, not an attribute before a function on the next line, and not an indented next line. The next line is story. A loop header that ends its line without its `do` is missing it, and the loop has no body; this reverses #1344's condition on the line after `for` or `while` at story scope, on the maintainer's instruction (fixture `luau-forms/loop-condition-next-line-1344`), while in a function the condition still begins there (`loop-condition-next-line-in-function-1344`).

```sparkdown
store inventory = {
  sword = 1,
}
local a = 1 +
The first story line is story, not an operand.
x = if ready then 1 else
The hero waits.
```

`inventory` is declared across its braces. `local a = 1 +` reports `Expected identifier when parsing expression, got <eof>` at its line's end, and the next line plays; so does `x = if ready then 1 else`.

The grammar does this with one bounded family. A story declaration (`LuauSparkdownVariableDefinition`), its targets and `=` (`LuauSparkdownVariableAssignment`, `LuauSparkdownAssignmentOperation`), a story reassignment (`LuauSparkdownReassignment`), an `&` line (`LuauSparkdownExplicitStatement`), a story `if` or `elseif` condition (`LuauSparkdownExplicitIfCondition`), a story `for` or `while` condition (`LuauSparkdownExplicitLoopCondition`, whose loop now ends at its header's line unless its `do` block is on it) and a story `until` condition (`LuauSparkdownExplicitUntilCondition`) read their values, types and conditions with the `LuauSparkdownExplicit` rules, whose operations, if-expression arms, types and access paths end at the line (`$`) and take no `Newline`. A block comment and a long string are read whole wherever they stand, and a block comment that closes on its line stays in the statement with what follows it there (`local --[[c]] r = 1`, `local a --[[b]]print(1)`, which the converter reads as `local a` and then `print(1)`, as Luau does). A bracket is the Luau rule itself (`LuauParenthetical`, `LuauTable`, `LuauFunctionCallParameters`, `LuauPropertyIndexer`, `LuauTableIndexDeclaration`, the type brackets and `LuauAttributeList`), whose content spans lines as Luau reads it, up to its closer, a block closer, or the next scene or branch header with its name (`NAMED_BEAT`), where an unclosed opener gets Luau's missing-closer error; a header with no name after its keyword (`scene` or `scene + 1` in a function's parentheses), or with a reserved word after it (`scene or true`, `branch then 1 else 2`), is a name to Luau and stays one. A story `if` header with no condition on its line has none: the condition never opens at a line end (it would end where it opened, and the block would open it again until the empty-match limit stopped it), and the validator reports Luau's missing expression at the line's end; so does a story `until` with nothing after it on its line. The loop condition never opens at a line end or right before `do` for the same reason, and a header-only loop is an island of its own, so Luau's reading meets its end of input where its `do` should be. `storyBodyLineRule.test.ts` walks the rules a story statement reaches outside its brackets, strings, comments and closed blocks and finds no `Newline` and no next-line rule.

The statement's Luau meets its end of input at the end of the line it ends on, as an `&` line's does (#1374): the converter puts its `<eof>` there (`storyIslandEnds` in `readLuauAst.ts`, `storyIslandEnd` in `utils/storyIslands.ts`), so what it is missing is `<eof>` to Luau's reading, never a word of the story line after it. A token later on the same line is still one Luau meets (`local a = 1 +;` reports `got ';'`). After a block comment that runs over lines, the end of input is at the end of the line the comment closes on, and the error is placed on that line. A statement that begins later on the same line and goes on past it (`local a = 0 a = math.max(1,` then `2)`, or `local a = 0 while a < 2 do` and its block) is read on with it, since nothing ends Luau's reading between them: the line's end is then no end of input (`continuesPastLine`), and the later statement's own end, or the story after its block, ends the reading. A story `for` or `while` header with no `do` on its line is missing it at the line's end, and Luau's error in the header is the loop's diagnostic (`Expected 'do' when parsing for loop, got <eof>`, `got 'print'` for `while true print(1)`, or the missing name or expression before it), also when a statement before it on its line shares its end; it replaces the keyword hint #1001 pinned. A marked loop (`& while true`, `& for k, v`) shares the story loops' bounded condition, and its header ends with its marked statement's line, so it reports Luau's error the same way (`storyIslands.ts` names all three owners of `LuauSparkdownExplicitLoopCondition`). Loops in functions, and a loop nested inside a marked block, which meets that block's `end`, keep the hint. A story `if` or `elseif` condition whose own expression is unfinished there (`if a and`, `if if c then`) reports that expression's error, the one error Luau reports, rather than a missing `then`.

An `&` line follows the rule like any other story statement. Before #1907 it ended at its physical line even with a bracket left open (#1374's acceptance); now `& print(1,` followed by a story line reads that line into the call, up to the `)` or the next header, exactly as `local x = f(1,` does. Inside a function, #1374's reading of a line that starts with `&` as an intersection member is unchanged.

**The rest of a story line of statements (I-1641).** A story statement ends before a `;`, and what follows it on the line is Luau, not story text: `local n = 5; local q = 1` declares both names. `LuauSparkdownStatementSeparator` reads the `;` wherever a story body stands after a statement or a closed block. A `;` that begins a line, an option or a block's text (`then ;) He smiles`) stays story text (`LUAU_STORY_STATEMENT_BEHIND`), and so does one inside a line that began as text (`He waited; then he left.`), since `Action` reads that line whole. Each statement after the `;` is read by the rule that would read it at the start of a line, so an `if` there opens a story block and a declaration or an assignment has its own node. What no statement rule begins, such as a call (`n = 1; get()`), is `LuauSparkdownFollowingStatement`, a variant of `LuauSparkdownExplicitStatement` whose begin has no `&`; it ends before the next `;`, block, declaration or assignment, and a token no Luau statement begins with is an unread token in it, so Luau's own error is reported there. The same rule reads a call, or a block comment and what follows it, after a declaration or an assignment with no `;` between them (`n = 1 get()`, `LUAU_STORY_ASSIGNMENT_BEHIND`). Any other text after the value cannot begin a statement in Luau; the declaration or the assignment keeps it as unread tokens, up to the next statement on the line (`LUAU_STORY_STATEMENT_START`), so `local x = 1 ? 2` reports Luau's two errors and shows nothing. A line that begins with a call is story text. Text after a block's `end` is story text too, unless the line begins with a declaration or an assignment; then `LUAU_STORY_AFTER_END` gives it to `LuauSparkdownFollowingStatement`. On an option's line text after a block's or an alternator's `end` is always story text, since the two cannot be told apart there. The `end` of a function value is neither: words after it are Luau's error, as after any value, and a call after it needs a `;` in an option; a call after a value there is Luau's (`LuauSparkdownFollowingOptionStatement`, which only an option's body includes). Text after an alternator's own `end` is story text whatever its options hold (`cycle | x = 1 | Shown. end He left.`). After a one-line `repeat` the line is story text until a declaration or an assignment stands outside the condition's brackets and strings (`LUAU_STORY_ASSIGNMENT_AFTER_UNTIL_BEHIND`). On a line that begins with a declaration or an assignment, what follows the loop is Luau, a call included (`local q = 1 repeat m += 1 until m > 2 f(1)`). Brackets are read three deep there: after a condition that nests them deeper, a call that follows an assignment is story text, and a `;` before the call makes it run. A `;` after an `end` begins code, an alternator's `end` on a line of its own included (`end; n = 3`), but after a one-line alternator it is text (`LUAU_LINE_ALTERNATOR_END_BEHIND`). An arrow after a complete value is a divert on every story line that holds a statement, an `&` line included (`n = 1 -> shop`, `LUAU_DIVERT_AFTER_VALUE`), though Luau has no such token; where a value is still to come it is a divert target (`x = -> shop`). The divert reads to the end of its line, as a bare one does, so a block's `end` goes on a later line: `if n == 0 then n = 1 -> shop end` reports the `end`. An option's statements and blocks are read for Luau's errors by the lowerer (`readLuauStoryStatements`), as a scene's are, since the type checker's reading of the scene leaves an alternator out. The converter reads the separator with the statement before it (`readLuauUnits`), and a node that begins with no `&` ends its reading at the line's end, as the other story statements do (`isMarkedStatement`).

**Ending at the next line's start.** In Luau code, to stop before a line that begins with something, a rule takes the line break and ends at the start of that line, with an end anchored there (`^(?=…)`), which every tokenizer decides on that line alone. An if expression whose condition, `then`, then arm or `else` ends its line takes the break and ends at the next line's start unless that line goes on with its next clause (`LuauTernaryExpression`). The statement around it then stands at that line start too and must end there, or it reads the line into itself (`x = if c then 1` followed by `print(x)`). A declaration ends at the start of any line it reaches; a reassignment ends at the start of a column-0 line that does not go on with an if expression's clause, a continuation, a comment or a closer (`LUAU_COLUMN_0_LINE_START`, part of `LUAU_REASSIGNMENT_END`), and an if expression's else arm ends at a column-0 reassignment (`else` then `y = 6`). A line-start end needs a rule that is never at that position when it opens. A rule whose begin matches no text opens at the line start, its end closes it there at once, and it opens again at the same position until the parser stops on its empty-match limit. So the reassignment rules (`LuauReassignment`, `LuauSparkdownReassignment` and the marked `LuauSparkdownExplicitReassignment`) begin by consuming their targets (`LuauReassignmentTargets`) and look ahead only for what follows them; a reassignment written at column 0 has passed its line start before its end is tried. The unindented line after a comma that ends a reassignment's line (`a,` then `g = 1, 2`, or `x = 1,` then `2`) ends it too, as it ends a declaration, and the converter reads that line as the rest of the statement, as Luau does.

**A construct that may go on at the next line.** The Operation / Operator split works because the line ends on the operator, which says the construct goes on. A Luau type in Luau code is the harder case: `local v: number?` may be the whole type, or the next line may start with `| string` and continue it as a union. Nothing on the first line decides it, and no pattern may look past the line break to find out. So the type does not end at the line break; it takes the break in and lets the next line decide. `LuauTypeLiteral` lists `Newline` and `ExtraWhitespace` among its patterns, beside the `LuauTypeBinaryOperation` that reads `| string` on the next line, and one of the places it stops before is `{{LUAU_TYPE_LINE_BREAK}}`.

`LUAU_TYPE_LINE_BREAK` is `^{{WS}}*[^|\s]`: the start of a line with text that does not begin with `|`. Each pattern looks only at the line it is on. A line starting with `|` continues the type, a blank line is taken in as well, and any other line ends the type at its first column, before its indentation. An annotation's own `:` may begin a line in column 0, where `LuauTypeAnnotationOperation` opens having read no text, so that rule ends at `LUAU_ANNOTATION_LINE_BREAK`, which leaves out a line that begins with `:` as well. A `--` line ends the type too, since outside Luau code `--` begins display text, and so does an `&` line, since in a narrative body `&` marks a Luau statement. In Luau code (`LuauBlockBody`), a `|` line after a `--` line still continues the type, and every `&` line continues it as an intersection member (#1374), each as its own `LuauTypeOperatorLineContinuation` node, which the lowerer skips (reporting one that continues no type) and whose `= value` a declaration ending in its type takes; `LuauFunctionParameters` includes it too. That rule's begin takes the `&` itself, as `LuauTypeIntersectionLineOperator`: a type beginning at the `&` would begin at the line's start, where `LUAU_TYPE_LINE_BREAK` ends it at once. The grammar cannot see whether a type comes before the line, so the converter reads that `&` as it reads an unread token (§13.2): after a type it is the intersection operator, and where none comes before it Luau reads it as the start of a statement and reports it, its recovery's errors included. A function body has no `&` statement marker, so a written `& print(1)` there is Luau's `Expected identifier when parsing expression, got '&'`. A `|` line that continues no type is reported by the lowerer instead. A block comment after a type or value that closes on its line and that code follows (`function f(): number --[[c]] g()`, `local w: number --[[a]b]] print(w)`) ends the type, the rules around it, and a declaration and its assignment when a statement follows, before the comment (`LUAU_BLOCK_COMMENT_ON_LINE`), so the body opens there after a return type. Each use checks that a type or value ends before the comment, so a comment right after an operator or comma leaves the rule going. A block comment right after a type that spans lines is read into the type as `LuauTypeTrailingBlockComment`, since its opening line cannot see what follows its close. That rule leaves the whitespace after its close when code follows there (`local w: number --[[a` then `b]] print(1)`), so the type and the rules around it end at that whitespace as they would after the type itself; before a type operator, a `?`, a `=`, a comma or the line's end it takes the whitespace in, and the type goes on. Only `LuauTypeLiteral` includes it, since a comment that the literal reads always follows type text; a comment after an operator, a comma or a `:` is read by the rule that holds that token. Before code right after the close (`b]]print(1)`) there is no whitespace to leave, so the rule ends before its closing brackets instead; the type and every rule around it end before a `]` (`LuauVariableAssignment` and `LuauFunctionReturnType` include `]` in their ends for this, and `LuauFunctionBody` opens there after a return type), and the statement body or parameter list reads the brackets as `LuauTypeTrailingBlockCommentClose`, which the lowerer passes over. That rule cannot see whether a comment opened before it, so it also matches stray brackets before code (`]]print(1)` with no comment); `ValidationAnnotator` reports any that no `LuauTypeTrailingBlockComment` ends right before, with Luau's error for the first `]`. Whitespace in the middle of a line ends the type through `LUAU_TYPE_WHITESPACE_END`, which leaves out whitespace followed by the optional-type `?` (`number ?`), since that `?` still belongs to the type.

A type's name goes on over its line's end too (`LuauNamedTypeReference`, `LuauQualifiedTypeReference`), since the next line may hold its `<…>`. So the name's rule meets a comment that begins a later line, and the ends around it, which look at a line's start, can no longer see that start once the comment is read. The name therefore ends at the start of a line whose block comments a statement follows (`LUAU_COMMENTS_THEN_STATEMENT_LINE`), as any other type does there. A line whose comments an operator follows (`--[[c]] | nil`, `--[[c]] + 1`) stays with the name. A comment that begins such a line and closes on a later one is `LuauLineStartTypeTrailingBlockComment`, a copy of `LuauTypeTrailingBlockComment`. An assignment whose value ends in a cast (`n = 1 :: number`) stands at that line start with the type, so `LUAU_REASSIGNMENT_END` ends there as well. `LuauNamedTypeQualification`, which reads the name after a `.` on a later line, takes the name in its end: on the line after it, nothing would show whether the name has come.

A block comment after a value is trivia too, as in Luau (#1157). A value takes the whitespace before a comment as its separator (`LUAU_BINARY_OPERATOR_AHEAD_LOOKAHEAD` includes a comment start; `--` itself is never an operator, since `LUAU_ARITHMETIC_OPERATORS` refuses a `-` followed by `-`), so the rule around it stays open across the comment to an operator, a comma or a call's arguments (`g --[[c]] (2)`). When a statement follows a comment that closes on its line, `LUAU_VALUE_COMMENT_BEFORE_STATEMENT` ends the value before the comment. It is added to the ends of `LuauReassignment`, `LuauAssignmentOperation`, the value operations and the Luau declaration rules (a story declaration reads the comment and what follows it instead, as the story-body line rule above says), and built on two lookbehinds:
- `AFTER_LUAU_VALUE`: a word, closing bracket, quote, `...` or regex literal, but not a keyword operator or scope modifier.
- `AFTER_LUAU_UNCALLABLE_VALUE`: a value that cannot be called, after which a `(` also begins a statement, as the grammar reads `(` with no comment there. After a name, `(` is a call.

A comment that spans lines, or whose level is four or more (which `LUAU_BLOCK_COMMENT_ON_LINE` does not spell out), is read after a value as `LuauValueTrailingBlockComment`. Its two variants, `LuauUncallableValueTrailingBlockComment` and `LuauCallableValueTrailingBlockComment`, behave as `LuauTypeTrailingBlockComment` does, with a level-exact end:
- they leave the whitespace after their close before a statement;
- they end before their closing brackets before a statement right after the close, leaving the brackets to `LuauTypeTrailingBlockCommentClose` (`LuauReassignment` ends before those brackets for this);
- before a keyword that every rule around a value ends at (`LUAU_GLUED_KEYWORD`: `then`, `do`, `else`, `elseif`, `end`, `until`) they read their closing brackets, so the condition or the clause around them is where that keyword is read (`if n == 0 --[[a`, then `]]then`), and `LuauTypeTrailingBlockComment` does the same;
- otherwise they take the whitespace in.

The same nine rules include them ahead of `LuauComment`, and so does a story declaration, for a comment after a later value of its list. `ValidationAnnotator`, the lowerer's comment and pairing sets (`ASSIGNMENT_PAIR_BRIDGE`, `lineContinuation`, `validateAssignmentValue`, `lowerVariableDefinition`) and the language server's declaration scopes list them wherever they list `LuauTypeTrailingBlockComment`. So an unfinished one is reported, and closing brackets that one of them ends right before are not reported as stray.

**Where a value ends (I-4503).** A value's rules end at whitespace, but not at whitespace that more of the same value follows: a member, an index, a method call or a call's next argument (`f "x" {}`, `(t) .k`, `LUAU_SPACE_AFTER_VALUE`). `LuauArgumentSpace` reads the whitespace before an argument, and the member rules read their own. Only the statement or the operation around the value holds the rest of such a call: `LuauFunctionCall` ends at the whitespace, so in an alternator's arm a string after a finished call is still the arm's next value (`cycle | f(1) "A" end`). For the same reason a declaration, an assignment or an `until` condition written directly in an arm ends at the space before a string or a table (`cycle | x = roll(6) "You rolled." end`), on the mark's line or a later one: an arm reads its statements with the copies of the set `LuauArm`, and on an `&` line with those of `LuauSparkdownExplicitArm`. A block or a function inside the arm is read as anywhere else. A `(` goes on with a value that can be called. After a string or a table it begins the next statement (`local a = "x" (g)()`), unless that string or table is itself a call's argument, which the text before it shows (`AFTER_LUAU_CALLED_ARGUMENT`).

A line comment after a value is read by the statement's rules, never inside the value (`LUAU_VALUE_OPERATION_STOP`, `LUAU_LINE_COMMENT_AFTER_TERNARY`, `LuauFunctionValue`). The rules that open behind a word another rule took, such as `AFTER_LUAU_THEN` and `LUAU_AFTER_ASSIGNMENT_OPERATOR`, are the value's own, so none of them ever stands behind a comment that ends in `then` or `=`, and none has to tell a comment's text from code.

A list goes on past its comma. `LuauReturnStatement` stays open over the whitespace before a comma and over a line that a comma ends. A declaration, an assignment or a `return` whose value ends its line has ended when a comma begins the next line, or when that line continued the value first (`= 5` then `- 3, if c then 1 else 2`). The body then reads the rest of the list, and there `LuauBodyCommaLineBreak` holds the two values that a statement's rule would take: an `if`, and a name that a comma follows at its line's end. On an `&` line `LuauSparkdownExplicitListIf` holds the `if` of a list whose assignment no `LuauReassignment` holds (`(t).x, (t).y = 1, if c then 2 else 3`). A comma after a field of a `define`'s body is a separator, and `LuauCommaSeparator` comes before the body's rules there. Inside the list of a declaration or an assignment, `LuauCommaLineBreak` holds the same two values at a column-0 line's start. A column-0 line that ends an assignment's target list (`a,` then `b = 1, 2`) still begins a `LuauReassignment`, since nothing at that line's start tells it from the next statement; the converter reads it as the rest of the assignment.

**A story statement goes on at such a close (I-1605).** A story statement ends at the start of a line it reaches, and so before a `]]` in column 0. The statement whose comment left those brackets has to read them, since nothing around it can tell them from story text that begins with `]]`. A declaration or a reassignment on a story line (`LuauSparkdownVariableDefinition`, `LuauSparkdownReassignment`) takes them into its end, so it ends right after its comment and the next statement is outside it. They are unread there only when a value's or a type's comment left them: a comment after a comma, an operator or a name reads its own, and the declaration goes on. An `&` statement and the statements after a `;` do not end at a line that begins with closing brackets before code (`LUAU_STORY_STATEMENT_LINE_START`), and they and the blocks of an `&` line (`LuauSparkdownExplicitBlockBody`) read the brackets as `LuauTypeTrailingBlockCommentClose`.

On a scene's line `LuauSparkdownFollowingStatement` opens after such a close, and after every later statement on that line, as it does on a line that a declaration begins. The brackets are told from those of an index by the line behind them, which opens no bracket for them (`LUAU_EARLIER_COMMENT_CLOSE_BEHIND`). A long string that a later line closes is told the same way. A comment whose last line holds a `[` that nothing closes, as in `local x = 1 --[[a` and `t[1 ]] f()`, hides the close from it, and a call after that whitespace on a scene's line is read as story text.

A member after a comment that spans lines is read by `LuauCommentedPropertyAccess`, as `LuauChainedPropertyAccess` (`player --[[a`, then `b]] . mood`), and the comment stays its own node between the two parts of the path (`LUAU_MEMBER_AFTER_EARLIER_COMMENT`). An index there is not read as part of the path, since `{ --[[a`, then `b]] ["k"] = 1 }` writes a table's key the same way; the converter joins it to the value before it.

A comment is trivia at every Luau position, so where no type or value has begun, the comment belongs to the token before it (#1321). Block comments between a scope modifier and `function` are the function's (`local --[[c]] function k()`), taken by `LuauFunctionDefinition`'s begin as `LuauSparkdownVariableDefinition`'s begin takes those before a target. Block comments on the line after an assignment operator with code after them are the operator's (`local w = --[[ c ]] --[[ d ]] if c then`, `LUAU_OPERATOR_COMMENTS_BEFORE_CODE`): no value has begun, so the value-comment end, whose lookbehind sees only the first comment's close, never stands between them; comments that end the line are left to the operation, whose value then comes from the next line. The arithmetic, comparison, concatenation, length and logical operators take every comment after them, and the line breaks between the comments and their operand (`a and -- why`, then `b`), so the operand is read inside the operation as it is with no comment. The operator of a type cast takes the comments that reach its line's end the same way. The twins of the value operators for story statements, which end at their line, take the block comments that code follows (`3 - --[[ c ]] --[[ d ]] if x then 1 else 2`), and a comment that a later line closes, after which code may follow (`LUAU_VALUE_OPERATOR_COMMENTS`). Block comments after a type operator are the operator's too (`LuauTypeOperatorComments`, and its twin `LuauSparkdownExplicitTypeOperatorComments` in a story statement's type, which ends at its line), with the generics of a function type after them (`() -> --[[c]] <T>(T) -> T`): the rules around the operator read a `<` after a comment's close as a comparison after a complete type (`x :: {} --[[c]] < y`), and no lookbehind can see past the comment to the operator.

A comment after a block's closing `end` that runs to the end of its line (`function m() return 1 end -- c`, `do x = 1 end --[[ c ]]`, or several, `LUAU_END_TRAILING_COMMENTS`) belongs to the block it closes: the block's end takes it (`LuauComment`, or `LuauBlockEndComment` on a function). At story scope that means nothing is displayed for it; before, the block ended at `end` and the root read the rest of the line as an `ImplicitAction`, so the comment played as a story line (#1314). The rules whose ends take it are the blocks that close with `end` at story scope or in a scene: `LuauFunctionDefinition` (so a function nested in a function, or a one-line definition holding one, closes the same way), the story `if`, `do` (which a story `while` or `for` body is) and `choose`, the `&` forms of `if` and `do`, and the story alternator blocks; the `define`, `layout` and `component` definitions, which close with `}`, take a comment after their `}` the same way. An `&` line's alternator keeps its end as the Luau alternator's twin has it (`BoundedExpressionFamily931.test.ts` holds the twins' captures equal). A comment with code after it on the line is left to the rule that reads that code, and a block comment that spans lines after `end` is read as before. Between a scope modifier and `function`, after an assignment operator and after `end`, each block comment is `LUAU_LEVEL_BLOCK_COMMENT`, which closes at the close of its own level at any level (`local --[=========[a]==========]b]=========] function k()` is one comment, I-1362). After a type operator, `:` or a type's `=`, `LuauTypeOperatorComments` begins at the comment and reads it with `LuauComment`, so there too every level closes at its own.

**A level backreference inside a capture (I-1362).** `LUAU_LEVEL_BLOCK_COMMENT` holds the comment's `=` in a named group, `(?<level>=*)`, and closes with `\k<level>`. Two engine rules make that work in a `begin`, a `match` and an `end` alike:
- **Captures are placed from the match's indices.** The group is nested in the capture that takes the comments, so textmate-grammar-tree places every capture from the match's own indices (the `d` flag), as vscode-textmate does, wherever a regex has a nested group or a group in a lookaround, or a match leaves text between its groups. The nested group therefore moves no capture after it. It does take a group number, so the captures after it count it (`LuauFunctionDefinition`'s `function` keyword is its begin's fifth capture). A regex can hold the variable only once, since a group name may not repeat.
- **An `end` substitutes numbered backreferences only.** Both engines replace every numbered `\N` in an `end` with the begin's group N before matching, so an `end` cannot hold a numbered backreference to its own group. Neither touches a named one, so `\k<level>` stays the `end`'s own.

A scoped rule cannot read the trailing comments instead. A block closes only through its own `end`, and at the line's end after the comments that pattern sees only lookaround text, which without a backreference cannot tell the comments from a story line that ends the same way.

**What follows a comment on its line.** A rule that ends or begins by what comes after a value reads past the block comments between them. A dotted path does (`LUAU_PATH_BLOCK_COMMENTS`), at any level, and `LuauCommentedPropertyAccess` (`LuauSparkdownExplicitCommentedPropertyAccess` in a story statement) does for a member or an index after a parenthesized value (`(t)--[[c]]["k"]`), which it reads with the comments as `LuauChainedPropertyAccess` reads one with none. It leaves a dot whose name is on a later line to `LuauAccessPath`. It is tried before `LuauComment`, which begins at the same comment. An attribute reads past those between `local` and `function` (`LUAU_LOCAL_PREFIX`).

**A comment that ends in `then` or `=`.** An if expression stays open at the end of a line whose last word is the `then` its condition took (`if (c)then`), and its arm opens there (`AFTER_LUAU_THEN`). An assignment whose operator ends its line stays open there too (`LUAU_AFTER_ASSIGNMENT_OPERATOR`). The text behind such a place looks the same after a comment that ends in the word or in `=` (`else 2 -- it's then`), and no pattern can tell the two for certain, since a `--` may stand in a string, a regex or a story's text. So the rules never ask there: a line comment after a complete value is read outside the value and its statement's operation, as "Where a value ends" says above, and a comment between an operator, a `then` or an `else` and its value is read by the rule that holds that word. A `--` in a string (`` `--{if (c)then ``) is no comment for the same reason. Inside the arm the rules begin with `\G`, since the arm opens right after the keyword.

**An operator after a member.** A value's rule takes the whitespace before an operator that follows it (`LUAU_VALUE_OPERATOR_AHEAD`), since the assignment and the declaration around it end at whitespace. `LuauChainedPropertyAccess` does so too, so `local a, b = (t).k :: any, if c then 1 else 2` stays one declaration. Where a declaration ends early, the body reads the rest of the list, and `LuauIfBlock` takes a later `if` value for a statement. A line that begins with an operator is such a place. The body's continuation rules read their operators with `LuauBodyOperation`, whose operators end before a comment that ends the line, so that the body reads the next line, where `LuauReassignment` reads a name and a comma as the rest of the list. The operators of an `if` or `elseif` condition hold such a comment and the line break after it, since the condition would end at the next line.

Header names are the one place still bounded (§10.1). Their comments sit in a lookbehind, which holds no backreference in VS Code's engine; I-1853 has each header's begin take them instead.

The rule applies in Luau code only. A story statement's type is the bounded family's (`LuauSparkdownExplicitTypeLiteral`), which ends at its line, so a `|` or `&` line after a story declaration that ends in its type is the story's: an alternator arm, a display line or an `&` statement (the story-body line rule above).

A function literal's type assertion (`local f = function(x) return x end :: T`) is part of the value, as in Luau (I-1364). The story declarations (`LuauSparkdownVariableDefinition`, which a `store` or `const` declaration also is) and their `LuauSparkdownAssignmentOperation` end at whitespace, and a value they hold goes on into an operator only because the value takes the whitespace before it (`LUAU_VALUE_OPERATOR_AHEAD` above). `LuauFunctionDefinition`'s end does the same before a `::`, as its fifth capture (the fourth is the trailing comments' level), so `LuauSparkdownExplicitTypeCastOperation` opens at the `::` with no whitespace left to close the declaration. Before, the declaration ended at the function's `end` and the root read the rest of the line as story text. Only `::` is taken: a function literal cannot be called or indexed without parentheses, and a function statement that a stray `::` follows still ends at its `end` and leaves the `::` to the rule after it, with only the whitespace moved. A table field's function is unaffected, since a table's field values do not end at whitespace.

**A type left empty at a line end (I-1453).** The rules that read a `:`, `|`, `&` or `->` with no type after it as one invalid token (`LuauTypeAnnotationMissingType`, `LuauFunctionReturnMissingType`, `LuauTypeBinaryOperatorMissingType`) decide on their own line: `LUAU_TYPE_ANNOTATION_END_AHEAD` reads whitespace and block comments that close on the line (`LUAU_LINE_TRIVIA_AHEAD`), then a token no type begins with (`LUAU_TYPE_ANNOTATION_END_TOKEN`). The comments are `LUAU_ANY_LEVEL_BLOCK_COMMENT`, which captures nothing: it spells levels up to eight out, and a longer level closes at the first close of nine or more `=`. When the operator ends its line, or only a line comment follows it, nothing on the line decides, so the rule does not match and the type after the operator takes the break as above. Where the next line begins with a statement keyword or `end` (`local w:` then `local z = 1`), the type ends there empty and the converter reports Luau's error from the tree, with a missing type's range ending with the operator's line. A method access's `:` that ends its line (`t:` then `end`) is left to the converter in the same way, which reports Luau's error for the unfinished call. The story twins (`LuauSparkdownExplicitTypeAnnotationMissingType`, `LuauSparkdownExplicitTypeBinaryOperatorMissingType`) also match at the line's end, after any line comment (`LUAU_SPARKDOWN_TYPE_ANNOTATION_END_AHEAD`), since a story statement ends at its line.

The cost is that every rule around a type is still open when the type ends there, so each one also needs an end at the start of the line. The rules that contain a type (`LuauTypeBinaryOperation`, `LuauTypeAssignment`, `LuauFunctionReturnType`, `LuauDataTypeDeclaration`) end at `LUAU_TYPE_LINE_BREAK` too, or `LuauTypeAnnotationOperation` at `LUAU_ANNOTATION_LINE_BREAK`; a bare `^` would close `LuauTypeBinaryOperation` as it opens on an unindented `| string` line. The statements they sit in (`LuauVariableAssignment`, `LuauVariableDefinition`) end at `^`, since they only reach a line start once the type has ended. A rule that misses its line-start end takes the next line's statement as more of itself, and an unindented next line is where that shows.

`LuauFunctionBody` opens right after its header: on the header's line when a statement follows there (with no whitespace needed right after the parameter list's `)`, or before a `;` or a block comment that code follows), otherwise at the start of the first line after it that is not blank, a comment or `end`. `LuauFunctionHeaderLineBreak`, tried first, carries the line break and the lines between (§11.6). It is tried before the definition's comment rule, since a block comment right after the header begins at the same position. The name and generics end in the same characters as the header's last parameter or return type, so the body never opens right after `LUAU_FUNCTION_HEADER`, the header up to its parameter list, which `LuauFunctionParameters` also uses. A return type takes that line break in, so after one the body opens at the start of the next line. Before a `do` a comment that a later line closes keeps its closing brackets, which a condition needs, so after a return type the body opens at that `do` (`LUAU_FUNCTION_BODY_AT_DO_AFTER_COMMENT`). Opening on the header's line keeps every statement of the function inside the body; a body that opened at a later line start would leave the statements before it out of the function's lowering. Luau's reading of the text still places those statements in the function, so nothing else would report them: the lowerer reports each one that begins before the end of the header's nodes (`reportStatementsInHeader`). At a line start the body opens whatever the line begins with, a stray `|` or `)` included, since it reads every token it holds (`LuauStrayCloser`, `LuauUnreadToken`). A line left outside the body would bring the definition to another line's end with no body open, where the header's line break would be carried again.

### 11.6 A line that continues the line before it

Luau reads `t` followed by a line `.a` as `t.a`, `s` followed by `:upper()` as `s:upper()`, and `y` followed by `.. "b"` as `y .. "b"`. The scope that held `t` cannot stay open for that: whether it should is decided by the next line, which no pattern on `t`'s line can see, and closing it at column 0 of the next line cannot be told apart from the start of a statement whose rule begins there with a lookahead and matches no text (§11.5). So the statement ends at its line as usual, and the next line is its own node: `LuauLineContinuation` begins at a line start whose first token is `.name`, `:name`, a binary operator that cannot begin an expression, or the `::` of a type cast (`LUAU_LINE_CONTINUATION`), and holds that line's access parts, call arguments, indexers, operations and casts. `-` can begin an expression, as in `{ 1,` then `-2 }`, and `[` can begin a table key, as in `{ a,` then `[2] = b }`, so a line that begins with either is not a continuation there. The operators are those of `LUAU_ARITHMETIC_OPERATORS` but `-` (`+`, `*`, `/`, `//`, `\`, `%`, `^`), `..`, the comparisons, `and` and `or`; a label (`::name::`) begins with `::` but is not one either. A line that begins with a compound operator (`+=`, `-=`, `//=`, `\=`, `..=`) is not a continuation: as with `=`, its `LuauAssignmentOperation` is a sibling of the target the line above ends in, and the converter reads the two as one assignment. No statement begins with `-`, so in a statement body (`LuauBlockBody`) a line that begins with `-` (not `--`, `->` or `-=`) is `LuauMinusLineContinuation`, which holds the same parts and which the lowerer treats as it treats `LuauLineContinuation`. Brackets, conditions and a bare `return`'s next line leave it out, since a `-` line there may begin a value (`{ 1,` then `-2 }`, `return` then `-x`) and the expression rules already read it either way. Outside a table constructor no value begins with `[`, so a line that begins with `[` (not a `[[` or `[=[` long string) is `LuauIndexerLineContinuation`, which every context that includes `LuauLineContinuation` includes except `LuauTable`, where the line begins a key; a bare `return`'s `LuauReturnLineBreak` ends at it too.

A line that begins with a `:` and a reserved word on that line (`(t)` then `:end`, `f()` then `:function`) is a continuation too (`LUAU_LINE_START_KEYWORD_METHOD`). Luau reads the word as the method's name, in error, so it opens no block and closes none, and `LuauLineStartKeywordMethodAccessor` reads the `:` and the word. `do` and `then` are left to a header whose condition may hold the line, and `in` to a `for` loop's variable.

Luau reads that `:` as a type's in two places that only the line before shows: after a declaration's target that ends its line (`local x` then `: end`) it begins the target's annotation, and after a function's header that ends its line (`local function f()` then `: end`) the return type. Either way the `end` closes the block. No rule at the `:` line can see the line before, so the scope that owns the end of that line carries its line break:

- A target's `LuauVariableAssignment` reaches its line's end only when the bare name ends it, since an annotation's type and an `=`'s operation take the line break in. `LuauTargetLineBreak` opens only right after the name (`\G`), where nothing but comments follows it on its line (`LUAU_TARGET_LINE_BREAK_START`), and the assignment's own end leaves a line end there to it (`LUAU_LINE_END_PAST_TARGET_NAME`). After an annotation or a value the assignment ends at its line's end, on the closing line of a comment too (`local x --[[ a`, then `b ]] = t`).
- `LuauFunctionDefinition` and `LuauFunctionTypeDeclaration` reach a line's end with no body open only after the header (a parameter list, one that spans lines included, or the name of a function with no list), since a return type takes the line break in. There `LuauFunctionHeaderLineBreak` takes it.

Block comments after the header or the target are trivia before the line break, at any level and closing on a later line too (`LUAU_COMMENTS_TO_LINE_END`). Each carrier reads the blank and comment-only lines after it, a comment that closes on a later line included, and the colon of such a `:` line as an annotation missing its type. It ends right after that colon, and at the start of any other line (§11.5), one where code follows a block comment that closes on the line included.

The opening line of a comment that closes later cannot show what follows its close, so the carrier reads it as `LuauCarriedBlockComment`, a variant of `LuauBlockComment` that ends as `LuauTypeTrailingBlockComment` does (§11.4), and ends where it closes unless only comments follow. A `:` or an `=` there goes on with the target or the header. Before any other code the comment leaves the whitespace after it, or its closing brackets when there is none, so the declaration ends and the function's body opens there, and the statement is read as the body's. The converter reads the header's line break as the end of the header (`LuauTokenizer`'s `readFunctionDefinition`) and as the start of a `run` file (`readLuauRunFile`). The lowerer leaves a keyword method line that nothing takes to Luau's reading, which reports it in its own words.

Two forms are not covered. A later value of a declaration's list is a `LuauVariableAssignment` too (`local x = 1, b`), so after one that ends its line the `:` line is read as an annotation (I-1572). A define's method has no body scope, so its line ends are its body's too and nothing carries the header's (I-1569).

The lowerer joins the two, as §11.4 describes. `lowerStatements` hands a statement's lowerer the continuation lines after it through `ctx.lineContinuation` (`lower/luau/lineContinuation.ts`), and the lowerer adds them to its last value, where `lowerExpressionFromNodes` merges their access parts into a preceding `LuauAccessPath`, folds them onto the last operand, or reads `.Name` parts after a type as qualifying that type. A line counts as taken only once it is used that way, and `lowerStatements` reports every line that was not, including one with no value before it (after a bare `return`, or as the first value of a group). Bracketed values (`(`, `[`, `{`, call arguments) and the conditions of `if`, `elseif`, `while` and `for` span lines already, so the continuation is a sibling of the value inside them. A line that begins with a table or a string there holds the argument of the call that the line before it begins (`if f`, then `{ 1 } then`), so the condition of an `if` or `elseif`, which ends at a line that begins a statement, goes on at it (`LUAU_ARGUMENT_LINE_START`). A bare `return`'s `LuauReturnLineBreak` ends at the start of a continuation line, which is then the body's.

Only Luau-only contexts include `LuauLineContinuation`: `LuauBlockBody`, the bracket rules and those conditions; only `LuauBlockBody` includes `LuauMinusLineContinuation`, and every one of them but `LuauTable` includes `LuauIndexerLineContinuation`. In a body that also holds display lines, a line that begins with `.` or `-` is prose, and one that begins with `[` is read as Sparkdown, never as a continuation.

### 11.7 Brace blocks in layout and component bodies

A `define`'s body and its blocks are described in §11.9. In every brace body, indentation never determines nesting.

The body of a `layout` or `component` is a `{ … }` block (`LuauSparkleBraceBody`), whose entries are `LuauSparkleBlockEntries`. The keyword's rule ends right after the body's `}` (`LUAU_INTERFACE_END`); a header that opens no `{` ends at the first later line that is not blank, a comment or a `{` (`HEADER_WITHOUT_BODY_LINE`), as a define with no body does. Children go in a `{ … }` block after an element. Classes use `.name`; every bare word starts another element, except the name after `slot` or `fill`. Thus `content { stroke text }` has two children, and `text caption "x"` declares two elements. Braces determine both the reactive tree and the static struct.

An attribute's unquoted value is one run (`SPARKLE_UNQUOTED_VALUE`): text and long strings, up to whitespace, a `;`, a `{`, a `}` or a comma that ends the entry. So a `{` right after a value opens the element's block, as it does after a space (`#child_gap=8{ … }`; a value with parentheses ends the same way, `@click=go(1){ … }`), and only a brace inside a string is part of the value (`#label=[[a{b}]]`). A prop's value is text, so a `--` in it is text (`#class=card--large`); an event's handler is Luau (`SPARKLE_EVENT_UNQUOTED_VALUE`), so a `--` in it starts a comment that takes the rest of the line (`@click=f--note { … }` and `@click=f(-- ) { … }` have no block), unless it is a long comment, which ends at its closer. Before a value that starts with `{` is opened, its line is checked as Luau tokens (`SPARKLE_OPEN_CODE_TOKEN`): quoted runs, long strings and comments. A component call's arguments and an event's parenthesized lists are read as Luau (`LuauSparkleValueParens`), so a `--` in them starts a comment to the end of the line; a prop's parentheses read its quoted runs and long strings but not comments (`LuauSparklePropValueParens`), since a prop's value is not Luau. An unfinished single-quoted string in Luau code runs to the end of its line, as Luau reads it, and a backtick string is a run of its own (`SPARKLE_BACKTICKED`) whose `{…}` interpolations are read as Luau code one level deep, with one level of braces inside; one it cannot read ends the run, so the scan stops there. So a brace or paren in a string or a comment is never structure. A long string ends at its own level's closer (`SPARKLE_LONG_BRACKET`): for up to seven `=` the pattern labels the opener's `=` and looks for as many in the closer, so a closer of another level inside one is text (`[==[ ]=] ]==]`); one with eight or more `=` runs to the end of its line, as one left open does, so its text is never structure, and in a one-line block the rest of the line is reported.

The scan's brace is a lookahead after its token loop (`(?=[{}])`): V8 takes over ten times as long to compile a multiline pattern whose token loop is followed by a character it must consume, which cost about 150 ms the first time a document with a layout was parsed.

The attribute scans read no parenthesis and match no nested braces, but for the one level in a handler on one line (below). An attribute whose value starts with `{` is read by a closure rule with no fixed depth, and a component call's arguments and every attribute value with a parenthesis are read by parenthesis rules with no fixed depth (below). Any other unfinished value runs to the end of its line, and trailing overflow is reported rather than read as structure.

Inside a block, what follows a value that runs to the end of its line is reported (`LuauSparkleValueOverflow`, or the call's arguments' tiling) rather than read as more of the element.

Inside a block, `LuauSparkleBlockEntries` reads elements and `if` / `for` / `match` blocks (`LuauSparkleBlockIf`, `LuauSparkleBlockFor`, `LuauSparkleBlockMatch`, whose branches hold block entries), separated by newlines or `;`. A name, bare, quoted or bracketed, followed by `=`, or by `:` and whitespace, starts no element: `LuauSparkleBlockAssign`, tried first and taking the line's indent so that a quoted name is not read as a continuation, reads the entry to its end, braces included, so nothing in it becomes an element, and the validator reports it on its name and operator. An `=` is no head token: the head's parts, a closure attribute's included, stop before it, and the element reads it as `LuauSparkleElementStrayEqual`, reported the same way, with any block after it still the element's. Colon headers and dash items are invalid at every body entry. Every character is tiled: `LuauSparkleBlockUnknown` takes whatever starts no entry.

**Comments in an interface body are `--` and `--[[ ]]`** (`LuauComment`). A `//` is floor division, as `\` is, inside an expression (a condition, a loop header, a `{ }` value) and text inside an attribute's unquoted value (`#src=//cdn/a.png`). Where neither reads it, on a line of its own, after an element's parts, or after `then`, `else` or `do`, it is `LuauSparkleStraySlash`, which the validator reports. That token takes the text after the `//` on its line and stops before a `--` comment, a `}`, and a `{` that opens a block, so the braces around it keep their meaning: the `{` of `row #child_gap=16 // 2 {` opens the row's block. Braces closed on the line are part of the text (`// shows {name} here`), except that in an element's head a closed pair with nothing after it on the line, or only a `;`, a `,`, a `}` or a comment, is the element's block (`SPARKLE_HEAD_STRAY_SLASH_PART`).

A `LuauSparkleElement` begins with its name (`SPARKLE_ELEMENT_NAME`). A name holds letters, digits and underscores; one that a hyphen joins to more of those or ends (`my-box`, `box-`, `mia@night-mode`, but not `column--note`, whose `--` begins a comment), like such a class, prop or event name (`.my-class`, `#child-gap`, `#--gap`, `@on-click`), is read whole as `LuauSparkleHyphenatedName` (`SPARKLE_HYPHEN_JOINED`), so it names no element, class, prop or event and is never split into two.

`slot` and `fill` are read by `LuauSparkleSlotElement` and `LuauSparkleFillElement`, variants of `LuauSparkleElement` (§9.3) listed before it, so their nodes are an element's and every reader of elements reads them. Their begin also takes the word after the keyword, past block comments, as `LuauSparkleSlotName`: `slot footer` is one element named `footer`, not two elements. The words that open, divide or close a control block (`SPARKLE_CONTROL_KEYWORD`) are never the name, so `if open then slot end` closes. The rest of the head is read as any element's, and the lowerer reports each part of it (`reportSlotHeadParts` in `sparkle/sparkleBody.ts`).

The braces after `slot` hold no elements: `LuauSparkleSlotElement` replaces `LuauSparkleElementBlock` with `LuauSparkleSlotList`, whose entries are layout names (`LuauSparkleSlotListEntry` around a `LuauSparkleSlotLayoutName`) and the `|` between them (`LuauSparkleSlotListBar`), on one line or over several, with comments. A `,` or `;` in a bar's place is `LuauSparkleSlotListStraySeparator`, and anything else is `LuauSparkleSlotListUnknown`. The grammar takes a list on any `slot`; `readSlotList` (`sparkle/slotList.ts`) compiles it into the slot's `entries` in a `layout`, and reports a list on the `slot` of a component, a layout's `slot` without one, and the bars and names a list may not hold.

The grammar only decides how a name is read; one rule reports a hyphen in an authored name, `hyphenatedNames` (`validators/syntax/hyphenatedNames.ts`). It receives every node kind in its `AUTHORED_NAME_NODES` (`LuauSparkleHyphenatedName` and the prop, event, state, class and element names), widens the name over the letters, digits, underscores, hyphens and `@` parts next to it that no comment holds, and reports the whole run once when it holds a hyphen, however the grammar split it. Inside a parenthesised key it reports only in a config define's key — named (`define style.card { … }`) or default (`define style { … }`) — and an element name (`CustomComponentName`, `BuiltinComponentName`) only in a `style`'s key. Every grammar rule whose tag names a name is either in `AUTHORED_NAME_NODES` or in `OTHER_NAME_NODES` with the reason it is not an authored name, and every rule that reads a hyphen-joined name whole has a case in `hyphenatedNameRule3308.test.ts`; that test fails when a new one is neither. The element then reads a component call's arguments (`LuauSparkleCallArguments`) and its head (a run of `SPARKLE_HEAD_TOKEN`): the classes, attributes, content, comments and stray `//` text after the name, read with the scan's tokens up to a `{`, a `;`, a `}`, a comma that ends the entry, or the end of the line. The head is a capture, so its parts are tokenized within it (`LuauSparkleElementPart`) and a quote or brace left open in it never runs past its line; its attributes are `LuauSparklePropAttribute` and `LuauSparkleEventAttribute`, whose values end at whitespace, so text after whitespace inside a value's capture follows a value that ran to the end of its line, and `LuauSparkleValueOverflow` reports it. The element's `{ … }` is its child `LuauSparkleElementBlock`, a `brackets: true` rule, and the element ends after it (`(?<=})`, unless another `{` follows) or where its head ends when it has none.

A block left open, and a control block in one left without its `end`, stop where the other's closer stands, so neither reads past it: an element block ends where a line starts with `end`, `else`, `elseif` or `case`, or at a beat (`SPARKLE_BLOCK_BAIL`), and a control block ends before the `}` of the block around it. `validateSparkleBlocks` reports both as the declaration is lowered.

The layout tree builder (`sparkle/sparkleBody.ts`) reads a block line's entries by their braces (`buildBracedEntries`). The static struct reader (`sparkle/sparkleStructBody.ts`) uses the same explicit block ownership.

**An element over several lines (#1225).** An element's parts may go on over later lines, its `{` may sit on a line of its own, and an `@event={ … }` or `#prop={ … }` closure may span lines. Whether a line continues the element above it is decided by that line, which no pattern on the element's line can see (§11.6), so the element ends at its line as before and each later line is a node of its own:

- A line that starts with a class's `.`, an attribute's `#` or `@`, or a quote begins with a `LuauSparkleElementContinuation`. That rule begins at the line start (`^`, tried in `LuauSparkleBlockEntries` before `Whitespace` so it takes the indent) and reads what an element reads after its name: runs of parts (`LuauSparkleElementParts`, the head's tokens from a capture), an event or prop closure that goes on at the next line, and an optional block. It ends as an element ends. A line that starts with `{` is already a brace line, whose first entry is a block with no element before it.
- One rule reads every event handler and prop value that starts with `{`, whether its `}` is on the same line or a later one. Such a value is never an attribute token (`SPARKLE_ATTR` refuses it), so it ends an element's head, and a line that leaves one open is a brace line. The one exception is a handler that closes on its line with at most one level of braces inside (`SPARKLE_LINE_HANDLER`): it is an attribute token, read whole. Its code holds statements, so while an author types `@click={ if a then }`, the unfinished block would take the handler's `}` and give every later line an error. The token's own end stops it at the `}`. A prop has no such exception, since its value is an expression: only an unfinished `function()` in one reaches later lines, as an unfinished block in a handler with deeper braces does. `#name={{fn}}` and `#name={{fn(args)}}` are not braced values but the function-call shorthand, read whole on their line (`SPARKLE_LINE_CALL`, then `LuauFunctionCallShorthand`) with at most one level of braces in the arguments. The element, or the continuation, reads any other braced value as a closure attribute (`SPARKLE_OPEN_ATTR` finds the next one). Order settles which rule reads a value: the closure attributes come after `LuauSparkleElementParts`, which takes the values it reads whole, and before the paren attributes, which take any value. The closure attribute is a `LuauSparkleEventClosureAttribute`, `@name=` and a `LuauSparkleHandlerClosure` whose `LuauBlockBody` spans lines up to its `}`, or a `LuauSparklePropClosureAttribute`, `#name=` and a `LuauSparklePropClosure` whose expression spans lines up to its `}`. Both are `brackets: true` rules whose braces nest to any depth, so the struct's own `}` still closes its body however deep a value on its line nests. The attribute then takes the whitespace after the `}`, so the parts after it are read on (`LuauSparkleElementParts` again) and only a block's `}` ends the element. A closure left without its `}` ends at `SPARKLE_BLOCK_BAIL`; a Luau statement inside a handler that opens a block takes its own `else` and `end`. Every string, long string and long comment on the value's first line must close on that line (`SPARKLE_QUOTES_CLOSE`), or at least those before the `}` that closes a value of up to three levels of braces, and only a `--` line comment may end the line. So with four or more levels and an unclosed quote later on the line, the rest of the line is not read, and each of its characters gives one error. A value that runs to the end of its line any other way (an unfinished string, a long string with eight or more `=`) is a one-line value read with the limits above.
- A component call's arguments, and an event or prop value with a parenthesis, are read by scoped rules whose parentheses nest to any depth, one reader at every depth. The head's scans read no parenthesis (`SPARKLE_UNQUOTED_VALUE` and `SPARKLE_EVENT_UNQUOTED_VALUE` stop at a `(`), so such a value is never an attribute token.
  - **Call arguments.** The element reads them with `LuauSparkleCallArguments`, which begins with `\G` right after the name.
  - **Values.** The element, the continuation and both closure attributes read such a value with `LuauSparkleEventParenAttribute` or `LuauSparklePropParenAttribute`, which they list after `LuauSparkleElementParts`. The head's single match takes every value without a parenthesis, at the attribute's `@` or `#` or at the whitespace before it, so ordering alone leaves the paren attributes only the values it declines.
  - **Event values.** The event attribute reads its value with the patterns a handler capture uses: a handler closure, a handler name, `LuauExpression`, and `LuauSparkleElementInvalid` for what Luau does not read, such as a comma at the value's top level. Its calls are the exception. A name before a `(` is `LuauSparkleValueCallee`, also with type arguments between them at the value's top level (`LuauSparkleEventValueCallee`, `go<<number>>(1)`), listed before `LuauExpression` so it wins where both start, and the `(` opens `LuauSparkleValueParens`. That group reads the rest with the patterns a call's arguments use (`LuauExpression`, commas, comments), so Luau's own call never reads past the value's whitespace or its line. A function, a method call or a table inside a group keeps Luau's structure, so its commas are not argument separators.
  - **Prop values.** The prop attribute reads its value with the patterns a prop capture uses: call shorthand, an interpolation, an interpolated or plain quoted string, then the rest as one word (`LuauSparklePropWord`, a `PROP_LITERAL` node). The word reads a hex color, `rgb(…)` or `hsl(…)` at its start as a `Color`, as the head's word reads every `Color` rule at its start, and the rest with `LuauSparklePropValueParens`, commas (`LuauSparkleValueComma`) and runs. Inside the parentheses, `LuauSparklePropValueBraces` reads a pair of braces. Every part of the word is `string.unquoted.sd`, as a prop word in the head is.
  - **Whitespace in a prop value.** A prop value ends at whitespace, as `LuauSparkleValueOverflow` ends one in the head. Whitespace in a prop's group begins `LuauSparklePropParenOverflow`, and whitespace inside a quoted token begins `LuauSparklePropRunOverflow`. The overflow tracks its own groups and quotes so that a closer inside it closes nothing, and it ends before its group's closer. The lowerer reads a literal up to its first overflow, and the validator reports everything from the first overflow to the value's end.
  - **Where groups end.** Each group ends at its own closer, before a closer it did not open, or at the end of the line. So the struct's own `}` closes its body however deep a call or value on its line nests, an unclosed `(` ends at its line, and a `}` after it on the line closes the block it belongs to.
  - **Where the attribute ends.** The attribute ends at whitespace, a `;`, a `{`, a `}`, a quote, or a comma that ends the entry, as an unquoted value stops (`SPARKLE_PAREN_ATTR_STOP`). So a `{` right after the value opens the element's block (`#width=(100){ … }`), and Luau's call with a table after a call's arguments (`go(1){ id = 3 }`) is not read there. A brace inside the parentheses belongs to the value (`@click=go({ id = 3 }){ … }`). The attribute takes the whitespace after its value only where the head's whitespace token would, before another part, so a value that ends in a brace does not end the element.
  - **Lowering and formatting.** The lowerers read these nodes as they read the head's: the call's arguments split at their top-level commas, the handler as a call, and the prop as a binding, content or literal.
  - **Format Document** leaves the optional whitespace at an event value's top level, and a `..` there, unspaced, since a space would end the value. Inside the value's parentheses, tables and closures it spaces operators as Luau.

The lowerers join the separate nodes (`joinSparkleContinuations` in `sparkleContinuations.ts`): each continuation, and each block on a line of its own, joins the last element before it, with only comments, blank lines, `//` text nothing reads and other continuations between, that has no block yet. A property, a control block, an invalid header or item, text that starts no entry, or the element's block ends the element; indentation plays no part. Both the layout tree and the static struct read the joined parts as if written on the element's line (the static key joins the segments' text, `evaluateElement`), and `validateSparkleBlocks` reports a continuation that joins nothing. `lowerHandlerClosure` reports a closure without its `}` on its `{`, and `ValidationAnnotator` reports a prop closure without its `}` the same way, and one whose braces hold no expression. A prop closure that spans lines is read as one expression in the lowerer, which reports its syntax errors; one on a single line is read with its line, as a one-line prop is. Format Document indents a closure's lines one level inside its braces (`BRACE_INDENTERS`).

**Formatting brace bodies (#1227).** The formatter reads the same nodes. Indentation comes from explicit scope depth: body and element brace blocks, multi-line event closures, control blocks and their sibling clauses, continuations, and the Luau blocks inside a closure. An `elseif` or `else` aligns with its owning `if` or `for`. A continuation sits one level past its owning element, while a separate opening brace aligns with that element. Original source columns do not determine struct nesting. The spacing rules live in `utils/braceBodySpacing.ts`: one space before a block's `{` and on each side of its `=`, one inside each brace of a one-line block or of a one-line closure on a brace line (`{}` stays empty), none before a `;` and one after it, and a class glued to the element's name or a class before it but kept one space from anything else (glued to an attribute's value it would join it).

**Each line of a block on its own line (I-4296).** When a block's first line stands on its header's line and the block goes on below, Format Document moves that line down, and a closing word or `}` behind the block's last line gets a line of its own. `blockLineBreaks.ts` in the language server finds these places in the tree, puts the line breaks in, and the text with them is read and formatted again. A moved line gets an indentation that keeps what the tree makes of it: a cue with lines below goes one character left of its first line, since those lines belong to the cue only when they are deeper. A method without `function` right behind a define's `{` stays there, because its `end` is found in another way at a line's start. A line with a keyword error (`readKeywordLine`) stays where it is, and so does a break that would make one.

### 11.8 Styling marks open a span only where their closer follows on their line

Story text's styling marks are shorthands for tags, and the grammar is their single reading: both editors colour from it and the compiler writes each span as the tag it stands for (`collectStoryParts`). Each mark has one style, and the number of marks in its run is the tag's strength:

| Marks | Rule | Tag |
| --- | --- | --- |
| `*`, `**`, `***`, … | `Bold` | `<b=1>`, `<b=2>`, `<b=3>`, … |
| `/`, `//`, `///`, … | `Italic` | `<i=1>`, `<i=2>`, `<i=3>`, … |
| `_`, `__`, `___`, … | `Underline` | `<u=1>`, `<u=2>`, `<u=3>`, … |
| `-`, `--` | `Strikethrough` | `<s>`, `<s=2>` |
| `^`, `^^`, … | `Centered` | `<align=center>` |
| `~~`, `~~~`, … | `EmphasisTilde` | `<wavy=1>`, `<wavy=2>`, … (resolved via the typewriter's `tilde_effect` `texteffect`) |
| `::`, `:::`, … | `EmphasisColon` | `<shaky=1>`, `<shaky=2>`, … (resolved via the typewriter's `colon_effect` `texteffect`) |

Inline `<name>text</name>` tags parsed as `TextCommand` also play any defined `texteffect` (`define texteffect.NAME [as PARENT] { … }`, lowered as a config define in §11.9).

The rules:

- A run of marks opens a span where no letter, digit or mark of its own stands before it, text that is not whitespace follows it, and its closer follows before the end of the span's text on its line (`STAR_OPEN` and its siblings, and `SPAN_CLOSES_AHEAD` in each rule's begin). The run is read whole: one or two dashes open, so `---` stays text and `->` stays an arrow, and a tilde or a colon opens only two or more at a time. Slashes right after a colon that follows a letter or digit open nothing, as a URL's are (`SLASH_RUN`), and nor does a dash before a number, as a minus sign is (`DASH_RUN`: a digit, or a `.` and a digit), so `//Visit http://example.com today//` is italic and `-It is -5 degrees-` and `-It is -.5 degrees-` are struck through as written. Slashes after a run of colons do open (`::/word/::`), and a struck number is written as the tag (`<s>5</s>`), since `-5-` is text. A mark that no closer follows is text: `Visit http://example.com today.`, `It is -5 degrees`, `a *b` and `+ Go *far` read as written.
- A span closes at a run of exactly its opener's run that text precedes and no letter, digit or mark of its own follows (`SPAN_CLOSER`, whose label `open` is the opener's run; a dash before `>` is an arrow's). The begin's scan and the end both read `SPAN_CLOSER`, so a span ends at the closer its begin found. The scan looks for the closer up to where the line's text ends for a span (`SPAN_END`): the line's end or a tag that runs to it, a beat break (`>`, `>>`), a chain mark (`\` before whitespace or the line's end), an arrow, a line comment, a block comment or a `{` left open on the line, glue, or a glued alternator. So no span reaches past a beat, a line or a chain mark, and `*First > second*` is text on both beats. A bar (`|`) or a ` .. ` elsewhere in the text is text inside a span (`Press *yes | no*` is bold `yes | no`).
- The scan also stops at a run that would open a span of the opener's own mark, whatever its length (`SAME_SPAN_OPEN`, whose label `mark` is the opener's mark). So a closer closes the nearest opener of its mark before it, and only where the two runs have one length: `*a *b* c*` is `*a `, then bold `b`, then ` c*`; `**a *b* c**` is `**a `, then bold `b`, then ` c**`; and in `**a *b** c*` the `**` closes nothing, so the line is `**a `, then bold `b** c`. An escape keeps such an opener inside the span as its text (`**a \*b c**` is bold `a *b c`).
- A span never holds a span or an opener of its own mark. It holds the nested copies of the other marks' spans (`NestedBold` and the rest), whose scan (`NESTED_SPAN_CLOSES_AHEAD`) also stops at a run of another mark that could close a span (`OTHER_RUN_CLOSES`). So a nested span closes before the span around it can, and holds no span itself. Where marks cross, the first closer wins and the other mark is text: `*a /b* c/` is bold `a /b`, then ` c/`. `*/bold italic/*` is bold over italic, and in `*/_x_/*` the italic holds the underline and the stars are text. A `/*` opens a block comment, so bold italic is written with the star outside.
- The scan takes one unit at each step and never reads it another way (`SPAN_STEP`), so a line that holds no closer is refused in one pass. A unit the span reads whole is one step, so a mark inside it closes nothing: a code span, an escape of any character but whitespace (`\]` in a suppression too), an interpolation, a block comment closed on its line, and a text, image or audio command holding no bracket, backslash, block comment opener, parenthesis or other command, which the three choice regions read the same way as a display line. A nested italic the span holds is one step too (`NESTED_SPAN`, which stops at an opener of the outer span's mark as the outer scan does, so `*/a *b/*` is `*`, italic `a *b`, `*`), since the span's end is not tried while it is open and its closing slash could read as a comment's start with what follows (`*/x/*`). A nested span of another mark is read unit by unit: it closes before any closer of another mark, so nothing the scan finds inside it is a closer or a region end the span's rules miss. A `<`, `[[` or `((` before no closer of its command is text. At a command the scan does not read whole, the scan stops and the mark is text: in `*1 <b c* d>` the stars are text, since `<b c* d>` is a text command.
- An interpolation is one step (`SCAN_INTERPOLATION`), found by its brackets and quotes alone (`SKIP_BRACES`): from its `{` to the `}` that matches it, past nested braces up to 20 levels, and past quoted text, regex literals (`@/…/`) and long brackets of level 0 to 3 closed on the line, whose braces are text. A backtick string interpolates, so a `{ }` in one is read as code too (`SKIP_BACKTICK_CODE`), with the strings it holds and one level of braces. The scan reads no other Luau, so a keyword, a call in a call or an assignment inside hides nothing: `*{if won then "yes" else "no"}*`, `*{f(g(x))}*` and `*{"}"}*` are bold, and in `*a /{f(x)}/ b*` the italic nests in the bold. A `{` that matches no `}` this way (`{"}`, `{[[}`, `{@/}`, more than 20 levels, a long bracket above level 3, or a regex literal, a long bracket or an interpolating string in a backtick string's code), and `{}`, stop the scan, and the mark is text. `LuauInterpolatedStringExpression` still decides where the interpolation ends. In broken code it can end earlier than the scan's `}`, at a stray `)` or `]`, and then the span ends at the next place its text ends: `*a {) > b} c*` is bold up to the `)`, since the `>` after it is a beat break. A `--` comment that takes the `}` leaves the interpolation, and the span around it, open into the lines below, and the error is reported on the `{`. In choice text the region's text keeps an interpolation whole as one unit wherever `CHOICE_PLAIN_INTERPOLATION` reads it, tables of any depth and keywords included but no regex literal, and leaves only the rest to the Luau rules (`CHOICE_READ_INTERPOLATION`), so the choice regions' outer scans read that unit first and `SCAN_INTERPOLATION` after it (`CHOICE_SPAN_SCAN_PIECE`): `+ Go *a {) > b} c*` is bold to the last star, and `+ Go *a {) /*c*/ > b} c*`, which `CHOICE_PLAIN_INTERPOLATION` cannot keep, is bold up to the `)`. A bracketed direction in display text (`TEXT_DIRECTIVE_ATOM`) skips a `{ }` by a shorter rule (`TEXT_DIRECTIVE_BRACES_PART`), since its pattern holds the skip many times over: past quoted text of all three kinds, whose braces are text, and past one level of braces, so a `)` inside one closes nothing (`(softly {f(")")} now)`). That rule reads a long bracket or a regex literal as plain code, so an unmatched brace or quote in one counts: `(a {[[ } ) ]]} b)` ends at its first `)`.
- A mark that opens nothing is text: `foo_bar`, `Strong-willed`, `word--word`, `a -- b`, `50/50`, `2 * 3`, `Sign here: _____` and a lone `***` read as written, and punctuation on either side of a span does not stop it (`"*qualms*"`, `/Moonlight/.`, `_BANG_.`).
- A `//` is a comment only where whitespace or the line's end follows it (`LINE_COMMENT_MARK`, which `BLOCK_DISPLAY_LINE_INSIDE` reads too), so `//italic//` may begin a line of a block.
- A backtick run is raw only where the next run of exactly its length closes it on the line; otherwise its backticks are text. Raw text is literal and stops only at the line's end or a chain mark that ends it (`RAW_END`), so a `>`, a comment opener or a bar inside a code span is its text. An interpolation after an unclosed backtick is read and evaluated (`` A `far {x} now `` prints the value of `x`).
- In choice text a raw span reads as on a display line, literal from its opening run to the next run of the same length: a suppression bracket, a closing bracket or an arrow inside it ends nothing. A styled span's text in choice text ends at its region's end too (below), so in `+ Cross *far [away] now* x` the stars are text, while `+ Cross *far* [away] now` is bold `far`, then the suppression.

**One scope per span.** Each styled span is a `Scoped` rule: its begin takes the opening run as `SpanOpenMark`, and its end takes the closing run as `SpanCloseMark`. The end's other branch, before `SPAN_END`, is the bail-out every `Scoped` rule's end holds (§3.1). Its `patterns` are `SpanContent` (an on-line block comment, an escape, the inline logic of `InlineLogic` and text commands; glue ends a span's text, so none stands inside one), `Raw`, the nested copies of the other marks' spans, and `SpanRest` (`PlainText`); a nested copy's `patterns` are the same without the spans. The lowerer finds a span's marks by those two rule names at the span's edges, never by `_cN` (§6.4), and writes the span as its tag (`markTags` in `display/shorthandTags.ts`), so `*word*` and `<b=1>word</b>` compile to the same codes and the player and the screenplay read them alike.

**Choice text.** Each choice region has copies of the span rules and their nested copies (`ChoiceStartBold`, `ChoiceStartNestedBold` and the rest; the outer ones are listed in `ChoiceStartSpans` and its siblings), which the sets `ChoiceStart`, `ChoiceOnly` and `ChoiceInner` of `choices.yaml` make (§1.4). `ChoiceStart` copies the display rules, and the other two copy `ChoiceStart`'s. A copy is the display rule with the region's names: its content is the region's (`ChoiceStartSpanContent`: segments, units and dots; `ChoiceStartSpanRest`: `ChoiceSpanMarkText`), and it scans to and stops at `CHOICE_START_SPAN_END`, which adds the region's own end (`CHOICE_START_TEXT_END`, which the other two sets replace with `CHOICE_ONLY_TEXT_END` and `CHOICE_INNER_TEXT_END`), with the whitespace before it, to `SPAN_END`. TextMate has no way to hand a nested rule its parent's end, and the three regions end differently, so each region has its own copies. A text segment stops at every span mark (`CHOICE_SPAN_MARK`), since the span's end must be tried there; a mark no span takes is `ChoiceSpanMarkText`, a token of its own with `Punctuation`'s scope. `choiceSpanCopies.test.ts` fails when a set changes more than that, or a region's scan drifts from the display one. The lowerer writes each region's tags from its own span nodes (`lowerChoice.ts`), so the player renders the menu and the output as the regions read them.

**Alternator arms.** An alternator's arm reads its text through copies of the display span rules (the sets `Arm` and `GluedArm`) that scan to and stop where the arm ends, since the arm's end is not tried while a span inside it is open and a display span would read past it. A one-line alternator's arm (`LuauSparkdownAlternatorArm`) reads `ArmInlineText`, whose copies (`ArmBold`, `ArmNestedBold` and the rest) stop at `ARM_SPAN_END`: `SPAN_END`, the arm's bar and `end`. A glued alternator's arm (`LuauSparkdownInlineGluedAlternatorArm`) reads `GluedArmInlineText`, whose copies (`GluedArmBold`, `GluedArmNestedBold` and the rest) stop at `GLUED_ARM_SPAN_END`: `SPAN_END`, the arm's bar and the closing ` .. `. So `x .. cycle|*a*|b .. y` and `cycle | *a* | b end` are bold `a` in the first arm, while in `x .. cycle|*a|b* .. y` and `cycle | *a | b* end` the stars are text. A block alternator's arm lines are display lines. A bar, an `end` or a ` .. ` outside a one-line or glued arm ends no span's text, and a ` .. ` in a one-line alternator's arm is its text. `choiceSpanCopies.test.ts` fails when a copy drifts from its display rule.

**Performance.** A span's begin scans for its closer, so an opener costs a scan to its closer, to the end of its text or to the next opener of its own mark, whichever comes first. The scan reads each unit once and never reads one another way, takes a run of letters, a run of whitespace or a nested italic as one step, and stops at the next opener of its mark of any length, and a nested span's read stops at the next opener of the nested mark. So each part of a line of unclosed openers is scanned a bounded number of times, whatever the openers' marks and lengths. Both engines read every line of open, nested or unmatched marks in time linear in its length (`grammarRegexSafety.test.ts`), with the scans adding to each line's cost. A line of 16,000 characters of `*a /b _c -d ^e ~~f ::g ` takes the tree parser about 0.3 s and vscode-textmate about 0.6 s, 8,000 characters of every mark's unclosed runs of growing length (`*a /a _a ^a ~~a ::a **a //a …`) take about 0.13 s and 0.26 s, and 16,000 characters of closed `*a* ` spans take about 0.3 s and 1.1 s. In choice text vscode-textmate reads a line of thousands of marks in time that grows faster than its length, since the region's text stops at each mark and the region's patterns are searched again after it (16,000 characters of closed `*a* ` take about 2 s). At a `<`, `[[` or `((` the scan does not read whole, it searches on for the command's closer, as `TextCommand`, `ImageCommand` and `AudioCommand` do outside a span, so a closed span over thousands of unclosed text commands or image openers is read in time that grows faster than its length (8,000 characters of `*a <b <b … *` take the tree parser about 0.4 s and vscode-textmate about 1.7 s). In choice text the tree parser reads a segment holding thousands of unclosed `[[`, `((` or `<` in time that grows faster than its length, with or without a span around them, since each segment searches for the command's closer to the region's end (8,000 characters of `Go [[x [[x …` take about 45 s). Lines of ordinary length are not affected: the 170 KB screenplay of `packages/sparkdown-document-views/test/fixtures/large-screenplay.sd` parses in about 1.4 to 1.8 s and tokenizes in vscode-textmate in about 0.6 s on a loaded machine. These figures were measured on a busy machine and vary by about a third between runs.

**Story-text literals.** A Luau expression writes story text as a literal, `` @`…` `` (`LuauStoryTextLiteral`, beside `LuauRegexLiteral` in each of the four expression lists that hold it, so it reads the same in a `.sdm` file and in a Sparkdown expression). The literal's text is `StoryText`: escapes, `[[…]]` and `((…))` directives (`ImageCommand`, `AudioCommand`), `{expr}` interpolations (`LuauStoryTextInterpolation`, which opens where a display line's `LuauInterpolatedStringExpression` does, so `{}` is text, and which ends as `LuauBacktickStringInterpolation` does, at a string its line ends inside, a closer that is no brace, or the line's end, so an unclosed `{` stops on its line and reads a backtick that ends the line as a string left open; its expression is the `&` line's, `LuauSparkdownExplicitExpression`, whose operators take no line break), `<tags>` (`TextCommand`) and copies of the span rules (`StoryTextBold`, `StoryTextNestedBold` and the rest, with `StoryTextSpanContent`). A `<`, `[[` or `((` whose closer comes only after the literal's closing backtick is text (`StoryTextUnclosedOpener`, before the commands), and the span scans read commands through `STORY_TEXT_SCAN_TEXT_COMMAND` and its siblings, which stop before a backtick, so no command reads past the literal. A literal is one beat's text on one line: it ends at its closing backtick or the line's end, and a `>`, `>>`, `->`, a chain mark and a comment mark are text inside it. So its spans scan to and stop at `STORY_TEXT_SPAN_END`, the closing backtick or the line's end, through the display scans with that end in the place of `SPAN_END` and `STORY_TEXT_SCAN_PIECE` in the place of `SPAN_SCAN_PIECE` (the set `StoryText`, §1.4), a piece that reads no comment, since the literal has none. A backtick ends the literal, so it holds no raw span, and `` \` `` writes a backtick. A span around a display line's `{…}` that holds a literal skips the literal as quoted text, so marks inside it close nothing.

**Readers that pair marks by their own rules.** None: the player reads no marks, tags or directives in text it is handed, so a string a script computes shows as written, and the grammar is the one reader of story markup.

### 11.9 A define's brace body

`define KIND.NAME [as PARENT] { … }` and `define NAME { … }` are `LuauDefine` nodes. A header with a name is the first form of `LUAU_DEFINE_HEADER` (`LUAU_DEFINE_BRACE_HEADER`), and its name is never the bare word `as` (`LUAU_DEFINE_BRACE_HEADER_NAME`). A define with no header whose `{` follows `define` takes its last, empty form. Text a header cannot read, up to a `{` on its line, a line comment or the line's end, is `LUAU_DEFINE_UNREAD_HEADER_TAIL`, after a header or in place of one (`LuauDefineUnreadHeader`, read as stray closers and unread tokens, which the define's validation reports). The text passes over strings, long-bracket strings and block comments whole, so a header with no name the begin can read (`define as companion`) still opens a body. A define's `{` opens `LuauDefineBody`, a `brackets: true` child of the define's content that opens only right after the begin (`\G`; the header takes the whitespace and the block comments after its name and parent before the `{`, and the begin the text it cannot read, so the body's members are still read), whose `_content` holds the define's members (properties, methods, functions and the statements the define's validation reports) and whose `_end` takes the `}`, or ends before an `end` that begins a line no further in than the define's own line, or an `end` on the line of the define's `{` that no `}` follows there. No rule sees past its line, so that indentation is what tells an `end` that follows a define left without its `}` from a stray `end` in a complete one, which the body reads as `LuauStrayCloser`, as it does a stray `else`, `elseif`, `until`, `)` or `]` (`LuauStrayBracket` builds the node for the two brackets). A nested block, and a table that is a field's value (`LuauDefineTable`, a variant of `LuauTable`), know only their own line's indentation, so each ends before an `end` in the first column, or one on the define's own line that no `}` follows there, and reads any other closer as a stray one. A line is the define's own when it begins with the text that the begin of the body, the block or the table labels `line`, up to its `{` (`LUAU_DEFINE_LINE`). The label reads strings and comments whole, so a `define x {` in a string opens nothing, and it is empty unless an `end` follows on the line, because each different text in it is another pattern to compile. The parser reports a stray closer in such a table and reads the entries after it (`passStrayClosers` in `readLuauExpressions.ts`). A table in a call, in parentheses or in an `if` value is a plain `LuauTable`, which ends before any closer it did not open. The define ends right after that `}` (`(?<=[}])`), taking a comment that runs to the end of the line. A define ends before a closer it did not open (`LUAU_NOT_BRACE_CLOSER`), so a define whose body ended before an enclosing block's `end` leaves it to that block. Without a body, a define ends at the first later line that is not blank, a comment or a `{` (`HEADER_WITHOUT_BODY_LINE`), so a header written without a body leaves the lines after it to the story; a `{` on the line after the header is read as a table, the define ends after its `}`, and the define's validation reports the brace where it stands.

`override` and `replace` open the same nodes: `LuauDefine` for a dotted target or a kind, and `LuauLayout` and `LuauComponent` when the word is followed by `layout` or `component` and a name. The word is a `LuauAmendKeyword` in the node's begin, and `amendModeOf` (`compiler/syntax/amendSyntax.ts`) tells such a block from a definition. The words are not reserved, so a begin takes one only where the rest of the line is a header (`LUAU_AMEND_TARGET_AHEAD`, `LUAU_AMEND_ELEMENTS_AHEAD`): `replace = 2` and `override(x)` read a name, and `replace the lamp` in a scene is story text. A `{` after the target on the same line makes the line a header whatever the braces hold, so `replace the {lamp}` is a declaration out of place, as `define the {lamp}` is. A comment ends the header, in story marks (`//`, `/*`) as in Luau's `--`, so a `{` inside one does not count: `replace the lamp // {why}` is story text. A header those lookaheads take and the block can't use, such as `replace layout.main { … }`, still opens its node, so the header checks (`amendRejection` in `compiler/syntax/amendHeaders.ts`) can say what to write. `amendRejection` alone decides whether a block applies: every reader of a block's body asks it, `appliedConfigKind` for the config kinds, and passes over a block it rejects.

The readers of a define's members take them from `defineMemberContent` (`compiler/syntax/defineSyntax.ts`), which returns `LuauDefineBody_content`, the define's kind from `defineKindNode` and its `as` parent from `defineParentNode`. A define lowers under its kind alone: `define character.hero { … }` declares `hero` under `character`, and `define character.O as companion { … }` declares `O` under `character`, with `character.companion` as the parent it inherits from, so it is reachable only as `character.O`. The program's validation (`define-kinds`) refuses a kind that is neither a builtin kind nor a type declared with `define NAME { … }`, and an `as` parent that is not a define of the kind. The same check refuses a `component` whose `as` parent is itself, unless it extends a builtin of its own name, or is neither a declared component nor built in: the builtin elements count (`BuiltinComponentName`), and so does the word `component`. A header whose `as` names nothing is reported on its `as` for a define and a component (`parentWordWithoutName`, `compiler/syntax/parentClause.ts`). A `layout`'s header takes no `as`. A define whose kind is `style`, `animation`, `theme`, `framing`, `morph` or `texteffect` lowers through `lowerConfigDefine` instead, to the `program.context` entry and declaration that kind's own lowering produces: a style is a `context.style` entry, and the other five are a `__defs` declaration, with framing and texteffect fields checked as their own bodies are. Its values keep their Luau reading: a string is its text, a bare name its text, `kind.name` a reference, and a number a number, except in a style, which keeps every value as text, so `text_weight = 400` is `"400"`. In the other five kinds a string that holds only a number is that number, so `zoom = "1.2"` is `zoom = 1.2`. Its `as` parent is a declaration of the same kind. A `store`, `read` or `write` field, or a method, in one of these kinds reports that the kind has none.

The body of a define whose header names `style`, `animation`, `theme`, `framing`, `morph` or `texteffect`, with a name or as the kind's default (`define style { … }`), opens `LuauConfigDefineBody` instead of `LuauDefineBody`. The kind is in the header, which the define's begin has already taken, so the body's begin reads it behind the `{` on its line (`LUAU_CONFIG_DEFINE_HEADER_BEHIND`). That body and its fields, blocks, assignments and the tables written after `=` (`LuauConfigTable`) are variants of the rules above and of `LuauTable` (§9.3), with the same node names. A quoted value whose closing quote ends the value, after `=`, as a block's or a table's list entry, or inside a table, is `LuauConfigDoubleQuotedString`, a variant of `LuauDoubleQuotedString` whose content reads its shapes with `ConfigValueShape`: a colour (`#fff`, `rgb(…)`, `hsl(…)`), a function call (`var(__accent)`, `cubic-bezier(0.4, 0, 0.2, 1)`: the name, the parentheses, the arguments and their separators), a number with a unit (`0.3s`, `12px`, `50%`, as amount and unit) and a number. Any other text in the quotes, such as a keyword (`"infinite"`), stays string text, and the quotes keep the string's scope. A string that an operator or a call goes on from (`"a" .. b`), and every quoted value in the body of any other kind, is read as it is everywhere else.

A member is a field, a method or a function. A field's key is a name, a bracket key (`["> text"]`) or a parenthesised key (`LuauDefineParenKey`, `(> text)`), whose text between the parentheses (`LuauDefineParenKeyText`), trimmed, is the key; the key ends at the first `)` that `=` or `{` follows, so nothing counts the parentheses or quotes inside it, and every word inside it, `end` included, is key text. Two lines read as this rule says and not as they look: in `t { (1 + 2) * 3, (k) = 5 }` the whole of `1 + 2) * 3, (k` is one key, so a key after a value in brackets goes on its own line, and in `(#v=") = ") = 1` the key ends inside the quotes, which is reported as an unfinished string. A key with a type (`(max hp): number = 3`) ends at the `)` before the `:` where its own text nests parentheses at most one deep (`LUAU_DEFINE_TYPED_PAREN_KEY_PART`). The key text is highlighted by the selector rules `LuauDefineParenKeyText` includes: selector operators, attributes, states, pseudo-classes, element and class names, and keyframe positions (`from`, `50%`, `to`). An attribute's, a state's, an element's and a class's name holds letters, digits and underscores (`SPARKLE_NAME`); a class, state or attribute name that hyphens join (`(.my-class)`, `(@my-state)`, `(#my-prop=1)`), `@` parts included (`(.mia@night-mode)`, `SPARKLE_HYPHEN_JOINED`), is read whole as `LuauSparkleHyphenatedName`, which `hyphenatedNames` reports, and CSS written after a colon (`:last-child`) is read as written. A builtin element name (`BuiltinComponentName`) is one only when no letter, digit, underscore or hyphen follows it, so `text1` is a custom element name. An element name is read whole as `CustomComponentName`, hyphens included, because a morph's layer labels (`(eyeball_shadow_left)`), which name the artwork's layers, are written in the same key; `hyphenatedNames` reports an element name, a builtin one included, that holds or touches a hyphen only in a `style`'s key (`(my-el)`, `(my-)`, `(-text)`, `(@not(my-el))`, `(@nth_child(2 of -my))`). A parenthesised key holds no comment: a `--` after a selector function (`(@not(a)--my)`), in a selector list (`(@not(--my))`, `(@nth_child(2n of --my))`), in `@nth_child`'s formula, in quoted text (`(@is("--my"))`) or in an attribute's value (`(#variant="--a")`) is hyphens or text. A name in a selector list never begins with a hyphen: its hyphens are `SelectorIllegalHyphens`, coloured as not recognised, and `hyphenatedNames` reports the name they touch.

In a key the selector rules (`definitions/yaml/grammar/selectors.yaml`) colour a component only where the compiler's selector writer (`packages/sparkle-style-transformer/src/utils/sparkleSelector.ts`) writes a class for it, and a state only where the writer reads one. The writer reads a name as a component at the start of a selector and after whitespace, a comma or a combinator, so a word joined to other text (`(&card)`, `(a[b]c)`) is a `SelectorUnnamedWord`. `@is`, `@not`, `@has` and `@nth_child`'s `of` take a selector list. A pseudo-class's own list (`:is(…)`) is raw CSS, where only states and the functions that hold lists are read. An attribute's name ends at an `@`, so `(#open@hovered)` holds a state, and a value is quoted or bare: a `=` or a `{` anywhere else is a plain character, and what follows it is read as the rest of the list. The arguments of `@theme`, `@screen_size` and the other value functions (`SelectorValueParameters`), `[…]`, quoted text and `@nth_child`'s formula are plain text. `none` as the whole argument of `@speaker` or `@variant` means that the line has none, so it is a keyword there (`SelectorNoLineLabel`). In an at-rule's prelude (`(@media …)`, `(@container …)`) a component is read only in the lists of `@scope(…)` and `@supports selector(…)`, and a state only before the first comma outside parentheses. `selectorKeysMatchWriter4563.test.ts` compares the names both engines colour with the ones `readSparkleSelectorNames` returns, over generated keys, so a change to the writer or to these rules that parts them fails there.

A parenthesised key begins a member only at the start of its line or after a `{`, `,` or `;`, and only when `=`, `{` or an annotation follows its `)` (`LUAU_DEFINE_PAREN_KEY_FIELD`); any other `(` begins a value, such as `(1 + 2) * 3` in a block. A compound operator after any of these keys (`color += 1`) is read with its key and value, a bare name's by `LuauPropertyCompoundAssignment`, and `reportCompoundAssignment` reports the operator and sets nothing. A field is `key = value`, read by `LuauPropertyDefinition`, or `key { … }`, read by `LuauDefineBlockAssignment`, whose begin takes the key and the whitespace before the `{` and whose `LuauDefineBlock` holds the block. A field's type stands between its key and its `=` (`hp: number = 3`), read by `LuauTypeAnnotationOperation` as a local's is. The `:` after a key belongs to the field unless a call (`a:b(1)`) or an expression (`x: a + 1`) follows it (`LUAU_DEFINE_KEY_COLON`), so a `:` with nothing after it yet takes nothing from the field below. It begins an annotation when what follows starts a type and is no value (`LUAU_DEFINE_KEY_ANNOTATION`), with or without an `=` after it; a field with a type and no value is reported. A bracket that a field's type leaves open ends before the `=` of the field's value, so the value and the lines after it stay the define's. The type rules such a field reads are variants of the ones every other type uses (`LuauDefineTypeAnnotationOperation`, `LuauDefineTypeLiteral`, `LuauDefineTypeTableStruct` and the others beside them, §9.3), with the same node names, and only the variants' ends stop at the `=`. A type outside a definition's field, such as an alias with a default (`type Box<T = number>`), is read by the original rules. An `=` that a closer of the bracket's kind follows on its line, outside the brackets, quoted text and comments of the value, is inside the type (`LUAU_DEFINE_TYPE_VALUE`, and `LUAU_DEFINE_TYPE_ARGUMENT_VALUE` for `<`), and the bracket reads on to that closer. The text of the line does not say whose closer it is, so a `{`, `(` or `[` left open in a definition or block that closes on the field's line takes a closer of that block. A closer of another bracket ends the type's bracket, as in every other type, unless the bracket's own closer follows it on the line with no `=` between them (the four `LUAU_NOT_TYPE_…_CLOSER` in the `with` of the set `LuauDefine`): then it is a stray closer, an unread token of the type (`hp: { a: number) } = { a = 1 }`), and so are the other closers before the bracket's own, a `}` in parentheses, an index or type arguments included (`hp: (number]}) = 10`). A closer after a whole type (`hp: number) = 10`) is the body's `LuauStrayCloser`, and the value behind it belongs to no field. The author gets Luau's error at the `=` (`reportEqualsInType` in `compiler/lower/define/defineProperties.ts`), and the block is one closer short, as after any missing one. Text that both a type and a value can start with (a literal, `(…)`, `{…}`) is a value unless a type's operator or a lone `=` follows it, or the table's first entry is one only a type has, as in `{ [string]: number }` (`LUAU_DEFINE_LONE_VALUE`). A `(…)` counts to its own `)` here, past stray closers in it (`hp: (number}, string) -> number = f`). A `{` or `(` that ends its line opens a value, since the grammar cannot see what follows on the next. `LuauPropertyColonOperation` reads such a value, and reports the `:` written in place of the `=`. A type that ends its field at a `|`, `&`, `->` or a module's `.` is `LuauDefineUnfinishedType`, which stays on its line: in a definition, only brackets, or a `|` that begins the next line, carry a type on. The `:` right after an open mark (`...: number`) begins a type too (`LuauDefineOpenType`), and one with nothing after it is `LuauDefineOpenMissingType`. A block holds fields, list entries `{ … }` (another `LuauDefineBlock`), positional values (`LuauExpression`), comments and the separators `,` and `;`. It also reads the statements an author may write there by mistake (`LuauDefineBlockStatement`), so that a `do … end` ends at its own `end` and the block at its own `}`; the compiler reports each one and sets nothing. A `return` in a body or a block is `LuauDefineReturnStatement`, which ends with its line, so the next line's key is not read as the value returned. A method ends at the first `end` that no block inside it takes, wherever that `end` stands on its line. A call at the start of a body's line with a `;` or `,` right after it (`print(1); ring = 2`) opens no `LuauMethodDefinition`, since Luau takes neither after a method's parameters, so the call is a statement and `ring` a field. A begin sees one line, so a `(` left open there opens `LuauMethodDefinitionOverLines`, a variant that ends with the `)` of its parameters when a `;` or `,` follows it; `isDefineMethodCall` calls such a node a call. A method written without `function` (`f() … end`) is not opened in a block, where `f()` is a list entry: its lines are read as entries and its `end` as a stray closer, and the compiler (`blockMethodEnd`) takes the lines from the call to an `end` in the call's column as one method, which it reports once. A comma ends such a statement as it ends a field, so `a.b = 1, c = 2` is a statement and a field (`LuauDefineBlockReassignment`), in a body as in a block; a call before a comma in a body is `LuauDefineCallBeforeComma`, which builds a `LuauReassignment` node. An `if` there may be a value (`if a then 1 else 2`) or a statement, on one line or several, so one rule (`LuauDefineBlockIf`) reads both and takes an `end` when there is one; the compiler (`isIfStatement`) calls it a statement when it has an `end`, has an `if` with no `else`, or holds a statement in an arm. Its `then` and `elseif` arms run to the next clause keyword. Its `else` arm is one line, so the lines below are the block's own again. Only the next line can show an `end`, so the rule takes the line break after its `else` arm, with the blank lines and comment lines that follow; the item below then has no `Newline` before it, and a reader that asks whether the item before it ended its line asks `endsItsLine`. A key that hyphens join before a `{` (`my-block { … }`) is the reported `LuauSparkleHyphenatedName` of its `LuauDefineBlockAssignment`, and its block is read as any other. A key that hyphens join before an `=` (`text-color = "white"`), in a brace body, a block or a table in a config define's body (`LuauConfigTableEntry`), is read by `LuauHyphenatedKeyAssignment`, whose name is the reported `LuauSparkleHyphenatedName`; no hyphen in it comes right before another (`SPARKLE_HYPHEN_JOINED_ELEMENT_NAME`), so `text- = 1` is read whole and a `--` after a name begins a comment. In a config define it is `LuauConfigHyphenatedKeyAssignment`, whose value is read as the body's other values are, so a table after it is a `LuauConfigTable` and its own hyphen-joined keys are reported too. A block that spans lines takes one field per line with no separator. `lowerDefineBlock` builds the table `key = { … }` would build, and reports two fields written on one line with no separator between them; the brace body's members are checked the same way. The value after `=` is a Luau expression, so a table there is a Luau table constructor. A key and its `=` or `{` share a line: the field's begin reads one line, so a key with its `=` or `{` on a later line reaches the readers as separate nodes, and `unassignedFields.ts` (`compiler/syntax`) recognises them there by node and line, as it does a config define's line with no `=` (`blend fade`, `color: red`) and any define's `name "text"`, so the readers report the line on its key and keep the other fields. Format Document indents a brace body and each block one level (`LuauDefineBody` and `LuauDefineBlock` are indenting blocks; the define itself adds none when it holds a body), spaces their braces as an element block's (§11.7), and compacts a body or block that holds only blank lines to `{}`.

## 12. Whitespace classes — picking the right one

The auto-formatter (`FormattingAnnotator`) decides how to normalize whitespace by **position first, node name second**. Whitespace runs at the **start of a line** are treated as indent regardless of which capture they sit under; runs at the **end of a line** are treated as trailing whitespace the same way. Only mid-line runs need their node name to disambiguate.

That position-based dispatch is why the grammar has no dedicated `Indent` rule any more — the formatter detects line-start position without needing the grammar to tag it. `TrailingWhitespace` is still defined (and used in one place — the `EndOfLine` Switch rule — where a parser-level "match only at end of line" pattern is required so we don't accidentally eat leading whitespace), but it's a niche tool: capture-list authors should usually reach for `OptionalWhitespace` and let the formatter's position check route line-end runs to "trailing" by name.

| Rule                 | Match                | Where to use                                                                                                                                                                                   |
| -------------------- | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Newline`            | `\r\n` / `\r` / `\n` | end of a line, always                                                                                                                                                                          |
| `Whitespace`         | `[\t ]+`             | mid-line whitespace that should be preserved as-is (dialogue body text, the spaces before a line-ending `..`, break pacing). Also the natural pick for leading-WS captures: the formatter still normalizes those at line start. |
| `TrailingWhitespace` | `(?<!^)[\t ]+$`      | parser-level "match only at line end" — used inside the `EndOfLine` Switch rule where an unanchored WS pattern would eat leading whitespace too. Rarely needed in capture lists.               |
| `ExtraWhitespace`    | `[\t ]+`             | mid-line whitespace that should collapse to nothing                                                                                                                                            |
| `RequiredWhitespace` | `[\t ]+`             | mid-line: normalize to exactly one space; insert one if the capture matched zero chars                                                                                                         |
| `OptionalWhitespace` | `[\t ]*`             | same mid-line behavior as `RequiredWhitespace`; the regex spelling documents that the rule author considers the gap optional                                                                   |

`RequiredWhitespace` and `OptionalWhitespace` differ only in the regex quantifier they expose (`+` vs `*`) — useful as grammar-side documentation of intent. Mid-line, the formatter treats them identically.

**Position-based override.** When _any_ whitespace-class node lands at the start or end of a line, the position check wins:

- At line start → "indent" (`FormattingAnnotator` normalizes the run to the current block-indent depth).
- At line end → "trailing" (trimmed when the LSP `trimTrailingWhitespace` option is on). After an option's speaker cue (`ChoiceCue`) the mark starts at the second character, because the first blank is what makes the text a cue. `* GUIDE: ` is an option with a cue and no text, which the menu leaves out, and `* GUIDE:` is an option whose text is `GUIDE:`.
- Otherwise → mid-line dispatch per the table above.

So if you write `({{WS}}*)` somewhere a value can sit at line start AND mid-line (`name: type` vs `\n  name: type`), reach for `#OptionalWhitespace` and let the formatter do the right thing for each case — the position check covers both.

**After a leading `..`.** A `LeadingGlue` node is the `..` that begins `InlineAction`, the text after the colon of any other inline display line, or a block body line. At the start of a line's text it marks the line as joining the line shown before it when that one ends with `..`, which the engine checks as the story runs (`docs/runtime/RUNTIME.md` §3.1), and the line shows its text without the mark or the spaces after it. The whitespace after the mark is the author's, so the formatter leaves a `RequiredWhitespace` or `OptionalWhitespace` run that begins where a `LeadingGlue` ends as written: `.. B`, `..B` and `..   B` keep their spacing. A line that starts with an interpolation is an ordinary display line (an `ImplicitAction`, #1746), so in `{x} ..   more` the `..` is display text in the middle of the line, which the player shows together with the spaces after it, and the formatter leaves it as written.

**After text on a display line.** A script plays the spaces between two parts of a display line, so `One. -> other` and `One.-> other` play different text. Where a `RequiredWhitespace`, `OptionalWhitespace` or `ExtraWhitespace` run follows text on such a line, the formatter neither adds a space nor removes one. Two or more spaces there become one, which plays the same. This covers the gap before a divert, a chain mark, an image or audio command and an interpolation. Two gaps play nothing and still become exactly one space: the one after a divert's `->`, and the one between a divert and the `]` of an option that has no text before its `[`, as in `* [One.] -> other`.

**Empty lines.** Two or more empty lines in a row become one, except inside a display block's body, where each empty line before the last line plays as an empty line of the text. There the formatter keeps every empty line and only trims the spaces on it. Empty lines after the block's last line play nothing and become one. A line of spaces that is indented less than the block ends the block. Where it follows a comment that is the block's last line, the formatter keeps its spaces: an empty line there would belong to the block, and the block's empty lines above the comment would then play.

**A common mistake** is to use `Whitespace` (preserve-as-is) where `RequiredWhitespace` would be more correct. When in doubt, ask: should auto-formatting ever change this whitespace mid-line?

- Yes → `RequiredWhitespace`, `OptionalWhitespace`, or `ExtraWhitespace`.
- No (e.g. inside a string literal, dialogue typing pacing) → `Whitespace`.

**Switch rules can't include `OptionalWhitespace`.** A `patterns:` list whose member's regex can match zero chars causes the parser to loop. Use `ExtraWhitespace` (or `Whitespace`) inside `patterns:`; reserve `OptionalWhitespace` for capture targets where a zero-width match is the parser's natural "no whitespace here" signal.

## 13. Two-context rules: LuauX and LuauSparkdownX

Many block-shaped constructs come in pairs because the same syntactic shape needs to accept different content in different contexts:

| Pair member                              | Used where                                                          | Accepts                                                           |
| ---------------------------------------- | ------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `LuauIfBlock`                            | pure-Luau context (inside a function body, inside `return (...)`)   | only Luau expressions and statements                              |
| `LuauSparkdownIfBlock`                   | sparkdown context (inside a scene, branch, or other narrative flow) | Luau **plus** display lines, `SparkdownStatement`, narrative text |
| `LuauSequentialAlternatorBlock`          | pure-Luau context (inline `{queue\|A\|B\|C}` in an expression; `LuauSequentialAlternatorLineStart` where the word begins its line) | a candidate: arms in `LuauAlternatorArms`, parsed as Luau, and an alternator only when it holds an arm separator, there or as its head's last token (§10.1, I-1310, I-1408) |
| `LuauSparkdownSequentialAlternatorBlock` | sparkdown context (block-form `queue \| A \| B \| C end`)           | arms parsed as display text                                       |
| `LuauReturnStatement`                    | pure-Luau context (a function body and the blocks inside it), and a narrative line's `&` statement or expression (`& return`, `& f() return`, `& repeat return`) | values on the `return` line, or on the next line when `return` is the whole of its line, and the rest of its list past a comma that ends or begins what follows on its line |
| `LuauDoBlock` | pure-Luau context | do blocks may contain multiline function code; a pure-Luau body has no `&` marker, and a line there that starts with `&` continues a type (`LuauTypeOperatorLineContinuation`) |
| `LuauSparkdownExplicitStatement`, `LuauSparkdownExplicitDoBlock` and its bounded if/loop body rules | narrative `&` line | explicit code and nested blocks end at the narrative line boundary unless a bracket carries them on (§11.5); nested markers use `LuauSparkdownExplicitBlockStatement` to leave block closers to their parents |

### 13.1 Why pairs exist

The narrative explicit expression family, which every story statement reads its values, types and conditions with (§11.5), is closed over its recursive access, type and operator children: ordinary expression continuation stops at the story line boundary. Its counterparts preserve the original scopes and captures but have distinct rule identities. Its brackets have no counterparts: it includes the Luau bracket rules, which carry a story statement on to their closer or the next named header (#1907). Genuine function definitions/expressions and type functions retain their established multiline headers and bodies. Complete opaque strings, comments and regex constructs, and existing structured style/layout/Sparkle definition bodies, retain their established ownership; a complete multiline comment can therefore keep the code suffix on its closing line in the Luau island. An unfinished operation or annotation has no such exception. `SparkdownExplicitTag`, `SparkdownExplicitTags`, `SparkdownExplicitAnnotation` and `SparkdownExplicitDivertPath` preserve their original non-Luau category.

The `Sparkdown`-prefixed variant generally accepts the Luau forms plus display-context constructs. Explicit statements are a bounded exception: narrative `&` marks one line, while an actual function body remains Luau across lines. Unmarked `return` in a narrative body is ordinary display text, so the shared declaration bundle does not include returns; `LuauExpression` includes `LuauReturnStatement` for code contexts. Narrative code reaches its bounded counterpart, `LuauSparkdownExplicitReturnStatement`, through `LuauSparkdownExplicitStatement`. The converter independently prevents a narrative return from reading the next story line as its value. A function definition inside an explicit statement still has a real multiline function body. **If you add a new block-shaped construct that should work in both contexts, you almost always need to write both variants** (and remember §3.2 — each variant's `patterns:` must be exhaustive for its context).

When you see a bug like "this works in a scene body but not inside a function," the cause is often that the rule's pure-Luau variant is missing a child pattern its Sparkdown variant has.

### 13.2 Shared body rules: `LuauBlockBody` and `LuauSparkdownBlockBody`

To avoid having to keep the body-content pattern list in sync across all 7 paired block rules, the actual body tail lives in two shared `Switch` rules:

- **`LuauBlockBody`** — body content accepted inside every pure-Luau block (`LuauIfBlock`, `LuauForLoop`, `LuauWhileLoop`, `LuauRepeatLoop`, `LuauDoBlock`, `LuauElseifBlock`, `LuauElseBlock`, `LuauFunctionDefinition`, an alternator's arms, `LuauAlternatorArms`). Wraps `LuauControlBlock`, `LuauExpression`, `LuauCommaSeparator`, `ExtraWhitespace`, `Newline`, and last `LuauUnreadToken` (§3.2). A pure-Luau body holds no narrative text. A line in it that is not Luau (`Hello there.`, `Hello!`, `U.S.`) is read as far as the statement rules read it (`Hello` is a name, `there.` an access path with a dangling `.`), and a token none of them reads (`!`, `@`, a stray `)`, a `then` no `if` owns) is a `LuauUnreadName` or `LuauUnreadCharacter` leaf. A name keeps its usual scope; a character has no scope or tag of its own, so it takes the body's scope, as text a statement rule passes over does in both engines (§17.1). Its error marks it. The tiling, not a line-shape test, keeps the block to its own `end`: the former `LuauInvalidStatement`, which took such a line whole when it could tell from the line alone that it was not Luau, is gone.

  The converter (`readLuauAst.ts`) reads an unread leaf through its own Luau lexer, as it reads a `run` file's text, and marks the tokens `unread`. The validator reports nothing for a statement that holds one, or that Luau's recovery reads after one on its line (`ValidationAnnotator.ownedByUnreadReading`). So `print(1;)` reports `Expected ')' (to close '(' at column 8), got ';'`, and `Hello there, friend.` reports what Luau reports for it. A line whose reading depends on the line before it (a lone name, a comma list of values) is reported by the lowerer when it is not a statement (`reportExpressionStatement` in `lower.ts`).

  **Reporting policy (I-1322).** In a pure-Luau body (a function's own Luau, its header and its body, and a `.sdm` or `run` file), the converter's parse errors are the syntax diagnostics: the type checker reports every one, in Luau's words at Luau's ranges, Luau's recovery from the first error included, so the set is what Luau's own parser reports for the same text (`luauForeignCloser1318.test.ts`, `luauEveryError1322.test.ts` and the `MalformedExpressionAtEveryPosition` and `MalformedTypeAtEveryPosition` ports hold forms to the official parser's whole list). The grammar's job there is the tree: to keep each statement whole and each block to its own closer, tiling what no rule reads, so the converter sees the tokens Luau sees. The validator reports none of Luau's own errors there (`ValidationAnnotator.inPureLuau`); where it or the lowerer reports the same error, the type checker's report stands in its place (`validateTypes` in `SparkdownCompiler.ts`), and a different report of Sparkdown's own at the reading's token (an unsupported 64-bit integer literal, a hint for a type name with two module prefixes) keeps it. A story statement's Luau (a statement at the top level or in a scene, an `&` line) is bounded by its line, and its errors keep one owner each (#931, #1907): the reading's for a construct only it finds malformed and for a statement that holds a token the grammar left unread, Sparkdown's own syntax's for the rest, as before. Two Sparkdown reports sit outside any Luau: an `end` at a script's top level that closes no scene, branch or block (`Expected <eof>, got 'end'`, `validateOpenBlocks`), and text after a scene's or branch's header (`Unknown`, reported on the header line; a `--` comment there is a comment). The grammar still reads text and one-line blocks after a keyword on a story line; `TEXT_AFTER_KEYWORD` (`validators/syntax/keywordLines.ts`) reports them, and `oneReportPerKeywordLine` leaves out every other report of that line.
- **`LuauSparkdownBlockBody`** — body content for every sparkdown-context block (`LuauSparkdownIfBlock`, `LuauSparkdownForLoop`, etc.). Wraps `LuauSparkdownExplicitStatement`, `LuauImplicitStatement`, `LuauSparkdownControlBlock`, `SparkdownStatement`, `LuauExpression`, `ExtraWhitespace`, `Newline`. **Does not include `LuauCommaSeparator`** — a display line could legitimately start with a comma (`, she muttered`) and we don't want the parser to treat it as a structural token.

### 13.3 Statement bundles

Three `Switch` rules cover the different statement shapes a body might need to accept:

- **`LuauDeclarations`** — declaration-shaped statements: `function`, `local`, `const`, `break`, `continue`, `goto`, label declarations, type declarations, and the `define`, `layout` and `component` declarations. Does _not_ include returns, reassignments, function calls or an `until` condition (a loop's `LuauUntilCondition`, which `LuauControlBlock` reads). `LuauExpression` reaches `LuauExpressionDeclarations`, the same without `break` and `continue`, which are statements only where a statement begins.
- **`LuauReassignment`** — the bare reassignment form: `x = expr`, `obj.field = expr`, `obj.a[k].b += expr`. Does _not_ cover declarations. As in Luau, its target and value lists continue past a comma that ends the line (`LuauCommaLineBreak`, as in `LuauVariableDefinition`). Its begin consumes the targets and looks ahead for the operator, which `LuauAssignmentOperation` reads with the first value; it also begins at a target list that ends its line with a comma (`a,` then `g = 1, 2`), since nothing else in Luau code starts with a name and a comma. It ends where the line after the comma starts a statement: its `end:` checks `LUAU_LIST_LINE_START_STATEMENT` only at the start of a line (`(?<=^{{WS}}*)`). Its value goes on past an `=` that ends its line too, as in `LuauVariableDefinition` (#1247), so an `if` that begins the next line is the if expression it assigns. Like the narrative rule, it also ends at the start of a column-0 line that a line break carried it onto (§11.5), including the unindented line after such a comma, which the converter reads as the rest of the statement. A target may call a method before its last field or index (`a:b()[1], c = 1, 2`, `LUAU_REASSIGNMENT_METHOD`), and may hold block comments between its parts. A call's arguments and an index are read to their own closer, past strings, long brackets, comments and nested brackets (`LUAU_REASSIGNMENT_CALL`, `LUAU_REASSIGNMENT_INDEX`, each a variable that includes itself, §1.4). An index never begins at a long bracket, so `f[=[a]b]=]` is a call. A narrative body (`LuauSparkdownControlBlock`) includes `LuauSparkdownReassignment` instead, whose method call has no space around its colon, since a name, a colon and a space begin a line of dialogue (`TEACHER: f(x).y = 3`, `LUAU_STORY_REASSIGNMENT_TARGETS`); after a `;` no dialogue can begin, and `LuauSparkdownFollowingStatement` reads the spaced form. The narrative rule has no line-break pattern, reads its `=` with `LuauSparkdownAssignmentOperation` and its values with the bounded family, and so ends at its line unless a bracket carries it on (§11.5); a comma it ends with is reported as missing its value at `<eof>`.
- **`LuauSparkdownExplicitStatement`** — the `& …` explicit-statement form, which exists only in narrative bodies and keeps their line boundary. Each assignment on the line is a `LuauSparkdownExplicitLineReassignment`, whose node is `LuauSparkdownExplicitReassignment`; it ends before an arrow after its value and before the next `&`, which the rules of the story's line read. A function body is Luau throughout and has no marker: a call or an assignment there is written as in Luau, and a line that starts with `&` continues the type before it as an intersection member (#1374).

Bounded if/loop conditions, and a story `if` or `elseif` header's condition, read a parenthetical with `LuauParenthetical`, as every story statement reads its brackets (§11.5): an unfinished one carries the condition on to its `)`, a block closer or the next named header. The bounded block validator reports a missing `end`/`until` on its explicit line; a later narrative closer cannot repair it.

When wiring up a parent block's `patterns:`, you typically want the bundles for its context included. The `LuauControlBlock` Switch rule pulls in `LuauDeclarations` and `LuauReassignment` for a pure-Luau body; a narrative body includes `LuauSparkdownExplicitStatement` itself.

---

# Part VI — Workflow

## 14. Adding a new feature: the checklist

This is the order to follow when introducing a new construct to the language. It's the most useful single page in this guide once you've done the orientation pass.

1. **Sketch the desired parse tree.** Write the source on the left, draw the node hierarchy on the right. This is where you decide what nodes you need. (Apply the Golden Rule, §5: every meaningful piece gets its own named node.)
2. **Add variables** for any new keywords or operator patterns, in the topic's file under `definitions/yaml/grammar/` (§1.4). Use `words:` for keyword sets so word boundaries are automatic. Don't inline repeated fragments. (§7)
3. **Write the rule.** Pick the smallest shape that works: `match` for atoms, `patterns` for dispatch, `begin` with `end` and `stopBefore` for regions. (§§2–4) Set `tag` AND `name`. (§8) Set `brackets` if applicable. (§9)
   - **For region-shaped constructs, ask "how much of the document will this capture?"** An edit that moves the end of a large `Scoped` region re-reads the text up to that end, and the compiler lowers the whole region as one unit. If it will capture a very large region (a scene, a branch, a top-level section) whose statements should each be lowered on their own, teach its nodes to `cstTraversal.ts`, as `SceneBlock` and `BranchBlock` are. (§16.3)
4. **Name the rule that reads each sub-token** the lowerer or formatter might want to address, inside the pattern (`{{#Rule}}`). (§6)
5. **Decide where this rule plugs in.** Add it to the relevant parent's `patterns:` list. **Order matters** — put it before any rule it might conflict with. (§10) For block-shaped constructs in two contexts, write both `LuauX` and `LuauSparkdownX` variants. (§13)
6. **Build the JSON** — `cd definitions && npm run build`. (Or `npm run watch` while iterating.)
7. **Write a `dumpTree` snapshot test** for at least one minimal example. Add it to `test/compiler/__snapshots__/grammar/<category>/<name>.sd` plus a matching `.snap` and `.vsc.snap`. (§15.2, §15.3)
8. **Open a `.sd` file in VS Code** and visually verify the highlighting matches what you intended.
9. **Then** write the lowerer.

The grammar is the slow, fiddly part. Once it's right, the lowerer is usually <50 lines.

## 15. Debugging the grammar

When a grammar feature misbehaves, the question is almost always "what did the parser actually produce?" Reading the YAML and trying to predict the answer is slow and error-prone. The tools in this section let you look at the actual parse tree instead.

### 15.1 `printTree` is your best friend

`printTree` (from `@impower/textmate-grammar-tree/src/tree/utils/printTree`) renders the full parse tree as ASCII. The snapshot test harness wraps this in `dumpTree`:

```typescript
import { dumpTree, stripAnsi } from "./test/compiler/grammarSnapshot";

console.log(
  stripAnsi(
    dumpTree(`scene main
  hello world
`),
  ),
);
```

Output:

```
sparkdown [0..27]
 ├─ Scene [0..27]
 │   ├─ Scene_begin [0..7]
 │   │   ├─ Scene_begin_c1 0
 │   │   ├─ Scene_begin_c2 [0..5]
 │   │   │   └─ SceneKeyword [0..5]: "scene"
 │   │   └─ Scene_begin_c3 [5..6]
 │   │       └─ RequiredWhitespace [5..6]: " "
 │   ├─ Scene_content [6..27]
 │   │   ...
```

**When a feature isn't working as expected, dump the tree first.** Nine times out of ten you'll spot the problem immediately — a node ended too early, the wrong rule matched, a capture didn't fire. Don't guess. Don't read the YAML and try to derive what should happen. Run `dumpTree`.

### 15.2 Snapshot tests

`test/compiler/grammarSnapshot.test.ts` walks every `.sd` file under `test/compiler/__snapshots__/grammar/**` and asserts its parse tree matches a `.snap` file alongside it. After a grammar change:

```
npx vitest run test/compiler/grammarSnapshot.test.ts
```

If a snapshot fails:

1. **Read the diff.** Is it a _correct_ change (you intentionally restructured a rule) or a regression?
2. If correct: update the `.snap` by running with `-u` or by deleting the file and re-running.
3. If regression: don't update. Fix the grammar.

**Always sanity-check the diff.** "Snapshot mismatched" sometimes means the test happened to capture buggy behavior; sometimes it means you broke something. Reading the diff is non-negotiable.

### 15.3 VS Code engine parity (the `.vsc.snap` suite)

The textmate-grammar-tree parser is **not bug-compatible** with VS Code's TextMate engine. In particular, textmate-grammar-tree allows lookaheads to span more aggressively than VS Code does. A pattern that compiles and parses correctly here may not highlight identically in a `.sd` file opened in VS Code.

This matters because the **same grammar file** ships to the VS Code extension. So:

- **A parallel snapshot suite covers VS Code's engine.** `test/compiler/vscodeGrammarSnapshot.test.ts` runs every fixture through `vscode-textmate` + `vscode-oniguruma` (the literal engine VS Code uses) and writes the tokenized output to a sibling `.vsc.snap` file. When you add a new fixture, add **both** snapshots. A diff between the two reveals engine divergence at fixture-add time, not when a user opens the file in their editor.
- After non-trivial grammar changes, **open a representative `.sd` file in VS Code** and verify it highlights correctly.
- Prefer patterns simple enough to behave the same in both engines: avoid deeply nested lookaheads, prefer rule reordering, prefer captured tokens over regex-internal disambiguation.
- **If a pattern relies on parser-level lookahead behavior VS Code can't replicate, restructure it.** Divergence between the editor's highlighting and the runtime's parse is not acceptable — both must agree, since the grammar drives both.

### 15.4 Things that look like grammar bugs but aren't

- **Tree differs from what you expected, but you didn't rebuild the JSON.** Always run `cd definitions && npm run build` (or `npm run watch`) after editing the YAML. The compiled `language/sparkdown.language-grammar.json` is what tests load.
- **The build emits the JSON in _two_ places.** `cd definitions && npm run build` writes both `packages/sparkdown/language/sparkdown.language-grammar.json` AND `vscode-sparkdown/language/sparkdown.language-grammar.json`. Don't hand-edit either copy. If one gets stale (e.g. you copied a fix to one without rebuilding), the runtime and the VS Code extension will diverge with no source-level cause.
- **Snapshot fails because of line endings.** If the working-tree `.sd` files are CRLF but the snapshot was generated against LF, positions shift by 1 per line. `git ls-files --eol` shows the discrepancy. Fix by normalizing to LF. Most commonly triggered by `git stash`/`pop` operations on Windows checkouts with `core.autocrlf` enabled.
- **A rule "doesn't match" but the regex looks right.** Check rule order in the parent `patterns:` list — an earlier rule may be consuming the input. (§10)
- **A construct appears as a sibling of its supposed parent.** The parent's body was forcibly terminated because its `patterns:` list didn't include the construct. Fix the parent, not the construct. (§3.2)

---

# Part VII — Performance

## 16. Incremental re-parse and scope size

**The TL;DR:** typing inside a block re-reads the lines around the edit, however long the block is. A long block costs something in two places: an edit that changes where it ends re-reads up to that end, and the compiler lowers each statement of a script as one unit, so an edit in a long `if`, `choose` or function lowers it again, where an edit in a scene lowers only the statements around it.

### 16.1 What an edit re-reads

The parser records its state (the stack of open scopes) at line starts, inside blocks as well as at the document root. After an edit it restarts from a recorded line start just before the change and reads forward until it stands at a line start of the previous parse with the same state. From there it keeps the previous parse's tree.

A character typed inside a block leaves the open scopes at the next line as they were, so the parser stops within a few lines. Nesting makes no difference: the state holds every open scope, and all of them match. `packages/sparkdown/test/incremental/blockEditSpan.test.ts` holds a character typed in blocks of 1,200 lines (a function, an `if`, a loop, a `choose` clause, a `define`, a loop nested in a function, and an unclosed block comment) to under 200 characters re-read.

### 16.2 What a large block costs

- **An edit that changes where a block ends re-reads up to the new or the old end.** An unclosed `if` typed near the top of a long scene puts every line below it inside the `if`, so no recorded state matches until the `if` ends. An `end` typed early in a block takes the lines below it out of the block, and they are re-read too. The same test file pins both. Only the edit that opens or closes the block costs this; the next character typed re-reads a few lines again. To time it, run `node scripts/bench/preview-bench.mjs --project <dir> --line <n> --structural --text "if x then"` and read the `incrementalParse` row.
- **The compiler lowers each statement of a script as one unit** (`CompilationAnnotator.enter`). The statements are the nodes `topLevelNodes` lists: those at the root of the tree, with a scene or a branch given as its header, the statements of its body and its `end`. An edit anywhere in a statement that is a block lowers that block again. The statements in its body are memoized, so those the edit does not affect are reused, but the block itself is still walked. `packages/sparkdown/test/compiler/passWork3386.test.ts` shows it: changing one word of a line in a top-level `choose` lowers the `choose`, the line's cue and the line, and serves the other statements. The body of a scene or a branch has no such unit around it, since each of its statements is one of the script's.

### 16.3 The decision rule for new constructs

When picking a shape for a new region-shaped construct, ask: **would a user ever write something this large?**

- **No** (a parenthesized expression, a quoted string, a single declaration line) → `Scoped` rule is fine.
- **Yes** (a scene, a branch, a top-level document section) → a `Scoped` rule still fits, since typing inside it re-reads only the lines around the edit. Decide two things for it: which edits move its end, since each of those re-reads up to that end, and whether the compiler should lower it whole. A region whose statements should stay units of their own is read through by `packages/sparkdown/src/compiler/syntax/cstTraversal.ts`, the module that lists a script's statements.

`SceneBlock` and `BranchBlock` are the canonical examples. Each holds the header, the body and the `end`, so the tree answers which scene holds a line and where the scene ends (`flowBlockHolding`, `flowBlockHeader`, `flowBlockStatements` and `endKeywordOf`). `SceneBlock` looks like:

```yaml
SceneBlock:
  begin: (?={{SCENE_HEADER}}) # opens before the header and takes nothing
  patterns: [Scene, $self] # the header, then whatever the document root holds
  end: '{{#LuauEndKeyword}}'
  stopBefore: (?!\G){{SCENE_HEADER}}
```

- **The header is the first node of the block's `_content`, and `_begin` is empty.** `Scene` reads the header, and its parameter list can take several lines. A begin that took the header line and read it again through a capture would cut the list at the line's end, since a capture's rules see only the captured text.
- **`(?!\G)` keeps the block from closing where it opened.** Its own header matches the lookahead that ends the block. A block that opens and closes at one position without taking text makes both engines stop the line there. `\G` holds only at that position, so the next `scene` line ends the block and the block's own does not.
- **An unclosed block ends where the next one begins.** A scene ends at the next `scene` header, a branch at the next `scene` or `branch` header, and both at the end of the file. At a `scene` header inside an unclosed branch the branch closes first, then the scene, at the same position.
- **Neither block has a scope name**, so VS Code colours the text as if the block were not there.
- **Its statements stay the script's.** `topLevelNodes` lists the header, the statements of the body and the `end` beside the nodes at the root, and `nodeAfter`, `nodeBefore` and `statementHolding` step over the block's own nodes. The compiler therefore lowers each statement of a scene as one unit, and never the scene.

A `branch` header or a stray `end` typed near the top of a long scene re-reads the scene to its end, as an unclosed `if` at that line does. The keys typed after it re-read a few lines.

`Scene` and `Branch`, the headers, are `Scoped` over the declaration alone. `Scene`'s definition looks like:

```yaml
Scene:
  begin: ^{{#OptionalWhitespace}}(?<#SceneKeyword>scene)(?<#RequiredWhitespace>{{EOK}}) # opens at the `scene` keyword
  # After the two declarations the list tiles the REST of the line (a trailing
  # comment or annotation, then `Unknown` for anything else), so stray text is
  # read as `Unknown` instead of passed over unread — see §17.2.
  patterns: [
    SceneWithParametersDeclaration, SceneWithoutParametersDeclaration, SparkdownLineComment, Annotation,
    LuauLineComment, Unknown
  ]
  stopBefore: $ # closes at end-of-line
```

The content `patterns:` deliberately **tile the entire declaration line** — any trailing comment, annotation, or stray text is consumed — so the rule reaches the line's end having read every character, and stray text is highlighted and reported as `Unknown` rather than passed over unread (§17.2).

### 16.4 The compromise: `LuauFunctionDefinition`

A function body can grow long, and `LuauFunctionDefinition` wraps all of it in a `Scoped` rule anyway. The reason is **syntax highlighting**: a function body needs different highlighting from the surrounding narrative — Luau identifiers, operators, and keywords look nothing like dialogue — and the only mechanism a TextMate grammar exposes to switch highlighting context for a span of text is a `Scoped` rule with a different `patterns:` list. The grammar has no "context-switch without scope" affordance.

The costs are those of §16.2: an unclosed block typed in a long function re-reads the text below it, and an edit in the body lowers the function again, with its unaffected statements served from their memos. Typing in the body re-reads only the lines around the edit.

**Takeaway for anyone adding a new construct:** wrap a potentially-large region in a `Scoped` rule only when it needs something the scope provides, as a function body needs its own `patterns:` list.

### 16.5 Long lines

Each engine searches a line once for every token on it, so any check that reads back to the line's start makes a long line cost time in proportion to the square of its length (I-2306).

- **A lookbehind has a longest length, or a cheap condition before it.** Oniguruma tries a lookbehind of no fixed longest length at every length back to the line's start, and a rule that may start anywhere tries it at every position. `MID_LINE_BLOCK_START` therefore reads back over at most 40 blanks to the `|`, `=>`, keyword or comment before a block, and first over at most one blank, which is enough to reject almost every word of a text. `MidLineBlockBody` has to capture the indent of the line its block opened on, with `(?<=^(?<indent>{{WS}}*)\S[^\r\n]*)`, so `(?={{NL}})` before it keeps it to the line's end.
- **A display rule keeps its pattern even where a faster one would read some lines differently.** The display rules run at every token a line holds, so a rewrite that starts them only at some positions changes how lines are coloured. `TextCommand` passes its content to further rules through captures, which vscode-textmate re-reads from the line's start, so a line of many `<…>` commands grows faster than its length in VS Code.
- **A long line of Luau still grows faster than its length in VS Code.** vscode-textmate re-reads the line from its start for every capture that has `patterns`, and a rule tried at each name of a long call, list or path reads the rest of it each time. The tree parser has neither cost.
- `unclosedBraceGrowth2306.test.ts` pins the tree parser's growth on long lines of Luau and story text, and VS Code's on long lines of story text. ImpowerGames/impower-internal#2465 tracks the lines that stay slow in VS Code.

---

## 17. Engine equality: the grammar must parse identically in both engines

**The TL;DR:** the same grammar JSON drives two engines, and they must produce the **same scope at every character**. vscode-textmate is the reference; where the tree reads the grammar differently, the tree is fixed (§17.1). Both engines pass over text the open rule cannot read and keep the rule open (§17.1); the grammar still **tiles its lines** so that every character is read by a rule that means it (§17.2). A CI test (`scopeEquality.test.ts`) fails the build on any per-character divergence.

### 17.1 Two engines, one grammar

We ship **one** generated grammar JSON to two consumers (see §1.3):

- **vscode-textmate** (+ vscode-oniguruma) — VS Code's editor highlighter. We do **not** control this engine; it is the reference implementation and cannot be patched.
- **textmate-grammar-tree** — our re-implementation, used by the language server, the screenplay-preview decorator, and the PDF exporter.

The entire point of sharing a grammar is that the TextMate scope stack VS Code computes at column _N_ must match the node ancestry textmate-grammar-tree builds at column _N_. When they disagree, semantic features (preview, export, diagnostics) silently drift behind plausible-looking editor highlighting. **vscode-textmate is the reference engine and is never changed.** textmate-grammar-tree must build a tree equivalent to vscode-textmate's for the same grammar and input, so a divergence has one of two causes, fixed in one place each:

- **The tree reads the grammar differently from vscode-textmate** (a TextMate key it ignores, a capture it reads another way): fix it in textmate-grammar-tree. Never reshape the grammar's regexes so both engines happen to agree. The tree reads a begin/end rule's `captures` when it has no `beginCaptures` or `endCaptures`, and a capture scans on past a character its patterns cannot read, leaving it in the capture's scope, both as vscode-textmate does (I-1516). It matches each regex against the current line and its line break only, as vscode-textmate does, so no match, lookahead or lookbehind sees another line, whether the tree is handed one line (the web editor), a 16 KB slice (the compiler and language server) or a whole document (tests) (I-1283). A capture's `patterns` read the line up to the capture's end, from the capture's start, so a lookbehind, `^` or `\b` in them sees the text before the capture and nothing reads past it (I-1566), and a rule written inline in a capture's or a begin/end rule's `patterns` has its own node and scope (I-1565), both as in vscode-textmate. It reads `\w`, `\d`, `\s`, `\b`, `\p{L}`, `\p{N}`, `\p{Mn}`, `.`, `^` and `$` as vscode-oniguruma does, whatever Unicode version the JavaScript engine knows: a letter, digit or combining mark newer than Unicode 14 is not part of a name, and a line or paragraph separator (U+2028, U+2029) is a character of its line (I-2037, I-4562). Only text that holds such a character runs the written-out character classes.
- **The grammar is wrong once both engines read it the same way:** fix it in the grammar, as its own ticket.

The tree loads several grammars and reads every include form vscode-textmate reads (I-2026). A `TextmateGrammarParser` takes one grammar or a `GrammarRegistry`: a list of grammars, found by their `scopeName`, and the scope of the one to start from (the first grammar when none is named).

- `#Rule` names a rule of the including grammar's repository, `$self` the including grammar's top-level `patterns`, `$base` the top-level `patterns` of the grammar the parse started from, `scope.name` another grammar's top-level `patterns` and `scope.name#Rule` a rule of its repository. A repository rule that is itself `{ include: … }` reads what it names.
- An include of a scope the registry does not hold, or of a rule its grammar's repository lacks, is skipped, and so is a begin/end or `patterns`-only rule that such skips leave with no patterns, which can in turn empty the rule that includes it, as in vscode-textmate.
- The registry's first grammar keeps its rule names as node names, and its `name` names the top node, whichever grammar the parse starts from. A node from any other grammar is named `<scopeName>#<rule>` (`source.css#Whitespace`), whatever `id` its definition carries. A `%` or `#` inside a rule or scope name is written `%25` or `%23`, in every grammar, the first included. `#` therefore appears in a node name only as the namespace separator, and no two rules of the grammars a parse loads share a name or a rule id. A grammar's references to its own nodes stay local: `openedBy`, `closedBy` and the parent path of a `tag` name its rules as written. The declarator qualifies `openedBy` and `closedBy` once. `parseTag`, given the grammar's namespace, is the one reader of a tag's parent path, so a tag reads the same in an embedded grammar as alone. Node type ids count up across every grammar the parse can reach, so two grammars that each define a rule of the same name keep separate node types, and incremental reuse compares ids that no other grammar shares.

**The tree gap-skips as vscode-textmate does (I-2055).** vscode-textmate searches the rest of the line for the leftmost match among the open rule's `end:` and `patterns:` and gives the text before it the rule's scopes. The tree tries them at each position in turn, in the same priority, and where none matches it passes over one character (a surrogate pair whole) inside the rule and tries again at the next, so it finds the same match. A `\G` matches only where the last begin ended, so it never matches after a passed-over character, as in vscode-textmate. Where nothing on the rest of the line matches, the rule stays open across the line break onto the next line. The tree keeps what it passed over: each run of passed-over characters on a line is one `ERROR_UNRECOGNIZED` leaf in the rule's content, and a passed-over line break is plain text there (§3.2). The compiler reads those leaves, so text the grammar cannot read is reported where it is written. Outside any rule the tree passes over one character at a time, each an `ERROR_UNRECOGNIZED` leaf with the root scope. Scanning on inside a capture is the same rule: the capture's extent is fixed by the outer match.

The tree stops the line as vscode-textmate does in three cases, leaving the rest of the line in the scopes that stay open, and the next line starts from that state (I-1968, I-2077, I-2078):

- A match that does not advance pops the open rule; outside any rule it only stops the line.
- A begin that does not advance, of a rule already entered at the same position on this line, leaves the earlier one open.
- An end that does not advance, of a rule entered at the same position on this line, leaves the rule open, without its `contentName` scope from there on.

Positions count per line, as vscode-textmate resets them at each line: a rule opened at the end of a line is not entered at the next line's start.

A capture's `patterns` run through the same line tokenizer, from the capture's start over the line up to the capture's end, so the tree has one matcher and both cases above stop at the capture's end as they stop at a line's end. A match that does not advance at the capture's own level ends the capture there and leaves the rest of its text in the enclosing scope, as vscode-textmate pops the capture (I-2035).

### 17.2 Why the grammar still tiles its lines

Both engines pass over text the open rule cannot read (§17.1), so passing over text is not a divergence. It is still a defect in the grammar, for three reasons:

- **The rule runs on.** A rule that passes over a character stays open until its `end:` matches, which may be the rest of the line, the next lines, or the end of the document, so everything up to there gets the rule's scopes and lands in the rule's node.
- **Matching starts again mid-word.** The engines pass over one character at a time, so after an unreadable first character a pattern can match the rest of the word (`do` in an `if` condition is passed over at `d` and read as the name `o`, §3.2).
- **Nothing reads the text as what it is.** It is highlighted only with the rule's scopes, and the compiler sees it only as an `ERROR_UNRECOGNIZED` leaf.

**The rule:**

> A `Scoped` rule must **fully tile** every line it covers, so every character is read by a rule that means it, and the rule reaches its `end` where it should.

For boundary rules (`Scene`, `Branch`, and any future declaration rule that stops at the line's end, `stopBefore: $`), "fully tile" means: after the declaration patterns, include the trailing-content rules so nothing is ever left un-consumed — comments, annotations, and finally `Unknown` (the `invalid.illegal.unknown-statement.sd` catch-all) for stray junk. See the `Scene` example in §16.3.

For pure-Luau bodies and brackets the tiling is an enforced invariant: each one ends its `patterns:` with `LuauUnreadToken` (§3.2), and the `luau-unread-token` grammar lint fails CI when a closer-bounded `Luau` rule lacks it, or when a zero-width-end or `applyEndPatternLast` rule includes it. Because the catch-all is an ordinary grammar rule reading whole tokens, both engines apply it identically and nothing in such a body is passed over. A statement rule inside the body that meets a token it cannot read passes over it; prefer an `end:` that closes cleanly before the token (a name after whitespace ends `LuauAccessPath`, `LUAU_SHARED_PATH_NO_CONTINUATION`). The four closers are the case every body and bracket meets: each ends before a closer it does not own, and the rules that end at whitespace end before a keyword glued to their operand, so both engines close there (§3.2). A bracket ends the same way before a bracket closer of another kind (`{ f(1 }`), as a block does before `end` or `until` it does not own, so the closer is the owning rule's in both engines rather than text both pass over inside the wrong rule; the `luau-foreign-closer` grammar lint requires that lookahead beside the tiling the `luau-unread-token` lint requires (I-1318).

The rules both lints exempt (story-scope `LuauSparkdown*` rules, layout and component blocks, Sparkdown's interpolations) do not tile, so each states in its `end:` where the next construct begins, since text its content cannot read is otherwise passed over and the rule runs on:

- The interpolations and call shorthands (`LuauInterpolatedStringExpression`, `LuauFunctionCallShorthand` and their story and double-quoted variants) end before a closer they do not own (`LUAU_NOT_BRACE_CLOSER`, as `LuauTable` does), so an unclosed `{` on a story line leaves a later `end` to the block it closes.
- A story `repeat` (`LuauSparkdownRepeatLoop`, `LuauSparkdownExplicitRepeatLoop`) ends before `end`, `else` or `elseif` (`LUAU_END_OR_BRANCH`), as the other story blocks end before `until`.
- A define's, layout's or component's name header ends at the first text its content cannot read (the `stopBefore` of `LuauDefineNameAndInheritance`, `LUAU_COMPONENT_HEADER_STOP`; `LuauLayoutNameHeader` reads only whitespace and ends at any other text), so `LuauDefine` and the keyword rules read that text and their validators report the header as unreadable past it.
- The value operations and an `until` condition end before a `|`, an alternator's separator (a story line's own `until` holds no arm, so its variant `LuauSparkdownUntilCondition` keeps the `|` as unread), and the story operations, assignments, declarations, reassignments, `until` condition and if expression before an `&`, which opens the next statement on the line (I-2038); an `&` statement ends before a spaced `&` too. A bracket key in a define body (`LuauBracketKeyAssignment`) ends before a `:`.

This is the engine-facing complement to §3.2 ("the biggest gotcha: text a rule passes over") — §3.2 explains the symptom in the tree; this section explains why the grammar is written so that it does not happen.

### 17.3 Blank lines and comment lines do NOT break a legitimately-open scope

A separate worry worth retiring: the indentation-block rules use `end: (?=^(?!$|//|{{SPARKDOWN_BLOCK_COMMENT_START}}|\1{{WS}}))` (§11.1), which is a negative lookahead that holds the scope across blank and comment lines until a line de-dents. There is **no** divergence here. Per the TextMate spec, an open `begin`/`end` scope persists unchanged across an intervening blank line when neither the `end` lookahead nor any content pattern matches on it — vscode-textmate carries its `StateStack` forward untouched, and textmate-grammar-tree does the same. Both engines hold a legitimately-opened `^:`-style block across blank/comment lines identically (verified by the `blockaction-blank-lines` / `blockaction-comment-lines` fixtures).

### 17.4 The gate: `scopeEquality.test.ts`

`packages/sparkdown/test/compiler/scopeEquality.{ts,test.ts}` runs a fixture through **both** engines and asserts the scope stack at **every character** is identical, failing the build on any divergence. It covers a set of hand-written targeted fixtures (each top-level construct; nesting under `scene NAME` with and without a trailing colon; blank-line- and comment-line-separated content) plus every `.sd` fixture in the snapshot corpus. Run it after any grammar change:

```
cd packages/sparkdown && npx vitest run test/compiler/scopeEquality.test.ts
```

The comparison maps each tree node back to the TextMate scope it contributes (`name` on the rule's whole span, `contentName` on its `<Rule>_content` sub-span — read from the live grammar nodes, not by parsing node-name suffixes), and ignores `tag` (a CodeMirror-only highlight hint vscode-textmate never sees). Newlines are excluded from the comparison: vscode-textmate strips the trailing `\n` per line and structurally never scopes a line break, so requiring equality there would test an impossible condition without reflecting any real highlighting difference.

### 17.5 Audit: every multiline `begin`/`end` rule

All 151 `begin`/`end` rules were audited for this class. Grouped by `end`-pattern shape:

| `end` shape | count | examples | verdict |
| --- | --- | --- | --- |
| `(?=^(?!$\|//\|{{SPARKDOWN_BLOCK_COMMENT_START}}\|\1{{WS}}))` (indentation block) | 14 | `BlockAction`, `BlockDialogue`, `BlockTitle`, `BlockHeading`, `BlockTransitional`, `BlockWrite`, `ImplicitAction`, `FrontMatterField`, the `Inline*` variants | **Ambiguity-free.** Both engines hold the scope across blank/indented/comment lines identically (§17.3). |
| `(?=^)` after `MidLineBlockBody` (block that opens after other text) | 6 | `MidLineBlockAction`, `MidLineBlockDialogue`, `MidLineBlockWrite` | **Ambiguity-free.** In both engines `\G` holds at a line's start until the block's first line (§11.1). |
| `end: $` or `stopBefore: $` (boundary line) | 5 | `Scene`, `Branch`, `ImageCommand`, `AudioCommand`, `LuauSparkdownSingleLineAlternatorArms` | **Ambiguity-free after this fix.** `Scene`/`Branch` now tile their line (§16.3). `ImageCommand`/`AudioCommand` already close at `$` _or_ their `]]`/`))` terminator, so an unterminated marker is line-bounded, not run-on. |
| `(?=…)` lookahead | 96 | expression / operator / declaration / loop / `if`-block rules | **Ambiguity-free for valid input.** Verified across the full snapshot corpus. |
| other (`$\|…`, explicit `\n`, bracket-balanced) | 36 | strings, tables, parentheticals, `LuauIfBlockCondition`, interpolation | **Ambiguity-free for valid input.** Verified across the corpus. |

`SceneBlock` and `BranchBlock` close at their `end`, or at the start of the line that opens the next scene or branch, and both engines hold them open to the same place (§16.3).

**Known residual (invalid/incomplete input only, not gated):** an `if` / `for` / `while` header written _without_ its `then` / `do` terminator (a transient mid-edit state) leaves the condition/header expression — which legitimately includes `Newline` so multi-line conditions can parse — running across lines until it hits a `{{BEAT}}` or `end`, or, for a loop, an indented line that a statement's word begins (§3.2, I-3944). The two engines scope that run-on region differently. This is invalid syntax and a separate, deeper concern than the boundary-tiling class; it is characterized here rather than fixed, because bounding the condition to one line would break valid multi-line conditions.

**A story block comment reads to its `*/` or to the end of the script** (`SparkdownBlockComment`). Its `end:` has no `{{BEAT}}` bail-out, because a `scene` line inside the comment is commented out, and the compiler reports the unclosed opener instead. `SparkdownBlockCommentContent` and `Newline` tile every character up to the `*/`, so neither engine leaves a gap. An unclosed comment keeps one scope open to the end of the script, so typing the `/*` re-reads the rest of the script, and typing below it re-reads only the lines around the edit (§16.1).

The story config auto-closes `/*` with `*/`, so typing a comment does not pass through the unclosed state.

**Choice text reads a comment and an interpolation as one unit before it splits the line at a bracket or an arrow.** A choice's text is a run of scopes inside `Choice`:

- `ChoiceLabelLine` is an option's `label NAME`, right after the mark. Its label builds the node a `label` line of its own has (`LabelAnchor`), so every reader of labels finds both. The rule takes the rest of the label's line and stays open over the empty lines and `//` lines below it. It closes before the first line that holds anything else, which `Choice` then reads as the option's text. A line that the rules around the option read ends `Choice` there (`CHOICE_OTHER_LINE`), so an option with no text takes nothing from the lines after it. For a mark that stands alone on its line, whose text is the line below, such a line is another option, an arm's `|`, an `end`, `then` or `else` with at most a `//` comment after it, or an `elseif … then` header; any other line is text, even one that starts with a keyword (`if you dare`, `end of the road`). Under a label a keyword line or a line of code ends it too.
- `ChoiceCue` is an optional speaker cue that opens the text, right after the mark or at the start of a line below it (`CHOICE_TEXT_LINE_START` in `ChoiceSpokenText`'s begin): the cue's head (`CHOICE_CUE_HEAD`), a colon (`ColonSeparator`) and the whitespace after it. The head is a name and an optional variant. The name is words separated by whitespace (`CHOICE_CUE_FIRST_WORD`, then `CHOICE_CUE_NEXT_NAME_WORD`), whose characters (`CHOICE_CUE_NAME_CHARACTER`) read a backslash with the character after it and a slash unless it opens a comment (`STORY_TEXT_SLASH`), as `DIALOGUE_CHARACTER_NAME_CHARACTER` does, and hold no whitespace, `[`, `]`, `#`, `<`, `>`, `{` or `}`, the characters that open a suppression, a tag, a text command, an arrow and an interpolation, so a colon inside any of those never ends a cue (`* Ask about [Chapter 1: The Key] the key`, `* Pick the lock # sfx: click`). The first character (`CHOICE_CUE_FIRST_CHARACTER`) is no `(` either, so a choice cue takes no leading directive, while a parenthetical after the name (`BUNNY (O.S.)`) reads as on a dialogue line. The variant (`CHOICE_CUE_VARIANT`) is one bracket pair after whitespace, right before the colon, holding `<` or `>` alone with optional spaces around it (`CHOICE_CUE_VARIANT_SHORTHAND`), or characters (`CHOICE_CUE_VARIANT_CHARACTER`) with no `[`, `]`, `{`, `}`, `#`, `<`, `>`, backslash or comment opener, so no comment, escaped bracket, interpolation, tag, text command or arrow stands in it, while a hyphen or a space does (`[send-1]`, `[two words]` read as cues and get the variant warning a dialogue line gives them). Each word of the name holds no whitespace, and the whitespace between words belongs to the word after it, so no space can belong both to the name and to the variant, and a line of spaces before a bracket with no colon after it is read in time linear in its length (`choiceCueRegexSafety3327.test.ts`). Format Document keeps the space after a choice cue's colon, as after an inline dialogue line's (`FormattingAnnotator`), since without it the line reads no cue. Its head capture includes `DialogueCharacter`, so the name, parenthetical and variant are the same nodes with the same scopes as on a dialogue line, and the readers keyed on those nodes (character references, completion, variant validation) read it unchanged. `Choice` tries `Divert` before `ChoiceSpokenText`, so an arrow that opens the text stays a divert. A colon right after any other name and followed by whitespace is a cue's, as on a dialogue line, so `* Note: the door is open` has the cue `Note`, and `\:` keeps the colon in the text; since the head ends with a name word or the variant, a space before the colon (`* Wait : I have an idea`) reads no cue.
- `ChoiceSpokenText` begins with the cue, which its begin's capture reads as `ChoiceCue`, and holds the rest of the option, because the echo of an option with a cue is a dialogue line. Its suppression is a copy (`ChoiceSpokenSuppression`, of the set `ChoiceSpoken`, §9.3) whose inner text (`ChoiceSpokenInnerText`) takes the names of a dialogue line's text; the copies build the nodes of their originals. The cue may stand on the line after the mark, which `Choice`'s begin cannot see, so the rule opens at the cue and not at the mark.
- `ChoiceStartText` is the text before the first suppression bracket.
- `ChoiceSuppression` opens at that `[` and holds `ChoiceOnlyText`, the suppressed text, then `ChoiceInnerText`, which begins at the `]` and runs to the divert or the line's end. The inner text is nested in the suppression, so only the first bracket pair suppresses: inside the suppression a `[` is text, and after its `]` both brackets are text. The suppression's own `[` is the edge of the text it holds, as a line's start is, so a glued alternator's `..` may touch it (`+ Go [.. cycle |a|b .. now]`). `SuppressionStartChoiceOnlyTextContent` reads that alternator alone, tried first and only at the bracket (`\G`), with copies of the glued alternator blocks whose `..` may follow a `[`. `ChoiceOnlyTextContent` reads the text after it, where a `..` that touches a `[` is text. The start text and the suppressed text are named as menu text (`string.choice.sd`). The inner text is on no menu: it plays as part of the echo, so its `contentName` and `contentTag` are those of a story line's text (`TextChunk`).
- An arrow outside a comment or an interpolation ends the text wherever it stands, and `Divert` reads the rest of the line.

In each region, `SparkdownBlockComment`, `SparkdownInlineComment` and `LuauInterpolatedStringExpression` (with `LuauFunctionCallShorthand`) are units (`ChoiceTextUnit`). So a bracket, an arrow or a `\` inside a comment never splits the choice, a block comment runs onto later lines as it does in display text (`+ Go /* draft` then `hidden */ left` is the choice `Go left`), and a `/*` inside an interpolation's string opens no comment. The text between units is read by segment matches (`ChoiceStartTextContent`, `ChoiceOnlyTextContent`, `ChoiceInnerTextContent`), whose captures `DisplayText` reads.

**A styled span in choice text reads past units, as on a display line.** A segment stops at a span mark (`CHOICE_SPAN_MARK`), and the region's copy of the span rule (`ChoiceStartBold`, `ChoiceOnlyBold`, `ChoiceInnerBold`, and so on for `Raw`, `Italic`, `Underline`, `Strikethrough`, `Centered`, `EmphasisTilde` and `EmphasisColon`; listed in `ChoiceStartSpans` and its siblings) opens there where its closer follows, and its content reads an interpolation, a comment or a command whole, as the display rule's does (§11.8). So `+ Go *far {#{{{{1}}}}} away* now` and `+ Go *far /* c */ away* now` are bold from `far` to `away`. Each copy's text ends at the region's end (`CHOICE_START_SPAN_END`), so a closer after a bracket or an arrow outside a code span closes nothing, and the marks are text (`ChoiceSpanMarkText`). An interpolation the span's scan cannot follow (§11.8) stops it, so in `+ Go *far {x -- c} away* now` the stars are text.

A segment takes whole what `DisplayText` would read a span mark inside, so the mark does not stop it: an escape, a text command, an audio or image command, a glued alternator block and an unclosed `{` (`CHOICE_START_TEXT_PIECE`). Inside a text, audio or image command a brace and a comment opener are the command's text, as on main and on a display line, so neither an interpolation nor a comment there is a unit (`CHOICE_START_COMMAND_CHARACTER`): `+ Go ((a {#{{{{1}}}}} b)) now` and `+ Go ((a /* c */ b)) now` each read and are highlighted as one command. A block comment closed on the line is taken whole, so a bracket or an arrow inside it ends nothing: `+ Go ((a /* -> x */ b)) now` is one command. A text command reads a backslash with the character after it, as `TextCommand` does, so an escaped `>` ends the command only where no later `>` does: `+ Go <b: \> *x*> now` and `+ Go <b: *x*\> now` are each one command (`CHOICE_START_TEXT_COMMAND_WALK`, `CHOICE_START_TEXT_COMMAND_ESCAPED_END`). A backslash before a comment opener escapes it in choice text outside `{ }`, as `Escape` does on a display line, so no comment starts there: `+ Go \/* c*/ b` is the choice `Go /* c*/ b`, and in `+ Go \/* -> next */ b` and `+ Go <wait \/* -> next */ b> now` the arrow diverts, as on main (`CHOICE_START_TEXT_ESCAPE`, `CHOICE_SUPPRESSION_ESCAPE` and the commands' escapes). A backslash before a suppression bracket escapes it too, so the bracket is text and opens or closes nothing: `+ Go \[a] [b] c` is the choice `Go [a] b`, and `+ Go [a\] b] c` is the choice `Go a] b` (`CHOICE_START_TEXT_ESCAPE`, whose `CHOICE_START_TEXT_ESCAPE_PART` the set `ChoiceOnly` replaces, and `CHOICE_SUPPRESSION_ESCAPE`). A raw span's body in choice text is literal text, as in display text (`ChoiceStartRawContent`): no interpolation or comment inside it is a unit, and no bracket or arrow inside it ends the region (§11.8). A segment that now ends before a span mark, an interpolation read as a unit or a chain mark would leave a `..` at its capture's end, where `Glue` reads glue (`GLUE_END`), though main's single capture went on and read the dots as text. `ChoiceTextDots` takes those dots as text instead (`CHOICE_TEXT_DOTS`).

Two cases keep main's reading by staying in the segment:
- An interpolation is read inside the segment (`CHOICE_PLAIN_INTERPOLATION`) unless it holds a Luau `--` comment, a long string or comment (`[[`, `[=[`), a `/*` outside a string, or braces nested more than four deep. Its strings, with any text and escapes, its index brackets, arrows, `//` and `\` are all inside it, so reading it there or as a unit splits the line in the same places, and a span, a tag or glue around it reads as on main. Only an interpolation that holds one of those four is a unit (`CHOICE_INTERPOLATION_UNIT`), since only there could a regex misjudge where it ends.
- A tag runs to its region's end, interpolations and comment openers included, as a tag on a display line does, and a `\{` stays text.

The `[` of a suppression opens only where a `]` or a `/*` follows on its line (`CHOICE_SUPPRESSION_OPEN`). A suppression that never meets its `]` is literal text: `readChoiceText` in `lowerChoice.ts` reads its `[` and text with the start text. So `ChoiceSuppression`'s begin colours the `[` as a suppression bracket only where `ChoiceOnlyText` will reach a `]` (`CHOICE_SUPPRESSION_CLOSES`), and as the choice's text elsewhere, as in `+ Go [arrow -> next] x`. The check reads the suppression's text as `ChoiceOnlyText` does: it reads a tag to the end, skips an interpolation the segment keeps, a block comment closed on the line and a code span, and stops at an arrow, a line comment or the line's end. A code span closes at the next run of its opener's length, which only a reference to the opener finds (the label in `CODE_SPAN`), and a run that no later run of its length closes is text. Past an unclosed brace the open interpolation claims the rest of the suppression's text (`CHOICE_START_PAST_OPEN_BRACE`), so a backtick there is text to the check too (`CHOICE_SUPPRESSION_SCAN_PAST_BRACE`), and a backslash is floor division, which escapes nothing. It has one limit. An interpolation read as a unit, or a block comment left open on the line, may hide the `]` or the arrow, so where one stands between the `[` and the arrow and a `]` follows later on the line, the `[` is still coloured as a suppression bracket (`+ Go [a {#{{{{1}}}}} -> next] x` reads the label `Go [a 1`).

A span's text ends before a `{` that no `}` closes on the line (`CHOICE_OPEN_BRACE` in `SPAN_END`), and the segment then takes the `{` with the rest of its region (`CHOICE_START_OPEN_INTERPOLATION`), so in `+ Go *far {x ] *y* away* now` the first star is text, and `*y*` is a span of its own in the segment's text.

**Choice lines without a comment read as on main except in these cases.** The maintainer accepted A to D when choice text became scopes (#2083). Each is highlighted as it now reads. `choiceCorpus2083.test.ts` holds a corpus that records each line's choice text, output, diagnostics and VS Code scopes, as the line reads under the styling rules of §11.8 and the cases below. `ChoiceLineDifferences2083.test.ts` names one example of each case and tests the highlighting of spans, glue and brackets against the reading.

| Case | Example | Main read | Now |
| --- | --- | --- | --- |
| A. A bracket or an arrow inside an interpolation | `+ Go {t[1]} home` | split inside the interpolation: `Go {1 = a, 2 = b}1`, with a malformed-string error | `Go a home`, no error |
| B. An interpolation left unclosed on its line, where its only later `}` closes another interpolation or sits in a Luau comment inside it | `+ Go { {1} home` | kept on its line, with a malformed-string error | reads on to later lines, as an unclosed interpolation on a display line does (a plain `+ Go {x` stays on its line). A display chain line whose unclosed interpolation also holds a comment opener reads on the same way, since `ActionLineChain` refuses the opener |
| C. An unclosed `(` or `{` after a choice's divert arrow | `+ Go -> next(` | kept on its line | reads on to later lines, as a divert on its own line does |
| D. An arrow before or inside a bracket pair | `+ [Go -> next] x` | the label `Go -> next`, and choosing it also diverts | the arrow ends the text: the label `[Go`, with the `[` highlighted as text, a divert to `next`, and `] x` stray text after the target, which no diagnostic reports, as after any divert's target |

**A chained display line decides its chain mark after its comments.** A line whose text before its chain mark holds no comment opener is `ActionLineChain` or `LineChain` as before, whose text (`DISPLAY_CHAIN_TEXT`) refuses a comment opener. Any other line is read by `ActionLineEnd` or `LineEnd`, and `ActionLineChainTail` or `LineChainTail` reads the chain mark only after the line's last comment. The text also refuses a `{` that its line leaves open (`DISPLAY_CHAIN_OPEN_BRACE`), so a `\` that ends a line inside an interpolation is floor division, whose operand is on the next line, and `You have {n \` then `2} left` is one line of text. So a `\` inside a comment never chains, a comment that ends one line and closes on the next joins them as display text does, and a chain mark followed only by comments still chains (`One \ // note`, the comment taking the whitespace before it). A span's text ends before a chain mark (`SPAN_END`), so a span never takes one. A tag before the chain mark is the chain's text, comment openers included, as `Tag` reads it (`DISPLAY_CHAIN_TAG`), and `ActionLineEnd` and `LineEnd` do not end at a tag that ends in a chain mark (`DISPLAY_LINE_END`), so `One # tag /* c */ \` chains as on main.

**A divert reads a block comment across lines.** `Divert` and `Tunnel` include `SparkdownBlockComment`, and their stray text (`DivertUnknown`) stops before a comment opener, so `-> next /* why` then `because */` diverts, and an unclosed `/*` after a divert comments out the rest of the script with the error at its opener. On a display line, a divert in the middle of the text that a comment and then a chain mark follow takes the chain mark as stray text, which matters only when its target is invalid.

**A comment inside a styled span closes inside the span.** `SpanContent` reads a block comment closed on the line first, through `SparkdownBlockCommentOnLine`, so `*far /*note*/ away*` is the span `*far away*` and a `*` of `/*` or `*/` never closes it. A `/*` that no `*/` closes on the line ends a span's text (`SPAN_END`), and the comment runs on as it does anywhere else in display or choice text: in `Go *x /* open` the star is text, and the comment takes what follows up to the next `*/`. A `//` that whitespace or the line's end follows ends a span's text too, and the comment takes the rest of the line. `Raw` spans keep their text literal.

**Stray text after a divert's targets** (`-> a -> b > After`, `x .. queue|-> A > y|b .. z`) is tiled rather than left to close the rule incomplete. `Divert` and the nested `Tunnel` end their line, so each takes a `// note` comment and then the rest of the line as `Unknown`. Inside an alternator arm the line-eating `Unknown` would swallow the arm's `|`, closing glue and `end`, so `ArmDivert` chains `ArmTunnel` (a `Tunnel` bounded by the arm) and both take stray text as `ArmUnknown`, which stops at those same boundaries. Arms have no `//` comments, so neither arm rule includes one.

**A divert target's bracketed argument list spans lines in every spelling** (#1655). A relative call's list is `LuauFunctionCallParameters` and a dotted target's (`-> a.b(x,` then `y)` on the next line) is `DivertArguments`; both read to their `)` across lines, because the editor closes a `(` as it is typed. A dotted *path* stays on its line (`DivertPath` ends at `$`), so `-> a.` while typing never reads the next line into the target. An unclosed list ends where the relative one does: `DivertArgumentsUnknown` tiles stray punctuation (`;`, `}`) but not a word, so a word no argument rule reads (`end`, `done`) closes the list there incomplete in both spellings, and `DivertArguments` also ends before a `scene` or `branch` line (`{{BEAT}}`, §3.1).

---

# Part VIII — Reference

## 18. Common pitfalls

A condensed list of the things that bite hardest in practice. Each line links back to the section that explains it in depth.

- **Don't update one regex in two places.** Put it in `variables:`. (§7)
- **Don't pile keywords into a hand-written alternation.** Use a `words:` variable; word boundaries are free. (§7.1)
- **Don't disambiguate via lookahead** when a rule reorder works. (§10)
- **Don't lump captures together.** One capture per meaningful sub-token. (§6.3)
- **Don't let a potentially-large region become one statement by accident.** The compiler lowers a region at the root of the tree as one unit, on every edit inside it, unless `cstTraversal.ts` reads through it to its statements, as it does for `SceneBlock` and `BranchBlock`. An edit that moves the region's end also re-reads the text up to that end. (§16)
- **Don't write a loose `begin` pattern on a `Scoped` rule.** Once `begin` matches, the parser commits to the scope and won't back out. (§3.1)
- **Don't forget `{{BEAT}}` in the `stopBefore:` of a `Scoped` rule.** Without it, a forgotten closer lets the rule eat the rest of the document. (§3.1)
- **Don't reference `_cN` node names from the lowerer.** Capture-index names shift whenever the begin/end regex gains or loses a capture group. Wrap semantically-important captures in named rules instead. (§6.4)
- **Don't leave a block's `patterns:` list incomplete.** Anything the parser can't match inside a body silently closes the block at that position. There is no inheritance — each block's `patterns:` list must include the new rule explicitly. (§3.2)
- **End the `patterns:` of every pure-Luau body and bracket with `LuauUnreadToken`.** A body or bracket never closes before its closer, a bail-out its `end:` has, or the end of the input; the catch-all takes what its patterns cannot read, and the converter reports Luau's errors for it. Never put the catch-all in a rule whose `end:` is zero-width or that has `applyEndPatternLast`: the first would eat the construct after it, the second its own closer. The `luau-unread-token` lint checks both. (§3.2, §13.2, §17.2)
- **Don't forget the `Sparkdown`-prefixed variant.** If you add a new block-shaped construct in pure-Luau context, the sparkdown context usually needs its own variant. (§13.1)
- **Don't set only `tag` or only `name`.** Both, or syntax highlighting breaks in one editor. (§8)
- **Don't use `Whitespace` where `RequiredWhitespace` belongs** (or vice versa). The formatter cares. (§12)
- **Don't infer block scopes from line content alone.** Label the indent and refer back to it, `\k<indent>`. (§11.1)
- **Don't extend a `begin:`, `end:`, or `match:` pattern past the trailing `\n`.** Matching the `\n` itself is fine; consuming into the _next line's_ content (or referencing it via a cross-line lookbehind/lookahead) is not. VS Code tokenizes one line at a time and won't follow the pattern across, and textmate-grammar-tree matches each regex against its line alone (I-1283), so the pattern fails in both. To span newlines, open the scope on a single line and let `Newline` + a whitespace class inside the `patterns:` array consume the intervening whitespace. To stop before a line, take the break and end at that line's start (`^(?=…)`), in a rule whose begin consumes text, so it never stands at that line start when it opens. (§11.5)
- **Don't have the child rule consume what belongs to the parent.** List the terminator under `stopBefore:` when the terminator is part of the parent's structure. (§11.3)
- **Don't ship without checking VS Code.** Always add a matching `.vsc.snap` for new fixtures so engine divergence shows up as a diff at fixture-add time. If the diff shows divergence, restructure the rule until both engines agree. (§15.3)
- **Don't let a `Scoped` rule pass over text.** Fully tile every line a rule covers (trailing comments, annotations, then `Unknown`). A rule that cannot read a character passes over it in both engines and stays open until its `end` matches, so it runs on past where it should close and its patterns start again mid-word; the tree shows it as `ERROR_UNRECOGNIZED` inside the rule. (§3.2, §17.2)
- **Don't forget to rebuild.** `cd definitions && npm run build`. (§15.4)

## 19. Useful files to read

- `definitions/yaml/grammar/` — the grammar itself, one file per topic, and `sparkdown.yaml` for the top-level keys and the root `patterns:` (§1.4).
- `definitions/src/language.ts` — the build pipeline (YAML → JSON). `grammarSource.ts` beside it reads the files, `grammarFormat.ts` turns them into plain rules, and `grammarExpansion.ts` writes out the patterns.
- `definitions/scripts/compare-readings.mjs` — reads every script with the grammar of two revisions and lists what differs.
- `packages/textmate-grammar-tree/src/grammar/types/GrammarDefinition.ts` — the full schema of allowed rule properties.
- `packages/textmate-grammar-tree/src/grammar/classes/rules/ScopedRule.ts` — `applyEndPatternLast` logic.
- `packages/textmate-grammar-tree/src/tree/utils/printTree.ts` — the tree printer.
- `packages/sparkdown/test/compiler/grammarSnapshot.test.ts` — the textmate-grammar-tree snapshot harness.
- `packages/sparkdown/test/compiler/vscodeGrammarSnapshot.test.ts` — the VS Code engine snapshot harness.
- `packages/sparkdown/test/compiler/scopeEquality.ts` / `scopeEquality.test.ts` — the per-character engine-equality comparison and the CI gate that fails on any divergence (§17).
- `packages/sparkdown/src/compiler/documents/annotators/FormattingAnnotator.ts` — what node names the formatter looks for.
