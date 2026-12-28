import { describe, expect, test } from "vitest";
import { buildDefinesContext, compiledStylesOf, declaredStylesOf, mergedStyles } from "../../src/compiler/context";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { ChunkStore } from "../../src/program/ChunkStore";
import { errorsOf, MAIN_URI, programCompiler, scriptFiles, warningsOf } from "../program/programHarness";
import { coded } from "../reportText";

type Tables = Record<string, Record<string, any>>;

const OTHER = "inmemory:///other.sd";

const SCENE = `
scene start
  Hello.
  fin
end
`;

const compile = (text: string, files: unknown[] = []): SparkProgram =>
  programCompiler({}, {
    seedBuiltinsIntoStory: true,
    files: [...scriptFiles({ [MAIN_URI]: text + SCENE }), ...files] as never,
  }).compile().program;

const clean = (text: string, files?: unknown[]): SparkProgram => {
  const program = compile(text, files);
  expect(errorsOf(program)).toEqual([]);
  expect(warningsOf(program)).toEqual([]);
  return program;
};

const live = (program: SparkProgram): Tables =>
  buildDefinesContext(new ChunkStore().runtimeDefines(program.chunks!)) as Tables;

const messagesOf = (program: SparkProgram): string[] => warningsOf(program).map(([, message]) => message);

describe("a morph", () => {
  const BLINK = `define morph.blink {
  blend = "cut"
  timing {
    duration = 0.75
    easing = "linear"
  }
  keyframes {
    (from) { mouth { state = "closed" } }
    (to) { mouth { state = "open" } }
  }
}

define morph.wink as blink {
  blend = "fade"
}
`;
  const timings = (program: SparkProgram) =>
    ["blink", "wink"].map((name) => (program.context as Tables)["morph"]![name].timing);

  test("passes an overridden setting on to the morphs built on it", () => {
    const program = compile(`${BLINK}
override morph.blink {
  timing {
    duration = 0.5
  }
}
`);
    for (const timing of timings(program)) expect(timing).toMatchObject({ duration: 0.5, easing: "linear" });
    expect((program.context as Tables)["morph"]!["wink"].keyframes).toHaveLength(2);
    expect(messagesOf(program)).toEqual(messagesOf(compile(BLINK)));
  });

  test("replaced, passes on only what the new block and the kind set", () => {
    const [plain] = timings(compile("define morph.blink {\n  blend = \"cut\"\n}\ndefine morph.wink as blink {\n}\n"));
    const program = compile(`${BLINK}
replace morph.blink {
  blend = "cut"
}
`);
    expect(timings(program)).toEqual([plain, plain]);
  });

  test("keeps its settings and the recipes built on it when the header cannot be read", () => {
    const plain = compile(BLINK);
    for (const block of [
      'override morph.blink.blend {\n  blend = "fade"\n}',
      "override morph.blink.timing {\n  timing {\n    duration = 0.1\n  }\n}",
      'override morph.blink big {\n  blend = "fade"\n}',
      "replace morph.blink",
    ]) {
      const program = compile(`${BLINK}\n${block}\n`);
      expect(warningsOf(program).length, block).toBe(warningsOf(plain).length + 1);
      expect((program.context as Tables)["morph"], block).toEqual((plain.context as Tables)["morph"]);
      expect(program.morphs, block).toEqual(plain.morphs);
    }
  });
});

