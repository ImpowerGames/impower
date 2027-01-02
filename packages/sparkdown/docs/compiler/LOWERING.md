# Sparkdown Lowering Guide

The lowerer translates the **Lezer parse tree** (produced by the grammar — see [`GRAMMAR.md`](./GRAMMAR.md)) into the **inkjs `ParsedHierarchy`**, which the program path's resolver resolves and the program writer emits as statement chunks (`docs/engine/binary-program.md`). It's the layer that decides "what does this construct *mean*?" — every grammar node either becomes a `ParsedObject` of some kind, becomes part of a parent's ParsedObject, or is intentionally discarded.

If the grammar is "shape of the syntax," the lowerer is "shape of the runtime semantics." When they agree well, the lowerer is short and obvious. When they don't, the lowerer ends up doing parse-tree archaeology — which is a sign the grammar layer needs more structure (see [GRAMMAR.md §5 "The Golden Rule"](./GRAMMAR.md#5-the-golden-rule)).

> **Companion docs:** [`GRAMMAR.md`](./GRAMMAR.md) covers the TextMate grammar layer. [`RUNTIME.md`](../runtime/RUNTIME.md) covers the binary-program interpreter.

---

## 1. Where the lowerer lives

```
packages/sparkdown/src/compiler/lower/
├── lower.ts                       # top-level dispatcher (the switch)
├── context.ts                     # LowerContext: read/lineNumber/characterNumber
├── types.ts                       # CompiledBlock, RunOperand, RecordedRead, CompilationConfig
├── lowerers/
│   ├── lowerScene.ts              # one file per node-name handler
│   ├── lowerBranch.ts
│   ├── lowerChoice.ts
│   ├── lowerDisplay.ts
│   ├── lowerDivert.ts
│   ├── lowerExplicitStatement.ts
│   ├── lowerLuauFunctionDefinition.ts
│   ├── lowerSparkdownIfBlock.ts
│   └── ...
├── expression/
│   ├── lowerExpression.ts         # value-expression lowering
│   ├── lowerFunction.ts
│   ├── lowerTable.ts
│   └── ...
├── memo/                          # statement memoization, read recording and shape tracking
├── display/                       # display calls, spans, cues, parts, tags and alternators
├── define/                        # define reading, properties, methods, scalars and structs
├── sparkle/                       # Sparkle UI block entries, continuations and expressions
├── luau/                          # Luau AST reading, function bindings, const and continuations
├── validation/                    # assignment, define, block-end and Sparkle structural checks
└── weave/                         # Ink weave wrappers, diverts and debug metadata
```

The pattern: **one file per grammar node-type** the lowerer handles. Files in `lowerers/` are leaves of the dispatch tree. Domain folders (`memo/`, `display/`, `define/`, `sparkle/`, `luau/`, `validation/`, `weave/`) hold cohesive lowering helpers shared across lowerers.

---

## 2. The dispatch loop

Everything routes through `lower.ts`:

```typescript
export function lower(
  nodeRef: SparkdownSyntaxNodeRef,
  ctx: LowerContext,
): CompiledBlock | undefined {
  switch (nodeRef.name) {
    case "Scene":            return lowerScene(nodeRef, ctx);
    case "Branch":           return lowerBranch(nodeRef, ctx);
    case "Divert":
    case "ArmDivert":        return lowerDivert(nodeRef, ctx);
    case "LuauIfBlock":      return lowerLuauIfBlock(nodeRef, ctx);
    case "SparkdownIfBlock": return lowerSparkdownIfBlock(nodeRef, ctx);
    ...
  }
}
```

Two important conventions:

1. **A `case` returns `CompiledBlock | undefined`.** `undefined` means "I don't handle this node type, skip it." Returning `{}` means "I handle this but there's nothing to emit."
2. **Multiple node names can share a handler.** `Divert` and `ArmDivert` route to the same `lowerDivert` because they're structurally identical — only their grammar end boundaries differ. The lowerer doesn't care about the boundary; it just needs the parts. Their tunnel chains, `Tunnel` and `ArmTunnel`, differ the same way, and `buildDivert` walks either.

After the switch, `lower.ts` stamps `DebugMetadata` on the returned objects so diagnostics can route back to source positions.

---

## 3. `CompiledBlock` and `Weave`

```typescript
export interface CompiledBlock {
  content?: ParsedObject[];
}
```

A `ParsedObject[]` is the standard return shape. The caller (usually `lowerStatements`) appends them into a parent body.

Many lowerers wrap their result in a `Weave`:

```typescript
import { wrapInWeave } from "../weave/blockWrappers";

return wrapInWeave([variableAssignment]);
```

