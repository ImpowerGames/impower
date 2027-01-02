import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { coded, reportText } from "../reportText";
import { isUnresolved } from "../missingNames";

const uri = "file:///project/main.sd";
const otherUri = "file:///project/other.sd";
type Sources = Record<string, string>;

const compilerFor = (sources: Sources, useBuiltinsPrelude = true) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude,
    files: Object.entries(sources).map(([source, text]) => ({
      uri: source,
      name: source.split("/").at(-1)!.replace(".sd", ""),
      type: "script" as const,
      ext: "sd",
      text,
      version: 1,
      languageId: "sparkdown",
    })),
  });
  return compiler;
};

const missingIn = (compiler: SparkdownCompiler) =>
  (compiler.compile({ textDocument: { uri } }).program.diagnostics?.[uri] ?? [])
    .map((d) => ({
      message: reportText(d),
      code: d.code,
      severity: d.severity,
      line: d.range.start.line,
      from: d.range.start.character,
      to: d.range.end.character,
      suggestion: (d.data as { closeMatch?: { match: string } } | undefined)?.closeMatch?.match,
    }))
    .filter((d) => isUnresolved(d.message));

const missing = (text: string, useBuiltinsPrelude = true) => missingIn(compilerFor({ [uri]: text }, useBuiltinsPrelude));
const messages = (text: string, useBuiltinsPrelude = true) => missing(text, useBuiltinsPrelude).map((d) => d.message);

