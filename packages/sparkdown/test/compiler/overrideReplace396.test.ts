import { describe, expect, test } from "vitest";
import { ChunkStore } from "../../src/program/ChunkStore";
import { buildDefinesContext, compiledStylesOf, declaredStylesOf, mergedStyles } from "../../src/compiler/context";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { errorsOf, MAIN_URI, programCompiler, programSession, warningsOf } from "../program/programHarness";
import { coded } from "../reportText";

type Tables = Record<string, Record<string, any>>;

const OTHER_URI = "inmemory:///other.sd";

const SCENE = `
scene start
  Hello.
  fin
end
`;

function compile(main: string, other?: string): SparkProgram {
  const texts = { [MAIN_URI]: main + SCENE, ...(other === undefined ? {} : { [OTHER_URI]: other }) };
  return programCompiler(texts, { seedBuiltinsIntoStory: true }).compile().program;
}

function publishedTables(program: SparkProgram): { compiled: Tables; live: Tables } {
  const compiled = (program.context ?? {}) as Tables;
  const defines = new ChunkStore().runtimeDefines(program.chunks!);
  const live = buildDefinesContext(defines) as Tables;
  live["style"] = mergedStyles(compiledStylesOf(program), declaredStylesOf(defines) ?? {});
  return { compiled, live };
}

function tablesOf(program: SparkProgram): { compiled: Tables; live: Tables } {
  expect(errorsOf(program)).toEqual([]);
  return publishedTables(program);
}

function bothTables(main: string, other?: string): Tables[] {
  const program = compile(main, other);
  expect(warningsOf(program)).toEqual([]);
  const { compiled, live } = tablesOf(program);
  return [compiled, live];
}

const WARES = `define ware {
  price = 1
  label = "ware"
  size {
    width = 1
    height = 1
  }
  tags = { "plain" }
}

define ware.lamp {
  price = 5
  size {
    width = 7
  }
  tags = { "bright", "tall" }
}
`;

const without = (tables: Tables, type: string, name: string): any => {
  const { $type: _type, $name: _name, ...fields } = tables[type]![name]!;
  return fields;
};

describe("override", () => {
  test("changes only the listed properties, a nested block key by key and a list whole", () => {
    for (const tables of bothTables(`${WARES}
override ware.lamp {
  size {
    height = 9
  }
  tags = { "dim" }
}
`)) {
      expect(without(tables, "ware", "lamp")).toEqual({
        price: 5,
        label: "ware",
        size: { width: 7, height: 9 },
        tags: ["dim"],
      });
    }
  });

  test("changes a built-in definition", () => {
    const before = bothTables("");
    bothTables(`override config.ui {
  breakpoints {
    xs = 1
  }
}
`).forEach((tables, i) => {
      const own = without(before[i]!, "config", "ui");
      expect(without(tables, "config", "ui")).toEqual({
        ...own,
        breakpoints: { ...own.breakpoints, xs: 1 },
      });
    });
  });

  test("without a name changes an inherited default and leaves what a definition writes itself", () => {
    for (const tables of bothTables(`${WARES}
define ware.rug {
}

override ware {
  price = 3
  size {
    height = 4
  }
}
`)) {
      expect(without(tables, "ware", "rug")).toMatchObject({ price: 3, size: { width: 1, height: 4 } });
      expect(without(tables, "ware", "lamp")).toMatchObject({ price: 5, size: { width: 7, height: 4 } });
    }
  });

  test("without a name changes the default a built-in definition inherits", () => {
    for (const tables of bothTables(`override typewriter {
  bold_pitch_scale = 2
  letter_pause = 9
}
`)) {
      expect(tables["typewriter"]!["title"]).toMatchObject({ bold_pitch_scale: 2, letter_pause: 0 });
    }
  });

  test("reaches a definition of another file, whichever file comes first", () => {
    const amend = `override ware.lamp {
  price = 8
}
`;
    for (const tables of [...bothTables(amend, WARES), ...bothTables(WARES, amend)]) {
      expect(without(tables, "ware", "lamp")).toMatchObject({ price: 8, size: { width: 7 } });
    }
  });

  test("applies above the definition it changes", () => {
    for (const tables of bothTables(`override ware.lamp {
  price = 8
}

${WARES}`)) {
      expect(without(tables, "ware", "lamp")).toMatchObject({ price: 8, label: "ware", size: { width: 7 } });
    }
  });
});