describe("a style", () => {
  const styleOf = (program: SparkProgram, name: string) => (program.context as Tables)["style"]![name];

  test("takes a new value and keeps the rest", () => {
    const program = clean(`define style.parcel {
  background_color = "red"
  text_color = "white"
}

override style.parcel {
  background_color = "blue"
}
`);
    const { $type: _type, $name: _name, ...fields } = styleOf(program, "parcel");
    expect(Object.entries(fields).sort()).toEqual([["background_color", "blue"], ["text_color", "white"]]);
  });

  test("keeps, changes and drops values that name a variable", () => {
    const card = `store tint = "red"
store ink = "white"

define style.parcel {
  background_color = tint
  text_color = ink
}
`;
    const own = (program: SparkProgram) => {
      const { $type: _type, $name: _name, ...fields } = live(program)["style"]?.["parcel"] ?? {};
      return fields;
    };
    expect(own(clean(card))).toEqual({ background_color: "red", text_color: "white" });
    expect(own(clean(`${card}
override style.parcel {
  background_color = "blue"
}
`))).toEqual({ text_color: "white" });
    expect(own(clean(`${card}
override style.parcel {
  border_color = tint
}
`))).toEqual({ background_color: "red", text_color: "white", border_color: "red" });
    expect(own(clean(`${card}
replace style.parcel {
  border_color = ink
}
`))).toEqual({ border_color: "white" });
  });

  describe.each(["style", "style.parcel"])("a value of `%s` that a later block writes again", (target) => {
    const name = target.split(".")[1] ?? "$default";
    const BASE = `store tint = "red"
store ink = "white"

define style.parcel {
}
`;
    const block = (word: string, body: string) => `${word} ${target} {
  ${body}
}
`;
    const valuesOf = (...blocks: string[]) => {
      const program = compile([BASE, ...blocks].join("\n"));
      expect(errorsOf(program)).toEqual([]);
      const compiled = (program.context as Tables)["style"]!;
      const own = live(program)["style"] ?? {};
      const written = (style: Record<string, unknown> | undefined) =>
        Object.fromEntries(Object.entries(style ?? {}).filter(([key]) => !key.startsWith("$")));
      return {
        warnings: messagesOf(program),
        compiled: written(compiled[name]),
        live: written(own[name]),
        shown: written(mergedStyles(compiledStylesOf(program), declaredStylesOf(new ChunkStore().runtimeDefines(program.chunks!)) ?? {})[name]),
      };
    };
    const VARIABLE = "color = tint";
    const LITERAL = 'color = "blue"';

    test.each([
      ["define", VARIABLE, LITERAL, "blue"],
      ["define", LITERAL, VARIABLE, "red"],
      ["define", VARIABLE, "color = ink", "white"],
      ["override", VARIABLE, LITERAL, "blue"],
      ["override", LITERAL, VARIABLE, "red"],
      ["override", VARIABLE, "color = ink", "white"],
      ["override", 'text_color = "black"\n  color = tint', LITERAL, "blue"],
    ])("after `%s`: %j, then %j", (word, first, second, color) => {
      const { warnings, ...both } = valuesOf(block(word, first), block("override", second));
      expect(both.shown).toMatchObject({ color });
      expect(warnings).toEqual(word === "define" ? [expect.stringMatching(/^Redefinition of (`style`|style `parcel`), previously defined /)] : []);
      if (!first.includes("\n")) expect({ warnings: [], ...both }).toEqual(valuesOf(block("override", second)));
    });

    test("in a state's block, one property at a time", () => {
      const both = valuesOf(
        block("override", "(@hover) {\n    color = tint\n    border_color = tint\n  }"),
        block("override", '(@hover) {\n    color = "blue"\n  }'),
      );
      expect(both.warnings).toEqual([]);
      expect(both.shown).toMatchObject({ "@hover": { color: "blue", border_color: "red" } });
    });
  });

  test("keeps the styles of the kind when the kind's own values change", () => {
    const program = clean(`store tint = "red"

define style.parcel {
  color = tint
}

override style {
  color = tint
}

override style {
  color = "blue"
}
`);
    expect(live(program)["style"]!["parcel"]).toMatchObject({ color: "red" });
    expect(live(program)["style"]!["$default"]?.["color"]).toBeUndefined();
  });

  test.each([
    ["a variable", "override style {\n  background = tint\n}"],
    ["a literal", 'override style {\n  background = "blue"\n}'],
    ["a variable and then a literal", 'override style {\n  background = tint\n}\noverride style {\n  background = "blue"\n}'],
  ])("keeps a style that has the name of a property the kind sets to %s", (_value, block) => {
    const program = compile(`store tint = "red"
store ink = "white"

define style.background {
  text_color = ink
}

${block}
`);
    expect(errorsOf(program)).toEqual([]);
    expect(live(program)["style"]!["background"]).toMatchObject({ $name: "background", text_color: "white" });
  });

  test("that no definition has gets nothing, a variable's value included", () => {
    const program = compile(`store tint = "red"

override style.crad {
  background_color = tint
}
`);
    expect(messagesOf(program)[0]).toContain("`crad` is not a known style");
    expect(styleOf(program, "crad")).toBeUndefined();
    expect(live(program)["style"]?.["crad"]).toBeUndefined();
  });
});

