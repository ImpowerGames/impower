import { defineDiagnostics, lineNumber, report, type Reported } from "../../src/compiler/diagnostics/defineDiagnostics.ts";
import type { AttributeDiagnostic } from "../../src/attributes/types";
import type { MorphValidationContext } from "../../src/compiler/morph/morphValidationRules";
import type { InkDiagnostic, LuauSyntaxDiagnostic, Outcome, RuleDiagnostic, ValidationMark } from "../../src/compiler/types/diagnosticTypes";
import type { TypecheckDiagnostic } from "../../src/compiler/typecheck/bridge/unitDiagnostics";
import { validationDiagnostic } from "../../src/compiler/validators/syntax/validationOutcome";
import type { MorphBakeDiagnostic } from "../../src/morph/types";
import diagnostics from "./scratch.diagnostics.ts";

declare const accept: (reported: Reported) => void;
declare const morph: MorphValidationContext;

const stray = report(diagnostics["stray-mark"]);
const at = { line: 0, character: 0 };

validationDiagnostic(stray, 0, 4) satisfies Outcome;
morph.push(null, stray);
({ report: stray, source: null }) satisfies InkDiagnostic;
({ report: stray }) satisfies RuleDiagnostic;
({ report: stray }) satisfies ValidationMark;
({ report: stray, morphs: ["blink"] }) satisfies MorphBakeDiagnostic;
({ report: stray, layer: "eyes" }) satisfies AttributeDiagnostic;
({ report: stray, start: at, end: at }) satisfies LuauSyntaxDiagnostic;
({ report: stray, start: at, end: at }) satisfies TypecheckDiagnostic;

// @ts-expect-error a plain string as a check's outcome
validationDiagnostic("Stray mark.", 0, 4);
// @ts-expect-error an outcome with its own message
({ kind: "diagnostic", from: 0, to: 4, code: "stray-mark", severity: 1, message: "Stray mark." }) satisfies Outcome;
// @ts-expect-error a plain string as a morph's problem
morph.push(null, "Stray mark.");
// @ts-expect-error a plain string from lowering
({ report: "Stray mark.", source: null }) satisfies InkDiagnostic;
// @ts-expect-error a lowering diagnostic with its own message
({ message: "Stray mark.", severity: 1, source: null }) satisfies InkDiagnostic;
// @ts-expect-error a plain string from a rule
({ report: "Stray mark." }) satisfies RuleDiagnostic;
// @ts-expect-error a plain string as a mark
({ report: "Stray mark." }) satisfies ValidationMark;
// @ts-expect-error a plain string from artwork baking
({ report: "Stray mark.", morphs: ["blink"] }) satisfies MorphBakeDiagnostic;
// @ts-expect-error a baking diagnostic with its own message
({ code: "stray-mark", severity: "error", message: "Stray mark.", morphs: ["blink"] }) satisfies MorphBakeDiagnostic;
// @ts-expect-error a plain string from a picture's attributes
({ report: "Stray mark.", layer: "eyes" }) satisfies AttributeDiagnostic;
// @ts-expect-error an attribute diagnostic with its own message
({ code: "stray-mark", severity: "warning", message: "Stray mark.", layer: "eyes" }) satisfies AttributeDiagnostic;
// @ts-expect-error a plain string as a Luau syntax error
({ report: "Stray mark.", start: at, end: at }) satisfies LuauSyntaxDiagnostic;
// @ts-expect-error a plain string from the type check
({ report: "Stray mark.", start: at, end: at }) satisfies TypecheckDiagnostic;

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
