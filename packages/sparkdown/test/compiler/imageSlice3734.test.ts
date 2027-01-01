import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import VALID_STYLE_PROPS_DATA from "../../src/compiler/syntax/validStyleProps.json";
import { getCssEquivalent } from "../../../sparkle-style-transformer/src/utils/getCssEquivalent";
import {
  formatImageSlice,
  getCssImageSlice,
  parseImageSlice,
  parseImageSliceValue,
  parseImageSliceWithVars,
  resolveImageSliceBands,
} from "../../../sparkle-style-transformer/src/utils/imageSlice";
import { coded, reportText } from "../reportText";

const URI = "file:///main.sd";

const BOX = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="35.238 83.52 163.016 44.52" preserveAspectRatio="none">
<g data-name="rim.dialogue default"><path data-name="frame" d="M35.238,83.52 L198.254,83.52 L190,128.04 L43,128.04 Z"/></g>
<g data-name="rim.action"><path data-name="frame" d="M35.238,83.52 L198.254,83.52 L192,128.04 L41,128.04 Z"/></g>
</svg>`;

const BOXED = `replace layout textbox {
  frame {
    box { image }
    slot { dialogue | action }
  }
}
`;

function compile(written: string) {
  const text = written.includes("scene start")
    ? written
    : `${written}
scene start
  Hello.