describe("a kind the author names `view`", () => {
  const HUD = `define view {
  price = 1
  size = 1
}

define view.badge {
  size = 3
}

define view.hud as badge {
  price = 5
}
`;
  const after = (block: string) => {
    const program = clean(`${HUD}\n${block}\n`);
    const { hud } = (program.context as Tables)["view"]!;
    const { main } = (program.context as Tables)["layout"]!;
    return { hud: { price: hud.price, size: hud.size, parent: hud.$extends }, live: live(program)["view"]!["hud"], main };
  };

  test("takes both words, as any other kind does", () => {
    const plain = after("");
    expect(plain.hud).toEqual({ price: 5, size: 3, parent: "badge" });
    const merged = after("override view.hud {\n  price = 9\n}");
    expect(merged.hud).toEqual({ price: 9, size: 3, parent: "badge" });
    expect(merged.live).toMatchObject({ price: 9 });
    const restarted = after("replace view.hud {\n  size = 2\n}");
    expect(restarted.hud).toEqual({ price: 1, size: 2, parent: "badge" });
    expect(after("override view {\n  size = 4\n}\n\nreplace view.badge {\n}").hud).toEqual({ price: 5, size: 4, parent: "badge" });
    expect(plain.main).toMatchObject({ $type: "layout", $name: "main" });
    for (const { main } of [merged, restarted]) expect(main).toEqual(plain.main);
  });

  test("leaves `replace layout` as it was", () => {
    const program = clean(`${HUD}\nreplace layout main {\n  text "hi"\n}\n`);
    expect(JSON.stringify(program.sparkle?.layouts?.["main"])).toContain("hi");
    expect((program.context as Tables)["view"]!["hud"].price).toBe(5);
  });
});

test("an animation's keyframes are replaced whole and its timing merged", () => {
  const program = clean(`override animation.fadein {
  keyframes {
    (from) { opacity = "0.5" }
  }
  timing {
    duration = 2
  }
}
`);
  for (const { fadein } of [(program.context as Tables)["animation"]!, live(program)["animation"]!]) {
    expect(fadein.keyframes).toMatchObject([{ opacity: 0.5 }]);
    expect(fadein.keyframes).toHaveLength(1);
    expect(fadein.timing).toMatchObject({ duration: 2, easing: "linear" });
  }
});

test("a block that changes the defaults of a UI kind is part of the UI the preview refreshes for", () => {
  const blocks = [
    'override animation { timing { easing = "ease-out" } }',
    'override style { text_color = "red" }',
    'override color { declare note = "x" }',
    'override theme { declare note = "x" }',
    "override config { declare note = 1 }",
    'replace style.button { text_color = "red" }',
    "override ware { price = 2 }",
  ];
  expect(compile(`${blocks.join("\n")}\n`).uiSpans).toEqual({
    [MAIN_URI]: [[0, 0], [1, 1], [2, 2], [3, 3], [4, 4], [5, 5]],
  });
});

