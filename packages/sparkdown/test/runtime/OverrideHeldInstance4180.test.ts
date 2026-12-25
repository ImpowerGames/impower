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

const block = (header: string, ...fields: string[]) => `${header} {
${fields.map((field) => `  ${field}\n`).join("")}}
`;

const kind = (size: string, price: string) => block("define ware", `${size} = { w = 1, h = 1 }`, `${price} = 1`);
const WARE = kind("store size", "store price");
const HELD = "store held = new ware()\n";
const TOOL = block("define tool", "inst = held");
const OVERRIDE = block("override ware", "size = { h = 7 }", "price = 7");
const SHOWN =
  "inst {tool.inst.size.h},{tool.inst.price} held {held.size.h},{held.price} ware {ware.size.h},{ware.price}";
const CHANGED = "inst 7,7 held 7,7 ware 7,7";

describe("an instance a definition reads follows an override of its whole kind", () => {
  test.for([
    ["both fields stored", WARE],
    ["only the table stored", kind("store size", "price")],
    ["only the plain value stored", kind("size", "store price")],
    ["neither field stored", kind("size", "price")],
  ])("%s", ([_name, ware], context) => {
    expect(lineOf(`${ware}${HELD}${TOOL}${OVERRIDE}`, SHOWN, context)).toBe(CHANGED);
  });

  test("and holds the same values when no definition reads it", (context) => {
    expect(
      lineOf(
        `${WARE}${HELD}${OVERRIDE}`,
        "held {held.size.h},{held.price} ware {ware.size.h},{ware.price}",
        context,
      ),
    ).toBe("held 7,7 ware 7,7");
  });

  test("when it is made above the kind", (context) => {
    expect(lineOf(`${HELD}${WARE}${TOOL}${OVERRIDE}`, SHOWN, context)).toBe(CHANGED);
  });

  test("when it is read through another variable", (context) => {
    expect(
      lineOf(
        `${WARE}${HELD}function same(value)
  return value
end
store other = same(held)
${block("define tool", "inst = other")}${OVERRIDE}`,
        "{tool.inst.price} {other.price} {held.price}",
        context,
      ),
    ).toBe("7 7 7");
  });

  test("when a definition holds the kind it is made from", (context) => {
    expect(
      lineOf(
        `${WARE}${block("define shelf", "sells = ware")}store held = new shelf.sells()
${TOOL}${OVERRIDE}`,
        SHOWN,
        context,
      ),
    ).toBe(CHANGED);
  });

  test("when a member of its own kind holds it", (context) => {
    expect(
      lineOf(
        `${WARE}${HELD}${block("define ware.lamp", "declare inst = held")}${OVERRIDE}${block("override ware.lamp", "price = 9")}`,
        "{ware.lamp.inst.price},{ware.lamp.inst.size.h} lamp {ware.lamp.price},{ware.lamp.size.h} held {held.price}",
        context,
      ),
    ).toBe("7,7 lamp 9,7 held 7");
  });

  test("when a block below it reads it", (context) => {
    expect(
      lineOf(
        `${WARE}${HELD}${block("define tool", "inst = 0")}${block("override tool", "inst = held")}${OVERRIDE}`,
        SHOWN,
        context,
      ),
    ).toBe(CHANGED);
  });

  test("and the last of several overrides wins", (context) => {
    expect(lineOf(`${WARE}${HELD}${TOOL}${OVERRIDE}${block("override ware", "price = 8")}`, SHOWN, context)).toBe(
      "inst 7,8 held 7,8 ware 7,8",
    );
  });
});

describe("an instance of one definition follows the blocks that change it", () => {
  const LAMP = `${WARE}${block("define ware.lamp", "price = 2")}${block("define ware.desk as lamp", "size = { h = 3 }")}`;

  test.for([
    ["override", "lamp", block("override ware.lamp", "price = 9"), "9,1"],
    ["replace", "lamp", block("replace ware.lamp", "size = { h = 5 }"), "1,5"],
    [
      "replace, then override",
      "lamp",
      block("override ware.lamp", "price = 3") +
        block("replace ware.lamp", "size = { h = 5 }") +
        block("override ware.lamp", "price = 9"),
      "9,5",
    ],
    ["override of the definition it is built on", "desk", block("override ware.lamp", "price = 9"), "9,3"],
  ])("%s", ([_name, made, blocks, expected], context) => {
    expect(
      lineOf(`${LAMP}store held = new ware.${made}()\n${TOOL}${blocks}`, "{tool.inst.price},{tool.inst.size.h}", context),
    ).toBe(expected);
  });
});

describe("a value taken from a kind follows its override when a definition reads it", () => {
  const COST = block("define tool", "cost = cost");

  test.for([
    ["a sum", "store cost = ware.price + 1\n", "8 8"],
    ["a function's result", "function priced()\n  return ware.price\nend\nstore cost = priced()\n", "7 7"],
    ["a library call", "store cost = math.max(ware.price, 3)\n", "7 7"],
    ["one of several names", "store other, cost = new ware(), ware.price + 1\n", "8 8"],
  ])("%s", ([_name, store, expected], context) => {
    expect(lineOf(`${WARE}${store}${COST}${OVERRIDE}`, "{tool.cost} {cost}", context)).toBe(expected);
  });
});

