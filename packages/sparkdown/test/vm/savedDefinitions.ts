import { expect } from "vitest";
import type { CreateVm, Vm } from "../../src/vm";
import { MAIN_FILE } from "../corpus/caseFormat";
import { CORPUS_HOST } from "../corpus/CasePlayer";
import { CaseProgram } from "../corpus/CaseProgram";

/** Scripts that change what a story holds of its definitions, each with how many beats it plays before it is saved. */
export const SAVED_DEFINITIONS: readonly { readonly what: string; readonly beats: number; readonly script: readonly string[] }[] = [
  {
    what: "a field of a userdata's metatable",
    beats: 2,
    script: [
      'store u = newproxy(true)',
      'scene start',
      '  One.',
      '  & getmetatable(u).x = 42',
      '  Two.',
      '  X {getmetatable(u).x}.',
      '  & getmetatable(u).x = 99',
      '  X {getmetatable(u).x}.',
      'end',
    ],
  },
  {
    what: "a table that setmetatable pointed at a definition",
    beats: 2,
    script: [
      'define weapon { power = 1 }',
      'store bag = {}',
      'scene start',
      '  One.',
      '  & setmetatable(bag, { __index = weapon })',
      '  Two.',
      '  P {bag.power} {getmetatable(bag) ~= nil}.',
      'end',
    ],
  },
  {
    what: "the metatable of an instance that a store holds as well",
    beats: 2,
    script: [
      'define weapon { power = 1 }',
      'store made = new weapon()',
      'store meta = getmetatable(made)',
      'scene start',
      '  One.',
      '  & made.note = 1',
      '  Two.',
      '  P {meta == getmetatable(made)} {made.power}.',
      'end',
    ],
  },
  {
    what: "an instance before a script gave it another metatable",
    beats: 1,
    script: [
      'define weapon { power = 1, marks { a = 5 } }',
      'store made = new weapon { marks = { a = 7 } }',
      'scene start',
      '  One.',
      '  P {made.power} {made.extra}.',
      '  & setmetatable(made, { __index = { extra = 3 } })',
      '  Q {made.extra}.',
      'end',
    ],
  },
  {
    what: "an instance before a script took its metatable away",
    beats: 1,
    script: [
      'define weapon { power = 1, marks { a = 5 } }',
      'store made = new weapon { marks = { a = 7 } }',
      'scene start',
      '  One.',
      '  P {made.power} {made.extra}.',
      '  & setmetatable(made, nil)',
      '  Q {made.extra}.',
      'end',
    ],
  },
  {
    what: "an instance that a script pointed at another definition",
    beats: 2,
    script: [
      'define weapon { power = 1 }',
      'define weapon.axe { power = 4 }',
      'define weapon.sword { power = 9 }',
      'store made = new weapon.axe()',
      'scene start',
      '  One.',
      '  & setmetatable(made, { __index = weapon.sword })',
      '  Two.',
      '  P {made.power}.',
      'end',
    ],
  },
  {
    what: "an instance in a list",
    beats: 2,
    script: [
      'define weapon { power = 1 }',
      'define weapon.axe { power = 4, store worn = 0 }',
      'store bags = { new weapon.axe(), {} }',
      'scene start',
      '  One.',
      '  & setmetatable(bags[2], { __index = weapon.axe })',
      '  & bags[1].worn = 6',
      '  Two.',
      '  P {bags[1].power} {bags[1].worn} {bags[2].power}.',
      '  & setmetatable(bags[1], nil)',
      '  & setmetatable(bags[2], { __index = weapon })',
      '  Q {bags[1].power} {bags[2].power}.',
      'end',
    ],
  },
  {
    what: "a metatable that says more than __index, and one that does no longer",
    beats: 3,
    script: [
      'define weapon { power = 1, store worn = 3 }',
      'store bag = { gold = 1 }',
      'store made = new weapon()',
      'scene start',
      '  One.',
      '  & bag.gold = 5',
      '  & setmetatable(bag, { __index = weapon, tag = 5 })',
      '  & made.worn = 8',
      '  & setmetatable(made, { __index = weapon, tag = 6, __tostring = function(self) return "w" .. self.worn end })',
      '  Two.',
      '  & setmetatable(made, { __index = weapon })',
      '  Three.',
      '  P {bag.gold} {bag.power} {getmetatable(bag).tag} M {made.worn} {made.power} {getmetatable(made).tag}.',
      '  & setmetatable(made, { __index = weapon, __tostring = function(self) return "x" .. self.worn end })',
      '  Q {tostring(made)}.',
      'end',
    ],
  },
  {
    what: "a metamethod beside the __index of an instance",
    beats: 2,
    script: [
      'define weapon { power = 1, store worn = 3 }',
      'store made = new weapon()',
      'scene start',
      '  One.',
      '  & made.worn = 8',
      '  & setmetatable(made, { __index = weapon, tag = 6, __tostring = function(self) return "w" .. self.worn end })',
      '  Two.',
      '  P {tostring(made)} {made.worn} {made.power} {getmetatable(made).tag}.',
      '  & made.worn = 9',
      '  Q {tostring(made)}.',
      'end',
    ],
  },
  {
    what: "the stored fields of a kind and its definitions, where a constant is an instance of the kind",
    beats: 2,
    script: [
      'define item { store count = 0 }',
      'define item.axe { count = 1 }',
      'define item.bow { count = 2 }',
      'function make() return new item() end',
      'const sample = make()',
      'scene start',
      '  One.',
      '  & item.axe.count = 5',
      '  & item.count = 8',
      '  Two.',
      '  C {item.axe.count} {item.bow.count} {item.count} {sample.count}.',
      '  & item.axe.count = 6',
      '  C {item.axe.count}.',
      'end',
    ],
  },
  {
    what: "the stored fields of a definition, where a constant holds its kind",
    beats: 2,
    script: [
      'define item { store count = 0 }',
      'define item.axe { count = 1 }',
      'function make() return { kind = item } end',
      'const refs = make()',
      'scene start',
      '  One.',
      '  & item.axe.count = 5',
      '  Two.',
      '  C {item.axe.count} {refs.kind == item}.',
      '  & item.axe.count = 6',
      '  C {item.axe.count}.',
      'end',
    ],
  },
  {
    what: "the stored fields of a definition, where a constant has it for a key",
    beats: 2,
    script: [
      'define item { store count = 0 }',
      'define item.axe { count = 1 }',
      'function make() return { [item.axe] = 10 } end',
      'const weights = make()',
      'scene start',
      '  One.',
      '  & item.axe.count = 5',
      '  Two.',
      '  C {item.axe.count} {weights[item.axe]}.',
      '  & item.axe.count = 6',
      '  C {item.axe.count}.',
      'end',
    ],
  },
  {
    what: "the stored fields of a definition that a table of a constant alone holds",
    beats: 2,
    script: [
      'define item { store count = 0 }',
      'define item.axe { count = 1 }',
      'function make() return { weapon = item.axe } end',
      'const loadout = make()',
      'store held = nil',
      'scene start',
      '  One.',
      '  & held = loadout',
      '  & loadout.weapon.count = 7',
      '  & item.axe = nil',
      '  & _G["$item_axe"] = nil',
      '  Two.',
      '  C {loadout.weapon.count} {held.weapon.count} {_G["$item_axe"] == nil}.',
      'end',
    ],
  },
  {
    what: "an instance before a script cleared its definition from the kind",
    beats: 2,
    script: [
      'define item { weight = 10 }',
      'define item.axe { weight = 25 }',
      'store other = nil',
      'scene start',
      '  One.',
      '  & other = new item.axe()',
      '  Two.',
      '  W {other.weight}.',
      '  & item.axe = nil',
      '  X {item.axe == nil}.',
      'end',
    ],
  },
  {
    what: "an instance before a script put another table in the place of its definition",
    beats: 2,
    script: [
      'define item { weight = 10 }',
      'define item.axe { weight = 25 }',
      'store other = nil',
      'scene start',
      '  One.',
      '  & other = new item.axe()',
      '  Two.',
      '  W {other.weight}.',
      '  & item.axe = { weight = 1 }',
      '  X {item.axe.weight}.',
      'end',
    ],
  },
  {
    what: "instances of a kind and a definition that a function made",
    beats: 2,
    script: [
      'store held = nil',
      'store item = nil',
      'function make()',
      '  define tool { size = 3, store grip = 1 }',
      '  define tool.saw { size = 5, grip = 2 }',
      'end',
      'scene start',
      '  One.',
      '  & make()',
      '  & held = new tool()',
      '  & item = new tool.saw()',
      '  & item.grip = 9',
      '  Two.',
      '  P {held.size} {held.grip} {item.size} {item.grip} {tool.grip} {tool.saw.grip} {getmetatable(item) ~= nil}.',
      'end',
    ],
  },
  {
    what: "stores that hold definitions and instances with no stored field",
    beats: 2,
    script: [
      'define weapon { power = 1 }',
      'define weapon.axe { power = 4 }',
      'define weapon.bow { power = 2 }',
      'store made = nil',
      'store held = weapon.axe',
      'store kind = nil',
      'scene start',
      '  One.',
      '  & made = new weapon.bow()',
      '  & held = weapon.bow',
      '  & kind = weapon',
      '  Two.',
      '  H {held["$name"]} {held == weapon.bow} {kind == weapon} {made ~= nil} {(made or {}).power}.',
      'end',
    ],
  },
  {
    what: "a stored field that a definition's name hides, after the kind's metatable was frozen",
    beats: 3,
    script: [
      'define item { store axe = 1 }',
      'define item.axe { }',
      'store made = nil',
      'scene start',
      '  One.',
      '  & table.freeze(getmetatable(item))',
      '  Two.',
      '  & item.axe = 2',
      '  Three.',
      '  & made = new item()',
      '  A {made.axe}.',
      'end',
    ],
  },
  {
    what: "a metatable that a script wrote to where it is",
    beats: 2,
    script: [
      'define weapon { power = 1, store worn = 3 }',
      'store made = new weapon()',
      'scene start',
      '  One.',
      '  & getmetatable(made).tag = 6',
      '  Two.',
      '  P {made.worn} {made.power} {getmetatable(made).tag}.',
      'end',
    ],
  },
  {
    what: "an instance whose metatable a script pointed at another definition where it is",
    beats: 2,
    script: [
      'define weapon { power = 1 }',
      'define weapon.axe { power = 4 }',
      'define weapon.sword { power = 9 }',
      'store made = new weapon.axe()',
      'scene start',
      '  One.',
      '  & getmetatable(made).__index = weapon.sword',
      '  Two.',
      '  P {made.power}.',
      'end',
    ],
  },
  {
    what: "a metatable that a script froze",
    beats: 2,
    script: [
      'define weapon { power = 1 }',
      'store made = new weapon()',
      'scene start',
      '  One.',
      '  & table.freeze(getmetatable(made))',
      '  Two.',
      '  P {table.isfrozen(getmetatable(made))} {made.power}.',
      'end',
    ],
  },
  {
    what: "the metatable of an instance made in a scene, written to in a later beat",
    beats: 3,
    script: [
      'define weapon { power = 1, store worn = 3 }',
      'store made = nil',
      'scene start',
      '  One.',
      '  & made = new weapon()',
      '  Two.',
      '  & getmetatable(made).tag = 6',
      '  Three.',
      '  P {made.worn} {made.power} {getmetatable(made).tag}.',
      '  & getmetatable(made).tag = nil',
      '  P {getmetatable(made).tag}.',
      'end',
    ],
  },
  {
    what: "an instance that the declarations gave a fuller metatable",
    beats: 1,
    script: [
      'define weapon { power = 1, store worn = 3 }',
      'store made = setmetatable({}, { __index = weapon, tag = 6 })',
      'store other = new weapon()',
      'store meta = getmetatable(other)',
      'scene start',
      '  One.',
      '  P {made.power} {getmetatable(made).tag} {meta == getmetatable(other)}.',
      '  & setmetatable(made, { __index = weapon })',
      '  Two.',
      '  Q {made.power} {getmetatable(made).tag}.',
      'end',
    ],
  },
  {
    what: "an instance that a script gave a plainer metatable than the declarations did",
    beats: 2,
    script: [
      'define weapon { power = 1, store worn = 3 }',
      'store made = setmetatable({}, { __index = weapon, tag = 6 })',
      'scene start',
      '  One.',
      '  & setmetatable(made, { __index = weapon })',
      '  Two.',
      '  Q {made.power} {getmetatable(made).tag}.',
      'end',
    ],
  },
  {
    what: "metatables that the declarations froze, gave a metatable and put in a store",
    beats: 1,
    script: [
      'define weapon { power = 1, store worn = 3 }',
      'function frozen()',
      '  local t = setmetatable({}, { __index = weapon })',
      '  table.freeze(getmetatable(t))',
      '  return t',
      'end',
      'function deep()',
      '  local t = setmetatable({}, { __index = weapon })',
      '  setmetatable(getmetatable(t), { __index = { extra = 77 } })',
      '  return t',
      'end',
      'store ice = frozen()',
      'store far = deep()',
      'store made = new weapon()',
      'store meta = getmetatable(made)',
      'scene start',
      '  One.',
      '  & meta.tag = 5',
      '  & made.worn = 2',
      '  P {table.isfrozen(getmetatable(ice))} {getmetatable(far).extra} {meta == getmetatable(made)} {getmetatable(made).tag} {made.worn}.',
      '  R {table.isfrozen(getmetatable(ice))} {getmetatable(far).extra} {meta == getmetatable(made)} {getmetatable(made).tag} {made.worn}.',
      'end',
    ],
  },
  {
    what: "instances before a script took the metatables of their definitions away",
    beats: 2,
    script: [
      'define weapon { power = 1 }',
      'define weapon.axe { power = 4 }',
      'store made = nil',
      'store other = nil',
      'scene start',
      '  One.',
      '  & made = new weapon()',
      '  & other = new weapon.axe()',
      '  Two.',
      '  P {made.power} {other.power}.',
      '  & setmetatable(weapon.axe, nil)',
      '  & setmetatable(weapon, nil)',
      '  Q {made.power} {other.power}.',
      'end',
    ],
  },
  {
    what: "the stored fields of a definition that is a constant's value",
    beats: 2,
    script: [
      'define item { store count = 0 }',
      'define item.axe { count = 1 }',
      'function make() return item.axe end',
      'const fav = make()',
      'scene start',
      '  One.',
      '  & item.axe.count = 5',
      '  Two.',
      '  C {item.axe.count} {fav.count} {fav == item.axe}.',
      '  & item.axe.count = 6',
      '  C {fav.count}.',
      'end',
    ],
  },
  {
    what: "the stored fields of a kind that is a constant's value",
    beats: 2,
    script: [
      'define item { store count = 0 }',
      'define item.axe { count = 1 }',
      'function make() return item end',
      'const items = make()',
      'scene start',
      '  One.',
      '  & item.axe.count = 5',
      '  & item.count = 8',
      '  Two.',
      '  C {item.count} {item.axe.count} {items.count}.',
      'end',
    ],
  },
  {
    what: "the stored fields of a definition that the metatable of a constant alone holds",
    beats: 2,
    script: [
      'define item { store count = 0 }',
      'define item.axe { count = 1 }',
      'function make()',
      '  local u = newproxy(true)',
      '  getmetatable(u).weapon = item.axe',
      '  return u',
      'end',
      'const u = make()',
      'store held = nil',
      'scene start',
      '  One.',
      '  & held = u',
      '  & getmetatable(u).weapon.count = 7',
      '  & item.axe = nil',
      '  & _G["$item_axe"] = nil',
      '  Two.',
      '  C {getmetatable(u).weapon.count}.',
      'end',
    ],
  },
  {
    what: "the metatable of a definition that a store holds",
    beats: 2,
    script: [
      'define weapon { power = 1 }',
      'define weapon.axe { }',
      'define weapon.bow { power = 7 }',
      'store m = getmetatable(weapon.axe)',
      'scene start',
      '  One.',
      '  & m.tag = 5',
      '  Two.',
      '  T {m.tag} {m == getmetatable(weapon.axe)} {getmetatable(weapon.axe).tag} {weapon.axe.power} {weapon.axe["$name"]}.',
      'end',
    ],
  },
  {
    what: "a definition whose metatable a store holds and a script pointed at another",
    beats: 2,
    script: [
      'define weapon { power = 1 }',
      'define weapon.axe { }',
      'define weapon.bow { power = 7 }',
      'store m = getmetatable(weapon.axe)',
      'scene start',
      '  One.',
      '  & m.__index = weapon.bow',
      '  Two.',
      '  T {m == getmetatable(weapon.axe)} {weapon.axe.power} {weapon.axe["$name"]}.',
      'end',
    ],
  },
];

