# Diagnostic text

The text of a diagnostic Sparkdown words itself is declared in a table beside the check that reports it. The check names the entry and fills its blanks. This keeps every text in one list, lets a text be reworded without touching a check or a test, and leaves room for a translation.

## Where a table goes

A table is a file named `<check>.diagnostics.ts` next to the code that reports it. Its default export is one `defineDiagnostics` call on an object literal. The import paths end in `.ts`, because the scripts below load the tables in plain Node. A table in another package imports `defineDiagnostics` from `@impower/sparkdown/src/compiler/diagnostics/defineDiagnostics.ts`.

```ts
import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";

export default defineDiagnostics({
  "unknown-mark": {
    severity: "warning",
    text: "Unknown mark `{{mark}}`. The marks here are {{marks}}.",
    example: "[[show hero]]",
  },
});
```

The check reports the entry through `report`:

```ts
import { report } from "../../diagnostics/defineDiagnostics.ts";
import diagnostics from "./marks.diagnostics.ts";

validationDiagnostic(report(diagnostics["unknown-mark"], { mark, marks: ["show", "hide"] }), from, to);
```

`report` returns a `Reported`, which nothing else can make. Every type a check reports through takes one in its `report` field, or as the argument of `validationDiagnostic` and of the morph context's `push`: `Outcome`, `RuleDiagnostic`, `ValidationMark`, `InkDiagnostic`, `LuauSyntaxDiagnostic`, `MorphIssue`, `MorphBakeDiagnostic`, `AttributeDiagnostic` and `TypecheckDiagnostic`. None of them takes plain text, so a new diagnostic goes in a table.

The published diagnostic has the entry's key as its `code` and the values of its blanks as `data.values`, beside whatever else the check puts in `data`. The language server chooses a quick fix by that code and reads what it needs from `data`, never from the message: a client may receive the message stripped of its Markdown, and a rewording must not lose a fix. A code with a fix has an entry in `QUICK_FIXES` (`packages/sparkdown-language-server/src/utils/providers/getCodeActions.ts`), unless a typed field of `data` carries the fix.

Code that decides something by a diagnostic reads its code and its values. Two diagnostics are the same report when those are equal, which `reportKey` answers for a `Reported` and `publishedKey` for a published diagnostic. Both compare the text of a diagnostic whose wording is Luau's or ink's, because nothing else tells two of those apart. When the text of a diagnostic in a Luau file names a line of another script, `data.namedScript` holds that script's address, and the language server compiles the file again when the script's lines move.

## Rules for an entry

- The key is the diagnostic's code: kebab-case, the problem first (`unclosed-block`), and unique in the repository.
- One code has one severity and one text. A check that reports the same words at two severities declares two codes. A text with an optional sentence is two entries.
- Two checks that report the same diagnostic share one entry. It stands in the table of the check that owns the problem, and the other check imports that table.
- `text`, `example` and `note` are plain string literals. What varies is a blank, written `{{name}}`. Its name is lower-case words joined by `_`, with the shared word first (`line_first`, `line_last`).
- A value is script text, a name, a number, a list of names or a line. It is never a piece of wording.
- A list is passed as an array and rendered as `` `a`, `b` or `c` ``, so the text names its blank without backticks.
- A line of the script is passed as `lineNumber(n)`. A step that moves a diagnostic to other lines maps that number and renders the text again (`mapReportedLines`).
- `example` holds one example, written as script without backticks. It is shown under the text as a `> e.g. …` line.
- `note` holds the text of the diagnostic's related-information note, where it has one.

Luau's and ink's own wording is in no table. The files that pass it on call `reportUpstream(code, severity, text)`, and `scripts/diagnostic-lint-rules.mjs` lists them. A Luau error or lint keeps the code Luau gives it, which is `SyntaxError` for every error of its parser, whichever step of the compiler finds it. An ink sentence that has no code passes `undefined` and is published without one, so a check that drops repeats compares its text too.

