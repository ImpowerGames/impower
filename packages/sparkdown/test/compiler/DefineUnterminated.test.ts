import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import { officialErrorList } from "./officialSyntax";

interface Diag {
  message: string;
  severity: number;
  startLine: number;
  startCharacter: number;
  endLine: number;
  endCharacter: number;
}

function compile(source: string): { diags: Diag[]; compiled: boolean } {
  const uri = "inmemory:///main.sd";
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      {
        uri,
        type: "script",
        name: "main",
        ext: "sd",
        text: source,
        version: 1,
        languageId: "sparkdown",
      },
    ],
  });
  const result = compiler.compile({ textDocument: { uri } });
  return {
    diags: readDiags(result.program),
    compiled: !!result.program.chunks,
  };
}

function readDiags(program: {
  diagnostics?: Record<string, unknown[]>;
}): Diag[] {
  const diags: Diag[] = [];
  for (const docDiagnostics of Object.values(program.diagnostics ?? {})) {
    for (const d of docDiagnostics as any[]) {
      diags.push({
        message: typeof d.message === "string" ? d.message : d.message?.value,
        severity: d.severity,
        startLine: d.range?.start?.line,
        startCharacter: d.range?.start?.character,
        endLine: d.range?.end?.line,
        endCharacter: d.range?.end?.character,
      });
    }
  }
  return diags;
}

const errors = (source: string) =>
  compile(source).diags.filter((d) => d.severity === 1);

const MISSING_END = "missing its closing `end`";
const HEADER = "define header";

describe("define without `end`", () => {
  test("an unclosed define before a store is an error on its header", () => {
    const source = [
      "define hero as character with",
      '  name = "Hero"',
      "",
      "store trust = 5",
      "",
      "scene start",
      "  Trust is {trust}.",
      "end",
      "",
    ].join("\n");
    const errs = errors(source);
    expect(errs.map((e) => e.message).join("\n")).toContain(MISSING_END);
    const missing = errs.find((e) => e.message.includes(MISSING_END))!;
    expect(missing.startLine).toBe(0);
    expect(missing.startCharacter).toBe(0);
    expect(missing.endLine).toBe(0);
    expect(missing.endCharacter).toBe("define hero as character with".length);
  });

  test("an unclosed define that runs into a scene is an error", () => {
    const source = [
      "define hero as character with",
      '  name = "Hero"',
      "",
      "scene start",
      "  Hi.",
      "end",
      "",
    ].join("\n");
    const errs = errors(source);
    expect(errs.filter((e) => e.message.includes(MISSING_END))).toHaveLength(1);
    expect(errs.find((e) => e.message.includes(MISSING_END))!.startLine).toBe(
      0,
    );
  });

  test("a define header with no body is an error", () => {
    const errs = errors("define character.X\n\nHi.\nscene start\nend\n");
    expect(errs.map((e) => e.message)).toContain(
      "A define's body goes in braces: `define KIND.NAME [as PARENT] { … }`.",
    );
  });
});

describe("define header", () => {
  test("a `:` header is reported on the text before it", () => {
    const source = [
      "define character.hero: {",
      '  name = "Hero"',
      "}",
      "",
      "scene start",
      "  Hi.",
      "end",
      "",
    ].join("\n");
    const errs = errors(source);
    const header = errs.filter((e) => e.message.includes(HEADER));
    expect(header).toHaveLength(1);
    expect(header[0]!.message).toContain("cannot be read past `define character.hero`");
    expect(header[0]!.startLine).toBe(0);
    expect(header[0]!.startCharacter).toBe(0);
    expect(header[0]!.endLine).toBe(0);
    expect(header[0]!.endCharacter).toBe("define character.hero".length);
  });

  test("text between the parent and `with` is an error at that text", () => {
    const source = [
      "define hero as character extra with",
      '  name = "Hero"',
      "end",
      "",
    ].join("\n");
    const errs = errors(source).filter((e) => e.message.includes(HEADER));
    expect(errs).toHaveLength(1);
    expect(errs[0]!.message).toContain("`extra with`");
    expect(errs[0]!.startLine).toBe(0);
    expect(errs[0]!.startCharacter).toBe("define hero as character ".length);
  });

  test("text between the parent and the body is an error", () => {
    const source = [
      "define character.hero as companion extra {",
      '  name = "Hero"',
      "}",
      "",
    ].join("\n");
    const header = errors(source).filter((e) => e.message.includes(HEADER));
    expect(header).toHaveLength(1);
    expect(header[0]!.message).toContain("cannot be read past `define character.hero as companion`");
    expect(header[0]!.startLine).toBe(0);
  });

  test("a body after a header with no `{` is reported on the header", () => {
    const source = [
      "define character.hero",
      '  name = "Hero"',
      "scene start",
      "end",
      "",
    ].join("\n");
    const errs = errors(source).filter((e) => e.message.includes("define"));
    expect(errs).toHaveLength(1);
    expect(errs[0]!.message).toBe("A define's body goes in braces: `define KIND.NAME [as PARENT] { … }`.");
    expect(errs[0]!.startLine).toBe(0);
  });

  test("a `{` on the line below the header is reported there", () => {
    const source = [
      "define character.hero",
      "{",
      '  name = "Hero"',
      "}",
      "scene start",
      "end",
      "",
    ].join("\n");
    const errs = errors(source);
    expect(errs).toHaveLength(1);
    expect(errs[0]!.message).toBe("A define's `{` goes at the end of its header line: `define KIND.NAME [as PARENT] {`.");
    expect(errs[0]!.startLine).toBe(1);
    expect(errs[0]!.startCharacter).toBe(0);
  });

  test("a `:` header inside another block is still reported", () => {
    const source = [
      "scene start",
      "  if true then",
      "    define character.X: {",
      "      a = 1",
      "    }",
      "  end",
      "  Hi.",
      "end",
      "",
    ].join("\n");
    const header = errors(source).filter((e) => e.message.includes(HEADER));
    expect(header).toHaveLength(1);
    expect(header[0]!.message).toContain("cannot be read past `define character.X`");
    expect(header[0]!.startLine).toBe(2);
  });
});