const MOST_BEATS = 12;

const shownBy = (vm: Vm): string => {
  const { stop, diagnostics } = vm.run();
  const parts = stop.kind === "beat" ? stop.beat.parts.map((part) => ("text" in part ? part.text : "")) : [stop.kind];
  return [...parts, ...diagnostics.map(({ message }) => message)].join("");
};

const shown = (vm: Vm, beats: number): string[] => Array.from({ length: beats }, () => shownBy(vm));

/** Saves the story of `script` in the VM that `writes` makes, with its history and as the one beat it stands at, and holds what a story that loads a save shows to what the saved one went on to show: a new story, one that is a beat behind and one that has played to its end. */
export const expectShownAsBefore = (
  { beats, script }: (typeof SAVED_DEFINITIONS)[number],
  writes: CreateVm,
  loads: CreateVm,
): void => {
  const program = new CaseProgram(new Map([[MAIN_FILE, [...script, ""].join("\n")]])).whole;
  const vmOf = (create: CreateVm): Vm => {
    const made = create(program, CORPUS_HOST);
    if (!made.ok) {
      throw new Error(made.failure.message);
    }
    return made.vm;
  };
  const vm = vmOf(writes);
  shown(vm, beats);
  const saves = [vm.toSave(""), vm.toSaveAt(vm.captureBeat("keyframe"), "", "beat")].map((saved) => {
    if (!saved.ok) {
      throw new Error(saved.failure.kind);
    }
    return saved.save;
  });
  const live = shown(vm, MOST_BEATS);
  const left = live.slice(0, live.indexOf("ended") + 1);
  expect(left.length).toBeGreaterThan(1);
  for (const save of saves) {
    for (const played of [0, beats - 1, beats + left.length]) {
      const other = vmOf(loads);
      shown(other, played);
      expect(other.loadSave(save)).toMatchObject({ ok: true, report: { exact: true, warnings: [] } });
      expect({ played, left: shown(other, left.length) }).toEqual({ played, left });
    }
  }
};

