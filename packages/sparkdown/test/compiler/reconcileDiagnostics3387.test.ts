import { describe, expect, test } from "vitest";
import type { PlacedOutcome } from "../../src/compiler/validators/ProjectValidationRunner";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { SparkdownDocument } from "../../src/compiler/documents/SparkdownDocument";
import {
  NO_START_SCENE_CODE,
  START_SCENE_PARAMETERS_CODE,
  UNRESOLVED_VARIABLE_CODE,
} from "../../src/compiler/types/diagnosticTypes";
import { FAST_TIER_ORIGIN } from "../../src/compiler/types/diagnosticTypes";
import { DiagnosticSeverity, type Range, type SparkDiagnostic } from "../../src/compiler/types/diagnosticTypes";
import type { FastTierDiagnostics } from "../../src/compiler/diagnostics/fastTierDiagnostics";
import { reconcileDiagnostics } from "../../src/compiler/diagnostics/reconcileDiagnostics";
import type { Outcome } from "../../src/compiler/validators/contracts";
import { PLACEMENT_CODES } from "../../src/compiler/syntax/declarationPlacement";
import declarationPlacement from "../../src/compiler/syntax/declarationPlacement.diagnostics";

const URI = "file:///main.sd";

const range = (from: number, to: number, line = 0): Range => ({ start: { line, character: from }, end: { line, character: to } });

const existing = (code: string, at: Range, origin: SparkDiagnostic["origin"] = "resolve", severity = DiagnosticSeverity.Warning): SparkDiagnostic => ({
  range: at,
  code,
  severity,
  message: `${code} at ${at.start.character}`,
  source: "sparkdown",
  origin,
});

type Unplaced = Outcome extends infer O ? (O extends Outcome ? Omit<O, "from" | "to"> : never) : never;

const placed = (at: Range, outcome: Unplaced): PlacedOutcome => ({
  uri: URI,
  range: at,
  validator: "references",
  outcome: { from: 0, to: 0, ...outcome } as Outcome,
});

const raised = (code: string, extra: Partial<Extract<Outcome, { kind: "diagnostic"; code: string }>> = {}) =>
  ({ kind: "diagnostic", code, severity: DiagnosticSeverity.Warning, message: { kind: "markdown", value: code }, ...extra }) as const;

const codes = (list: readonly SparkDiagnostic[] | undefined) => (list ?? []).map((d) => `${d.code}@${d.range.start.character} ${d.origin}`);

