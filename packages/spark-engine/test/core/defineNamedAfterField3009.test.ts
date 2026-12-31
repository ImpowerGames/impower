import { describe, expect, test } from "vitest";
import { buildDefinesContext } from "@impower/sparkdown/src/compiler/context";
import { compileProgram, programDefinesOf } from "../harness/compileProgram";
import { createHarness } from "../ui/harness/uiTestHarness";

const SCENE = `
scene start
  Hello.
end
`;

type Structs = Record<string, Record<string, any>>;

const contextsOf = (source: string): { runtime: Structs; compiled: Structs } => {
  const program = compileProgram(`${source}${SCENE}`, { seedBuiltinsIntoStory: true });
  return {
    runtime: buildDefinesContext(programDefinesOf(program)) as Structs,
    compiled: program.context as Structs,
  };
};

const fieldsOf = (struct: Record<string, any> | undefined) =>
  Object.fromEntries(Object.entries(struct ?? {}).filter(([key]) => !key.startsWith("$")));

describe("a define named after a field of its type", () => {
  test("every builtin type keeps all of its fields when each of them names a define", () => {
    const builtin = contextsOf("").runtime;
    const kinds = Object.keys(builtin).filter(
      (type) => Object.keys(fieldsOf(builtin[type]!["$default"])).length > 0,
    );
    expect(kinds).toEqual(expect.arrayContaining(["synth", "ease", "typewriter", "audio", "font"]));
    const named = kinds.flatMap((type) =>
      Object.keys(fieldsOf(builtin[type]!["$default"])).map((field) => ({ type, field })),
    );
    const { runtime } = contextsOf(
      named.map(({ type, field }) => `define ${type}.${field} {\n}\n`).join("\n"),
    );
    for (const type of kinds) {
      expect({ type, fields: fieldsOf(runtime[type]!["$default"]) }).toEqual({
        type,
        fields: fieldsOf(builtin[type]!["$default"]),
      });
    }
    for (const { type, field } of named) {
      expect(runtime[type]![field]).toMatchObject({ $type: type, $name: field });
    }
  }, 120_000);

  test.each(["envelope", "pitch", "ring", "vibrato", "tremolo"])(
    "a synth named %s leaves that field on the synths that inherit it",
    (field) => {
      const { runtime } = contextsOf(`define synth.unison {
  volume = 0.25
}

define synth.${field} {
  volume = 0.75
}
`);
      const expected = contextsOf("").runtime["synth"]!["$default"]![field];
      expect(expected).toBeDefined();
      expect(runtime["synth"]!["$default"]![field]).toEqual(expected);
      expect(runtime["synth"]!["unison"]![field]).toEqual(expected);
      expect(runtime["synth"]![field]![field]).toEqual(expected);
      expect(runtime["synth"]![field]!["volume"]).toBe(0.75);
    },
    120_000,
  );

  test("restating the field on the type changes the default and not the define of that name", () => {
    const { runtime } = contextsOf(`define synth.ring {
  volume = 0.75
}

override synth {
  ring = { rate = 5, shape = "square" }
}
`);
    const synth = runtime["synth"]!;
    expect(synth["$default"]!["ring"]).toMatchObject({ on: false, rate: 5, shape: "square" });
    expect(synth["ring"]).toMatchObject({ volume: 0.75, shape: "triangle" });
    expect(synth["ring"]).not.toHaveProperty("rate");
  }, 120_000);

  test.each([
    ["before", (type: string, members: string) => `${type}\n${members}`],
    ["after", (type: string, members: string) => `${members}\n${type}`],
  ])("an author's type written %s its defines gives them its fields", (_order, join) => {
    const { runtime, compiled } = contextsOf(
      join(
        `define widget {
  size = { w = 1, h = 2 }
  tone = 4
}
`,
        `define widget.size {
  mine = 1
}

define widget.tone {
}

define widget.other {
}
`,
      ),
    );
    const fields = { size: { w: 1, h: 2 }, tone: 4 };
    for (const context of [runtime, compiled]) {
      expect(fieldsOf(context["widget"]!["$default"])).toEqual(fields);
      expect(context["widget"]!["other"]).toMatchObject(fields);
      expect(fieldsOf(context["widget"]!["size"])).toEqual({ ...fields, mine: 1 });
      expect(context["widget"]!["tone"]).toMatchObject(fields);
    }
  });

  test("overriding the field on the type changes the default and not the define of that name", () => {
    const { runtime } = contextsOf(`define synth.ring {
  volume = 0.75
}

override synth {
  ring = { rate = 5 }
}
`);
    const synth = runtime["synth"]!;
    expect(synth["$default"]!["ring"]).toMatchObject({ on: false, rate: 5 });
    expect(synth["ring"]).toMatchObject({ volume: 0.75 });
    expect(synth["ring"]).not.toHaveProperty("rate");
  }, 120_000);

  test.each([
    ["sets", ""],
    ["changes", `override style {
  color = first
}
`],
  ])("an override of the style defaults %s a property that names a style", (_does, defaults) => {
    const { runtime } = contextsOf(`store first = "red"
store second = "blue"
store ink = "white"

${defaults}
component color {
  text "Hi"
}

define style.color {
  text_color = ink
}

component other {
  text "Hi"
}

define style.other {
  text_color = ink
}

override style {
  color = second
}
`);
    const style = runtime["style"]!;
    expect(style["$default"]).toMatchObject({ color: "blue" });
    expect(style["color"]).toMatchObject({ text_color: "white" });
    expect(style["other"]).toMatchObject({ text_color: "white" });
  }, 120_000);

  test("the other spelling of a property in an override of the style defaults takes the place of one that names a style", () => {
    const respelled = (member: string) =>
      contextsOf(`store first = 4
store second = 8

override style {
  padding_left = first
}

${member}
override style {
  ["padding-left"] = second
}
`).runtime["style"]!["$default"];
    const plain = respelled("");
    expect(plain).toMatchObject({ "padding-left": 8 });
    expect(plain).not.toHaveProperty("padding_left");
    expect(respelled(`component padding_left {
  text "Hi"
}

define style.padding_left {
  margin = second
}
`)).toEqual(plain);
  }, 120_000);

  test("a game whose ease is named `parameters` starts", async () => {
    const start = async () => {
      const harness = createHarness(`define ease.parameters {
  method = "linear"
}
${SCENE}`);
      await harness.ready;
      return harness.game.context["ease"]?.["$default"]?.["parameters"] !== undefined;
    };
    expect(await start().catch((error: unknown) => String(error))).toBe(true);
  }, 120_000);
});
