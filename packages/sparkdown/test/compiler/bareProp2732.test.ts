import { describe, expect, test } from "vitest";
import { compileScript, errorsOf } from "../program/programHarness";

const SOURCE = `replace layout main {
  playfield {
    backdrop { image }
    portrait #clear { image }
    caption #clear #gap=4 {
      text
    }
  }
}

scene start
  Hello.
end
`;

const element = (program: any, ...path: string[]): any => {
  let nodes = program.sparkle?.layouts?.main?.children ?? [];
  let found: any;
  for (const tag of path) {
    found = nodes.find((n: any) => n.kind === "element" && n.tag === tag);
    nodes = found?.children ?? [];
  }
  return found;
};

describe("a bare prop on a layout element (I-2732)", () => {
  test("compiles with no error", () => {
    const { program } = compileScript(SOURCE);
    expect(errorsOf(program)).toEqual([]);
  });

  test("lowers to true, beside a valued prop", () => {
    const { program } = compileScript(SOURCE);
    expect(element(program, "playfield", "portrait").props).toEqual({
      clear: { kind: "literal", value: true },
    });
    expect(element(program, "playfield", "caption").props).toEqual({
      clear: { kind: "literal", value: true },
      gap: { kind: "literal", value: 4 },
    });
    expect(element(program, "playfield", "backdrop").props).toEqual({});
  });

  test("marks the element $clear in the compiled layout and keeps its key free of the prop", () => {
    const { program } = compileScript(SOURCE);
    const stage = (program as any).context?.layout?.main?.playfield;
    expect(stage).toEqual({
      backdrop: { image: {} },
      portrait: { image: {}, $clear: true },
      caption: { text: {}, $clear: true },
    });
  });

  test("marks an element with no block $clear", () => {
    const { program } = compileScript(
      "layout hud {\n  content #kind=title #clear\n  note\n}\n\nscene start\n  Hello.\nend\n",
    );
    expect((program as any).context?.layout?.hud).toMatchObject({
      content: { $clear: true },
      note: {},
    });
  });

  test("marks #clear=true $clear and leaves #clear=false unmarked", () => {
    const { program } = compileScript(
      "layout hud {\n  content #kind=title #clear=true { text }\n  note #clear=false { text }\n}\n\nscene start\n  Hello.\nend\n",
    );
    expect((program as any).context?.layout?.hud).toMatchObject({
      content: { text: {}, $clear: true },
      note: { text: {} },
    });
    expect((program as any).context?.layout?.hud?.note).not.toHaveProperty("$clear");
  });

  test("the last #clear written on an element decides, on its line or a continuation", () => {
    const { program } = compileScript(
      "layout hud {\n  first #clear=true #clear=false { text }\n  second #clear=false #clear { text }\n  third #clear\n    #clear=false { text }\n  fourth #clear=false\n    #clear { text }\n}\n\nscene start\n  Hello.\nend\n",
    );
    const hud = (program as any).context?.layout?.hud;
    expect(hud.first).not.toHaveProperty("$clear");
    expect(hud.second).toEqual({ text: {}, $clear: true });
    expect(hud.third).not.toHaveProperty("$clear");
    expect(hud.fourth).toEqual({ text: {}, $clear: true });
  });

  const warningsOf = (layout: string) => {
    const { program } = compileScript(`${layout}\n\nscene start\n  Hello.\nend\n`);
    return Object.values(program.diagnostics ?? {})
      .flat()
      .filter((d) => d.severity === 2)
      .map((d) => [
        d.range.start.line,
        d.range.start.character,
        typeof d.message === "string" ? d.message : d.message.value,
      ]);
  };

  test("warns when clear is written without # after an element on the same line", () => {
    const warnings = warningsOf("layout hud {\n  playfield {\n    portrait clear { image }\n  }\n}");
    expect(warnings).toHaveLength(1);
    expect(warnings[0]!.slice(0, 2)).toEqual([2, 13]);
    expect(warnings[0]![2]).toContain("Write `portrait #clear`");
  });

  test.each([
    ["a ; between the two elements", "layout hud {\n  playfield {\n    portrait; clear { image }\n  }\n}"],
    ["clear on a line of its own", "layout hud {\n  playfield {\n    portrait\n    clear { image }\n  }\n}"],
    ["a component body", "component panel {\n  portrait clear { image }\n}"],
  ])("does not warn about an element named clear with %s", (_, layout) => {
    expect(warningsOf(layout)).toEqual([]);
  });
});
