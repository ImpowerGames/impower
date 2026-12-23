import { describe, expect, test } from "vitest";
import { buildDefinesContext } from "../../src/compiler/context/buildContextFromStory";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { ChunkStore } from "../../src/program/ChunkStore";
import { errorsOf, MAIN_URI, programCompiler, scriptFiles, warningsOf } from "../program/programHarness";

type Tables = Record<string, Record<string, any>>;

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

test("a file keeps its source when its picture is overridden", () => {
  const picture = { uri: "inmemory:///fern.png", type: "image", name: "fern", ext: "png", src: "/fern.png", version: 1 };
  const program = compile("override image.fern {\n  declare tint = \"green\"\n}\n", [picture]);
  expect(errorsOf(program)).toEqual([]);
  expect((program.context as Tables)["image"]!["fern"]).toMatchObject({ src: "/fern.png", tint: "green" });
});

describe("a header or body that cannot be used", () => {
  const LAMP = "define ware {\n  price = 1\n}\n\ndefine ware.lamp {\n  price = 5\n}\n\ndefine ware.rug as lamp {\n}\n";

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
      expect(errorsOf(program).map(([, message]) => message)).toContain(`${word} must be at the top level`);
    }
  });

  describe("warns with the form to write and changes nothing", () => {
    const plain = compile(LAMP);
    const goesInBraces = (word: string, target: string) =>
      `The body of this \`${word}\` goes in braces that open on its header line: \`${word} ${target} { … }\`.`;
    const readPast = (read: string, form: string) =>
      `cannot be read past \`${read}\`. Write \`${form} { … }\`, with its body inside the braces.`;

    test.each([
      ["override ware lamp {\n  price = 9\n}", readPast("override ware", "override ware.lamp")],
      ["override ware lamp { price = 9 }", readPast("override ware", "override ware.lamp")],
      ["replace ware lamp {\n  price = 9\n}", readPast("replace ware", "replace ware.lamp")],
      ['override style button {\n  color = "red"\n}', readPast("override style", "override style.button")],
      ["override ware.lamp big {\n  price = 9\n}", readPast("override ware.lamp", "override ware.lamp")],
      ["replace layout main big {\n  stage\n}", readPast("replace layout main", "replace layout main")],
      ["override ware. { price = 9 }", "has no name after `ware.`: write `override ware.NAME { … }`."],
      ["override ware. {\n  price = 9\n}", "has no name after `ware.`: write `override ware.NAME { … }`."],
      ["override ware.lamp.size.deep {\n  price = 9\n}", "Write `override ware.lamp { size { deep { … } } }`."],
      ["override ware as lamp {\n  price = 9\n}", "Write `override ware { … }`."],
      ["override define ware.lamp { price = 9 }", "`override` takes the place of `define`. Write `override ware.lamp { … }`."],
      ['replace layout { text "hi" }', "Write `replace layout NAME { … }`."],
      ['replace layout {\n  text "hi"\n}', "Write `replace layout NAME { … }`."],
      ["override ware.lamp", goesInBraces("override", "ware.lamp")],
      ["replace ware.lamp", goesInBraces("replace", "ware.lamp")],
      ["replace style.button\n{\n}", goesInBraces("replace", "style.button")],
      ["replace layout main", goesInBraces("replace", "layout main")],
      ["replace layout main as chat", goesInBraces("replace", "layout main")],
      ["replace screen textbox", goesInBraces("replace", "screen textbox")],
    ])("%j", (block, message) => {
      const program = compile(`${LAMP}\n${block}\n`);
      expect(errorsOf(program)).toEqual([]);
      expect(messagesOf(program)).toEqual([expect.stringContaining(message)]);
      expect(program.context).toEqual(plain.context);
      expect(program.sparkle).toEqual(plain.sparkle);
      expect(live(program)).toEqual(live(plain));
    });
  });

  test("story text that begins with either word stays story text", () => {
    for (const line of [
      "replace component hero a day",
      "replace layout main a bit",
      "replace layout after layout with {care}",
      'replace item {if amount == 1 then "a" else "b"}',
      "replace item {amount == 1}",
      "replace the {care}",
      "override it all",
    ]) {
      const program = compile(`store care = "care"\nstore amount = 1\n\nscene shop\n  ${line}\n  fin\nend\n`);
      expect([...errorsOf(program), ...warningsOf(program)], line).toEqual([]);
    }
  });

  test("a missing brace is a warning that names the word that was written", () => {
    const program = compile(`${LAMP}\noverride ware.lamp {\n  price = 9\n`);
    expect(messagesOf(program).some((message) => message.startsWith("This `override` is missing its closing"))).toBe(true);
  });
});