describe("replace", () => {
  test("keeps the kind's defaults and nothing of the definition it replaces", () => {
    for (const tables of bothTables(`${WARES}
replace ware.lamp {
  label = "new"
}
`)) {
      expect(without(tables, "ware", "lamp")).toEqual({
        price: 1,
        label: "new",
        size: { width: 1, height: 1 },
        tags: ["plain"],
      });
    }
  });

  test("discards a built-in style", () => {
    for (const tables of bothTables(`replace style.button {
  background_color = "red"
}
`)) {
      expect(tables["style"]!["button"]).toEqual({ $type: "style", $name: "button", background_color: "red" });
    }
  });
});

describe("several blocks on one definition", () => {
  test("apply in script order", () => {
    for (const tables of bothTables(`override ware.lamp {
  price = 8
  label = "first"
}

${WARES}
replace ware.lamp {
  size {
    width = 2
  }
}

override ware.lamp {
  size {
    height = 3
  }
}
`)) {
      expect(without(tables, "ware", "lamp")).toEqual({
        price: 1,
        label: "ware",
        size: { width: 2, height: 3 },
        tags: ["plain"],
      });
    }
  });
});

const treeText = (program: SparkProgram, type: string, name: string): string =>
  JSON.stringify((program.context as Tables)[type]![name]);

const HUD = `layout hud {
  row {
    text "a"
  }
}
`;

const REPLACED_HUD = `replace layout hud {
  column {
    text "b"
  }
}
`;

const PANEL = `component panel(label) {
  column {
    text label
  }
}
`;

describe("replace on layouts and components", () => {
  const cases = [
    { header: "layout main", type: "layout", name: "main", holds: 'text "New"' },
    { header: "layout dialogue", type: "layout", name: "dialogue", holds: 'text "New"' },
    { header: "layout textbox", type: "layout", name: "textbox", holds: "slot { dialogue | action }" },
  ];
  for (const { header, type, name, holds } of cases) {
    test(`${header} becomes the new tree`, () => {
      const plain = compile("");
      const program = compile(`replace ${header} {
  column {
    ${holds}
  }
}
`);
      expect(errorsOf(program)).toEqual([]);
      expect(warningsOf(program)).toEqual([]);
      expect(treeText(program, type, name)).not.toBe(treeText(plain, type, name));
      expect(treeText(program, type, name)).toContain("column");
      expect(JSON.stringify(program.sparkle)).not.toBe(JSON.stringify(plain.sparkle));
    });
  }

  test("a component of another file, with its parameters", () => {
    const program = compile(
      `replace component panel(label) {
  row {
    text label
  }
}
`,
      PANEL,
    );
    expect(errorsOf(program)).toEqual([]);
    expect(warningsOf(program)).toEqual([]);
    expect(treeText(program, "component", "panel")).toContain("row");
    expect(treeText(program, "component", "panel")).not.toContain("column");
  });
});