describe("define header the grammar cannot read", () => {
  const cases: Record<string, [string, string]> = {
    "a name with two dots": [
      "define config.thing.more {\n  value = 1\n}\nscene start\n  Hi.\nend\n",
      "define config.thing",
    ],
    "a dotted parent": [
      "define config.thing as config.sub {\n  value = 1\n}\nscene start\n  Hi.\nend\n",
      "define config.thing as config",
    ],
    "a name with a letter outside A-Z": [
      'define character.héro {\n  name = "H"\n}\nscene start\n  Hi.\nend\n',
      "define character.h",
    ],
    "a dotted parent before `with`": [
      "define thing as config.sub with\n  value = 1\nend\nscene start\n  Hi.\nend\n",
      "define thing as config",
    ],
    "a name with a letter outside A-Z before `with`": [
      'define héro as character with\n  name = "H"\nend\nscene start\n  Hi.\nend\n',
      "define h",
    ],
  };
  for (const [label, [source, readable]] of Object.entries(cases)) {
    test(`${label} is reported on the header, not as a missing \`end\` or \`}\``, () => {
      const errs = errors(source);
      expect(errs).toHaveLength(1);
      expect(errs[0]!.message).toContain(`cannot be read past \`${readable}\``);
      expect(errs[0]!.message).toContain("A–Z, a–z, 0–9 and `_`");
      expect(errs[0]!.startLine).toBe(0);
      expect(errs[0]!.startCharacter).toBe(0);
      expect(errs[0]!.endCharacter).toBe(readable.length);
    });
  }

  test("text the header cannot read after `with` is not blamed on the name", () => {
    const errs = errors("define X with )\nHi.\nscene start\nend\n");
    expect(errs.map((e) => [e.startLine, e.startCharacter])).toEqual([[0, 0], [1, 0], [1, 2]]);
    expect(errs[1]!.message).toContain("Incomplete statement");
    expect(officialErrorList("do\nHi.\n").map((e) => e.split(" ", 1)[0]!.split("-", 1)[0])).toContain("1:0");
    expect(errs[0]!.message).toContain("cannot be read past `define X with`");
    expect(errs[0]!.message).not.toContain("name");
    expect(errs[0]!.startLine).toBe(0);
  });
});

describe("define name", () => {
  test("a define with no name is reported, with or without `end`", () => {
    for (const source of [
      "define\n\nstore trust = 5\nscene start\nend\n",
      "define\nend\nscene start\n  Hi.\nend\n",
    ]) {
      const errs = errors(source);
      expect(errs).toHaveLength(1);
      expect(errs[0]!.message).toContain("has no name");
      expect(errs[0]!.startLine).toBe(0);
    }
  });

  const unreadable: Record<string, [string, string]> = {
    "a name starting with a digit": [
      'define 2hero as character with\n  name = "H"\nend\nscene start\n  Hi.\nend\n',
      "2",
    ],
    "a quoted name": ['define "hero" with\nend\nscene start\n  Hi.\nend\n', '"hero"'],
  };
  for (const [label, [source, token]] of Object.entries(unreadable)) {
    test(`${label} is reported at the token, not as a missing name`, () => {
      const errs = errors(source).filter((e) =>
        e.message.includes("cannot be a define name"),
      );
      expect(errs).toHaveLength(1);
      expect(errs[0]!.message).toContain(
        `\`${token}\` cannot be a define name`,
      );
      expect(errs[0]!.startLine).toBe(0);
      expect(errs[0]!.startCharacter).toBe("define ".length);
      expect(
        errors(source).some((e) => e.message.includes("has no name")),
      ).toBe(false);
    });
  }
});