`Weave` is an inkjs construct that handles loose-end gathering and label-anchor resolution. For most statement-shaped lowerings, wrapping the single emitted object in a Weave is the right call. The caller's `appendBlockContent` then unwraps it back into the parent.

Don't wrap things that *are* already Weaves (`Choice` content lists, conditional branch bodies, etc.) — those have their own weave-handling.

---

## 4. The `LowerContext`

```typescript
export interface LowerContext {
  read: (from: number, to: number) => string;
  lineNumber: (pos: number) => number;
  characterNumber: (pos: number) => number;
  filePath?: string;
  config?: CompilationConfig;
}
```

Three things every lowerer uses:

- **`ctx.read(from, to)`** — pulls the source text between two positions. This is how you get the actual text of a name, number, string literal, etc.
- **`ctx.lineNumber(pos)`** / **`ctx.characterNumber(pos)`** — chunk-relative position for `DebugMetadata` stamping. Most lowerers don't need to call these directly because `lower.ts` stamps top-level objects automatically.
- **`ctx.filePath`** — used in diagnostics. Set automatically by the annotator.

The context is built from a CodeMirror `Text` object (when running inside the annotator) or from a raw string (when running snapshot tests). Both expose the same interface.

---

## 5. Walking the syntax tree

The grammar gives you `@lezer/common` `SyntaxNode`s. Useful operations:

```typescript
// First child / next sibling traversal:
let child = node.firstChild;
while (child) {
  // process child
  child = child.nextSibling;
}

// Find a named descendant:
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
const nameNode = getDescendent("LuauFunctionName", funcDefNode);
```

There are also `getDescendents` (plural, returns array), `getDescendentInsideParent` (bounded search), and `getNodesInsideParent`. They're in the same `utils/` directory.

To step from one statement of the script to the next, use `nodeAfter`, `nodeBefore` and the other functions of `syntax/cstTraversal.ts`, and `topLevelNodes` for the whole list. A scene or a branch is one node of the tree, so a raw `nextSibling` stops at the edge of its body and lands on the block itself from outside; these functions step over the block's own nodes to its header, its statements and its `end`. A lint rule refuses a raw read of the root.

### 5.0 Always type nodes as `GrammarSyntaxNode<SparkdownNodeName>`

The base `SyntaxNode` from `@lezer/common` types its `.name` field as `string`. That means a typo like `getDescendent("LuauFunctinName", node)` (note the missing `o`) compiles fine and silently returns `null` at runtime — and you spend an afternoon wondering why your lowerer doesn't see the name node.

The fix is the typed wrapper:

```typescript
import { type GrammarSyntaxNode } from "@impower/textmate-grammar-tree/src/tree/types/GrammarSyntaxNode";
import { type SparkdownNodeName } from "../types/SparkdownNodeName";

function lowerThing(
  node: GrammarSyntaxNode<SparkdownNodeName>,
  ctx: LowerContext,
) {
  // node.name is now typed as a union of all valid sparkdown rule names.
  // `getDescendent("...", node)` and `node.name === "..."` both get
  // compile-time autocomplete and typo-detection.
}
```

`SparkdownNodeName` is auto-derived from `keyof typeof GRAMMAR_DEFINITION.repository` in `src/compiler/types/documentTypes.ts`, so it stays in sync with the grammar JSON automatically. Every time you add or rename a rule and rebuild, the type updates.

Top-level lowerers already receive `SparkdownSyntaxNodeRef` (which contains a `GrammarSyntaxNode<SparkdownNodeName>` under `.node`) from the dispatcher. **Always preserve that typing as you pass nodes around** — when you write a helper, parameter, or local variable, use `GrammarSyntaxNode<SparkdownNodeName>` rather than the bare `SyntaxNode`. Don't widen back to `SyntaxNode` just because the helper "doesn't need the name."

Cast back to `SparkdownSyntaxNodeRef` when calling the dispatcher recursively:

```typescript
const block = lower(child as unknown as SparkdownSyntaxNodeRef, ctx);
```

The double cast is required because `SyntaxNode` (the parent type) doesn't structurally satisfy `SyntaxNodeRef` in TypeScript's eyes, even though the underlying object does. Centralizing this cast at the dispatcher boundary is fine; sprinkling it through helpers is a smell.

**Rule of thumb:** the only places that should mention bare `SyntaxNode` are (a) imports for the type, and (b) the dispatcher cast. Everywhere else, type as `GrammarSyntaxNode<SparkdownNodeName>`.

### 5.1 Prefer named captures over manual scans

If the grammar has already captured the name you want as a node, **use `getDescendent` to fetch it directly**. Don't scan children comparing strings to find it. The grammar made the name a node specifically so you wouldn't have to.