describe("rejected forms warn and change nothing", () => {
  const same = (block: string) => {
    const plain = compile(WARES);
    const program = compile(`${WARES}
${block}`);
    expect(errorsOf(program)).toEqual([]);
    expect(program.context).toEqual(plain.context);
    expect(tablesOf(program).live).toEqual(tablesOf(plain).live);
    return warningsOf(program).map(([, message]) => message);
  };
  const tree = (header: string) =>
    same(`${header} {
  column {
  }
}
`);
  const price = (header: string) =>
    same(`${header} {
  price = 3
}
`);

  for (const [kind, name] of [
    ["layout", "main"],
    ["component", "card"],
  ] as const) {
    test(`override on a ${kind}`, () => {
      const refusal = [coded("merged-element", { kind, name })];
      expect(tree(`override ${kind} ${name}`)).toEqual(refusal);
      expect(tree(`override ${kind}.${name}`)).toEqual(refusal);
    });
  }

  test("replace with a dotted layout", () => {
    expect(tree("replace layout.main")).toEqual([coded("misread-replace-header", { kind: "layout", name: "main" })]);
  });

  test("a path target", () => {
    expect(price("override ware.lamp.size")).toEqual([coded("path-in-amend-header", { mode: "override", kind: "ware", name: "lamp", blocks: "size { … }" })]);
  });

  test("replace on a kind", () => {
    const [message, ...rest] = price("replace ware");
    expect(rest).toEqual([]);
    expect(message).toBe(coded("amend-header", { kind: "ware" }));
  });

  test("an unknown name, with a suggestion", () => {
    expect(price("override config.asets")).toEqual([coded("amend-target-with-match", { name: "asets", kind: "config", match: "assets" })]);
    expect(price("replace ware.lmp")).toEqual([coded("amend-target-with-match", { name: "lmp", kind: "ware", match: "lamp" })]);
    expect(tree("replace layout mian")).toEqual([coded("amend-target-with-match", { name: "mian", kind: "layout", match: "main" })]);
    expect(price("override style.buton")).toEqual([coded("amend-target-with-match", { name: "buton", kind: "style", match: "button" })]);
  });

  test("an unknown kind", () => {
    expect(price("override wares")).toEqual([
      coded("unknown-override-kind-with-match", { kind: "wares", match: "ware" }),
    ]);
  });
});

describe("the property check", () => {
  const messages = (block: string) => {
    const program = compile(`${WARES}
${block}`);
    expect(errorsOf(program)).toEqual([]);
    return warningsOf(program).map(([, message]) => message);
  };

  for (const header of ["override ware.lamp", "replace ware.lamp", "override ware"]) {
    test(`${header} reports an unknown property and accepts a declared one`, () => {
      const found = messages(`${header} {
  prise = 3
}
`);
      expect(found).toHaveLength(1);
      expect(found[0]).toContain("prise");
      expect(
        messages(`${header} {
  declare glow = 3
}
`),
      ).toEqual([]);
    });
  }

  test("a name the changed definition declared needs no second declare", () => {
    for (const mode of ["override", "replace"]) {
      expect(
        messages(`define ware.torch {
  declare glow = 1
}

${mode} ware.torch {
  glow = 2
}
`),
      ).toEqual([]);
    }
  });

  test("a name only a block declares is still reported in the definition", () => {
    const torch = "define ware.torch {\n  glow = 1\n}\n";
    const plain = messages(torch);
    expect(plain).toEqual([coded("unknown-property", { property: "glow", owner: "ware `torch`", declaration: "glow" })]);
    for (const mode of ["override", "replace"]) {
      expect(messages(`${torch}\n${mode} ware.torch {\n  declare glow = 2\n}\n`), mode).toEqual(plain);
      expect(messages(`${torch}\n${mode} ware.torch {\n  declare gloe = 2\n}\n`), mode).toEqual(plain);
    }
    expect(messages(`${torch}\noverride ware {\n  declare glow = 2\n}\n`)).toEqual([]);
  });
});

describe("without the word", () => {
  test("define on a built-in is an error and changes nothing", () => {
    const program = compile(`define config.ui {
  screen_match_mode = "expand"
}
`);
    expect(errorsOf(program)).toEqual([
      [0, coded("redefined-builtin", { definition: "config `ui`", form: "override config.ui { … }" })],
    ]);
    const untouched = tablesOf(compile(""));
    for (const [from, tables] of Object.entries(publishedTables(program))) {
      expect(tables["config"]!["ui"], from).toEqual(untouched[from as keyof typeof untouched]["config"]!["ui"]);
    }
  });

  test("a layout with a built-in's name is an error and does not take its place", () => {
    const program = compile(`layout main {
  column {
    text "mine"
  }
}
`);
    expect(errorsOf(program)).toEqual([
      [0, coded("redefined-builtin-element", { definition: "layout `main`", form: "replace layout main { … }" })],
    ]);
    expect(treeText(program, "layout", "main")).toBe(treeText(compile(""), "layout", "main"));
  });

  test("both words stay ordinary names in code", () => {
    const program = compile(`
store override = 1
store replace = 2

function swap(first, second)
  local t = { override = second, replace = first }
  t.replace = t.override
  return t.replace + t.override
end

scene code
  & override = swap(override, replace)
  & replace = override
  Now {override}.
  fin
end
`);
    expect(errorsOf(program)).toEqual([]);
    expect(warningsOf(program)).toEqual([]);
  });
});

