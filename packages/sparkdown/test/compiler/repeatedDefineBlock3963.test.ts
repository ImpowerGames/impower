import { describe, expect, it } from "vitest";
import type { InkDiagnostic } from "../../src/compiler/types/diagnosticTypes";
import { compileSource } from "./compileSnapshot";
import { coded } from "../reportText";

const diagnosticsOf = (kind: string, body: string): InkDiagnostic[] =>
  compileSource(`define ${kind}.sway {\n${body}\n}\n`).flatMap(
    ({ block }) => (block as { diagnostics?: InkDiagnostic[] } | null)?.diagnostics ?? [],
  );

const codesOf = (kind: string, body: string) => diagnosticsOf(kind, body).map(({ report }) => report?.code);

const repeatsOf = (kind: string, body: string): string[] =>
  diagnosticsOf(kind, body)
    .flatMap(({ report, source }) => {
      if (!report?.code.startsWith("repeated-field") || !source) return [];
      expect(report.severity).toBe("error");
      expect(source.endLineNumber).toBe(source.startLineNumber);
      return [`${source.startLineNumber}:${source.startCharacterNumber}-${source.endCharacterNumber} ${coded(report.code, report.values)}`];
    });

const block = (at: string, name: string) =>
  `${at} ${coded("repeated-field-block", { field: name })}`;

const once = (at: string, name: string) => `${at} ${coded("repeated-field", { field: name })}`;

const TIMING = `  timing {
    duration = "1s"
  }
  timing {
    delay = "2s"
  }`;

const COLORS = `  colors {
    a = "1"
  }
  colors {
    b = "2"
  }`;

