import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";

const URI = "file:///main.sd";

const FACE = `<svg xmlns="http://www.w3.org/2000/svg">
<g data-name="mouth.smile default"><path data-name="lip" d="M0,50 C30,75 70,75 100,50Z"/></g>
<g data-name="mouth.frown"><path data-name="lip" d="M0,50 C30,25 70,25 100,50Z"/></g>
</svg>`;

const BG = `<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>`;

const SCENE = `scene start
  [[mia:mouth.smile]]
  Mia smiles.
  [[mia:mouth.frown]]
  Then she does not.
end
`;

function compilerFor(text: string) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      { uri: URI, type: "script", name: "main", ext: "sd", text: `${text}\n${SCENE}`, version: 1, languageId: "sparkdown" },
      { uri: "file:///mia.svg", type: "image", name: "mia", ext: "svg", data: FACE },
      { uri: "file:///bg.svg", type: "image", name: "bg", ext: "svg", data: BG },
    ],
  } as any);
  return compiler;
}

function readProgram(program: any, source: string) {
  const lines = source.split("\n");
  return {
    program,
    diagnostics: (program.diagnostics?.[URI] ?? []).map((d: any) => {
      const { start, end } = d.range;
      return {
        message: typeof d.message === "string" ? d.message : d.message.value,
        severity: d.severity,
        text: start.line === end.line ? lines[start.line]!.slice(start.character, end.character) : lines[start.line]!.slice(start.character),
      };
    }),
  };
}

function compile(text: string) {
  const program = compilerFor(text).compile({ textDocument: { uri: URI } }).program;
  return readProgram(program, `${text}\n${SCENE}`);
}

const morph = (fields: string) => `define morph.bend {
${fields}
}
`;

const BAKED = {
  blend: ['"morph"', '"fade"'],
  method: ['"bend"', '"trace"'],
  fallback: ['"cut"', '"scale"'],
  spread: ['"1px"', '"2px"'],
  default: ["true", "false"],
} as const;