describe("an instance whose kind has an `init`", () => {
  const kit = (body: string) =>
    `define kit {
  store price = 1
  store size = 1
  init = function(self, value)
    self.price = ${body}
  end
}
`;

  test("keeps the value it was given and takes the overridden ones", (context) => {
    expect(
      lineOf(
        `${kit("value")}store held = new kit(3)\n${TOOL}${block("override kit", "price = 9", "size = 9")}`,
        "{tool.inst.price},{tool.inst.size}",
        context,
      ),
    ).toBe("3,9");
  });

  test("reads the variables and overridden definitions its `init` names", (context) => {
    expect(
      lineOf(
        `store rate = 4\n${WARE}${kit("ware.price + rate")}store held = new kit()\n${TOOL}${OVERRIDE}`,
        "{tool.inst.price}",
        context,
      ),
    ).toBe("11");
  });
});

describe("an override that reads a variable a function sets", () => {
  const FIVE = "function five()\n  return 5\nend\n";
  const RATE = "store rate = five()\n";
  const PRICED = block("override ware", "price = rate");
  const PRICES = "inst {tool.inst.price} held {held.price} ware {ware.price}";

  test.for([
    ["an instance", HELD],
    ["an instance a function makes", "function make()\n  return new ware()\nend\nstore held = make()\n"],
  ])("reaches %s made after the variable", ([_name, held], context) => {
    expect(lineOf(`${FIVE}${WARE}${RATE}${held}${TOOL}${PRICED}`, PRICES, context)).toBe("inst 5 held 5 ware 5");
  });

  test("reaches a copied value", (context) => {
    expect(
      lineOf(
        `${FIVE}${WARE}${RATE}store cost = ware.price + 1\n${block("define tool", "cost = cost")}${PRICED}`,
        "{tool.cost} {cost} ware {ware.price}",
        context,
      ),
    ).toBe("6 6 ware 5");
  });

  test("reaches an instance another block reads", (context) => {
    expect(
      lineOf(
        `${FIVE}${WARE}${RATE}${HELD}${block("define tool", "inst = 0")}${block("override tool", "inst = held")}${PRICED}`,
        PRICES,
        context,
      ),
    ).toBe("inst 5 held 5 ware 5");
  });

  test("leaves an instance made before the variable, which the function could read", (context) => {
    expect(
      lineOf(
        `${WARE}${HELD}function doubled()
  return held.price * 2
end
store rate = doubled()
${TOOL}${PRICED}`,
        PRICES,
        context,
      ),
    ).toBe("inst 1 held 1 ware 2");
  });

  test("runs after the definitions a function-set variable needs", (context) => {
    expect(
      lineOf(
        `${FIVE}store first = five()
${block("define crate", "store price = 1", "from = first")}store total = crate.price + 1
${block("define tool", "cost = total")}${block("define pan", "depth = 1")}${block("override pan", "depth = 2")}`,
        "{tool.cost} {pan.depth} {crate.from}",
        context,
      ),
    ).toBe("2 2 5");
  });
});

describe("two blocks on one definition apply in written order when the first reads the instance", () => {
  test("override, then override", (context) => {
    expect(
      lineOf(
        `${WARE}${HELD}${TOOL}${block("override ware", "declare best = held", "price = 7")}${block("override ware", "price = 8")}`,
        "held {held.price} ware {ware.price}",
        context,
      ),
    ).toBe("held 1 ware 8");
  });

  test("override, then replace", (context) => {
    expect(
      lineOf(
        `${WARE}${block("define ware.lamp", "price = 2")}store held = new ware.lamp()
${TOOL}${block("override ware.lamp", "declare best = held", "price = 3")}${block("replace ware.lamp", "size = { h = 5 }")}`,
        "held {held.price} lamp {ware.lamp.price},{ware.lamp.size.h}",
        context,
      ),
    ).toBe("held 2 lamp 1,5");
  });
});

