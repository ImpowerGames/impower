import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";

const URI = "inmemory:///main.sd";

const ALICE = `define character.alice {
  name = "ALICE"
}
`;

const WOBBLE = `define texteffect.wobble {
  keyframes {
    { rotate = "-6deg" }
    { rotate = "6deg" }
    { rotate = "-6deg" }
  }
  timing {
    duration = 0.6
    iterations = "infinite"
    stagger_delay = 0.08
  }
}
`;

function compile(source: string, extraFiles: { uri: string; name: string; text: string }[] = []) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      { uri: URI, type: "script", name: "main", ext: "sd", text: source, version: 1, languageId: "sparkdown" },
      ...extraFiles.map((f) => ({
        uri: f.uri,
        type: "script" as const,
        name: f.name,
        ext: "sd",
        text: f.text,
        version: 1,
        languageId: "sparkdown",
      })),
    ],
  });
  return compiler.compile({ textDocument: { uri: URI } }).program;
}

const warningsOf = (source: string, extraFiles: { uri: string; name: string; text: string }[] = []) => {
  const lines = source.split("\n");
  return (compile(source, extraFiles).diagnostics?.[URI] ?? [])
    .filter((d: any) => d.severity === 2)
    .map((d: any) => ({
      code: d.code,
      values: d.data?.values,
      severity: d.severity,
      text: (lines[d.range.start.line] ?? "").slice(d.range.start.character, d.range.end.character),
    }));
};

const CONTEXTS: [string, (tagText: string) => string][] = [
  ["action line", (t) => `scene main\n  ${t}\nend\n`],
  ["dialogue line", (t) => `${ALICE}scene main\n  ALICE: ${t}\nend\n`],
  ["choice", (t) => `scene main\n  choose\n    + ${t}\n      Done.\n  end\nend\n`],
];

describe("built-in rainbow texteffect (#3242)", () => {
  test("rainbow is defined in builtins and sets only color", () => {
    const program = compile("scene main\n  Hi.\nend\n");
    const rainbow = (program.context as any)?.texteffect?.rainbow;
    expect(rainbow).toBeDefined();
    expect(rainbow.$type).toBe("texteffect");
    expect(rainbow.$name).toBe("rainbow");
    expect(rainbow.keyframes.length).toBeGreaterThanOrEqual(6);
    for (const kf of rainbow.keyframes) {
      expect(Object.keys(kf)).toEqual(["color"]);
      expect(Array.isArray(kf.color)).toBe(true);
      expect(kf.color).toHaveLength(4);
    }
    expect(rainbow.keyframes.slice(0, 6).map((kf: any) => kf.color)).toEqual([
      [255, 0, 0, 1],
      [255, 255, 0, 1],
      [0, 255, 0, 1],
      [0, 255, 255, 1],
      [0, 0, 255, 1],
      [255, 0, 255, 1],
    ]);
    expect(rainbow.timing).toMatchObject({
      duration: 2,
      iterations: "infinite",
      stagger_delay: 0.06,
    });
  });
});

describe("effect tag warnings and name clashes (#3242)", () => {
  test.each(CONTEXTS)("no warning for <wobble> and <rainbow> in a %s", (_kind, wrap) => {
    const source = `${WOBBLE}${wrap("A <wobble>bc</wobble> and <rainbow>hi</rainbow> d.")}`;
    expect(warningsOf(source)).toEqual([]);
  });

  test.each(CONTEXTS)("unknown-tag warning for <wobbel> in a %s", (_kind, wrap) => {
    const source = `${WOBBLE}${wrap("A <wobbel>bc</wobbel> d.")}`;
    expect(warningsOf(source)).toEqual([
      {
        code: "unknown-tag",
        values: { tag: "wobbel" },
        severity: 2,
        text: "<wobbel>",
      },
      {
        code: "unknown-tag",
        values: { tag: "/wobbel" },
        severity: 2,
        text: "</wobbel>",
      },
    ]);
  });

  test.each(CONTEXTS)("warning on declaration of texteffect mark, with <mark> still read as built-in tag in a %s", (_kind, wrap) => {
    const source = `define texteffect.mark {
  keyframes {
    { rotate = "6deg" }
  }
  timing { duration = 0.5, iterations = "infinite" }
}
${wrap("A <mark=#ff0000>bc</mark> d.")}`;
    const warnings = warningsOf(source);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]!.text).toBe("mark");

    const program = compile(source);
    const clash = program.diagnostics?.[URI]?.find(({ severity }) => severity === 2)?.message;
    const text = typeof clash === "string" ? clash : clash?.value;
    expect(text).toContain("built-in");
    expect(text).toContain("mark");
    const openMark = (program.chunks?.table.tags ?? []).find(
      (tag) => !tag.closes && tag.name === "mark",
    );
    expect(openMark).toBeDefined();
    expect(openMark?.look).toEqual({ "background-color": "#ff0000" });
  });

  test.each(CONTEXTS)("warning on the value of <wobble=2> in a %s", (_kind, wrap) => {
    const source = `${WOBBLE}${wrap("A <wobble=2>bc</wobble> d.")}`;
    const warnings = warningsOf(source);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]!.text).toBe("=2");
    expect(warnings[0]).toMatchObject({ code: "ignored-tag-value", values: { tag: "wobble", value: "2" } });
  });

  test("closing effect tag with a value is reported as a closing tag's value", () => {
    const source = `${WOBBLE}scene main\n  A <wobble>bc</wobble=2> d.\nend\n`;
    const warnings = warningsOf(source);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]!.text).toBe("=2");
    expect(warnings[0]).toMatchObject({ code: "ignored-closing-tag-value", values: { tag: "wobble", value: "2" } });
  });

  test("effect tag with trailing words is reported as unknown", () => {
    const source = `${WOBBLE}scene main\n  A <wobble extra>bc</wobble extra> d.\nend\n`;
    expect(warningsOf(source)).toEqual([
      {
        code: "unknown-tag",
        values: { tag: "wobble extra" },
        severity: 2,
        text: "<wobble extra>",
      },
      {
        code: "unknown-tag",
        values: { tag: "/wobble extra" },
        severity: 2,
        text: "</wobble extra>",
      },
    ]);
  });

  test("effect defined in another file silences unknown-tag warning", () => {
    const source = "scene main\n  A <wobble>bc</wobble> d.\nend\n";
    expect(
      warningsOf(source, [{ uri: "inmemory:///defs.sd", name: "defs", text: WOBBLE }]),
    ).toEqual([]);
  });
});