describe("a define that writes one block twice (I-3963)", () => {
  it.each([
    ["morph", TIMING, "timing"],
    ["animation", TIMING, "timing"],
    ["texteffect", TIMING, "timing"],
    ["theme", COLORS, "colors"],
  ])("reports the second block's key in a %s", (kind, body, name) => {
    expect(repeatsOf(kind, body)).toEqual([block("5:3-9", name)]);
  });

  it("reports every block after the first", () => {
    expect(repeatsOf("theme", `${COLORS}\n  colors {\n    c = "3"\n  }`)).toEqual([
      block("5:3-9", "colors"),
      block("8:3-9", "colors"),
    ]);
  });

  it("reports a block repeated inside another block", () => {
    const body = `  a {
    b { c = "1" }
    b { d = "2" }
  }`;
    expect(repeatsOf("theme", body)).toEqual([block("4:5-6", "b")]);
  });

  it.each(["morph", "animation", "texteffect"])("reports a plain field written twice in a %s", (kind) => {
    const body = `  timing {
    duration = "1s"
    duration = "2s"
  }`;
    expect(repeatsOf(kind, body)).toEqual([once("4:5-13", "duration")]);
  });

  it("reports a plain field written twice in a theme, and a field that repeats a block", () => {
    expect(repeatsOf("theme", `  colors {\n    a = "1"\n    a = "2"\n  }`)).toEqual([
      once("4:5-6", "a"),
    ]);
    expect(repeatsOf("theme", `  colors { a = "1" }\n  colors = "2"`)).toEqual([
      once("3:3-9", "colors"),
    ]);
  });

  it("reports a keyframe position written twice only as a duplicate position", () => {
    const body = `  keyframes {
    (from) { opacity = 0 }
    (from) { opacity = 1 }
  }`;
    expect(repeatsOf("animation", body)).toEqual([]);
    expect(codesOf("animation", body).filter((code) => code === "duplicate-keyframe-position")).toHaveLength(1);
  });

  it("reports a repeated position in a keyframes block that is not read as positions", () => {
    const body = `  keyframes {
    (from) { opacity = 0 }
    (from) { opacity = 1 }
    other { opacity = 1 }
  }`;
    expect(repeatsOf("animation", body)).toHaveLength(1);
  });

  it.each(["morph", "animation", "theme"])(
    "leaves an assignment beside keyframe positions, and one beside list items, to the report that it is ignored in a %s",
    (kind) => {
      for (const body of [
        `  keyframes {
    from = 1
    (from) { opacity = 0 }
    (to) { opacity = 1 }
  }`,
        `  keyframes {
    { opacity = 0 }
    stray = 1
    stray = 2
  }`,
      ]) {
        expect(repeatsOf(kind, body)).toEqual([]);
        expect(codesOf(kind, body)).toContain(body.includes("(from)") ? "ignored-field-beside-positions" : "ignored-list-field");
      }
    },
  );

  it("leaves a morph keyframe's `offset` number and `offset` group to their own reports", () => {
    expect(repeatsOf("morph", `  keyframes {\n    { offset = 0, offset { state = "on" } }\n  }`)).toEqual([]);
    expect(repeatsOf("morph", `  keyframes {\n    (from) { offset = 0, offset = 1 }\n  }`)).toEqual([]);
  });

  it("reports a morph entry's second `offset` number when an `offset` group is written before them", () => {
    const body = `  keyframes {
    { offset { state = "on" }, offset = 0, offset = 1 }
  }`;
    expect(repeatsOf("morph", body)).toEqual([once("3:44-50", "offset")]);
  });

  it("reports an `offset` written twice in a list entry, and in any animation keyframe", () => {
    const entry = `  keyframes {
    { offset = 0, offset = 1 }
  }`;
    expect(repeatsOf("morph", entry)).toEqual([once("3:19-25", "offset")]);
    expect(repeatsOf("animation", entry)).toEqual([once("3:19-25", "offset")]);
    expect(
      repeatsOf("animation", `  keyframes {\n    (from) { offset = 0, offset = 1 }\n  }`),
    ).toEqual([once("3:26-32", "offset")]);
  });

  it("reports a plain field and a block written twice in a framing", () => {
    expect(repeatsOf("framing", "  zoom = 1\n  zoom = 2")).toEqual([once("3:3-7", "zoom")]);
    expect(repeatsOf("framing", "  a { x = 1 }\n  a { y = 1 }")).toEqual([block("3:3-4", "a")]);
  });

  it("leaves a field written twice in a table value to the table's own warning", () => {
    expect(repeatsOf("theme", `  colors = { a = "1", a = "2" }`)).toEqual([]);
  });

  it("accepts a key that a parent or another definition of the kind also writes", () => {
    const source = `define theme.base {
  colors { a = "1" }
}
define theme.sway as base {
  colors { b = "2" }
}
`;
    const codes = compileSource(source).flatMap(({ block: compiled }) =>
      ((compiled as { diagnostics?: InkDiagnostic[] } | null)?.diagnostics ?? []).map(({ report }) => report?.code),
    );
    expect(codes.filter((code) => code?.startsWith("repeated-field"))).toEqual([]);
  });

  it("accepts the same key in different blocks and in separate list items", () => {
    expect(
      repeatsOf(
        "animation",
        `  keyframes {
    { offset = 0, opacity = 0 }
    { offset = 1, opacity = 1 }
  }
  timing {
    duration = "1s"
  }`,
      ),
    ).toEqual([]);
    expect(repeatsOf("theme", `  a { x = "1" }\n  b { x = "1" }`)).toEqual([]);
  });

  it("merges a style's repeated selector without an error", () => {
    const body = `  (@hovered) { left = "1" }
  (@hovered) { top = "2" }
  color = "red"
  color = "blue"`;
    expect(diagnosticsOf("style", body)).toEqual([]);
    const style = compileSource(`define style.sway {\n${body}\n}\n`)
      .map(({ block: compiled }) => (compiled as any)?.context?.style?.sway)
      .find(Boolean);
    expect(style).toMatchObject({ "@hovered": { left: "1", top: "2" }, color: "blue" });
  });
});