A diagnostic is published as Markdown, or as plain text where its text holds a `<` outside code. `inPlainText(report)` publishes a report as a plain string, so an editor shows its marks as written. Luau's syntax errors and type warnings and the warnings that types could not be checked use it, because their text names script and failures without code spans.

## Wording

1. A message starts with a capital letter or a code span.
2. Every sentence ends with a full stop.
3. Script text goes in backticks, never in quotation marks.
4. A message has at most one example, declared in `example`.
5. A list reads `` `a`, `b` or `c` ``, which passing it as an array gives.
6. A message never names an internal symbol.

## Tests

A test asserts a diagnostic's code and its values, never its text:

```ts
expect(diagnostics).toMatchObject([{ code: "unknown-mark", data: { values: { mark: "shwo" } } }]);
```

A test that compares diagnostics as strings reads each one with `reportText` from `packages/sparkdown/test/reportText.ts`, which gives the code and values of a diagnostic from a table and the text of any other. It writes the expected one as `coded("unknown-mark", { mark: "shwo" })`.

A test that only recognises a diagnostic, to skip it or to count it, compares its code. A test of a place that shows a table's text outside the diagnostic takes the text from the table. A test of Luau's or ink's wording quotes it.

## Commands

- `npm run list:diagnostics` prints every entry with its code, severity, text, example, note and file, then the files that call `reportUpstream`.
- `npm run check:diagnostics` runs in the Typecheck workflow. It refuses a code declared twice, two entries with the same severity, text and note, a blank name in another form, and a test or fixture that quotes a table's text. A quote is a string that holds a whole piece of the text between two blanks, or that is itself three or more consecutive words of it. A name joined by `_` is one word. A string whose message also holds, outside backticks, four or more consecutive words that are nowhere in the text is another message, such as one that lowering words. The words of a value do not count towards those four when the string holds the whole text with a value in each blank: `Unknown mark {{mark}} on this line` is quoted by a string that puts a sentence in place of the mark. A value that stands in backticks in the text ends at the next backtick. A text whose pieces are all shorter than three words is quoted by a string that holds the whole of it, with any values. In a regular expression, a wildcard such as `.+`, `\w+` or `[^.]*` stands for a value, with or without the backticks around it, so `/Unknown mark .+ on this line/` is read like a template string with a value there. The check does not read `packages/sparkdown/test/luau-conformance/typecheck/`, whose cases are ported from Luau and quote its wording. It does not see one or two words taken from a longer text, or a string that only names a test or one of its cases.

  A string names a case when the test reads it only in a test's title or in the message `expect` takes as its second argument, or never reads it. This covers a title itself and a string in the cases of `test.each`, of `test.for` or of a `for … of` loop: the label of a row, a field such as `name`, or a key taken through `Object.entries` or `Object.keys`. The string or its cases may stand in a `const` of the same file. The name of a snapshot in a `.snap` file is not read either. The check follows each string to the parameter or loop variable that receives it, and through a callback written in place in `map`, `flatMap`, `filter` or `forEach` over the cases to the rows it returns. A string that reaches anything else, such as `toContain(label)`, is read as a quote, and so is one the check cannot follow, such as a case in an exported table or in one passed to a named function.

- `npm run check:diagnostics -- --wording <folder>` also applies wording rules 1 to 4 to the tables under that folder.

`npm run typecheck` refuses plain text or a hand-built object where a `Reported` is required, an entry written outside a table, a code the table does not hold, and a missing, extra or misspelt blank. `eslint.config.js` refuses a `defineDiagnostics` call outside a `*.diagnostics.ts` file, a table that is not one literal, and `reportUpstream` in a file that is not listed. In `packages/sparkdown/src` and `packages/sparkdown-language-server/src` it also refuses a comparison or pattern test of a diagnostic's message. `LUAU_WORDING_FILES` in `scripts/diagnostic-lint-rules.mjs` lists the files that may make one, because they read Luau's own wording. The rule follows a message through a variable, a destructured field and a function of the same file, and takes a parameter named `message` for one. It does not follow a message through a parameter with another name.