describe("the reconciliation step (#3387)", () => {
  test("a suppress outcome drops the project and lowering diagnostics with its code on a meeting range, and adds nothing", () => {
    const { diagnostics } = reconcileDiagnostics(
      {
        [URI]: [
          existing(UNRESOLVED_VARIABLE_CODE, range(4, 9)),
          existing(UNRESOLVED_VARIABLE_CODE, range(20, 25)),
          existing("lowering", range(4, 9), "parse"),
          existing(UNRESOLVED_VARIABLE_CODE, range(4, 9), FAST_TIER_ORIGIN),
        ],
      },
      [placed(range(4, 9), { kind: "suppress", code: UNRESOLVED_VARIABLE_CODE })],
    );
    expect(codes(diagnostics[URI])).toEqual([
      "unresolved-variable@20 resolve",
      "lowering@4 parse",
      "unresolved-variable@4 fast-tier",
    ]);
  });

  test("supersedes replaces project and lowering diagnostics that start where it starts, and never one of the fast tier", () => {
    const { diagnostics } = reconcileDiagnostics(
      {
        [URI]: [
          existing("top-level-statement", range(0, 10), "parse"),
          existing("top-level-statement", range(0, 10), FAST_TIER_ORIGIN),
          existing("top-level-statement", range(4, 10), "parse"),
          existing("top-level-statement", range(6, 10), "parse"),
          existing("top-level-statement", range(30, 40), "parse"),
        ],
      },
      [placed(range(0, 6), raised("misplaced", { supersedes: ["top-level-statement"] }))],
    );
    expect(codes(diagnostics[URI])).toEqual([
      "top-level-statement@0 fast-tier",
      "top-level-statement@4 parse",
      "top-level-statement@6 parse",
      "top-level-statement@30 parse",
      "misplaced@0 references",
    ]);
  });

  test("suppressedBy drops the outcome itself when an earlier diagnostic with a listed code covers its span", () => {
    const { diagnostics } = reconcileDiagnostics(
      { [URI]: [existing("SyntaxError", range(0, 12), "parse", DiagnosticSeverity.Error)] },
      [
        placed(range(3, 5), raised("store-syntax", { suppressedBy: ["SyntaxError"] })),
        placed(range(14, 16), raised("store-syntax", { suppressedBy: ["SyntaxError"] })),
        placed(range(3, 5), raised("unrelated", { suppressedBy: ["lowering"] })),
      ],
    );
    expect(codes(diagnostics[URI])).toEqual(["SyntaxError@0 parse", "store-syntax@14 references", "unrelated@3 references"]);
  });

  test("colour outcomes become colour ranges and leave the diagnostics alone", () => {
    const { diagnostics, colors } = reconcileDiagnostics({}, [placed(range(1, 4), { kind: "color" })]);
    expect(diagnostics).toEqual({});
    expect(colors).toEqual({ [URI]: [range(1, 4)] });
  });

  const luauError = (at: Range): FastTierDiagnostics => {
    const diagnostic: SparkDiagnostic = {
      range: at,
      code: "SyntaxError",
      severity: DiagnosticSeverity.Error,
      message: "Expected identifier",
      source: "sparkdown",
      origin: FAST_TIER_ORIGIN,
    };
    return { diagnostics: [diagnostic], luauSyntax: [{ diagnostic, replacing: false, ofString: false, held: false }], relations: new Map() };
  };

  const document = { offsetAt: () => 0, read: () => "" } as unknown as SparkdownDocument;

  const afterLuau = (covering: SparkDiagnostic) => {
    const fast = luauError(range(10, 14, 3));
    const { diagnostics } = reconcileDiagnostics({ [URI]: [...fast.diagnostics, covering] }, [], {
      fastTier: new Map([[URI, fast]]),
      document: () => document,
    });
    return diagnostics[URI]!.map((d) => `${d.code}`);
  };

  test("a fast-tier Luau syntax error is withheld when an error of the project tier covers its last token, and reported when none does", () => {
    expect(afterLuau(existing("unresolved-name", range(12, 20, 3), "references", DiagnosticSeverity.Error))).toEqual(["unresolved-name"]);
    expect(afterLuau(existing("unresolved-name", range(15, 20, 3), "references", DiagnosticSeverity.Error))).toEqual([
      "SyntaxError",
      "unresolved-name",
    ]);
    expect(afterLuau(existing("unresolved-name", range(12, 20, 3), "references", DiagnosticSeverity.Warning))).toEqual([
      "SyntaxError",
      "unresolved-name",
    ]);
  });

  test("tells start-scene and placement errors from the rest by their code, not their words", () => {
    for (const code of [...PLACEMENT_CODES, NO_START_SCENE_CODE, START_SCENE_PARAMETERS_CODE]) {
      expect(afterLuau(existing(code, range(0, 20, 3), "parse", DiagnosticSeverity.Error))).toEqual(["SyntaxError", code]);
    }
    const placementWords: SparkDiagnostic = {
      ...existing("lowering", range(0, 20, 3), "parse", DiagnosticSeverity.Error),
      message: declarationPlacement["store-inside-flow"].text,
    };
    expect(afterLuau(placementWords)).toEqual(["lowering"]);
  });
});

describe("structured codes on the compile's diagnostics (#3387)", () => {
  const compiled = (text: string) => {
    const compiler = new SparkdownCompiler();
    compiler.configure({ files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }] as never });
    const { warn, error, log } = console;
    console.warn = console.error = console.log = () => {};
    try {
      return compiler.compile({ textDocument: { uri: URI } }).program;
    } finally {
      console.warn = warn;
      console.error = error;
      console.log = log;
    }
  };

  test("an unresolved name, a placement error and a lowering error each carry a code, and a bare word that only an image has as its name carries the unresolved name's code", () => {
    const program = compiled(
      [
        "scene start",
        "  & print(nowhere)",
        "  store inner = 1",
        "end",
        "",
        "define image.base {",
        "}",
        "",
        "define filteredimage.warm {",
        "  image = base",
        "}",
      ].join("\n"),
    );
    const list = program.diagnostics?.[URI] ?? [];
    const byLine = (line: number) => list.filter((d) => d.range.start.line === line).map((d) => d.code);
    expect(byLine(1)).toContain(UNRESOLVED_VARIABLE_CODE);
    expect(list.find((d) => d.code === UNRESOLVED_VARIABLE_CODE && d.range.start.line === 1)?.data).toEqual({ unresolved: "nowhere" });
    expect(byLine(2)).toContain("store-inside-flow");
    expect(byLine(9)).toEqual([UNRESOLVED_VARIABLE_CODE]);
  });
});