describe("a script with a define error still compiles", () => {
  const cases: Record<string, string> = {
    "no `end`":
      'define hero as character with\n  name = "Hero"\n\nstore trust = 5\n\nscene start\n  Trust is {trust}.\nend\n',
    "`:` header":
      'define hero as character:\n  name = "Hero"\nend\n\nstore trust = 5\n\nscene start\n  Trust is {trust}.\nend\n',
  };
  for (const [label, source] of Object.entries(cases)) {
    test(label, () => {
      const { diags, compiled } = compile(source);
      expect(diags.some((d) => d.severity === 1)).toBe(true);
      expect(compiled).toBe(true);
    });
  }
});

describe("valid define forms stay clean", () => {
  const cases: Record<string, string> = {
    "one-line define": 'define red as color with value = "#13171f" end\nscene start\n  Hi.\nend\n',
    "empty body": "define character.X {}\nscene start\n  Hi.\nend\n",
    "one-line body": 'define character.X { name = "X", store trust = 0 }\nscene start\n  Hi.\nend\n',
    "brace body": 'define character.hero {\n  name = "Hero"\n  store trust = 0\n}\nscene start\n  Hi.\nend\n',
    "brace body with a parent": 'define character.companion {\n  store trust = 0\n}\ndefine character.O as companion {\n  name = "O"\n}\nscene start\n  Hi.\nend\n',
    "brace body with a method": "define Lamp {\n  lit = false\n  toggle()\n    self.lit = not self.lit\n  end\n}\nscene start\n  Hi.\nend\n",
    "root define": "define thing with\n  size = 1\nend\nscene start\n  Hi.\nend\n",
    "comment after `with`":
      'define hero as character with -- the lead\n  name = "Hero"\nend\nscene start\n  Hi.\nend\n',
    "comment after a brace body":
      "define character.X {} -- note\nscene start\n  Hi.\nend\n",
    "comment line in the body":
      'define hero as character with\n  -- the lead\n  name = "Hero"\nend\nscene start\n  Hi.\nend\n',
    "method in the body":
      "define hero as character with\n  greet()\n    return 1\n  end\nend\nscene start\n  Hi.\nend\n",
  };
  for (const [label, source] of Object.entries(cases)) {
    test(label, () => {
      expect(errors(source)).toEqual([]);
    });
  }
});

describe("define diagnostics across incremental edits", () => {
  test("match a cold compile as a define breaks and is repaired", () => {
    const uri = "inmemory:///main.sd";
    let text = [
      "define hero as character with",
      '  name = "Hero"',
      "end",
      "",
      "store trust = 5",
      "",
      "scene start",
      "hero:",
      "  Trust is {trust}.",
      "end",
      "",
    ].join("\n");
    const steps: [string, string][] = [
      ['  name = "Hero"\nend\n', '  name = "Hero"\n'],
      ["Trust is", "Now trust is"],
      ["define hero as character with", "define hero as character:"],
      ["Now trust is", "Trust is"],
      ["define hero as character:", "define hero as character with"],
      ['  name = "Hero"\n', '  name = "Hero"\nend\n'],
    ];
    const posAt = (offset: number) => {
      const before = text.slice(0, offset).split("\n");
      return { line: before.length - 1, character: before.at(-1)!.length };
    };
    const summary = (diags: Diag[]) =>
      diags
        .map(
          (d) =>
            `${d.severity} ${d.startLine}:${d.startCharacter} ${d.message}`,
        )
        .sort();
    const incr = new SparkdownCompiler();
    incr.configure({
      files: [
        {
          uri,
          type: "script",
          name: "main",
          ext: "sd",
          text,
          version: 1,
          languageId: "sparkdown",
        },
      ],
    });
    incr.compile({ textDocument: { uri } });
    let version = 1;
    const seen: string[] = [];
    for (const [find, replace] of steps) {
      const offset = text.indexOf(find);
      expect(
        offset,
        `fixture is missing ${JSON.stringify(find)}`,
      ).toBeGreaterThanOrEqual(0);
      const start = posAt(offset);
      const end = posAt(offset + find.length);
      version += 1;
      incr.updateDocument({
        textDocument: { uri, version },
        contentChanges: [{ range: { start, end }, text: replace }],
      });
      text = text.slice(0, offset) + replace + text.slice(offset + find.length);
      const incremental = summary(
        readDiags(incr.compile({ textDocument: { uri } }).program),
      );
      expect(incremental, `after replacing ${JSON.stringify(find)}`).toEqual(
        summary(compile(text).diags),
      );
      seen.push(...incremental);
    }
    expect(seen.some((m) => m.includes(MISSING_END))).toBe(true);
    expect(seen.some((m) => m.includes("cannot be read past `define hero as character`"))).toBe(true);
  });
});
