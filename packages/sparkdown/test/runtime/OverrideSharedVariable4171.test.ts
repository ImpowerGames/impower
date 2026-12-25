import { describe, expect, test } from "vitest";
import { continueBeats, makeRuntimeStoryFromSource, type RecordingContext } from "./runtimeRecordingHarness";

const lineOf = (declarations: string, line: string, context: RecordingContext) => {
  const { story, errorMessages } = makeRuntimeStoryFromSource(
    `${declarations}
scene start
  ${line}
end
`,
    context,
  );
  const errors = [...errorMessages];
  story.onError = (message: string) => errors.push(message);
  const texts = continueBeats(story).map(({ text }) => text.trim());
  expect(errors).toEqual([]);
  return texts.join("\n");
};

const block = (header: string, field: string) => `${header} {
  ${field}
}
`;

const WARES = `define ware {
  price = 1
  size = { w = 1, h = 1 }
}
define ware.lamp {
  size = { w = 5, h = 6 }
}
define ware.cup {
  size = { w = 8, h = 9 }
}
store extra = { w = 2 }
`;

const SIZES =
  "lamp {ware.lamp.size.w},{ware.lamp.size.h} cup {ware.cup.size.w},{ware.cup.size.h} extra {extra.w},{extra.h}";

const LAMP = block("override ware.lamp", "size = extra");
const CUP = block("override ware.cup", "size = extra");

describe("overriding with a table a variable holds", () => {
  test.for([
    ["two definitions, the first one first", LAMP + CUP, "lamp 2,6 cup 2,9 extra 2,nil"],
    ["two definitions, the second one first", CUP + LAMP, "lamp 2,6 cup 2,9 extra 2,nil"],
    ["one definition", LAMP, "lamp 2,6 cup 8,9 extra 2,nil"],
    [
      "one definition twice",
      LAMP + block("override ware.lamp", "size = { h = 7 }"),
      "lamp 2,7 cup 8,9 extra 2,nil",
    ],
    [
      "one definition replaced, then changed",
      block("replace ware.lamp", "size = extra") + block("override ware.lamp", "size = { h = 7 }"),
      "lamp 2,7 cup 8,9 extra 2,nil",
    ],
  ])("changes only what is listed and leaves the variable alone: %s", ([_name, overrides, expected], context) => {
    expect(lineOf(WARES + overrides!, SIZES, context)).toBe(expected);
  });

  test("leaves a variable alone that a definition was made with", (context) => {
    expect(
      lineOf(
        `store extra = { w = 2 }
${block("define ware", "size = { w = 1, h = 1 }")}${block("define ware.lamp", "size = extra")}${block("override ware.lamp", "size = { h = 7 }")}`,
        "{ware.lamp.size.w},{ware.lamp.size.h} extra {extra.w},{extra.h}",
        context,
      ),
    ).toBe("2,7 extra 2,nil");
  });

  test("leaves a table two levels down alone", (context) => {
    expect(
      lineOf(
        `store deep = { x = 2 }
${block("define ware", "price = 1")}${block("define ware.lamp", "a = { b = { x = 1, y = 3 }, c = 4 }")}${block("override ware.lamp", "a = { b = deep }")}`,
        "{ware.lamp.a.b.x},{ware.lamp.a.b.y},{ware.lamp.a.c} deep {deep.x},{deep.y}",
        context,
      ),
    ).toBe("2,3,4 deep 2,nil");
  });

  test("gives each built-in kind's definition its own values", (context) => {
    expect(
      lineOf(
        `store env = { attack = 0.5 }
${block("define synth.a", "envelope = { attack = 0.1, release = 0.7 }")}${block("define synth.b", "envelope = { attack = 0.2, release = 0.9 }")}${block("override synth.a", "envelope = env")}${block("override synth.b", "envelope = env")}`,
        "a {synth.a.envelope.attack},{synth.a.envelope.release} b {synth.b.envelope.attack},{synth.b.envelope.release} env {env.attack},{env.release}",
        context,
      ),
    ).toBe("a 0.5,0.7 b 0.5,0.9 env 0.5,nil");
  });
});