```typescript
// BAD — re-doing what the grammar already did
let nameNode: SyntaxNode | null = null;
let child = node.firstChild;
while (child) {
  if (/^[a-zA-Z_]\w*$/.test(ctx.read(child.from, child.to))) {
    nameNode = child;
    break;
  }
  child = child.nextSibling;
}

// GOOD — trust the grammar
const nameNode = getDescendent("LuauVariableName", node);
```

If you can't find a node-name to look up because the grammar didn't capture it as one, **fix the grammar first** (add the capture). Don't paper over a missing grammar node by inventing it in the lowerer.

### 5.2 Watch out for "skipped" nodes

A `patterns:`-only rule with no `emit: true` produces no tree node — its inner matches appear directly under the parent. That means `getDescendent("X", parent)` will descend through skipped wrappers transparently, which is *usually* what you want — but it also means you can't tell from a `getDescendent` result whether a wrapper was present.

When you need to know "is this child specifically X *at this position in the parent*?" check the child directly:

```typescript
const firstChild = node.firstChild;
if (firstChild?.name === "LuauFunctionCall") {
  // first immediate child is a function call
}
```

---

## 6. Order of dispatch matters too

Most lowerers walk a parent's children with `lowerStatements`:

```typescript
export function lowerStatements(
  parent: SyntaxNode | null,
  ctx: LowerContext,
  skipNames: ReadonlySet<string> = new Set(),
): ParsedObject[] {
  const result: ParsedObject[] = [];
  let child = parent.firstChild;
  while (child) {
    if (!skipNames.has(child.name)) {
      // Implicit assignment: detect a LuauAccessPath followed by a
      // sibling LuauAssignmentOperation (Lua's "suffixed expression then =" rule)
      if (child.name === "LuauAccessPath") {
        const opSibling = findAssignmentOperationAfter(child);
        if (opSibling) {
          const block = lowerImplicitAssignmentStatement(child, opSibling, ctx);
          appendBlockContent(result, block);
          child = opSibling.nextSibling;
          continue;
        }
      }
      const block = lower(child as SparkdownSyntaxNodeRef, ctx);
      if (block?.content) {
        appendBlockContent(result, block);
      }
    }
    child = child.nextSibling;
  }
  return result;
}
```

Two patterns worth noting:

- **`skipNames`** is the standard way for a parent lowerer to say "I've already handled these specific sub-nodes; don't recurse into them via `lower()`." The if-block lowerer uses this to skip `LuauIfBlockCondition`, `LuauElseifBlock`, `LuauElseBlock` — it handles those itself.
- **Sibling-pair detection** — when grammar nodes can't be a single rule but only make sense paired (here: `LuauAccessPath` + sibling `LuauAssignmentOperation`), do the pairing at the lowerer level. This mirrors Lua's recursive-descent: parse a suffixed expression, then decide based on what follows. Avoid encoding it in the grammar via complex lookaheads.

---

## 7. Lowering expressions

Expressions go through their own machinery in `expression/lowerExpression.ts`. The two top-level entry points:

```typescript
// Lower an expression from a SyntaxNode that contains the expression as a child.
// Use this when the grammar wrapper contains the expression node(s).
lowerExpressionFromContainer(container: SyntaxNode, ctx: LowerContext): Expression | null

// Lower an expression from a flat list of sibling nodes.
// Use this when you've already extracted the relevant child range.
lowerExpressionFromNodes(nodes: SyntaxNode[], ctx: LowerContext): Expression | null
```

These walk a Pratt-style operator-precedence parser over the tokens. There's a `PRIMARY_NODES` set (numbers, strings, identifiers, parenthesized expressions, tables, etc.) and a `BINARY_OPS` table for operator precedence.

For most lowerers you only need the entry points; you'll rarely modify the Pratt parser itself. If you're adding a new binary operator or primary literal:

1. Add the token to the grammar with a clear node name.
2. Add the node name to `PRIMARY_NODES` (for primaries) or to the `BINARY_OPS` precedence table (for operators).
3. If a new primary type needs special handling, add a case in `lowerPrimary`.

A story-text literal (`` @`…` ``, `AstExprSparkdownStoryText`) lowers to the same parts a display line's text does (`lowerStoryText` in `expression/lowerStoryText.ts`): `collectStoryParts` and `writePartRange` read its spans, tags and directives from its node, each interpolation between them lowers as a value, and the whole is a `PartsExpression`, a capture whose `EndString` carries `STRING_RUNS`, so the literal evaluates to a `PartsValue`. A `define` field written as a literal with no interpolation and no directive is that literal's parts in the program's `context`, as `{ $parts: StoryText }` (`staticStoryText`, `storyTextData`), at the top of the define or inside one of its tables. A field written as a literal with an interpolation is refused (`StructPropertyDefinition`), and such a literal inside one of a define's tables is left out of the context. A literal anywhere in a define's values that holds a directive is refused (`reportStoryTextDirectives` in `lowerLuauDefine.ts`), outside the define's functions and calls, whose literals are code.