describe("the diagnostics reconciliation hands out (#3387)", () => {
  test("give each compile its own message and data, so a consumer that changes one leaves the cached outcome as it was", () => {
    const outcome = placed(range(1, 4), raised("unresolved-name", { data: { closeMatch: { name: "bx", match: "box" } } }));
    const first = reconcileDiagnostics({}, [outcome]).diagnostics[URI]![0]!;
    (first.message as { value: string }).value = "changed";
    first.data.closeMatch.match = "changed";
    const second = reconcileDiagnostics({}, [outcome]).diagnostics[URI]![0]!;
    expect(second.message).toEqual({ kind: "markdown", value: "unresolved-name" });
    expect(second.data).toEqual({ closeMatch: { name: "bx", match: "box" } });
  });
});

describe("the order of the reconciliation rules (#3387)", () => {
  test("an outcome that an earlier diagnostic suppresses supersedes nothing", () => {
    const { diagnostics } = reconcileDiagnostics(
      { [URI]: [existing("SyntaxError", range(0, 10), "parse", DiagnosticSeverity.Error), existing("lowering-warn", range(2, 6), "parse")] },
      [placed(range(2, 6), raised("replacement", { supersedes: ["lowering-warn"], suppressedBy: ["SyntaxError"] }))],
    );
    expect(codes(diagnostics[URI])).toEqual(["SyntaxError@0 parse", "lowering-warn@2 parse"]);
  });

  test("suppress and supersedes reach another validator's outcomes as well as the existing diagnostics", () => {
    const other = (at: Range, outcome: Unplaced): PlacedOutcome => ({ ...placed(at, outcome), validator: "other" });
    const { diagnostics } = reconcileDiagnostics({}, [
      placed(range(2, 6), raised("code-a")),
      placed(range(10, 14), raised("code-x")),
      other(range(2, 6), { kind: "suppress", code: "code-a" }),
      other(range(10, 14), raised("code-y", { supersedes: ["code-x"] })),
    ]);
    expect(codes(diagnostics[URI])).toEqual(["code-y@10 other"]);
  });

  test("an outcome does not supersede itself", () => {
    const { diagnostics } = reconcileDiagnostics({}, [placed(range(2, 6), raised("code-a", { supersedes: ["code-a"] }))]);
    expect(codes(diagnostics[URI])).toEqual(["code-a@2 references"]);
  });
});

describe("suppress before suppressedBy (#3387)", () => {
  test("a diagnostic a suppress outcome withdraws does not suppress an outcome through suppressedBy", () => {
    const { diagnostics } = reconcileDiagnostics(
      { [URI]: [existing(UNRESOLVED_VARIABLE_CODE, range(4, 9))] },
      [
        placed(range(4, 9), { kind: "suppress", code: UNRESOLVED_VARIABLE_CODE }),
        placed(range(4, 9), raised("real-error", { suppressedBy: [UNRESOLVED_VARIABLE_CODE] })),
      ],
    );
    expect(codes(diagnostics[URI])).toEqual(["real-error@4 references"]);
  });

  test("an outcome a suppress outcome withdraws does not suppress another outcome through suppressedBy", () => {
    const { diagnostics } = reconcileDiagnostics({}, [
      placed(range(4, 9), raised("a")),
      placed(range(4, 9), { kind: "suppress", code: "a" }),
      placed(range(4, 9), raised("b", { suppressedBy: ["a"] })),
    ]);
    expect(codes(diagnostics[URI])).toEqual(["b@4 references"]);
  });
});

