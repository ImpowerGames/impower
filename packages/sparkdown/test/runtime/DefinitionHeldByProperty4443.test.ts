import { describe, expect, test } from "vitest";
import { MAIN_FILE } from "../corpus/caseFormat";
import { continueBeats, makeRuntimeStoryFromFiles, type RecordingContext } from "./runtimeRecordingHarness";

const played = (files: Record<string, string>, scene: string, context: RecordingContext) => {
  const { [MAIN_FILE]: main = "", ...others } = files;
  const { story, errorMessages } = makeRuntimeStoryFromFiles(
    new Map([[MAIN_FILE, `${main}scene start\n${scene}end\n`], ...Object.entries(others)]),
    context,
  );
  const errors = [...errorMessages];
  story.onError = (message: string) => errors.push(message);
  const texts = continueBeats(story).map(({ text }) => text.trim());
  expect(errors).toEqual([]);
  return texts;
};

const shown = (definitions: string, line: string, context: RecordingContext) =>
  played({ [MAIN_FILE]: definitions }, `  ${line}\n`, context).join("\n");

const WEAPON = `define weapon {
  power = 1
  function hit()
    return self.power * 10
  end
}
`;
const AXE = "define weapon.axe { power = 4 }\n";
const BOW = "define weapon.bow { power = 2 }\n";
const WEAPONS = WEAPON + AXE + BOW;
const SOLDIER = "define soldier { equipped = weapon.axe }\n";
const KIM = "define soldier.kim { }\n";
const READ = "{soldier.kim.equipped.power} {soldier.kim.equipped == weapon.axe} {soldier.kim.equipped:hit()}";
const AXE_READ = "4 true 40";

describe("a definition a property holds is that definition", () => {
  test.for([
    ["in the kind, which a definition inherits", WEAPONS + SOLDIER + KIM],
    ["in the definition itself", `${WEAPONS}define soldier { equipped = weapon.bow }\ndefine soldier.kim { equipped = weapon.axe }\n`],
    ["written below the property", KIM + SOLDIER + WEAPONS],
    ["written below, with its kind between", SOLDIER + WEAPON + KIM + AXE + BOW],
    ["in an override", `${WEAPONS}define soldier { equipped = weapon.bow }\n${KIM}override soldier.kim { equipped = weapon.axe }\n`],
    ["in an override of the kind", `${WEAPONS}define soldier { equipped = weapon.bow }\n${KIM}override soldier { equipped = weapon.axe }\n`],
    ["in a replace", `${WEAPONS}define soldier { equipped = weapon.bow }\n${KIM}replace soldier.kim { equipped = weapon.axe }\n`],
    ["over text the definition had", `${WEAPONS}define soldier { equipped = "none" }\n${KIM}override soldier.kim { equipped = weapon.axe }\n`],
  ] as const)("%s", ([, definitions], context) => {
    expect(shown(definitions, READ, context)).toBe(AXE_READ);
  });

  test("in another file", (context) => {
    expect(played({ [MAIN_FILE]: SOLDIER + KIM, "weapons.sd": WEAPONS }, `  ${READ}\n`, context)).toEqual([AXE_READ]);
  });

  test("in a block, a table and a list", (context) => {
    const soldier = `define soldier {
  gear = { weapon.axe, best = weapon.bow }
  kit {
    main = weapon.axe
    spare {
      items = { weapon.bow, weapon.axe }
    }
  }
}
`;
    expect(
      shown(
        soldier + KIM + WEAPONS,
        "{soldier.kim.gear[1].power} {soldier.kim.gear.best:hit()} {soldier.kim.kit.main == weapon.axe} {soldier.kim.kit.spare.items[2].power}",
        context,
      ),
    ).toBe("4 20 true 4");
  });

  test("in a `define` inside a function", (context) => {
    const arm = `${WEAPONS}define soldier { equipped = weapon.bow }
function arm()
  define soldier.kim { equipped = weapon.axe }
  return soldier.kim.equipped.power
end
`;
    expect(shown(arm, `{arm()} ${READ}`, context)).toBe(`4 ${AXE_READ}`);
  });

  test("when it holds itself, and when two hold each other", (context) => {
    const pals = `define pal {
  n = 1
  me = pal.a
  friend = pal.b
}
define pal.a { n = 2 }
define pal.b {
  n = 3
  friend = pal.a
}
`;
    expect(shown(pals, "{pal.a.me.me.n} {pal.a.friend.friend == pal.a} {pal.b.friend.friend.n}", context)).toBe("2 true 3");
  });

  test("when its property has the name of a definition made from the one that holds it", (context) => {
    const definitions = `define weapon { bow = 0 }
define weapon.axe { bow = weapon.bow }
define weapon.bow as axe { }
function under(kind)
  local names = {}
  for name in instances(kind) do
    table.insert(names, name)
  end
  table.sort(names)
  return table.concat(names, " ")
end
`;
    expect(
      shown(definitions, "{weapon.axe.bow == weapon.bow} {weapon.bow.bow == weapon.bow}; {under(weapon)}; {under(weapon.axe)}", context),
    ).toBe("true true; axe bow; bow");
  });

  test("through a local, an instance and `pairs`", (context) => {
    const names = `function fields(value)
  local names = {}
  for name in pairs(value) do
    table.insert(names, name)
  end
  return table.concat(names, " ")
end
`;
    expect(
      played(
        { [MAIN_FILE]: WEAPONS + SOLDIER + KIM + names },
        `  & local held = soldier.kim.equipped
  & local recruit = new soldier()
  {held.power} {held == weapon.axe} {recruit.equipped == weapon.axe} {fields(held)}
`,
        context,
      ),
    ).toEqual(["4 true true power"]);
  });

  test("for a `store` whose starting value reads through it above both definitions", (context) => {
    expect(shown(`store total = soldier.kim.equipped.power + 1\n${KIM}${SOLDIER}${WEAPONS}`, "{total}", context)).toBe("5");
  });
});