---

## 8. Three layers of "what to do with a node"

1. **Emit a `ParsedObject`** — the node maps to a runtime construct. Most lowerers.
2. **Be consumed by a parent** — the node is structural metadata for its parent (`Scene_begin`, `LuauIfBlockCondition`, capture nodes). The parent reads its content but doesn't emit anything separate for it.
3. **Be ignored** — comments, whitespace, decorative tokens. The dispatcher returns `undefined` so `lowerStatements` skips it.

When adding a new node-type handler, decide which category it falls into. Don't emit something just because you can — empty emissions clutter the runtime tree and add noise to bytecode.

---

## 9. Worked example: adding an `& fn(args)` discard call

To illustrate the layering, here's how the existing discard-call statement got built:

**Grammar** — captures `&` + access-path:

```yaml
variables:
  EXAMPLE_LINE_BREAK_OR_SPACE:
    - $
    - '{{WS}}+'

repository:
  LuauSparkdownExplicitStatement:
    contentName: meta.embedded.line.luau
    begin: '{{#OptionalWhitespace}}(?<#LuauExplicitStatementMark>&)(?<#RequiredWhitespace>{{EXAMPLE_LINE_BREAK_OR_SPACE}})'
    patterns: [..., LuauSparkdownExplicitExpression, ExtraWhitespace, ...]
    stopBefore:
      - '{{BEAT}}'
      - $
      - ...
```