describe("color, framing, ease and animation names in define bodies", () => {
  it.each(["color", "framing", "ease", "animation"])("warns on an undeclared %s at the name", (kind) => {
    expect(missing(`override style.card {\n  field = ${kind}.nonexistent\n}\n`)).toEqual([
      {
        message: coded("unresolved-name", { type: kind, name: "nonexistent" }),
        code: "unresolved-name",
        severity: 2,
        line: 1,
        from: 11 + kind.length,
        to: 22 + kind.length,
        suggestion: undefined,
      },
    ]);
  });

  it.each([
    ["color", "whte", "white"],
    ["framing", "top_left", "topleft"],
    ["ease", "in_out_back", "inoutback"],
    ["animation", "progress_sweep", "progresssweep"],
  ])("suggests the declared name for %s.%s", (kind, written, declared) => {
    expect(missing(`override style.card {\n  field = ${kind}.${written}\n}\n`)).toMatchObject([
      { message: coded("unresolved-name", { type: kind, name: written }), suggestion: declared },
    ]);
  });

  it("accepts builtin and author-defined names", () => {
    expect(
      missing(`override style.card {
  text_color = color.red10
  border_color = color.brand
  framing = framing.topleft
  near = framing.closeup
  easing = ease.inoutback
  other = ease.snap
  animation = animation.show
  pulse = animation.glow
}

define color.brand { value = "#ff0066" }
define framing.closeup { }
define ease.snap { }
define animation.glow as show { }
`),
    ).toEqual([]);
  });

  it("checks every place a define holds a value", () => {
    expect(
      messages(`override style.card {
  hover {
    text_color = color.gone1
    deeper { border_color = (color.gone2) }
  }
  animation = { animation.gone3, animation.show; animation.gone4 }
  steps {
    animation.gone5
    { easing = ease.gone6 }
  }
  table = {
    { x = color.gone7 },
    y = (framing.gone8),
  }
}
`),
    ).toEqual([
      coded("unresolved-name", { type: "color", name: "gone1" }),
      coded("unresolved-name", { type: "color", name: "gone2" }),
      coded("unresolved-name", { type: "animation", name: "gone3" }),
      coded("unresolved-name", { type: "animation", name: "gone4" }),
      coded("unresolved-name", { type: "animation", name: "gone5" }),
      coded("unresolved-name", { type: "ease", name: "gone6" }),
      coded("unresolved-name", { type: "color", name: "gone7" }),
      coded("unresolved-name", { type: "framing", name: "gone8" }),
    ]);
  });

  it("checks a value whatever its key looks like", () => {
    expect(
      messages(`override style.card {
  in = ease.gone1
  repeat = animation.gone2
  (text_color) = color.gone3
  hover {
    not = color.gone4
    (border_color) = color.gone5
    ["fill"] = color.gone6
  }
  table = { in = framing.gone7, ["key"] = color.gone8 }
  ["shade"] = color.gone9
  ["shades"] = { color.gone10 }
}
`),
    ).toEqual([
      coded("unresolved-name", { type: "ease", name: "gone1" }),
      coded("unresolved-name", { type: "animation", name: "gone2" }),
      coded("unresolved-name", { type: "color", name: "gone3" }),
      coded("unresolved-name", { type: "color", name: "gone4" }),
      coded("unresolved-name", { type: "color", name: "gone5" }),
      coded("unresolved-name", { type: "color", name: "gone6" }),
      coded("unresolved-name", { type: "framing", name: "gone7" }),
      coded("unresolved-name", { type: "color", name: "gone8" }),
      coded("unresolved-name", { type: "color", name: "gone9" }),
      coded("unresolved-name", { type: "color", name: "gone10" }),
    ]);
  });

  it("checks a value on the line after its key", () => {
    expect(
      messages(`override style.card {
  text_color =
    color.gone1
  (border_color) = -- note
    (color.gone2)
  hover {
    easing =
      ease.gone3
  }
  table = {
    x =
      color.gone4,
    y = 1
  }
}
`),
    ).toEqual([
      coded("unresolved-name", { type: "color", name: "gone1" }),
      coded("unresolved-name", { type: "color", name: "gone2" }),
      coded("unresolved-name", { type: "ease", name: "gone3" }),
      coded("unresolved-name", { type: "color", name: "gone4" }),
    ]);
  });

  it("leaves a name that is one side of an expression to the expression's own error", () => {
    expect(
      missing(`override style.card {
  first = color.gone or 1
  second = 1 or color.gone
  table = { x = color.gone or 1, y = 1 or color.gone }
}
`),
    ).toEqual([]);
  });

  it("leaves a name written as text and a local of the same name alone", () => {
    expect(
      missing(`override style.card {
  text_color = "nonexistent"
  border_color = "color.nonexistent"
}

define helper {
  size = 1
  function pick()
    local color = { shade = 1 }
    local copy = { color.shade }
    return color.shade
  end
}
`),
    ).toEqual([]);
  });

  it("finds a name another file declares, whichever file is read first", () => {
    const main = `include other.sd\n\noverride style.card {\n  text_color = color.brand\n}\n`;
    const other = `define color.brand { value = "#ff0066" }\n`;
    expect(missingIn(compilerFor({ [uri]: main, [otherUri]: other }))).toEqual([]);
    expect(missingIn(compilerFor({ [otherUri]: other, [uri]: main }))).toEqual([]);
    expect(missingIn(compilerFor({ [uri]: main, [otherUri]: "" }))).toHaveLength(1);
  });

  it("follows edits to the declaration and to the use as a cold compile does", () => {
    const sources: Sources = {
      [uri]: `override style.card {\n  text_color = color.brand\n  animation = { animation.show }\n}\n`,
      [otherUri]: `define color.brand { value = "#ff0066" }\n`,
    };
    const compiler = compilerFor(sources);
    let version = 1;
    const edit = (target: string, find: string, replace: string) => {
      const text = sources[target]!;
      const offset = text.indexOf(find);
      expect(offset, `"${find}" is in the text`).toBeGreaterThanOrEqual(0);
      const position = (at: number) => {
        const before = text.slice(0, at).split("\n");
        return { line: before.length - 1, character: before.at(-1)!.length };
      };
      version += 1;
      compiler.updateDocument({
        textDocument: { uri: target, version },
        contentChanges: [
          { range: { start: position(offset), end: position(offset + find.length) }, text: replace },
        ],
      } as never);
      sources[target] = text.slice(0, offset) + replace + text.slice(offset + find.length);
      const incremental = missingIn(compiler);
      expect(incremental).toEqual(missingIn(compilerFor(sources)));
      return incremental.map((d) => d.message);
    };

    expect(missingIn(compiler)).toEqual([]);
    expect(edit(otherUri, "color.brand", "color.house")).toEqual([coded("unresolved-name", { type: "color", name: "brand" })]);
    expect(edit(uri, "color.brand", "color.house")).toEqual([]);
    expect(edit(otherUri, `define color.house { value = "#ff0066" }\n`, "")).toEqual([
      coded("unresolved-name", { type: "color", name: "house" }),
    ]);
    expect(edit(uri, "override style.card", `define color.house { value = "#000" }\n\noverride style.card`)).toEqual([]);
    expect(edit(uri, "{ animation.show }", "{ animation.shown }")).toEqual([
      coded("unresolved-name", { type: "animation", name: "shown" }),
    ]);
    expect(edit(uri, "{ animation.shown }", "{ animation.shown or 1 }")).toEqual([]);
    expect(edit(uri, " or 1", "")).toEqual([coded("unresolved-name", { type: "animation", name: "shown" })]);
    expect(edit(uri, "{ animation.shown }", "1\n    animation.shown")).toEqual([]);
    expect(edit(uri, "animation = 1", "animation =")).toEqual([coded("unresolved-name", { type: "animation", name: "shown" })]);
    expect(edit(uri, "animation =", "animation = 1")).toEqual([]);
  });

  it.each([
    ["the builtins", "src/compiler/builtins/builtins.sd", false],
    ["the Pico showcase", "../../docs/sparkle/pico-showcase.sd", true],
    ["the phone thread sample", "docs/samples/phone-thread/main.sd", true],
    ["the text boxes sample", "docs/samples/text-boxes/main.sd", true],
    ["the bending box sample", "docs/samples/bending-box/main.sd", true],
  ])("finds nothing missing in %s", (_label, path, useBuiltinsPrelude) => {
    const text = readFileSync(resolve(__dirname, "../..", path), "utf8");
    expect(messages(text, useBuiltinsPrelude).filter((m) => /^unresolved-name .*"type":"(?:color|framing|ease|animation)"/.test(m))).toEqual([]);
  });
});