describe("a write", () => {
  const scene = (...lines: string[]) => lines.map((line) => `  ${line}\n`).join("");

  test("through the property changes the definition", (context) => {
    expect(
      played(
        { [MAIN_FILE]: WEAPONS + SOLDIER + KIM },
        scene("& soldier.kim.equipped.power = 9", "{weapon.axe.power} {soldier.kim.equipped.power}", "& weapon.axe.power = 7", "{soldier.kim.equipped.power}"),
        context,
      ),
    ).toEqual(["9 9", "7"]);
  });

  test("of another definition leaves the first one alone", (context) => {
    expect(
      played(
        { [MAIN_FILE]: WEAPONS + SOLDIER + KIM },
        scene("& soldier.kim.equipped = weapon.bow", "{soldier.kim.equipped.power} {soldier.kim.equipped['$name']} {weapon.axe.power}"),
        context,
      ),
    ).toEqual(["2 bow 4"]);
  });
});

describe("a block that changes fields of the definition a property holds", () => {
  const LINE = "{soldier.kim.equipped.power} {soldier.kim.equipped:hit()} {soldier.kim.equipped['$name']} {weapon.axe.power}";
  const CHANGE = "override soldier.kim { equipped { power = 9 } }\n";
  const HOLDER = "define soldier { equipped = weapon.bow }\ndefine soldier.kim { equipped = weapon.axe }\n";

  test.for([
    ["below both", WEAPONS + HOLDER + CHANGE],
    ["above both", CHANGE + HOLDER + WEAPONS],
  ] as const)("changes them for that property only, %s", ([, definitions], context) => {
    expect(shown(definitions, LINE, context)).toBe("9 90 axe 4");
  });

  const SWORDS = `define sword { edge { width = 1, length = 8 }, grip = "oak" }
define sword.long { edge { width = 2, length = 9 }, spare = sword.short }
define sword.short { edge { width = 3, length = 4 } }
define knight { blade = sword.short }
define knight.ada { blade = sword.long }
function fields(t)
  local names = {}
  for name in pairs(t) do
    table.insert(names, name)
  end
  table.sort(names)
  return table.concat(names, " ")
end
`;
  const BLADE = "{knight.ada.blade.edge.width},{knight.ada.blade.edge.length} {knight.ada.blade.grip}";

  test("keeps what the block does not list, in a block of the definition too", (context) => {
    const change = "override knight.ada { blade { edge { width = 7 } } }\n";
    expect(shown(SWORDS + change, `${BLADE} {sword.long.edge.width} {fields(knight.ada.blade)}`, context)).toBe(
      "7,9 oak 2 edge spare",
    );
  });

  test("adds up over several blocks, with a block on the definition below them", (context) => {
    const changes = `override knight.ada { blade { edge { width = 7 } } }
override knight.ada { blade { grip = "ash" } }
override sword.long { edge { length = 12 } }
`;
    const line = `${BLADE} {sword.long.grip} {knight.ada.blade['$name']}`;
    expect(shown(SWORDS + changes, line, context)).toBe("7,12 ash oak long");
  });

  test("reaches the definition that the held one holds", (context) => {
    const change = "override knight.ada { blade { spare { grip = 5 } } }\n";
    const line =
      "{knight.ada.blade.spare.grip} {knight.ada.blade.spare.edge.width} {sword.short.grip} {sword.long.spare == sword.short}";
    expect(shown(SWORDS + change, line, context)).toBe("5 3 oak true");
  });
});

describe("the name of the definition a property holds", () => {
  test("reads as it did, and reads the same on the definition", (context) => {
    expect(
      shown(
        WEAPONS + SOLDIER + KIM,
        "{soldier.kim.equipped['$type']} {soldier.kim.equipped['$name']} {weapon.axe['$type']} {weapon.axe['$name']} {type(weapon['$name'])}",
        context,
      ),
    ).toBe("weapon axe weapon axe nil");
  });

  test("is kept where nothing has it", (context) => {
    expect(
      shown(
        `define look { picture = image.nowhere, equipped = weapon.axx }\ndefine look.day { }\n${WEAPONS}`,
        "{look.day.picture['$type']} {look.day.picture['$name']} {look.day.equipped['$name']} {type(look.day.equipped.power)}",
        context,
      ),
    ).toBe("image nowhere axx nil");
  });
});