The grammar produces a `LuauSparkdownExplicitStatement` node containing a `LuauAccessPath` (the call path). The marker exists only in narrative bodies: a function body is Luau throughout, and a call there is written without it (#1374).

**Lowerer** — `lowerExplicitStatement.ts`:

```typescript
// Bare function-call statement (no assignment operator).
// Lower the access path as an expression; if it's a FunctionCall,
// set shouldPopReturnedValue and emit it.
if (!opNode) {
  const callExpr = lowerExpressionFromNodes([lhsPath], ctx);
  if (callExpr instanceof FunctionCall) {
    callExpr.shouldPopReturnedValue = true;
    return wrapInWeave([callExpr]);
  }
  return {};
}
```

`shouldPopReturnedValue = true` is the runtime's "evaluate the call but throw away the result" flag.

**Dispatcher** wiring (already present):

```typescript
case "LuauSparkdownExplicitStatement":
  return lowerExplicitStatement(nodeRef, ctx);
```

That's the full vertical slice: grammar → lowerer → runtime flag. Each layer does one thing; the layers communicate through node names and ParsedObject classes.

---

## 10. Lowerer design rules

### 10.1 Look at the node, not at its parents

If a lowerer needs to know "what context am I in?" to decide what to emit, that's a smell. The dispatcher routes by node *name*; if the same node-name needs different lowering in different contexts, **the grammar should emit different node names**.

Real example: alternator arms come in `LuauSparkdownAlternatorArm` (block form, expects display lines) and `LuauSparkdownInlineGluedAlternatorArm` (inline form, expects glued text). Two grammar rules → two lowerer dispatches → no context-sensing.

### 10.2 Keep one file per node-type

One file per top-level node-type handler in `lowerers/`. Shared helpers live in their cohesive domain subfolder (`memo/`, `display/`, `define/`, `sparkle/`, `luau/`, `validation/`, `weave/`). Don't bundle `lowerScene` and `lowerBranch` together "because they're similar" — the similarity belongs in shared domain helpers such as `weave/debugMetadata.ts` and `luau/functionBindings.ts` that they both call.

### 10.3 Wrap in `Weave` for statement-shaped things

If your lowerer emits a single ParsedObject for a statement, `wrapInWeave` is almost always right. The caller's `appendBlockContent` unwraps one level. The Weave wrapper exists so inkjs's gather/label resolution can run uniformly.

### 10.4 Wrap blocks in `wrapInScope`

For block bodies that introduce a lexical scope (`if`, `for`, `while`, `do`), wrap the lowered body in `BeginScope` / `EndScope` control commands via `wrapInScope`:

```typescript
import { wrapInScope } from "../weave/blockWrappers";

const body = wrapInScope(lowerStatements(content, ctx, skipNames));
```

This tells the runtime to push/pop a temporary-variable scope frame so `local x` inside the block doesn't leak. Forgetting this is a common bug.

### 10.5 Stamp `DebugMetadata` once

`lower.ts` stamps debug metadata on the top-level returned objects automatically. Don't re-stamp inside individual lowerers unless you need *finer-grained* metadata on a sub-object (e.g. the inner `Identifier` of an assignment so the diagnostic can point at the name, not the whole statement). The helper `stampDebugMetadata` skips objects that already have metadata, so finer-grained stamping is additive.

### 10.6 Empty bodies still need to be valid

A function body, branch body, or block body with no content should still parse and lower without error. The lowerer should always return a valid (possibly empty) ParsedObject tree, never throw on empty input. Test with empty fixtures.

### 10.7 Visible text is a `display()` call

Every producer of visible text lowers to a call of the `display` stdlib function with a table (`display/displayCall.ts`): display statements (`lowerers/lowerDisplay.ts`), standalone asset lines, a `load` arrow's `[[load …]]` directive, single-line alternator arms, bare `{expr}` lines, and a picked choice's echoed words. No lowerer emits visible text to the stream directly.

- `buildDisplayCall(target, cue, body, range, ctx, tags, { pause, extend, glue, inherit, repeats, group, open, continues })` makes `display({ target?, cue?, text, pause?, extend?, glue?, inherit?, repeats?, group?, open?, continues?, tags? })`. The routing is resolved at compile time: a dialogue line names `target = "dialogue"` and its cue as `cue`, a write line names its layer, and every other line type names itself. The cue is read from the grammar's `DialogueCharacter` nodes (`readCueNode` in `display/cueSource.ts`): `name` holds the parts of `DialogueCharacterName`, after the parts of any `DialogueCharacterDirectives` before it, `speaker` the `as` name, `parenthetical` the parts of `DialogueCharacterParenthetical`, and `variant` the position read by `cueVariant`. `name` and `parenthetical` are `StoryText`s like the body's text (below), so a directive or tag in a cue plays where it is written. Every beat of a dialogue line carries the whole cue; when the cue holds a directive, the beats after the first carry `repeats`, and the engine drops a cue's directive parts for a beat whose table carries `repeats` or `inherit`, so they run once, on the beat that wrote them. A table with no `target` renders on the default target. `text` is a `PartsExpression` over the body's ParsedObjects (`display/partObjects.ts`), so interpolations are evaluated when the call runs. The call is stamped with `range`, which gives its beat a path location.
- `buildLoadCall` makes `display({ load })` for a `load <names>` line, and `buildOrderedDisplayCall` makes `display({ parts })` for a picked choice whose `# tag`s sit between its words, so text and tags evaluate in the order written.
- A picked choice whose option opens with a speaker cue (`ChoiceCue`) echoes as a dialogue line: `lowerChoice` reads the cue with `readCueNode`, as a dialogue line's is read, and both echo calls, `buildDisplayCall` and `buildOrderedDisplayCall`, carry `target = "dialogue"` and the cue as `cue` when the echo writes words. `echoWritesWords` reads that from the tree: the start text and the inner text (the regions the echo shows) hold a node of some width that is not whitespace, outside any text, sound or image command, carry, divert, thread, span mark, tag or comment; an interpolation and a glued alternator count as written. A styled span writes only what it holds, so `*<wait=1>*` writes nothing. Glue and a literal directive opener (`* BUNNY [send]: ..`, `* BUNNY [send]: ((`) are written, so their echo is the speaker's line. An echo that writes none, such as a fully suppressed option whose only other text is a command or a tag before its divert (`* BUNNY [send]: [Say nothing] ((play chime)) -> next`), carries neither, as without a cue, so the line the divert joins keeps its own speaker. The cue is no part of the choice's text, so the menu omits it and the bracket regions after it split the menu and the echo as they do without one. An option without a cue echoes with neither entry.
- A display table's text is a `StoryText`, a list of parts (`StoryPart` in `src/vm/StoryPart.ts`): `{ kind: "text", text }`, `{ kind: "raw", text }`, `{ kind: "tag", tag }` and `{ kind: "directive", directive }`. The lowerer reads them from the grammar's nodes (`collectStoryParts` and `writePartRange` in `display/displaySpans.ts`), and the strings it writes hold only the script's own text, so a private use character in a script is text like any other. A span node (`Bold`, `Italic`, `Underline`, `Strikethrough`, `Centered`, `EmphasisTilde` and `EmphasisColon`, their `Nested` copies inside another span, and each region's copies, whose marks are the named rules `SpanOpenMark` and `SpanCloseMark` at its edges; `SPAN_NODES` in `display/displaySpans.ts`) becomes the tag it stands for (`markTags` in `display/shorthandTags.ts`): a tag part that opens it where its text begins (`b=1` for `*`, `i=2` for `//`, `s` for `-`, `s=2` for `--`, `align=center` for `^`, `wavy=1` for `~~`, GRAMMAR.md §11.8) and one that closes it at its closing mark (`/b`). The grammar opens a span only where its closing mark follows, so every span node ends at one, and a mark that opens none is text. A span never crosses a beat break or a line (GRAMMAR.md §11.8), so a range the lowerer writes holds each span whole. A `TextCommand` node (`<b>` or `<speed=0.5>`) becomes a tag part; an unknown tag becomes a tag part named by its written content, which the player ignores. `compileTag` (`display/storyParts.ts`) reads a tag once: its name, the argument as written, its stress or effect level (`storyTagLevel`), its number for `speed`, `pitch` and `wait`, its formatting class name (`tagClass` in `display/tagLooks.ts`), and its value-tag look's style keys (`tagLook` in `display/tagLooks.ts`). A `Raw` span becomes one raw part holding the text between its backticks as written. An `ImageCommand` or `AudioCommand` node, up to its closing mark, becomes a directive part (the whitespace the grammar gives the node after that mark stays text), read from its child nodes (`readDirectiveNode` in `compiler/syntax/directives.ts`: `AssetCommandControl`, `AssetCommandTarget`, `AssetCommandName`, `AssetCommandNoneName`, `AssetCommandClauseKeyword` and `AssetCommandClauseValue`) and carried by `compileDirective`, which converts `after` and `over` to seconds and `to` to a number (an image's `to` names its framing) and gives each `with` its own clauses. A `TextDirective` node (`(write TARGET text)` or `(erase TARGET)`, read by `readTextDirectiveNode` in `compiler/syntax/directives.ts`) lowers in `appendTextDirectiveSegment` (`display/displaySegments.ts`) against the project's declared layout element names (`CompilerWorkspace.syncLayoutElementNames`, recorded per block in `CompiledBlock.layoutElementReads` so layout edits re-lower only blocks whose lookups changed): an undeclared target stays its original story text (preserving inner marks, tags and `{values}`), a declared `erase` emits a `directive` part with `kind: "text"`, a declared `write` with an empty body emits nothing (and `WRITE_TARGETS` warns naming `(erase TARGET)`), and a declared `write` with body text wraps its lowered body parts between `RunKind.DirectiveOpen` and `RunKind.DirectiveClose` marks (`PartObject` / `PartMarker` with `{ kind: "directiveOpen", directive }` and `"directiveClose"` in `display/partObjects.ts`), which `PartsBuilder` folds into one `{ kind: "directive", directive: { kind: "text", control: "write", target, text } }` part holding the evaluated `StoryText`. A tag or directive part is emitted as a `Run` instruction (`PartObject`) naming its entry in the program table's `tags` or `directives` pool, and a raw part as one naming its text. A standalone asset line lowers to its directive parts (`lowerAssetLine.ts`), and a `load` arrow to a `load` directive part (`withDivertLoad`). Everything in a display table's text that the compiler does not write as script text is a value: `displayText` (`display/displayCall.ts`) puts every piece that is not text or a part (an interpolation, an inline conditional, a braced alternator, a function call) between `Run` instructions that open and close a value, except a glued alternator, whose arms are the script's own text and parts (`authoredAlternator`). The runtime writes a value's text as one text part whose backslashes it doubles (`valuePart`), so the escapes the player reads leave it as written, and a story-text value joins its own parts. `displayValueConfinement.test.ts` in `packages/spark-engine` sends values written with marks, tags and directives through every producer of display text and checks that each shows them as written, and keeps an inventory of the producer sites, so a new producer fails until it has a case. Escapes stay as written, for the engine to read. The same parts carry a cue's name and parenthetical, the text of an alternator arm (`lowerArmContent`) and choice text. `lowerChoice` writes the start, suppressed and inner text each from its own region's nodes, so a span never runs past a bracket, and puts a value in the menu text through `displayText` as the echo's call does; a glued alternator in choice text is lowered as on a display line (`lowerInlineGluedAlternator`). A divert target that choice text would show, such as an alternator's option, is reported and lowers to nil (`refusingShownTargets` in `display/choiceTargets.ts`). The writer captures a choice's start and suppressed text as parts, and the engine gives a choice its parts.
- A line's `# tag`s ride the table's `tags` (`separateTags`), because a tag cannot end inside a captured string. An inline-glued alternator arm's tag is a runtime `Tag` object instead (see `lowerArmContent`). A `# tag` after the divert of an alternator's option is `Tag` objects placed before the divert, so the beat the divert reaches carries it (`withDivertTags` for an option on its own lines, `lowerArmContent` for one written after the keyword or glued into a line). A tag after a divert line outside an alternator is not lowered.
- A `>` break anywhere in a display statement, spaced or touching the words around it, splits it into one call per beat (`splitBodyRangeAtBreaks`), and each beat a break ends carries `pause`. A break with no text before it adds a text-free beat in an inline line, stamped where the break stands, and only splits a block. The tags written after a break that ends its line stay with the beat before it. Glue joins two lines only when both are marked, and every mark lowers from its own line alone, so a line's calls never depend on the lines around it. A beat whose text ends with `..` carries `glue`, or `extend` when a `>` break ends the beat (`A .. >`), and a beat whose text begins with `..` carries `continues`: the statement's own mark (`statementLeads`, which also reads the first line of a block body), a mark that begins the part after a mid-line break (`A .. > .. B`, `MID_LINE_LEAD`), or one that begins the block line after a break that ends its line. `display` joins the two as the story runs (`docs/runtime/RUNTIME.md` §3.1). Inside a block body both lines are known, and `joinMidBodyGlue` resolves the marks in the captured text: a line that ends with `..` joins the next when that one begins with `..`, and a mark without its partner is dropped, keeping the line break, and each lone leading mark gets a `__unjoined()` call before the beat's, stamped with the mark, which raises the same runtime warning as a `continues` line that joins nothing, on the mark's own line. An action line that begins with `..` is a glued continuation, whose calls name no target so that it takes the routing of the beat it joins. Its calls carry `group`, which names the continuation by its file and the offset it starts at, since offsets start again in every script. Its beats after one of its breaks also carry `inherit`, because their routing is that of the beat the continuation joins, which only the run knows; they name the routing the source reads for the line before the continuation (`lexicalRouting`, which follows chains of continuations back through `precedingConstruct`) as the answer for a run that never joined them. A continuation that names a speaker keeps its own routing. A `..` that ends a line after a break (`A > ..`) begins no part, so it marks nothing. A `load` line ending with `..` is a reported error, and no join lowers to a `Glue` object. A beat of text after a break in a `load` statement joins as any other. A `..` line with nothing after it but tags or a comment lowers to nothing. A line that starts with an interpolation is a display statement like any other: the grammar reads no interpolation as a statement of its own, so its marks, breaks and tags lower through the display statement path above.
- A mid-line divert follows the line's call, which is `open`, so the target's first line joins the beat. Text after the divert is reported and dropped (`strayTextNodes` in `weave/diverts.ts`): the line's call is already made. A picked choice's call is `open` when an arrow follows it or its flow ends after it, and so is a single-line alternator arm's call when a divert follows it. A divert in an option of an alternator inside the line (glued, or in braces) stands inside the text the line's call captures, so such a line's table is a `LeavableTable` (`display/leavableTable.ts`), which shows the line there before the divert is taken: it closes the open marks and the capture, adds the table's entries that follow the text (its tags, and `open` in place of the flags that say how the line ends) and makes the call. After the divert it begins the table and the capture again, so a tunnel comes back to what the line has left. That part plays with the line's routing, which a line that begins with `..` takes from the line it continues, as its later beats do (`resumedLine` in `display/displayCalls.ts`); it is a beat of its own when the tunnel showed a line. A local that says whether a tunnel has returned keeps the line's tags and `continues` out of that part. A tunnel in the last thing on the line has nothing to come back to, so it goes on after the call. The whitespace between the option's words and the divert stays in the text, as on an ordinary line. An interpolation in such an arm lowers as a display line's does (`appendExprSegment`).
- The display lines of a `choose` block before its first choice are its caption. The last caption call carries `caption` (`markCaption` in `lowerSparkdownChooseBlock.ts`, `captionDisplayCall` in `display/displayCall.ts`), and a call already `open` keeps `open` instead. Whether anything between the caption and the choices shows something is decided by the run, not the compiler: `display` leaves the caption's newline pending, and the engine writes it before the first output that shows something (`docs/runtime/RUNTIME.md` §3.1).