describe("overriding a whole kind with a table a variable holds", () => {
  test("leaves the variable alone that the kind was defined with", (context) => {
    expect(
      lineOf(
        `store extra = { w = 2 }
${block("define ware", "size = extra")}${block("define ware.lamp", "price = 5")}${block("override ware", "size = { h = 7 }")}`,
        "{ware.size.w},{ware.size.h} lamp {ware.lamp.size.w},{ware.lamp.size.h} extra {extra.w},{extra.h}",
        context,
      ),
    ).toBe("2,7 lamp 2,7 extra 2,nil");
  });

  test("leaves the variable alone that an earlier override gave", (context) => {
    expect(
      lineOf(
        `store extra = { w = 2 }
${block("define ware", "size = { w = 1, h = 1 }")}${block("override ware", "meta = extra")}${block("override ware", "meta = { h = 3 }")}`,
        "{ware.meta.w},{ware.meta.h} extra {extra.w},{extra.h}",
        context,
      ),
    ).toBe("2,3 extra 2,nil");
  });

  test("leaves a table two levels down alone", (context) => {
    expect(
      lineOf(
        `store deep = { x = 2 }
${block("define ware", "a = { b = deep, c = 4 }")}${block("override ware", "a = { b = { y = 3 } }")}`,
        "{ware.a.b.x},{ware.a.b.y},{ware.a.c} deep {deep.x},{deep.y}",
        context,
      ),
    ).toBe("2,3,4 deep 2,nil");
  });

  test("gives a stored field's new values to the kind's definitions", (context) => {
    expect(
      lineOf(
        `store extra = { w = 2 }
${block("define ware", "store size = extra")}${block("define ware.lamp", "price = 5")}${block("define ware.desk as lamp", "price = 6")}${block("override ware", "size = { h = 7 }")}`,
        "lamp {ware.lamp.size.w},{ware.lamp.size.h} desk {ware.desk.size.w},{ware.desk.size.h} extra {extra.w},{extra.h}",
        context,
      ),
    ).toBe("lamp 2,7 desk 2,7 extra 2,nil");
  });

  test("leaves the variable alone when a definition has the field's name", (context) => {
    expect(
      lineOf(
        `store extra = { w = 2 }
${block("define ware", "size = extra")}${block("define ware.size", "price = 5")}${block("define ware.lamp", "price = 6")}${block("override ware", "size = { h = 7 }")}`,
        "lamp {ware.lamp.size.w},{ware.lamp.size.h} extra {extra.w},{extra.h}",
        context,
      ),
    ).toBe("lamp 2,7 extra 2,nil");
  });

  test("leaves the variable alone when a definition has the name of a field only an override gives", (context) => {
    expect(
      lineOf(
        `store extra = { w = 2 }
${block("define ware", "price = 1")}${block("define ware.size", "price = 5")}${block("define ware.lamp", "price = 6")}${block("override ware", "declare size = extra")}${block("override ware", "size = { h = 7 }")}`,
        "lamp {ware.lamp.size.w},{ware.lamp.size.h} extra {extra.w},{extra.h}",
        context,
      ),
    ).toBe("lamp 2,7 extra 2,nil");
  });
});

describe("overriding a field that holds a definition", () => {
  const PAINTS = `define paint {
  shade = 1
  gloss = 2
}
define paint.red {
  shade = 5
  glow = 3
}
function picked()
  return paint.red
end
store favourite = picked()
`;
  const fieldsOf = (name: string) => `{${name}.shade},{${name}.glow},{${name}.gloss}`;

  test.for(["ware", "ware.lamp"])(
    "changes only what is listed and leaves the definition it holds alone: %s",
    (name, context) => {
      const base = name === "ware" ? "" : block("define ware", "price = 1");
      expect(
        lineOf(
          `${PAINTS}${base}${block(`define ${name}`, "size = favourite")}${block(`override ${name}`, "size = { shade = 7 }")}${block(`override ${name}`, "size = { shade = 8 }")}`,
          `${fieldsOf(`${name}.size`)} red ${fieldsOf("paint.red")}`,
          context,
        ),
      ).toBe("8,3,2 red 5,3,2");
    },
  );

  test("leaves another definition of the same kind alone", (context) => {
    expect(
      lineOf(
        `define ware {
  price = 1
}
define ware.lamp {
  price = 5
}
function lamp()
  return ware.lamp
end
store favourite = lamp()
override ware {
  declare best = favourite
}
override ware {
  best = { price = 7 }
}
`,
        "best {ware.best.price} lamp {ware.lamp.price}",
        context,
      ),
    ).toBe("best 7 lamp 5");
  });

  test("keeps the class of an instance the field holds", (context) => {
    expect(
      lineOf(
        `${PAINTS}store mine = new paint()
${block("define ware", "size = mine")}${block("define ware.lamp", "size = mine")}${block("override ware", "size = { shade = 7 }")}${block("override ware.lamp", "size = { shade = 8 }")}`,
        "{ware.size.shade},{ware.size.gloss} lamp {ware.lamp.size.shade},{ware.lamp.size.gloss} mine {mine.shade},{mine.gloss}",
        context,
      ),
    ).toBe("7,2 lamp 8,2 mine 1,2");
  });

  test("keeps the held definition's fields when a definition has the field's name", (context) => {
    expect(
      lineOf(
        `${PAINTS}${block("define ware", "size = favourite")}${block("define ware.size", "price = 5")}${block("define ware.lamp", "price = 6")}${block("override ware", "size = { shade = 7 }")}`,
        `${fieldsOf("ware.lamp.size")} red ${fieldsOf("paint.red")}`,
        context,
      ),
    ).toBe("7,3,2 red 5,3,2");
  });

  test.for(["ware", "ware.lamp"])("takes the class of an instance the override gives: %s", (name, context) => {
    const base = name === "ware" ? "" : block("define ware", "price = 1");
    expect(
      lineOf(
        `${PAINTS}${block("define cloth", "weave = 4")}store mine = new paint()
store other = new cloth()
${base}${block(`define ${name}`, "size = mine")}${block(`override ${name}`, "size = other")}`,
        `{${name}.size.weave},{${name}.size.gloss} mine {mine.weave},{mine.gloss} other {other.weave},{other.gloss}`,
        context,
      ),
    ).toBe("4,nil mine nil,2 other 4,nil");
  });

  test("lists only the fields of the held definition and the override", (context) => {
    expect(
      lineOf(
        `define paint {
  store coats = 1
}
define paint.red {
  store glow = 3
}
function picked()
  return paint.red
end
store favourite = picked()
${block("define ware", "size = favourite")}${block("override ware", "size = { shade = 7 }")}
function names(t)
  local out = {}
  for name in pairs(t) do
    table.insert(out, name)
  end
  table.sort(out)
  return table.concat(out, ",")
end
`,
        "{names(ware.size)}",
        context,
      ),
    ).toBe("coats,glow,shade");
  });
});