end
`;
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      { uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" },
      { uri: "file:///ui_box.svg", type: "image", name: "ui_box", ext: "svg", data: BOX },
    ],
  } as any);
  const program = compiler.compile({ textDocument: { uri: URI } }).program;
  const lines = text.split("\n");
  return {
    program,
    diagnostics: (program.diagnostics?.[URI] ?? []).map((d) => {
      const { start, end } = d.range;
      return {
        message: reportText(d),
        severity: d.severity,
        text:
          start.line === end.line
            ? lines[start.line]!.slice(start.character, end.character)
            : lines[start.line]!.slice(start.character),
      };
    }),
  };
}

describe("image_slice style transformation, band resolution, and validation (#3734)", () => {
  test("positive control: image compiles to --image", () => {
    expect(getCssEquivalent("image", "ui_box", new Set())).toEqual([["--image", '"ui_box"']]);
  });

  test("validStyleProps.json includes image-slice", () => {
    expect(VALID_STYLE_PROPS_DATA.props).toContain("image-slice");
  });

  test("compiles image_slice and image-slice to --image-slice for 1-4 values, percentages, and none", () => {
    const theme = new Set<string>();
    expect(getCssEquivalent("image_slice", "13.5 0 6.5 0", theme)).toEqual([["--image-slice", "13.5 0 6.5 0"]]);
    expect(getCssEquivalent("image-slice", "30.3% 0 14.6% 0", theme)).toEqual([["--image-slice", "30.3% 0 14.6% 0"]]);
    expect(getCssEquivalent("image_slice", "16", theme)).toEqual([["--image-slice", "16"]]);
    expect(getCssEquivalent("image_slice", "10 20", theme)).toEqual([["--image-slice", "10 20"]]);
    expect(getCssEquivalent("image_slice", "10 20 30", theme)).toEqual([["--image-slice", "10 20 30"]]);
    expect(getCssEquivalent("image_slice", "none", theme)).toEqual([["--image-slice", "none"]]);
    expect(getCssEquivalent("image_slice", "0", theme)).toEqual([["--image-slice", "0"]]);
    expect(getCssEquivalent("image_slice", "0 0 0 0", theme)).toEqual([["--image-slice", "0 0 0 0"]]);
    expect(getCssEquivalent("image_slice", "0%", theme)).toEqual([["--image-slice", "0%"]]);
    expect(getCssEquivalent("image_slice", 16, theme)).toEqual([["--image-slice", "16"]]);
    expect(getCssEquivalent("image_slice", "-5", theme)).toEqual([["--image-slice", "none"]]);
    expect(getCssEquivalent("image_slice", "10px", theme)).toEqual([["--image-slice", "none"]]);
    expect(getCssEquivalent("image_slice", "var(__slice)", theme)).toEqual([["--image-slice", "var(--slice)"]]);
  });

  test("parses 1-4 token shorthands and treats none and all-zero as inactive", () => {
    expect(parseImageSlice("none")).toBeNull();
    expect(parseImageSlice("0")).toBeNull();
    expect(parseImageSlice("0 0 0 0")).toBeNull();
    expect(parseImageSlice("0%")).toBeNull();
    expect(parseImageSlice("-5")).toBeNull();
    expect(parseImageSlice("10px")).toBeNull();
    expect(parseImageSlice("1 2 3 4 5")).toBeNull();

    const one = parseImageSlice("16")!;
    expect(formatImageSlice(one)).toBe("16 16 16 16");
    const two = parseImageSlice("10 20%")!;
    expect(formatImageSlice(two)).toBe("10 20% 10 20%");
    const three = parseImageSlice("13.5 0 6.5")!;
    expect(formatImageSlice(three)).toBe("13.5 0 6.5 0");
    const four = parseImageSlice("1 2% 3 4%")!;
    expect(formatImageSlice(four)).toBe("1 2% 3 4%");

    expect(parseImageSliceValue("-5")).toEqual({ kind: "invalid", reason: "negative", token: "-5" });
    expect(parseImageSliceValue("12px")).toEqual({ kind: "invalid", reason: "unit", token: "12px" });
    expect(parseImageSliceValue("1 2 3 4 5")).toEqual({ kind: "invalid", reason: "count" });

    expect(parseImageSliceWithVars("10 var(--slice)").kind).toBe("var");
    expect(getCssImageSlice("10 var(--slice)")).toBe("10 var(--slice)");
    expect(parseImageSliceWithVars("VAR(--slice)").kind).toBe("var");
    expect(getCssImageSlice("VAR(--slice)")).toBe("VAR(--slice)");
    expect(parseImageSliceWithVars("var(--a, var(--b))").kind).toBe("var");
    expect(getCssImageSlice("var(--a, var(--b))")).toBe("var(--a, var(--b))");
    expect(parseImageSliceWithVars("var(__slice)")).toEqual({ kind: "var", raw: "var(--slice)" });
    expect(getCssImageSlice("var(__slice)")).toBe("var(--slice)");
    expect(parseImageSliceWithVars("10 var(__slice)")).toEqual({ kind: "var", raw: "10 var(--slice)" });
    expect(getCssImageSlice("10 var(__slice)")).toBe("10 var(--slice)");
    expect(parseImageSliceWithVars("var(__a, var(__b))")).toEqual({ kind: "var", raw: "var(--a, var(--b))" });
    expect(parseImageSliceWithVars("var(--a) 10px")).toEqual({ kind: "invalid", reason: "unit", token: "10px" });
    expect(getCssImageSlice("var(--a) 10px")).toBe("none");
    expect(parseImageSliceWithVars("var(--a").kind).toBe("invalid");
    expect(getCssImageSlice("var(--a")).toBe("none");
    for (const glued of [
      "var(--a)var(--b)",
      "10var(--slice)",
      "var(--slice)10",
      "var(--a)%",
      "var(--a)var(--b)var(--c)var(--d)var(--e)",
      "10.var(--a)",
      ".var(--a)",
    ]) {
      expect(parseImageSliceWithVars(glued).kind).toBe("invalid");
      expect(getCssImageSlice(glued)).toBe("none");
    }
  });

  test("resolves bands for vertical-only, horizontal-only, 2-axis, source clamping, and proportional underflow", () => {
    const vert = resolveImageSliceBands(parseImageSlice("13.5 0 6.5 0")!, 163.016, 44.52, 326.032, 178.08)!;
    expect(vert.scaleX).toBeCloseTo(2, 6);
    expect(vert.scaleY).toBeCloseTo(2, 6);
    expect(vert.dst.top).toBeCloseTo(27, 6);
    expect(vert.dst.bottom).toBeCloseTo(13, 6);
    expect(vert.dst.left).toBe(0);
    expect(vert.dst.right).toBe(0);
    expect(vert.targetVbW).toBeCloseTo(163.016, 4);
    expect(vert.targetVbH).toBeCloseTo(89.04, 4);

    const horiz = resolveImageSliceBands(parseImageSlice("0 20 0 10")!, 100, 40, 400, 80)!;
    expect(horiz.scaleX).toBeCloseTo(2, 6);
    expect(horiz.scaleY).toBeCloseTo(2, 6);
    expect(horiz.dst.left).toBeCloseTo(20, 6);
    expect(horiz.dst.right).toBeCloseTo(40, 6);
    expect(horiz.dst.top).toBe(0);
    expect(horiz.dst.bottom).toBe(0);
    expect(horiz.targetVbW).toBeCloseTo(200, 4);
    expect(horiz.targetVbH).toBeCloseTo(40, 4);

    const twoAxisDefault = resolveImageSliceBands(parseImageSlice("16")!, 100, 100, 300, 200)!;
    expect(twoAxisDefault.scaleX).toBe(1);
    expect(twoAxisDefault.scaleY).toBe(1);
    expect(twoAxisDefault.dst).toEqual({ top: 16, right: 16, bottom: 16, left: 16 });
    expect(twoAxisDefault.targetVbW).toBe(300);
    expect(twoAxisDefault.targetVbH).toBe(200);

    const twoAxisIntrinsic = resolveImageSliceBands(
      parseImageSlice("10")!,
      100,
      50,
      400,
      300,
      { width: 200, height: 100 },
    )!;
    expect(twoAxisIntrinsic.scaleX).toBe(2);
    expect(twoAxisIntrinsic.scaleY).toBe(2);
    expect(twoAxisIntrinsic.dst).toEqual({ top: 20, right: 20, bottom: 20, left: 20 });

    const clamped = resolveImageSliceBands(parseImageSlice("60 80 40 80")!, 100, 50, 200, 100)!;
    expect(clamped.src.top + clamped.src.bottom).toBeCloseTo(50, 6);
    expect(clamped.src.top).toBeCloseTo(30, 6);
    expect(clamped.src.bottom).toBeCloseTo(20, 6);
    expect(clamped.src.left + clamped.src.right).toBeCloseTo(100, 6);
    expect(clamped.src.left).toBeCloseTo(50, 6);
    expect(clamped.src.right).toBeCloseTo(50, 6);
    expect(clamped.dst.top + clamped.dst.bottom).toBeCloseTo(100, 6);
    expect(clamped.dst.top).toBeCloseTo(60, 6);
    expect(clamped.dst.bottom).toBeCloseTo(40, 6);
    expect(clamped.dst.left + clamped.dst.right).toBeCloseTo(200, 6);
    expect(clamped.dst.left).toBeCloseTo(100, 6);
    expect(clamped.dst.right).toBeCloseTo(100, 6);

    for (const raw of ["50%", "60%", "100%"]) {
      const full = resolveImageSliceBands(parseImageSlice(raw)!, 96, 96, 619, 100, { width: 96, height: 96 })!;
      expect(full.dst.left + full.dst.right).toBeCloseTo(619, 6);
      expect(full.dst.top + full.dst.bottom).toBeCloseTo(100, 6);
    }

    const underflow = resolveImageSliceBands(parseImageSlice("30 40 10 20")!, 100, 100, 30, 20)!;
    expect(underflow.dst.top + underflow.dst.bottom).toBeCloseTo(20, 6);
    expect(underflow.dst.top).toBeCloseTo(15, 6);
    expect(underflow.dst.bottom).toBeCloseTo(5, 6);
    expect(underflow.dst.left + underflow.dst.right).toBeCloseTo(30, 6);
    expect(underflow.dst.left).toBeCloseTo(10, 6);
    expect(underflow.dst.right).toBeCloseTo(20, 6);
    expect(underflow.vb.top + underflow.vb.bottom).toBeCloseTo(underflow.targetVbH, 6);
    expect(underflow.vb.left + underflow.vb.right).toBeCloseTo(underflow.targetVbW, 6);
  });

  test("accepts valid image_slice values in define style.* and inline without diagnostics", () => {
    const { diagnostics } = compile(`${BOXED}