The runtime side of the table, and how the engine builds a beat from it, is in `docs/runtime/RUNTIME.md` §3.1.

---

## 11. Debugging the lowerer

### 11.1 Snapshot tests

`test/compiler/compileSnapshot.test.ts` walks `test/compiler/__snapshots__/compile/**` and snapshots the **lowered ParsedHierarchy JSON** (the input to the program path's resolver and writer). When you change a lowerer, these are the tests that catch regressions.

Reading a failing compile snapshot diff requires familiarity with the inkjs ParsedObject vocabulary (`VariableAssignment`, `FunctionCall`, `Conditional`, `Divert`, etc.). The same advice as grammar snapshots applies: **read the diff**. Don't reflexively regenerate.

### 11.2 Runtime tests are the final answer

Lowerer behavior is most testable end-to-end via the runtime:

```typescript
const ctx = makeRuntimeStoryFromSource(`& count(2)
-> DONE
function count(n)
  if n > 0 then
    & count(n - 1)
  end
end
`);
expect(ctx.errorMessages).toEqual([]);
expect(ctx.story.ContinueMaximally()).toBe("");
```

If a runtime test fails, the failure is usually visible in:

1. **The grammar tree** (`dumpTree`) — is the structure what you expected?
2. **The lowered hierarchy** (`compileSnapshot.test.ts`) — does the lowered shape do what you want?
3. **The binary program** (`ctx.root`) — is the final emit correct?

Inspect them in that order. The bug is almost always at the lowest level that doesn't match your mental model.

### 11.3 Dumping bytecode for a specific test

A useful one-off debug pattern (used in this project's investigation work):

```typescript
const ctx = makeRuntimeStoryFromSource(src);
console.dir(ctx.root, { depth: null });
```

You'll see the compiled `ProgramRoot`: its sequences, typed-array chunks, and interned table. Each chunk contains instruction words and metadata, rather than a JSON container tree. See the [binary-program specification](../../../../docs/engine/binary-program.md) sections 1–3 for the chunk layout and instruction vocabulary, and [`RUNTIME.md`](../runtime/RUNTIME.md) for how `ProgramStory` executes it.

---

## 12. Adding a new lowerer: checklist

1. **Confirm the grammar is right** with `dumpTree`. The tree should show exactly the structure you want to lower.
2. **Decide whether the new node** maps to:
   - One ParsedObject → write a lowerer, add a `case`, return `wrapInWeave([obj])`.
   - Part of a parent's ParsedObject → the parent's lowerer should walk to it via `getDescendent` and consume its content.
   - Nothing → add `case "Foo": return {};` if it might come up in `lowerStatements`, otherwise omit.
3. **Reuse helpers** from the domain folders (`weave/blockWrappers.ts`, `luau/propertyTargetAssignment.ts`, `syntax/cstTraversal.ts`, etc.).
4. **Write a snapshot fixture** under `test/compiler/__snapshots__/compile/<category>/<name>.sd` for compile output. Snapshot the lowered JSON.
5. **Write a runtime test** under `test/runtime/<Category>.test.ts` that exercises the behavior end-to-end.
6. **Verify** with `dumpTree` + bytecode inspection that the actual emit matches expectations. Don't trust passing tests if the bytecode isn't what you intended — they may be passing for the wrong reason.

---

## 13. Pitfalls

- **Typing nodes as `SyntaxNode` instead of `GrammarSyntaxNode<SparkdownNodeName>`.** The bare `SyntaxNode.name` is `string`, so typos in node names compile fine and return `null` at runtime. Always use the typed wrapper (see §5.0).
- **Reading what should be a sub-tree as a flat text range.** If you find yourself doing `ctx.read(node.from, node.to)` and parsing the result, the grammar should have already structured it.
- **Forgetting to handle the no-content case.** Empty bodies, empty parameter lists, empty conditional branches.
- **Forgetting `wrapInWeave` on a single-object emission.** The parent's `appendBlockContent` expects to find a Weave to unwrap.
- **Forgetting `wrapInScope` on block bodies.** `local` declarations leak out of the block at runtime.
- **Re-implementing the dispatcher.** If you find yourself doing `if (child.name === "Foo") lowerFoo(child) else if (child.name === "Bar") ...`, call `lower(child, ctx)` and let the central dispatch handle it.
- **Lowering at parent depth what should be lowered at child depth.** If lowering "function definition" walks its `if` body and recurses into individual statements, you've inlined the if-block handler. Let `lowerStatements` recurse — the dispatcher handles the `if` via `lower()`.
- **Stamping debug metadata on every object.** Don't fight `lower.ts`'s automatic top-level stamping. Only add metadata if you need finer-grained source positions on a sub-object.

---

## 14. Useful files to read

- `src/compiler/lower/lower.ts` — the dispatcher and `lowerStatements`.
- `src/compiler/lower/context.ts` — the `LowerContext` and how it's built.
- `src/compiler/lower/weave/blockWrappers.ts` — `wrapInWeave` and `wrapInScope`, the two most common wrappers.
- `src/compiler/lower/expression/lowerExpression.ts` — value-expression lowering.
- `src/compiler/lower/lowerers/lowerScene.ts`, `lowerBranch.ts` — flow-base lowering (good starting examples).
- `src/compiler/lower/lowerers/lowerSparkdownIfBlock.ts` — block-with-scopes, multiple body sections.
- `src/compiler/lower/lowerers/lowerExplicitStatement.ts` — statement dispatch with sub-form routing.
- `src/compiler/lower/luau/propertyTargetAssignment.ts` — non-trivial expression target lowering.
- `src/inkjs/compiler/Parser/ParsedHierarchy/` — the inkjs ParsedObject classes the lowerer produces.