describe("incremental compiles", () => {
  const expectCold = (session: ReturnType<typeof programSession>) => {
    const fresh = programCompiler({ [MAIN_URI]: session.text }).compile().program;
    const live = (program: SparkProgram) => buildDefinesContext(new ChunkStore().runtimeDefines(program.chunks!));
    expect(session.program.context).toEqual(fresh.context);
    expect(session.program.sparkle).toEqual(fresh.sparkle);
    expect(warningsOf(session.program)).toEqual(warningsOf(fresh));
    expect(errorsOf(session.program)).toEqual(errorsOf(fresh));
    expect(live(session.program)).toEqual(live(fresh));
  };
  const run = (text: string, steps: [string, string][]) => {
    const session = programSession(text);
    for (const [before, after] of steps) {
      session.edit(before, after);
      expectCold(session);
    }
  };

  test("adding, editing and removing a property block and its target match a cold compile", () => {
    const block = (header: string, price: number) => `${header} {
  price = ${price}
}
`;
    run(`${WARES}${SCENE}`, [
      ["scene start", `${block("override ware.lamp", 8)}\nscene start`],
      ["price = 8", "price = 9"],
      ["Hello.", "Hello again."],
      ["override ware.lamp", "replace ware.lamp"],
      ["price = 5", "price = 6"],
      ["define ware.lamp", "define ware.lump"],
      ["define ware.lump", "define ware.lamp"],
      ["replace ware.lamp", "override ware"],
      [block("override ware", 9), ""],
    ]);
  });

  test("adding, editing and removing a layout block match a cold compile", () => {
    run(`${HUD}${SCENE}`, [
      ["scene start", `${REPLACED_HUD}\nscene start`],
      ['text "b"', 'text "c"'],
      ["Hello.", "Hello again."],
      ['text "a"', 'text "z"'],
      ["replace layout hud", "replace layout hod"],
      ["replace layout hod", "replace layout hud"],
      [REPLACED_HUD.replace('"b"', '"c"'), ""],
    ]);
  });

  test("adding, editing and removing a block on a whole kind matches a cold compile", () => {
    const morph = `define morph.nod {
  method = "bend"
  keyframes {
    (from) { head { state = "up" } }
    (to) { head { state = "down" } }
  }
}
`;
    const block = 'override morph {\n  timing { duration = 2 }\n}\n';
    run(`${morph}${SCENE}`, [
      ["scene start", `${block}\nscene start`],
      ["duration = 2", "duration = 3"],
      ["Hello.", "Hello again."],
      ["duration = 3 }", "duration = 3 }\n  speed = 1"],
      ["override morph", "override animation"],
      ["override animation", "override style"],
      ["override style", "override morph"],
      ['method = "bend"', 'method = "trace"'],
      ["  speed = 1\n", ""],
      ["override morph {\n  timing { duration = 3 }\n}\n", ""],
    ]);
  });

  test("a header that is corrected, and a name that becomes a layout, match a cold compile", () => {
    run(`${HUD}${WARES}${SCENE}`, [
      ["scene start", "replace hud {\n  stage\n}\n\nscene start"],
      ["layout hud", "layout hod"],
      ["layout hod", "layout hud"],
      ["replace hud", "replace layout hud"],
      ["replace layout hud", "replace ware lamp"],
      ["replace ware lamp", "replace ware.lamp"],
      ["replace ware.lamp", "replace ware"],
      ["Hello.", "replace the {1} now"],
      ["replace the {1} now", "replace the one now"],
    ]);
  });
});