describe("a variable written as a value in a define, in the compile-time channels", () => {
  for (const keyword of ["const", "store"]) {
    test(`a morph recipe reads \`method = how\` with \`${keyword} how = "bend"\` as \`method = "bend"\``, () => {
      const timing = `  timing {\n    trigger = "change"\n    duration = 0.08\n  }`;
      const literal = compile(morph(`  method = "bend"\n${timing}`));
      const variable = compile(`${keyword} how = "bend"\n${morph(`  method = how\n${timing}`)}`);
      expect(JSON.parse(literal.program.morphs?.recipes?.["bend"] ?? "{}").method).toBe("bend");
      expect(variable.program.morphs).toEqual(literal.program.morphs);
      expect(variable.diagnostics).toEqual(literal.diagnostics);
    });
  }

  for (const [field, [first, second]] of Object.entries(BAKED)) {
    test(`a morph recipe reads \`${field}\` written as a variable as the literal it holds`, () => {
      const timing = `  timing {\n    trigger = "change"\n  }`;
      const extra = field === "method" ? "" : `  method = "match"\n`;
      for (const value of [first, second]) {
        const literal = compile(morph(`${extra}  ${field} = ${value}\n${timing}`));
        const variable = compile(`const v = ${value}\n${morph(`${extra}  ${field} = v\n${timing}`)}`);
        expect(variable.program.morphs).toEqual(literal.program.morphs);
        expect(variable.diagnostics).toEqual(literal.diagnostics);
      }
    });
  }

  test("a morph recipe reads `timing.trigger` written as a variable as the literal it holds", () => {
    const literal = compile(morph(`  method = "match"\n  timing {\n    trigger = "change"\n  }`));
    const variable = compile(`const when_ = "change"\n${morph(`  method = "match"\n  timing {\n    trigger = when_\n  }`)}`);
    expect(literal.program.morphs?.change).toEqual({ bend: {} });
    expect(variable.program.morphs).toEqual(literal.program.morphs);
    expect(variable.diagnostics).toEqual(literal.diagnostics);
  });

  test("a baked morph field naming a variable with no literal initial value is reported on that value", () => {
    const { diagnostics } = compile(`const how = string.lower("BEND")\n${morph(`  method = how\n  timing {\n    trigger = "change"\n  }`)}`);
    const errors = diagnostics.filter((d: any) => d.severity === 1);
    expect(errors.map((d: any) => d.text)).toEqual(["how"]);
    expect(errors[0]!.message).toContain("before the game starts");
    expect(diagnostics.map((d: any) => d.message).join("\n")).not.toContain("is required");
  });

  test("a layer's `method` naming a variable with no literal initial value is reported on that value, in place of the layer's missing-method message", () => {
    const { diagnostics } = compile(`const how = string.lower("BEND")\n${morph(`  blend = "fade"\n  layers {\n    lip {\n      blend = "morph"\n      method = how\n    }\n  }\n  timing {\n    trigger = "change"\n  }`)}`);
    const messages = diagnostics.map((d: any) => d.message).join("\n");
    expect(diagnostics.filter((d: any) => d.severity === 1).map((d: any) => [d.text, d.message.includes("before the game starts")])).toEqual([["how", true]]);
    expect(messages).not.toContain("needs a `method`");
  });

  test("`timing.trigger` naming a variable with no literal initial value is reported on that value, and nothing else is", () => {
    const { diagnostics } = compile(`const when_ = string.lower("CHANGE")\n${morph(`  method = "match"\n  timing {\n    trigger = when_\n  }`)}`);
    expect(diagnostics.filter((d: any) => d.severity === 1).map((d: any) => [d.text, d.message.includes("needs `trigger` before the game starts")])).toEqual([["when_", true]]);
  });

  const offsets = (mid: string) => `  method = "match"
  keyframes {
    {
      offset = 0
      mouth { state = smile }
    }
    {
      offset = ${mid}
      mouth { state = frown }
    }
    {
      offset = 1
      mouth { state = smile }
    }
  }`;

  test("a keyframe's `offset` written as a variable reads as the literal it holds", () => {
    const literal = compile(morph(offsets("0.2")));
    const variable = compile(`const mid = 0.2\n${morph(offsets("mid"))}`);
    expect(JSON.parse(literal.program.morphs?.recipes?.["bend"] ?? "{}").keyframes.map((k: any) => k.offset)).toEqual([0, 0.2, 1]);
    expect(variable.program.morphs).toEqual(literal.program.morphs);
    expect(variable.diagnostics).toEqual(literal.diagnostics);
  });

  test("a keyframe's `offset` naming a variable with no literal initial value is reported on that value", () => {
    const { diagnostics } = compile(`const mid = 0.1 + 0.1\n${morph(offsets("mid"))}`);
    expect(diagnostics.filter((d: any) => d.severity === 1).map((d: any) => [d.text, d.message.includes("needs `offset` before the game starts")])).toEqual([["mid", true]]);
  });

  test("a keyframe's layer property naming a variable with no literal initial value is reported on that value, and the layer still poses", () => {
    const { diagnostics } = compile(`const deg = string.lower("10DEG")\n${morph(`  method = "match"\n  keyframes {\n    from {\n      mouth { state = smile }\n      lip { rotate = deg }\n    }\n    to {\n      mouth { state = frown }\n      lip { rotate = deg }\n    }\n  }`)}`);
    const errors = diagnostics.filter((d: any) => d.severity === 1);
    expect(errors.map((d: any) => [d.text, d.message.includes("needs `rotate` before the game starts")])).toEqual([["deg", true], ["deg", true]]);
  });

  test("a paint's `opacity` naming a variable with no literal initial value is reported on that value, in place of the paint's missing-colour message", () => {
    const { diagnostics } = compile(`const o = 0.25 + 0.25\n${morph(`  method = "match"\n  paints {\n    {\n      targets = { "lip" }\n      state = mouth.frown\n      opacity = o\n    }\n  }\n  keyframes {\n    from { mouth { state = smile } }\n    to { mouth { state = frown } }\n  }`)}`);
    expect(diagnostics.filter((d: any) => d.severity === 1).map((d: any) => [d.text, d.message.includes("needs `opacity` before the game starts")])).toEqual([["o", true]]);
  });

  test("speech morphs on one group with a `default` naming a variable with no literal initial value report that value, not that none is marked default", () => {
    const speech = (name: string, extra = "") => `define morph.${name} {
  method = "match"
${extra}  keyframes {
    from { mouth { state = smile } }
    to { mouth { state = frown } }
  }
  timing {
    trigger = "speech"
  }
}
`;
    const unmarked = compile(`${speech("talk")}${speech("chat")}`);
    expect(unmarked.diagnostics.map((d: any) => d.message).join("\n")).toContain("none is marked `default = true`");
    const { diagnostics } = compile(`const pick = string.lower("TRUE") == "true"\n${speech("talk", "  default = pick\n")}${speech("chat")}`);
    expect(diagnostics.filter((d: any) => d.severity === 1).map((d: any) => [d.text, d.message.includes("needs `default` before the game starts")])).toEqual([["pick", true]]);
    expect(diagnostics.map((d: any) => d.message).join("\n")).not.toContain("none is marked `default = true`");
  });

  test("a morph with a baked field left unread reports that value and nothing the field would have decided", () => {
    const blend = compile(`const b = string.lower("FADE")\n${morph(`  blend = b\n  timing {\n    trigger = "change"\n  }`)}`);
    expect(blend.diagnostics.filter((d: any) => d.severity === 1).map((d: any) => d.text)).toEqual(["b"]);
    const trigger = compile(`const trig = string.lower("SPEECH")\n${morph(`  method = "match"\n  default = true\n  keyframes {\n    from { mouth { state = smile } }\n    to { mouth { state = frown } }\n  }\n  timing {\n    trigger = trig\n    sync = "beep"\n  }`)}`);
    expect(trigger.diagnostics.filter((d: any) => d.severity === 1).map((d: any) => d.text)).toEqual(["trig"]);
  });

  test("a speech morph whose parent has an unread `default` is reported as it is when the parent is marked, since a child does not inherit the mark", () => {
    const keyframes = `  keyframes {\n    from { mouth { state = smile } }\n    to { mouth { state = frown } }\n  }\n`;
    const script = (value: string) => `const pick = string.lower("TRUE") == "true"
define morph.base {
  method = "match"
  default = ${value}
  timing {
    trigger = "speech"
  }
}
define morph.talk as base {
${keyframes}}
define morph.chat {
  method = "match"
${keyframes}  timing {
    trigger = "speech"
  }
}
`;
    const rows = (value: string) => compile(script(value)).diagnostics.map((d: any) => [d.text, d.message]);
    const unread = rows("pick");
    const unmarked =
      "`chat` and `talk` play on `mia` (and 2 more) and drive the same group, and none is marked `default = true`: nothing plays there unless a directive picks one with a `morph` clause. Mark exactly one of them `default = true`.";
    expect(rows("true")).toEqual([
      ["base", "A morph needs at least two keyframes to move between."],
      ["talk", unmarked],
      ["chat", unmarked],
    ]);
    expect(unread.filter(([text]: string[]) => text === "pick")).toEqual([["pick", expect.stringContaining("needs `default` before the game starts")]]);
    expect(unread.filter(([text]: string[]) => text !== "pick")).toEqual(rows("true"));
  });

  test("a morph inheriting from a morph with a baked field left unread is not told the field is missing", () => {
    const { diagnostics } = compile(`const how = string.lower("BEND")\n${morph(`  method = how\n  timing {\n    trigger = "change"\n  }`)}define morph.child as bend {\n}\n`);
    expect(diagnostics.filter((d: any) => d.severity === 1).map((d: any) => d.text)).toEqual(["how"]);
  });

  test("a baked field naming an undeclared variable gets only the missing-variable warning", () => {
    const { diagnostics } = compile(morph(`  method = nowhere\n  timing {\n    trigger = "change"\n  }`));
    expect(diagnostics.map((d: any) => [d.text, d.severity])).toEqual([["nowhere", 2]]);
  });

  test("a variable in a field the runtime reads (`timing.duration`) is not reported when it has no literal initial value", () => {
    const { diagnostics } = compile(`const d = 0.1 + 0.1\n${morph(`  method = "match"\n  timing {\n    trigger = "change"\n    duration = d\n  }`)}`);
    expect(diagnostics.filter((d: any) => d.severity === 1)).toEqual([]);
  });

  for (const keyword of ["const", "store"]) {
    test(`a style picture reads \`image = pic\` with \`${keyword} pic = "bg"\` as \`image = "bg"\``, () => {
      const literal = compile(`override style.card {\n  image = "bg"\n}\n`);
      const variable = compile(`${keyword} pic = "bg"\noverride style.card {\n  image = pic\n}\n`);
      expect(literal.program.styleImages).toEqual({ card: { always: true } });
      expect(variable.program.styleImages).toEqual(literal.program.styleImages);
      expect(variable.diagnostics).toEqual(literal.diagnostics);
    });
  }

  test("a style picture naming a variable with no literal initial value still marks the style's element, with no diagnostic", () => {
    const { program, diagnostics } = compile(`const pic = string.lower("BG")\noverride style.card {\n  image = pic\n  (@hovered) { image = pic }\n}\n`);
    const literal = compile(`override style.card {\n  image = "bg"\n  (@hovered) { image = "bg" }\n}\n`);
    expect(program.styleImages).toEqual(literal.program.styleImages);
    expect(program.styleImages?.["card"]?.always).toBe(true);
    expect(diagnostics).toEqual([]);
  });

  test("a style picture naming a variable called `none` with no literal initial value still marks the style's element", () => {
    const { program } = compile(`const none = string.lower("BG")\noverride style.card {\n  image = none\n}\n`);
    expect(program.styleImages).toEqual({ card: { always: true } });
  });

  test("a style picture naming an undeclared variable marks nothing", () => {
    const { program } = compile(`override style.card {\n  image = nowhere\n}\n`);
    expect(program.styleImages).toBeUndefined();
  });

  test("a variable in a layer's `method`, a clip's `spread` and a paint's `opacity` reads as the literal it holds", () => {
    const body = (method: string, spread: string, opacity: string) => `  blend = "fade"
  layers {
    lip {
      blend = "morph"
      method = ${method}
    }
  }
  clips {
    {
      between = { "lip" }
      targets = { "lip" }
      spread = ${spread}
    }
  }
  paints {
    {
      targets = { "lip" }
      state = mouth.frown
      opacity = ${opacity}
    }
  }
  keyframes {
    from { mouth { state = smile } }
    to { mouth { state = frown } }
  }`;
    const literal = compile(morph(body('"bend"', '"2px"', "0.5")));
    const variable = compile(`const m = "bend"\nconst s = "2px"\nconst o = 0.5\n${morph(body("m", "s", "o"))}`);
    expect(JSON.parse(literal.program.morphs?.recipes?.["bend"] ?? "{}").layers.lip.method).toBe("bend");
    expect(variable.program.morphs).toEqual(literal.program.morphs);
    expect(variable.diagnostics).toEqual(literal.diagnostics);
  });
});