describe("suppressedBy and supersedes judged against what is reported (#3387)", () => {
  const by = (validator: string, at: Range, outcome: Unplaced): PlacedOutcome => ({ ...placed(at, outcome), validator });

  test("an outcome yields to a covering outcome whichever of the two comes first", () => {
    const detail = by("first", range(4, 9), raised("detail", { suppressedBy: ["root"] }));
    const root = by("second", range(0, 12), raised("root"));
    expect(codes(reconcileDiagnostics({}, [root, detail]).diagnostics[URI])).toEqual(["root@0 second"]);
    expect(codes(reconcileDiagnostics({}, [detail, root]).diagnostics[URI])).toEqual(["root@0 second"]);
  });

  test("where suppress, suppressedBy and supersedes meet on one range, a diagnostic an outcome supersedes suppresses nothing", () => {
    const { diagnostics } = reconcileDiagnostics(
      { [URI]: [existing("a", range(0, 10), "parse"), existing("x", range(0, 10))] },
      [
        by("v1", range(0, 10), { kind: "suppress", code: "x" }),
        by("v2", range(0, 10), raised("b", { suppressedBy: ["x"], supersedes: ["a"] })),
        by("v3", range(2, 8), raised("c", { suppressedBy: ["a"] })),
      ],
    );
    expect(codes(diagnostics[URI])).toEqual(["b@0 v2", "c@2 v3"]);
  });

  test("where suppress, suppressedBy and supersedes meet on one range, an outcome yields to a reported outcome and a fast-tier diagnostic stays", () => {
    const { diagnostics } = reconcileDiagnostics(
      { [URI]: [existing("a", range(0, 10), "parse"), existing("x", range(0, 10), FAST_TIER_ORIGIN)] },
      [
        by("v1", range(0, 10), { kind: "suppress", code: "a" }),
        by("v2", range(0, 10), raised("b", { suppressedBy: ["a"], supersedes: ["x"] })),
        by("v3", range(0, 10), raised("c", { suppressedBy: ["b"] })),
      ],
    );
    expect(codes(diagnostics[URI])).toEqual(["x@0 fast-tier", "b@0 v2"]);
  });

  test("an outcome that another outcome supersedes supersedes nothing itself", () => {
    const { diagnostics } = reconcileDiagnostics({ [URI]: [existing("a", range(4, 9), "parse")] }, [
      by("v1", range(4, 9), raised("b", { supersedes: ["a"] })),
      by("v2", range(4, 9), raised("c", { supersedes: ["b"] })),
    ]);
    expect(codes(diagnostics[URI])).toEqual(["a@4 parse", "c@4 v2"]);
    const chained = reconcileDiagnostics({ [URI]: [existing("a", range(4, 9), "parse")] }, [
      by("v1", range(4, 9), raised("b", { supersedes: ["a"] })),
      by("v2", range(4, 9), raised("c", { supersedes: ["b"] })),
      by("v3", range(4, 9), raised("d", { supersedes: ["c"] })),
    ]);
    expect(codes(chained.diagnostics[URI])).toEqual(["b@4 v1", "d@4 v3"]);
  });

  test("outcomes that would remove each other are all reported, in either order", () => {
    const a = by("v1", range(4, 9), raised("a", { supersedes: ["b"] }));
    const b = by("v2", range(4, 9), raised("b", { supersedes: ["a"] }));
    expect(codes(reconcileDiagnostics({}, [a, b]).diagnostics[URI])).toEqual(["a@4 v1", "b@4 v2"]);
    expect(codes(reconcileDiagnostics({}, [b, a]).diagnostics[URI])).toEqual(["b@4 v2", "a@4 v1"]);
    const detail = by("v1", range(4, 9), raised("detail", { suppressedBy: ["root"], supersedes: ["root"] }));
    const root = by("v2", range(4, 12), raised("root"));
    expect(codes(reconcileDiagnostics({}, [detail, root]).diagnostics[URI])).toEqual(["detail@4 v1", "root@4 v2"]);
    expect(codes(reconcileDiagnostics({}, [root, detail]).diagnostics[URI])).toEqual(["root@4 v2", "detail@4 v1"]);
  });
});