replace layout main {
  panel #image_slice="16 24" { image }
  badge #image_slice=none { image }
  chip #image_slice=12 #width=100 { image }
  pill #image_slice=20% { image }
  varref #image_slice=var(__slice) { image }
  varcss #image_slice=var(--slice) { image }
}

define style.box {
  image = "ui_box"
  image_slice = "13.5 0 6.5 0"

  (@showing(action)) {
    image = "ui_box:rim.action"
    image_slice = "30.3% 0 14.6% 0"
  }

  (@hovered) {
    image_slice = "none"
  }
}

override style.main {
  (>> panel) {
    image_slice = "0"
  }
}

override style.badge {
  image_slice = 16
  (@hovered) { image_slice = "var(--slice)" }
  (@focused) { image_slice = "10 var(--slice)" }
  (@pressed) { image_slice = "VAR(--slice)" }
  (@disabled) { image_slice = "var(--a, var(--b))" }
  (@checked) { image_slice = "var(__slice)" }
  (@first) { image_slice = "10 var(__slice)" }
}
`);
    expect(diagnostics).toEqual([]);
  });

  test("reports diagnostics for negative numbers, >4 tokens, unsupported units, separators, empty values, and unquoted multi-token inline values", () => {
    const { diagnostics } = compile(`${BOXED}
