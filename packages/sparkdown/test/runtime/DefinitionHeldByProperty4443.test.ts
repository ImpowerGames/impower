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

describe("an instance made with `new`", () => {
  const CHANGED = `${WEAPONS}${SOLDIER}${KIM}define soldier.max { equipped = weapon.axe }
override soldier.max { equipped { power = 9 } }
`;

  test.for([
    ["has the definition its kind holds", "soldier()", "4 40 axe true false"],
    ["has the one a definition holds, with the fields a block changed", "soldier.max()", "9 90 axe false true"],
    ["has a definition it is given", "soldier({ equipped = weapon.bow })", "2 20 bow false false"],
    ["has a changed one it is given", "soldier({ equipped = soldier.max.equipped })", "9 90 axe false true"],
    ["takes no fields from a definition given in place of a table", "soldier(soldier.max.equipped)", "4 40 axe true false"],
  ] as const)("%s", ([, made, values], context) => {
    const line = [
      "{r.equipped.power} {r.equipped:hit()} {r.equipped['$name']}",
      "{r.equipped == weapon.axe} {r.equipped == soldier.max.equipped}",
    ].join(" ");
    expect(shown(`${CHANGED}store r = new ${made}\n`, line, context)).toBe(values);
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
    expect(shown(SWORDS + change, `${BLADE} {sword.long.edge.width} {fields(knight.ada.blade)}`, context)).toBe("7,9 oak 2 edge");
  });

  test("adds up over several blocks, with a block on the definition below them", (context) => {
    const changes = `override knight.ada { blade { edge { width = 7 } } }
override knight.ada { blade { grip = "ash" } }
override sword.long { edge { length = 12 } }
`;
    const line = `${BLADE} {sword.long.grip} {knight.ada.blade['$name']}`;
    expect(shown(SWORDS + changes, line, context)).toBe("7,12 ash oak long");
  });

  test("is in place for a `store` whose starting value reads the changed definition above it", (context) => {
    const above = `store length = blade("ada").edge.length
store width = blade("ada").edge.width
define knight.ada { blade = sword.long }
override knight.ada { blade { edge { width = 7 } } }
function blade(name) return knight[name].blade end
`;
    const swords = SWORDS.replace("define knight.ada { blade = sword.long }\n", "");
    expect(shown(above + swords, "{length} {width}", context)).toBe("9 7");
  });

  test("is one definition that another property can hold", (context) => {
    const change = `override knight.ada { blade { grip = "ash" } }
define knight.eve { blade = sword.short }
override knight.eve { blade = knight.ada.blade }
`;
    const line = "{knight.eve.blade.grip} {knight.eve.blade.edge.length} {knight.eve.blade == knight.ada.blade} {knight.eve.blade['$name']}";
    expect(shown(SWORDS + change, line, context)).toBe("ash 9 true long");
  });

  test("reaches the definition that the held one holds", (context) => {
    const change = "override knight.ada { blade { spare { grip = 5 } } }\n";
    const line =
      "{knight.ada.blade.spare.grip} {knight.ada.blade.spare.edge.width} {sword.short.grip} {sword.long.spare == sword.short}";
    expect(shown(SWORDS + change, line, context)).toBe("5 3 oak true");
  });
});

describe("a block that changes a held definition gives what `define … as` gives with the same fields", () => {
  const FIELDS = ["power", "edge.width", "edge.length", "wood"];
  const reads = (value: string) => FIELDS.map((field) => `{${value}.${field}}`).join(" ");
  const story = (store: string, changed: string) => `define weapon {
  ${store}power = 1
  ${store}edge { width = 1, length = 8 }
  wood = "oak"
}
define weapon.c {
  power = 25
  edge { width = 24, length = 31 }
}
define weapon.k as c { ${changed} }
define soldier { held = weapon.c }
define soldier.x { held = weapon.c }
override soldier.x { held { ${changed} } }
function fields(value)
  local names = {}
  for name in pairs(value) do
    table.insert(names, name)
  end
  table.sort(names)
  return table.concat(names, " ")
end
`;

  test.for([
    ["a table of the definition written into", "power = 151", "weapon.c.edge.width = 5", "151 5 31 oak", "151 5 31 oak"],
    ["a table of the definition replaced", "power = 151", "weapon.c.edge = { width = 6, length = 7 }", "151 6 7 oak", "151 24 31 oak"],
    ["a field of the definition written", "edge { width = 161, length = 32 }", "weapon.c.power = 5", "5 161 32 oak", "25 161 32 oak"],
    ["its own table written into", "edge { width = 161, length = 32 }", "HELD.edge.length = 44", "25 161 44 oak", "25 161 44 oak"],
    ["a field of the kind written", "power = 151", 'weapon.wood = "elm"', "151 24 31 elm", "151 24 31 elm"],
  ] as const)("with %s", ([, changed, write, plain, stored], context) => {
    for (const [store, values] of [["", plain], ["store ", stored]] as const) {
      const writes = ["soldier.x.held", "weapon.k"].map((value) => `  & ${write.replace("HELD", value)}\n`);
      expect(
        played(
          { [MAIN_FILE]: story(store, changed) },
          `${writes.join("")}  ${reads("soldier.x.held")}, ${reads("weapon.k")}, {fields(soldier.x.held) == fields(weapon.k)}\n`,
          context,
        ),
      ).toEqual([`${values}, ${values}, true`]);
    }
  });
});

describe("the name of the definition a property holds", () => {
  test("reads the same with `rawget` and in the table of a `gsub`", (context) => {
    const change = "override soldier.kim { equipped { power = 9 } }\n";
    const line = [
      "{rawget(soldier.kim.equipped, '$name')} {rawget(weapon.axe, '$type')}",
      "{string.gsub('$name', '.+', soldier.kim.equipped)} {string.gsub('$name', '.+', soldier.equipped)}",
    ].join(" ");
    expect(shown(WEAPONS + SOLDIER + "define soldier.kim { equipped = weapon.axe }\n" + change, line, context)).toBe("axe weapon axe axe");
  });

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
