import { defineDiagnostics, lineNumber, report, type Reported } from "../../src/compiler/diagnostics/defineDiagnostics.ts";
import diagnostics from "./scratch.diagnostics.ts";

declare const accept: (reported: Reported) => void;

accept(report(diagnostics["unknown-mark"], { mark: "shwo", marks: ["show", "hide"] }));
accept(report(diagnostics["unclosed-mark"], { line_first: lineNumber(3) }));
accept(report(diagnostics["stray-mark"]));
accept(report(diagnostics["braced-mark"], { name: "x", given: "y" }));

// @ts-expect-error a plain string
accept("Unknown mark.");
// @ts-expect-error an object built by hand
accept({ code: "stray-mark", severity: "error", message: { kind: "markdown", value: "Stray mark." }, values: {} });
// @ts-expect-error an entry written inline
report({ code: "stray-mark", severity: "error", text: "Stray mark." });
// @ts-expect-error a missing blank
report(diagnostics["unknown-mark"], { mark: "shwo" });
// @ts-expect-error blanks left out altogether
report(diagnostics["unknown-mark"]);
// @ts-expect-error a missing blank of the example
report(diagnostics["example-mark"], {});
// @ts-expect-error a missing blank of the note
report(diagnostics["noted-mark"], {});
// @ts-expect-error an extra blank
report(diagnostics["unclosed-mark"], { line_first: lineNumber(3), line_last: lineNumber(4) });
// @ts-expect-error a misspelt blank
report(diagnostics["unclosed-mark"], { line_frist: lineNumber(3) });
// @ts-expect-error a blank given to a text that has none
report(diagnostics["stray-mark"], { mark: "shwo" });
// @ts-expect-error a code the table does not hold
report(diagnostics["unknown-marks"], { mark: "shwo" });
// @ts-expect-error a line built by hand
report(diagnostics["unclosed-mark"], { line_first: { line: 3 } });
// @ts-expect-error a blank named with the brace before it
report(diagnostics["braced-mark"], { "{name": "x", given: "y" });
// @ts-expect-error a severity that is not a level
defineDiagnostics({ "stray-mark": { severity: "info", text: "Stray mark." } });