const SESSION_TEXT = `const how = "bend"
const pic = "bg"
const other = 1

define morph.bend {
  method = how
  timing {
    trigger = "change"
  }
}

override style.card {
  image = pic
}
`;

const positionOf = (text: string, offset: number) => {
  const before = text.slice(0, offset).split("\n");
  return { line: before.length - 1, character: before.at(-1)!.length };
};

function session() {
  const compiler = compilerFor(SESSION_TEXT);
  let text = `${SESSION_TEXT}\n${SCENE}`;
  let version = 1;
  const first = compiler.compile({ textDocument: { uri: URI } }).program;
  return {
    compiler,
    first,
    replace(find: string, by: string) {
      const from = text.indexOf(find);
      expect(from).toBeGreaterThanOrEqual(0);
      const range = { start: positionOf(text, from), end: positionOf(text, from + find.length) };
      text = text.slice(0, from) + by + text.slice(from + find.length);
      version += 1;
      compiler.updateDocument({ textDocument: { uri: URI, version }, contentChanges: [{ range, text: by }] } as never);
      return readProgram(compiler.compile({ textDocument: { uri: URI } }).program, text);
    },
    cold() {
      const fresh = new SparkdownCompiler();
      fresh.configure({
        files: [
          { uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" },
          { uri: "file:///mia.svg", type: "image", name: "mia", ext: "svg", data: FACE },
          { uri: "file:///bg.svg", type: "image", name: "bg", ext: "svg", data: BG },
        ],
      } as any);
      return readProgram(fresh.compile({ textDocument: { uri: URI } }).program, text);
    },
  };
}

describe("an edit after a compile that read a variable in a define", () => {
  test("an edit that touches neither the variable nor the define reads no morph again and matches a cold compile", () => {
    const edit = session();
    const before = { ...edit.compiler.morphWorkStats };
    const after = edit.replace("Mia smiles.", "Mia grins.");
    expect(edit.compiler.morphWorkStats).toEqual(before);
    const cold = edit.cold();
    expect(after.program.morphs).toEqual(cold.program.morphs);
    expect(after.program.styleImages).toEqual(cold.program.styleImages);
    expect(after.program.styleImages).toEqual({ card: { always: true } });
    expect(after.diagnostics).toEqual(cold.diagnostics);
  });

  test("an edit to a variable no define names reads no morph again and matches a cold compile", () => {
    const edit = session();
    const before = { ...edit.compiler.morphWorkStats };
    const after = edit.replace("const other = 1", "const other = 2");
    expect(edit.compiler.morphWorkStats).toEqual(before);
    const cold = edit.cold();
    expect(after.program.morphs).toEqual(cold.program.morphs);
    expect(after.program.styleImages).toEqual(cold.program.styleImages);
    expect(after.diagnostics).toEqual(cold.diagnostics);
  });

  test("a change of the picture variable to `none` updates the style picture channel and matches a cold compile", () => {
    const edit = session();
    const before = { ...edit.compiler.morphWorkStats };
    const after = edit.replace('const pic = "bg"', 'const pic = "none"');
    expect(edit.compiler.morphWorkStats.basesPrepared).toBe(before.basesPrepared);
    const cold = edit.cold();
    expect(after.program.styleImages).toEqual({ card: {} });
    expect(after.program.styleImages).toEqual(cold.program.styleImages);
  });

  test("a change to the variable's value updates the morph recipe and matches a cold compile", () => {
    const edit = session();
    expect(JSON.parse(edit.first.morphs?.recipes?.["bend"] ?? "{}").method).toBe("bend");
    const before = { ...edit.compiler.morphWorkStats };
    const after = edit.replace('const how = "bend"', 'const how = "trace"');
    expect(JSON.parse(after.program.morphs?.recipes?.["bend"] ?? "{}").method).toBe("trace");
    expect(edit.compiler.morphWorkStats.basesPrepared).toBe(before.basesPrepared + 1);
    expect(edit.compiler.morphWorkStats.issueCollections).toBe(before.issueCollections + 1);
    const cold = edit.cold();
    expect(after.program.morphs).toEqual(cold.program.morphs);
    expect(after.diagnostics).toEqual(cold.diagnostics);
  });

  test("a change of the variable to a value read only when the game starts is reported, and its style picture still marks the element", () => {
    const edit = session();
    const after = edit.replace('const how = "bend"\nconst pic = "bg"', 'const how = string.lower("BEND")\nconst pic = string.lower("BG")');
    const cold = edit.cold();
    expect(after.program.styleImages).toEqual({ card: { always: true } });
    expect(after.program.styleImages).toEqual(cold.program.styleImages);
    expect(after.diagnostics.filter((d: any) => d.severity === 1).map((d: any) => d.text)).toEqual(["how"]);
    expect(after.program.morphs).toEqual(cold.program.morphs);
    expect(after.diagnostics).toEqual(cold.diagnostics);
  });
});