const FULLER_METATABLES = [
  "define weapon { power = 1, store worn = 3 }",
  "store made = setmetatable({}, { __index = weapon, tag = 6 })",
  "store plain = new weapon()",
  "store meta = getmetatable(plain)",
  "scene start",
  "  One.",
  "  & meta.tag = 5",
  "  & made.worn = 8",
  "  Two.",
  "  P {made.worn} {made.power} {getmetatable(made).tag} {meta == getmetatable(plain)} {getmetatable(plain).tag}.",
  "end",
  "",
].join("\n");

/** Writes a save as one that says nothing of a metatable which leads to a definition and holds more, loads it, and holds what the story shows to what it showed without. */
export const expectFullerMetatablesKept = (writes: CreateVm, loads: CreateVm): void => {
  const program = new CaseProgram(new Map([[MAIN_FILE, FULLER_METATABLES]])).whole;
  const vmOf = (create: CreateVm): Vm => {
    const made = create(program, CORPUS_HOST);
    if (!made.ok) {
      throw new Error(made.failure.message);
    }
    return made.vm;
  };
  const vm = vmOf(writes);
  shown(vm, 2);
  const saved = vm.toSaveAt(vm.captureBeat("keyframe"), "", "beat");
  if (!saved.ok) {
    throw new Error(saved.failure.kind);
  }
  const { metatables, ...save } = JSON.parse(saved.save);
  expect(metatables).toBe("all");
  const globals = save.beats[0].variablesState;
  expect(globals.meta).toMatchObject({ objref: globals.plain.mt.objid });
  globals.meta = globals.plain.mt;
  for (const name of ["made", "plain"]) {
    const { objid, anchor, obj } = globals[name];
    globals[name] = { objid, anchor, obj: { worn: obj.worn }, defref: "weapon" };
  }
  const other = vmOf(loads);
  expect(other.loadSave(JSON.stringify(save))).toMatchObject({ ok: true, report: { exact: true, warnings: [] } });
  expect(shownBy(other)).toBe(shownBy(vm));
};