replace layout main {
  a #image_slice=-5 { image }
  b #image_slice=10px { image }
  c #image_slice="1 2 3 4 5" { image }
  d #image_slice=24 0 0 0 { image }
  e #image_slice=13.5 0 6.5 0 { image }
  f #image_slice= #width=100 { image }
  g #image_slice { image }
  h #image_slice=calc(10px) { image }
}

define style.box {
  image_slice = "-10"
  (@showing(action)) { image_slice = "1 2 3 4 5" }
  (@hovered) { image_slice = "12px" }
  (@focused) { image_slice = "2em" }
  (@pressed) { image_slice = "auto" }
  (@disabled) { image_slice = -4 }
  (@checked) { image_slice = "" }
  (@first) { image_slice = "24, 24, 24, 24" }
  (@last) { image_slice = "24 / 12" }
  (@before) { image_slice = "var(--a) 10px" }
  (@after) { image_slice = "var(--a)var(--b)" }
}
`);
    expect(diagnostics.map((d) => d.message)).toEqual(
      expect.arrayContaining([
        expect.stringContaining("-5"),
        expect.stringContaining("10px"),
        expect.stringContaining("too-many-image-slices"),
        coded("unquoted-image-slices", { value: "24 0 0 0" }),
        coded("unquoted-image-slices", { value: "13.5 0 6.5 0" }),
        expect.stringContaining("calc(10px)"),
        expect.stringContaining("-10"),
        expect.stringContaining("12px"),
        expect.stringContaining("2em"),
        expect.stringContaining("auto"),
        expect.stringContaining("-4"),
        expect.stringContaining("24,"),
        expect.stringContaining("/"),
        expect.stringContaining("var(--a)var(--b)"),
      ]),
    );
    expect(diagnostics.map((d) => d.message).length).toBe(19);
    for (const d of diagnostics) {
      expect(d.message).toMatch(/^[a-z-]+-image-slices?\b|^unsupported-image-slice-unit\b/);
    }
    const messages = diagnostics.map((d) => d.message);
    expect(messages).toContain(coded("unquoted-image-slices", { value: "24 0 0 0" }));
    expect(messages).toContain(coded("unquoted-image-slices", { value: "13.5 0 6.5 0" }));
  });
});