describe("an unknown type checking mode", () => {
  const modeLines = (text: string): number[] =>
    Object.values(compile(text).diagnostics ?? {})
      .flat()
      .filter(({ code }) => code === "UnknownTypecheckMode")
      .map(({ range }) => range.start.line);
  const DEFINED = 'define config.typecheck {\n  mode = "slow"\n}\n';

  test("is reported where the last block that applies writes it", () => {
    expect(modeLines(DEFINED)).toEqual([1]);
    expect(modeLines(`override config.typecheck {\n  mode = "fast"\n}\n${DEFINED}`)).toEqual([1]);
    expect(modeLines(`${DEFINED}override config.typecheck {\n  mode = "fast"\n}\n`)).toEqual([4]);
  });

  test("is not reported on a header that cannot be read", () => {
    expect(modeLines(`${DEFINED}override config.typecheck.mode {\n  mode = "fast"\n}\n`)).toEqual([1]);
    expect(modeLines(`${DEFINED}replace config.typecheck\n`)).toEqual([1]);
  });

  const reportedIn = (main: string, other: string) => {
    const files = { [MAIN_URI]: main + SCENE, [OTHER]: other };
    const { program } = programCompiler(files, { seedBuiltinsIntoStory: true }).compile();
    return Object.entries(program.diagnostics ?? {}).flatMap(([uri, list]) =>
      list.filter(({ code }) => code === "UnknownTypecheckMode").map(({ range }) => [uri, range.start.line]),
    );
  };
  const modeBlock = (word: string, mode: string) => `${word} config.typecheck {\n  mode = "${mode}"\n}\n`;

  test("is not reported on a mode that a `replace` drops", () => {
    expect(reportedIn(`${DEFINED}replace config.typecheck {\n}\n`, modeBlock("override", "fast"))).toEqual([[OTHER, 1]]);
  });

  test("is reported only in the file whose block sets it", () => {
    expect(reportedIn(modeBlock("define", "strict"), modeBlock("override", "fast"))).toEqual([[OTHER, 1]]);
    expect(reportedIn(modeBlock("override", "fast"), modeBlock("define", "strict"))).toEqual([[MAIN_URI, 1]]);
    expect(reportedIn(modeBlock("override", "strict"), modeBlock("override", "fast"))).toEqual([[OTHER, 1]]);
    expect(reportedIn(modeBlock("override", "fast"), modeBlock("override", "strict"))).toEqual([]);
  });
});

describe("a picture that comes from a file", () => {
  const picture = { uri: "inmemory:///fern.png", type: "image", name: "fern", ext: "png", src: "/fern.png", version: 1 };
  const TINT = 'override image.fern {\n  declare tint = "green"\n  src = "/other.png"\n}\n';
  const GLOW = 'replace image.fern {\n  declare glow = "soft"\n}\n';
  const fernAfter = (text: string) => {
    const program = compile(text, [picture]);
    expect(errorsOf(program)).toEqual([]);
    const { src, tint, glow } = (program.context as Tables)["image"]!["fern"];
    return { src, tint, glow };
  };

  test("keeps its source when a block does not write one", () => {
    expect(fernAfter('override image.fern {\n  declare tint = "green"\n}\n')).toEqual({ src: "/fern.png", tint: "green" });
  });

  test("starts again from the file when it is replaced", () => {
    expect(fernAfter(TINT + GLOW)).toEqual({ src: "/fern.png", glow: "soft" });
    expect(fernAfter(GLOW + TINT)).toEqual({ src: "/other.png", glow: "soft", tint: "green" });
    expect(fernAfter(TINT + GLOW + TINT)).toEqual({ src: "/other.png", glow: "soft", tint: "green" });
  });
});

test("an unknown style takes nothing, also when the built-ins are not seeded", () => {
  const text = ['store tint = "red"', 'define style.crate {\n  text_color = "white"\n}'].concat(
    ["crad", "crate"].map((name) => `override style.${name} {\n  background_color = tint\n}`),
  );
  const { program } = programCompiler({ [MAIN_URI]: text.join("\n") + SCENE }, { useBuiltinsPrelude: false }).compile();
  expect(live(program)["style"]!["crad"]).toBeUndefined();
  expect(live(program)["style"]!["crate"]).toMatchObject({ background_color: "red" });
});

