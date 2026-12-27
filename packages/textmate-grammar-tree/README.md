# Textmate Grammar Tree

Use textmate grammars to parse text into a non-abstract syntax tree.
The tree can be used to do highlighting and basic semantic analysis.

## Install

```
npm install @impower/textmate-grammar-tree @lezer/common
```

## Usage

### 1. Regex-based Textmate Grammar Definition

Write your grammars declaratively (e.g. in a [TextMate Grammar](https://macromates.com/manual/en/language_grammars) JSON file.)
This is the same format used for [vscode syntax highlighting](https://code.visualstudio.com/api/language-extensions/syntax-highlight-guide).

### 2. Incremental Lezer Parser

Use `TextmateGrammarParser` to create a parser from your grammar definition and parse text into a memory-efficient [lezer](https://lezer.codemirror.net/) syntax tree. You can parse text fully, or incrementally as the text changes.

```typescript
import { TextmateGrammarParser } from "@impower/textmate-grammar-tree";
import grammar from "mycustomlang.language-grammar.json";

const parser = new TextmateGrammarParser(grammar);
parser.parse("this is my script");
```

### 3. Groups that call themselves

A pattern may call a named group with `\g<name>`, as Oniguruma allows. The group is written once, with `{0}` after it, and may call itself. This is how one pattern reads nested brackets:

```
\g<braces>(?<braces>[{](?:[^{}]|\g<braces>)*[}]){0}
```

JavaScript has no such call, so the parser writes the group out in its place, up to the 20 levels that Oniguruma follows. The levels of all the calls that are open at one place count together. A numbered or relative call, and a call to a group written without the `{0}`, are not supported.

## Thanks / Third-party licenses

Originally forked from cm-tarnation [cm-tarnation](https://github.com/Monkatraz/cm-tarnation) by Monkatraz, covered by the [MPL 2.0 License](https://github.com/Monkatraz/cm-tarnation/blob/master/LICENSE).
@impower/textmate-grammar-tree fixes several bugs in cm-tarnation and improves the speed of incremental parsing overall. It also aligns the parser's behavior with that of vscode's textmate parser (supporting features like regex back-references in endCaptures).

Utilizes [@lezer/common](https://lezer.codemirror.net/) for its parser, tree structure, and tree iterators
