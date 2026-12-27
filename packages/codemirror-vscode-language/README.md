# CodeMirror VSCode Language

Use vscode .language-grammar.json and .language-config.json files to power codemirror 6 syntax highlighting, indentation, bracket matching, on-enter rules, and more.

This allows language developers to write one grammar and config file and have complete feature parity for their language in both vscode and codemirror.

See VSCode's [Syntax Highlight Guide](https://code.visualstudio.com/api/language-extensions/syntax-highlight-guide) and [Language Configuration Guide](https://code.visualstudio.com/api/language-extensions/language-configuration-guide) for more details.

## Install

```
npm install @impower/codemirror-vscode-language @impower/textmate-grammar-tree
npm install @codemirror/state @codemirror/view @codemirror/language @codemirror/autocomplete
npm install @lezer/common
```

## Usage

```typescript
import { EditorView } from "@codemirror/view";
import { EditorState } from "@codemirror/state";
import { HighlightStyle } from "@codemirror/language";
import { tags } from "@lezer/highlight";
import { vscodeLanguage } from "@impower/codemirror-vscode-language";
import grammar from "mycustomlang.language-grammar.json";
import config from "mycustomlang.language-config.json";

const doc = `this will be (highlighted) according to my grammar!`;

const highlights = HighlightStyle.define([
  { tag: tags.keyword, color: "#4169E1" },
  { tag: tags.paren, color: "#FFA500" },
]);

new EditorView({
  state: EditorState.create({
    doc,
    extensions: [
      vscodeLanguage({
        name: "mycustomlang",
        grammar,
        configs: { mycustomlang: config },
      }),
      syntaxHighlighting(highlights),
    ],
  }),
  parent: document.querySelector("#editor"),
});
```

`configs` maps each language id to its `.language-config.json`, and `language` names the document's language (it defaults to `name`). A grammar that embeds other languages passes the same `embeddedLanguages` map as its VS Code manifest entry, scope name to language id. Comment markers, auto-closing pairs, surrounding pairs, Enter rules and indentation rules then come from the config of the language at the cursor, and a language with no config uses the document language's. Enter and indentation rules see the text of the cursor's run of one language on the line when that run does not start the line and its language differs from the line's first language, as VS Code's `createScopedLineTokens` does. The keystroke that first makes a line match `decreaseIndentPattern` moves it to the indentation of the line that opens its block, found from the lines above as VS Code finds it; a line that already matches keeps its indentation. Each line above is read with the rules of its own language, where VS Code stops at a line of another language and leaves the typed line alone. VS Code itself reads auto-closing and surrounding pairs from the document language's config, and its indentation patterns from the document language's config, so an editor that embeds a language can differ from VS Code there. Of several auto-closing pairs that end in the typed character, the longest whose opening text is already typed wins, as in VS Code.

```typescript
vscodeLanguage({
  name: "mycustomlang",
  grammar,
  language: "mycustomlang",
  configs: { mycustomlang: config, "mycustomlang-script": scriptConfig },
  embeddedLanguages: { "meta.embedded.block.script": "mycustomlang-script" },
});
```

## Example .language-grammar.json

```json
{
  "scopeName": "text.source.mycustomlang",
  "fileTypes": ["mcl"],
  "patterns": [{ "include": "#Expression" }],
  "repository": {
    "Expression": {
      "patterns": [{ "include": "#Keyword" }, { "include": "#ParenExpression" }]
    },
    "Keyword": {
      "tag": "keyword",
      "match": "this|grammar"
    },
    "ParenExpression": {
      "brackets": true,
      "begin": "\\(",
      "beginCaptures": {
        "0": { "tag": "paren" }
      },
      "patterns": [{ "include": "#Expression" }],
      "end": "\\)",
      "endCaptures": {
        "0": { "tag": "paren" }
      }
    }
  }
}
```

---

### "tag":

Include a codemirror-specific "tag" field inside any nodes you want to be syntax highlighted in codemirror.

(In the example above, the words `this` and `grammar` are highlighted as `keyword`. And `(` and `)` are highlighted as `paren` )

Tag modifiers are also supported: e.g. `"tag": "constant(variableName)"`

> [!NOTE]
> "name" fields are completely ignored by codemirror, but can be safely included alongside any "tag" fields in your grammar to support syntax highlighting in vscode.
>
> For example: `{"tag":"paren", "name":"punctuation.paren.open"}`

---

### "brackets":

Include `"brackets": true` inside any nodes whose begin and end pattern should be highlighted as matching brackets.

(In the example above, since brackets is set to true inside the `ParenExpression` rule, the begin and end parenthesis will be properly highlighted by codemirror's bracketMatching extension)

---