describe("a whole kind", () => {
  const FAMILY = `store span = 3
store tint = "red"

define animation.box {
}

define style.box {
}

define theme.box {
}

define framing.box {
}

define morph.box {
  method = "bend"
  keyframes {
    (from) { mouth { state = "closed" } }
    (to) { mouth { state = "open" } }
  }
}

define texteffect.box {
}
`;
  const changedOf = (tables: Tables, before: Tables, kind: string, name: string) =>
    Object.fromEntries(
      Object.entries(tables[kind]?.[name] ?? {}).filter(
        ([key, value]) => !key.startsWith("$") && JSON.stringify(value) !== JSON.stringify(before[kind]?.[name]?.[key]),
      ),
    );

  test.each([
    ["animation", "keyframes {\n    (from) { opacity = 0 }\n    (to) { opacity = 1 }\n  }", "changes"],
    ["animation", 'timing { duration = 2, easing = "ease" }', "changes"],
    ["animation", "timing { duration = span }", "changes"],
    ["animation", "declare speed = 3", "changes"],
    ["animation", "speed = 3", "reports"],
    ["style", "(@hover) { opacity = 0.5 }", "changes"],
    ["style", "color = tint", "changes"],
    ["style", 'width = 4\n  color = "blue"', "changes"],
    ["style", 'store color = "red"', "reports"],
    ["style", 'image_slice = "-5"', "reports"],
    ["style", "wobble = 1", "changes"],
    ["style", "cost() return 1 end", "reports"],
    ["theme", "breakpoints { sm = 100 }", "changes"],
    ["theme", "declare note = tint", "changes"],
    ["theme", "store note = 1", "reports"],
    ["framing", 'zoom = 2\n  x = "60%"', "changes"],
    ["framing", "zoom = -2", "reports"],
    ["framing", "speed = 2", "reports"],
    ["morph", "timing { duration = 2 }", "changes"],
    ["morph", 'blend = "nope"', "reports"],
    ["morph", "speed = 2", "reports"],
    ["texteffect", "timing { duration = 2 }", "changes"],
    ["texteffect", "keyframes {\n    (from) { opacity = 0 }\n    (to) { opacity = 1 }\n  }", "changes"],
    ["texteffect", "speed = 2", "reports"],
  ])("`override %s` reads `%s` as a block on one definition does", (kind, body, does) => {
    const before = compile(FAMILY);
    const read = (target: string, name: string) => {
      const program = compile(`${FAMILY}\noverride ${target} {\n  ${body}\n}\n`);
      const ownerless = (message: unknown) => String(message).replaceAll(/ `box`|\.box\b/g, "");
      return {
        compiled: changedOf(program.context as Tables, before.context as Tables, kind, name),
        live: changedOf(live(program), live(before), kind, name),
        reports: [...errorsOf(program), ...warningsOf(program)].map(([line, message]) => [line, ownerless(message)]),
      };
    };
    const whole = read(kind, "$default");
    expect(whole).toEqual(read(`${kind}.box`, "box"));
    const reportsBefore = errorsOf(before).length + warningsOf(before).length;
    if (does === "reports") expect(whole.reports.length).toBeGreaterThan(reportsBefore);
    else expect([whole.compiled, whole.live, whole.reports.length]).not.toEqual([{}, {}, reportsBefore]);
  });

  test("gives its keyframes, states and settings to the definitions of the kind", () => {
    const tables = compile(`${FAMILY}
override animation {
  keyframes {
    (from) { opacity = 0 }
    (to) { opacity = 1 }
  }
}

override style {
  (@hover) { opacity = 0.5 }
}

override morph {
  timing { duration = 2 }
}
`).context as Tables;
    for (const name of ["$default", "box"]) {
      expect(tables["animation"]![name].keyframes, name).toEqual([{ opacity: 0, offset: 0 }, { opacity: 1, offset: 1 }]);
      expect(tables["style"]![name]["@hover"], name).toEqual({ opacity: "0.5" });
    }
    expect(tables["morph"]!["box"].timing).toMatchObject({ duration: 2 });
  });
});