describe("a block waits for the blocks above it on what its definition is built on", () => {
  const LAMP = `${WARE}${block("define ware.lamp", "price = 2")}`;
  const DESK = `${LAMP}${block("define ware.desk as lamp", "size = { h = 3 }")}`;
  const SHELF = `${DESK}${block("define ware.shelf as desk", "size = { h = 6 }")}`;

  test.for([
    [
      "its kind",
      LAMP,
      "lamp",
      block("override ware", "declare best = held", "price = 7") + block("replace ware.lamp", "size = { h = 5 }"),
      "lamp 7,5 held 2,1",
    ],
    [
      "its parent",
      DESK,
      "desk",
      block("override ware.lamp", "declare best = held", "price = 9") + block("replace ware.desk", "size = { h = 4 }"),
      "desk 9,4 held 2,3",
    ],
    [
      "its parent's parent",
      SHELF,
      "shelf",
      block("override ware.lamp", "declare best = held", "price = 9") + block("replace ware.shelf", "size = { h = 4 }"),
      "shelf 9,4 held 2,6",
    ],
  ])("%s", ([_name, definitions, made, blocks, expected], context) => {
    expect(
      lineOf(
        `${definitions}store held = new ware.${made}()
${TOOL}${blocks}`,
        `${made} {ware.${made}.price},{ware.${made}.size.h} held {held.price},{held.size.h}`,
        context,
      ),
    ).toBe(expected);
  });

  test("and not for those of another definition of its kind", (context) => {
    expect(
      lineOf(
        `${LAMP}${block("define ware.desk", "price = 3")}store held = new ware.lamp()
${TOOL}${block("override ware.desk", "declare best = held")}${block("override ware.lamp", "price = 9")}`,
        "{held.price} {tool.inst.price} {ware.desk.best.price}",
        context,
      ),
    ).toBe("9 9 9");
  });
});

test("an instance of a kind does not run its members' definitions before their time", (context) => {
  expect(
    lineOf(
      `${WARE}store held = new ware()
store cost = ware.pot.price + 10
${block("define ware.lamp", "price = cost")}${block("define ware.pot", "price = 5")}${block("override ware.pot", "declare best = held", "price = 20")}`,
      "{cost} {ware.lamp.price} {ware.pot.price}",
      context,
    ),
  ).toBe("30 30 20");
});

test("an instance of one definition does not run the blocks of another before their time", (context) => {
  expect(
    lineOf(
      `${WARE}${block("define ware.lamp", "price = 2")}${block("define ware.desk", "price = 3")}store held = new ware.lamp()
store cost = ware.price + 10
${block("override ware.desk", "declare best = cost")}${block("override ware", "declare best = held", "price = 20")}`,
      "{cost} {ware.desk.best} {ware.price}",
      context,
    ),
  ).toBe("30 30 20");
});

describe("an instance follows its override through what holds its kind or its parent", () => {
  const HOLDER = "store holder = { kind = ware }\n";
  const FROM_HOLDER = "store held = new holder.kind()\n";
  const PRICES = "inst {tool.inst.price} held {held.price} ware {ware.price}";
  const READS_HOLDER = block("override ware", "declare best = holder", "price = 7");

  test.for([
    ["a variable", HOLDER],
    ["a variable read through another", "store first = { kind = ware }\nstore holder = { kind = first.kind }\n"],
  ])("%s, which the override reads", ([_name, holder], context) => {
    expect(lineOf(`${WARE}${holder}${FROM_HOLDER}${TOOL}${READS_HOLDER}`, PRICES, context)).toBe("inst 7 held 7 ware 7");
  });

  test("a variable that holds a kind whose `init` reads another", (context) => {
    expect(
      lineOf(
        `${WARE}define kit {
  store price = 1
  init = function(self)
    self.price = ware.price
  end
}
store holder = { kind = kit }
${FROM_HOLDER}${TOOL}${OVERRIDE}`,
        PRICES,
        context,
      ),
    ).toBe("inst 7 held 7 ware 7");
  });

  test("a parent that reads a variable a function sets", (context) => {
    expect(
      lineOf(
        `function five()
  return 5
end
${WARE}store rate = five()
${block("define ware.lamp", "price = rate")}${block("define ware.desk as lamp", "size = { h = 3 }")}store held = new ware.desk()
${TOOL}${block("override ware.desk", "size = { h = 4 }")}`,
        "inst {tool.inst.price},{tool.inst.size.h} held {held.price},{held.size.h} desk {ware.desk.price},{ware.desk.size.h}",
        context,
      ),
    ).toBe("inst 5,4 held 5,4 desk 5,4");
  });
});

describe("an override that reads the instance it would change", () => {
  test("leaves the instance as the kind was defined", (context) => {
    expect(
      lineOf(`${WARE}${HELD}${TOOL}${block("override ware", "size = held.size", "price = 7")}`, SHOWN, context),
    ).toBe("inst 1,1 held 1,1 ware 1,7");
  });

  test("still lets the blocks above it reach the instance", (context) => {
    expect(
      lineOf(`${WARE}${HELD}${TOOL}${OVERRIDE}${block("override ware", "declare best = held", "price = 8")}`, SHOWN, context),
    ).toBe("inst 7,7 held 7,7 ware 7,8");
  });

  test("ends when two kinds each read an instance of the other", (context) => {
    expect(
      lineOf(
        `${WARE}${block("define pan", "store depth = 1")}store pan_held = new pan()
${HELD}${block("define tool", "inst = held", "pan = pan_held")}${block("override ware", "declare other = pan_held", "price = 7")}${block("override pan", "declare other = held", "depth = 7")}`,
        "{ware.price},{pan.depth} {tool.pan.depth}",
        context,
      ),
    ).toBe("7,7 7");
  });
});