describe("a header or body that cannot be used", () => {
  const LAMP = "define ware {\n  price = 1\n}\n\ndefine ware.lamp {\n  price = 5\n}\n\ndefine ware.rug as lamp {\n}\n\ncomponent tile {\n  text \"tile\"\n}\n";

  test("`as` is reported unless it is the parent the definition has", () => {
    const [message, ...rest] = messagesOf(compile(`${LAMP}\noverride ware.lamp as rug {\n  price = 6\n}\n`));
    expect(rest).toEqual([]);
    expect(message).toContain("`as rug` does nothing here");
    clean(`${LAMP}\noverride ware.rug as lamp {\n  price = 6\n}\n`);
  });

  describe.each(["override", "replace"])("a written `as` after `%s`", (word) => {
    const FAMILY = `store span = 1

define ware {
  price = 1
}

define ware.stand {
  declare shade = "tin"
}

define ware.crate {
  price = 9
}

define ware.lamp as stand {
  price = 5
}

define ware.rug {
  price = 6
}

define style.plain_box {
  color = "blue"
}

define style.framed_box as plain_box {
  height = 4
}

define style.other_box {
  color = "red"
}
`;

    test.each([
      ["ware.lamp", "crate", "price = 7", "stand"],
      ["ware.rug", "crate", "price = 7", undefined],
      ["style.framed_box", "other_box", "width = span", "plain_box"],
      ["style.plain_box", "other_box", "width = span", undefined],
      ["style.button", "other_box", "width = span", undefined],
    ])("changes nothing on `%s`", (target, parent, property, kept) => {
      const [type, name] = target.split(".") as [string, string];
      const block = (header: string) => compile(`${FAMILY}\n${word} ${header} {\n  ${property}\n}\n`);
      const written = block(`${target} as ${parent}`);
      const plain = block(target);
      expect(messagesOf(written)).toEqual([expect.stringContaining(`as ${parent}`)]);
      expect(messagesOf(plain)).toEqual([]);
      expect((written.context as Tables)[type]![name]).toEqual((plain.context as Tables)[type]![name]);
      expect(live(plain)[type]![name]).toBeDefined();
      expect(live(written)[type]![name]).toEqual(live(plain)[type]![name]);
      expect((written.context as Tables)[type]![name].$extends).toBe(kept);
    });
  });

  test("a block inside a scene is reported as a `define` there is", () => {
    for (const word of ["define", "override", "replace"]) {
      const program = compile(`${LAMP}
scene shop
  ${word} ware.lamp {
    price = 9
  }
  fin
end
`);
      expect(errorsOf(program).map(([, message]) => message)).toContain(coded("definition-inside-flow", { keyword: word }));
    }
  });

  test.each(["override", "replace"])("`%s` inside a function or a method is refused and changes nothing", (word) => {
    const plain = compile(LAMP);
    const refused = `'${word}' is a top-level declaration and cannot be written inside a function`;
    for (const value of ["9", "a", "v", "{ width = a }"]) {
      for (const target of word === "override" ? ["ware.lamp", "ware"] : ["ware.lamp"]) {
        const body = ["local a = v", `${word} ${target} {`, `  price = ${value}`, "}", "return a"].map((line) => `  ${line}`);
        const inFunction = compile([LAMP, "function shop(v)", ...body, "end", ""].join("\n"));
        const inMethod = compile([LAMP, "define saw {", "function shop(v)", ...body, "end", "}", ""].join("\n"));
        for (const program of [inFunction, inMethod]) {
          expect(errorsOf(program).map(([, message]) => message)).toEqual([refused]);
          expect((program.context as Tables)["ware"]).toEqual((plain.context as Tables)["ware"]);
          expect(live(program)["ware"]).toEqual(live(plain)["ware"]);
        }
      }
    }
  });

  test.each(["override", "replace"])("`...` in a table of `%s` is reported as in a `define`", (word) => {
    const bodyOf = (header: string) => `${LAMP}\n${header} {\n  declare sizes = { ... }\n}\n`;
    const [reported] = messagesOf(compile(bodyOf("define ware.lantern")));
    expect(reported).toContain("`...` opens a block, not a table");
    expect(messagesOf(compile(bodyOf(`${word} ware.lamp`)))).toEqual([reported]);
  });

  describe("warns with the form to write and changes nothing", () => {
    const plain = compile(LAMP);
    const goesInBraces = (word: string, target: string) =>
      coded("unbraced-amend-body", { mode: word, form: `${word} ${target} { … }` });
    const readPast = (read: string, form: string) =>
      coded("unread-amend-header", { mode: read.split(" ")[0]!, header: read, form: `${form} { … }` });

    test.each([
      ["override ware lamp {\n  price = 9\n}", readPast("override ware", "override ware.lamp")],
      ["override ware lamp { price = 9 }", readPast("override ware", "override ware.lamp")],
      ["replace ware lamp {\n  price = 9\n}", readPast("replace ware", "replace ware.lamp")],
      ['override style button {\n  color = "red"\n}', readPast("override style", "override style.button")],
      ["override ware.lamp big {\n  price = 9\n}", readPast("override ware.lamp", "override ware.lamp")],
      ["replace layout main big {\n  stage\n}", readPast("replace layout main", "replace layout main")],
      ["replace layout mian big {\n  stage\n}", readPast("replace layout mian", "replace layout mian")],
      ["replace ware { prise = 9 }", "`replace` takes one definition, not a whole kind. Write `replace ware.NAME { … }`"],
      ["replace animation { target = 9 }", "`replace` takes one definition, not a whole kind. Write `replace animation.NAME { … }`"],
      ["replace waer {\n  price = 9\n}", "`waer` is not a known kind of definition. Did you mean `ware`? `replace` takes a definition, as `replace KIND.NAME { … }`"],
      ["replace zzqx { price = 9 }", "`zzqx` is not a known kind of definition. `replace` takes a definition, as `replace KIND.NAME { … }`"],
      ["replace main {\n  stage\n}", /^`main` is a layout\. .*`replace layout main \{ … \}`\.$/],
      ['replace tile { text "hi" }', /^`tile` is a component\. .*`replace component tile \{ … \}`\.$/],
      ["override main { price = 9 }", /^`main` is a layout, and a layout can't be merged\. .*`replace layout main \{ … \}`\.$/],
      ["override ware as lamp { prise = 9 }", coded("parent-on-whole-kind", { kind: "ware" })],
      ["override ware.lapm", goesInBraces("override", "ware.lapm")],
      ["override ware. { price = 9 }", coded("unnamed-amendment", { mode: "override", kind: "ware" })],
      ["override ware. {\n  price = 9\n}", coded("unnamed-amendment", { mode: "override", kind: "ware" })],
      ["override ware.lamp.size.deep {\n  price = 9\n}", coded("path-in-amend-header", { mode: "override", kind: "ware", name: "lamp", blocks: "size { deep { … } }" })],
      ["override ware as lamp {\n  price = 9\n}", coded("parent-on-whole-kind", { kind: "ware" })],
      ["override define ware.lamp { price = 9 }", coded("define-in-amend-header", { mode: "override", target: "ware.lamp" })],
      ['replace layout { text "hi" }', coded("misread-replace-header", { kind: "layout", name: "NAME" })],
      ['replace layout {\n  text "hi"\n}', coded("misread-replace-header", { kind: "layout", name: "NAME" })],
      ["override ware.lamp", goesInBraces("override", "ware.lamp")],
      ["replace ware.lamp", goesInBraces("replace", "ware.lamp")],
      ["replace style.button\n{\n}", goesInBraces("replace", "style.button")],
      ["replace layout main", goesInBraces("replace", "layout main")],
    ])("%j", (block, message) => {
      const program = compile(`${LAMP}\n${block}\n`);
      expect(errorsOf(program)).toEqual([]);
      expect(messagesOf(program)).toEqual([typeof message === "string" ? expect.stringContaining(message) : expect.stringMatching(message)]);
      expect(program.context).toEqual(plain.context);
      expect(program.sparkle).toEqual(plain.sparkle);
      expect(live(program)).toEqual(live(plain));
    });
  });

  test("a body on the header's line reads as it does on a line of its own", () => {
    for (const member of [
      "price = 9",
      "price = 9, shade = 1",
      "price: number = 9",
      "price",
      "price { width = 9 }",
      "名 = 9",
      "store price = 9",
      "const price = 9",
      "local price = 9",
      "read price = 9",
      "write price = 9",
      "store read price = 9",
      "read = 9",
      "write = 9",
      "declare note = 9",
      "declare note: number = 9",
      "declare 名 = 9",
      "declare size { width = 9 }",
      "declare (note) = 9",
      "declare = 9",
      "(price) = 9",
      "(price) { width = 9 }",
      '["price"] = 9',
      "[1] = 9",
      "price --[[ now ]] = 9",
      "--[[ now ]] price = 9",
      "; price = 9",
      "...",
      "... price = 9",
      ".5",
      "9",
      '"price"',
      '{ price = 9 }',
      "{ }",
      "",
      "function cost() return 9 end",
      "store function cost() return 9 end",
      "@native function cost() return 9 end",
      "cost() return 9 end",
      "cost() end",
      "cost(); return 9 end",
      "cost():number return 9 end",
      "cost(): number return 9 end",
      "cost(more, less) return more end",
      "cost(more: (number) -> number): number return more(9) end",
      "cost()",
      "cost() and care",
      "care and cost()",
      "read == 1",
      "price == 9",
      "price.width = 9",
      "price-width = 9",
      "not price",
      "return 9",
      "#price",
      "price..care",
    ]) {
      const readOf = (block: string) => {
        const program = compile(`${LAMP}\n${block}\n`);
        const reports = [...errorsOf(program), ...warningsOf(program)].map(([, message]) => message).sort();
        return { context: program.context, live: live(program), reports };
      };
      const oneLine = readOf(`override ware { ${member} }`);
      expect(oneLine, member).toEqual(readOf(`override ware {\n  ${member}\n}`));
      expect(oneLine.reports.join(), member).not.toContain("top-level-statement");
    }
    expect(errorsOf(compile(`${LAMP}\noverride ware { @hover = 9 }\n`)).map(([, message]) => message)).toEqual([
      expect.stringContaining("Expected a field here"),
    ]);
    expect((clean(`${LAMP}\noverride ware.lamp { store price = 9 }\n`).context as Tables)["ware"]!["lamp"].price).toBe(9);
  });

  describe("a line in a scene that begins with either word", () => {
    const reportsOf = (line: string) => {
      const program = compile(`store care = "care"\nstore amount = 1\n\nscene shop\n  ${line}\n  fin\nend\n`);
      return [...errorsOf(program), ...warningsOf(program)];
    };

    test.each([
      "replace component hero a day",
      "replace layout main a bit",
      "replace layout after layout with care",
      "replace the lamp",
      "replace the well-known lamp",
      "replace the lamp -- {care}",
      "replace the lamp // {care}",
      "replace the lamp // the {care}",
      "replace the lamp//",
      "replace the well-// {care}",
      "replace the lamp /* {care} */",
      "override the lamp // {care}",
      "replace layout after layout // {care}",
      "replace the lamp's shade",
      "override it all",
    ])("is story text when no brace follows the name: %s", (line) => {
      expect(reportsOf(line)).toEqual([]);
    });

    test.each([
      "replace the {care}",
      "replace the {care} now",
      "replace the well-{care}",
      "replace component hero a {care} day",
      "replace layout after layout with {care}",
      "replace item {amount == 1}",
      "replace the {.5}",
      "override the {care} now",
      "override the item {care}",
      "replace the and/or {care}",
      "replace the http://{care}",
      "replace the lamp {care} // now",
      "override ware.lamp {}",
      "replace layout main { stage }",
    ])("is one misplaced declaration when a brace does: %s", (line) => {
      const [word] = line.split(" ") as [string];
      const reports = reportsOf(line);
      const misplaced = [4, coded("definition-inside-flow", { keyword: word })];
      expect(reports.filter(([, message]) => message === misplaced[1])).toEqual([misplaced]);
      const defined = reportsOf(line.replace(word, "define")).map(([, message]) => message);
      for (const [, message] of reports) expect([misplaced[1], ...defined]).toContain(message);
    });
  });

  test("a missing brace is a warning that names the word that was written", () => {
    const program = compile(`${LAMP}\noverride ware.lamp {\n  price = 9\n`);
    expect(messagesOf(program).some((message) => message.startsWith("This `override` is missing its closing"))).toBe(true);
  });
});
