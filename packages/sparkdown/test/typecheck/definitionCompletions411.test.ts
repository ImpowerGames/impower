import { describe, expect, it, vi } from "vitest";
import { askSparkdown, sparkdownCompletions } from "./luauCompletions";

vi.setConfig({ testTimeout: 240_000 });

const TOP = 'type Mood = "calm" | "angry"\nlocal x = { size = 1, name = "a" }\n';
const SCENE = "\nscene start\n  A coin.\nend\n";

const define = (line: string) => `${TOP}define hero {\n  ${line}\n}\n${SCENE}`;
const inFunction = (line: string) => `${TOP}function f()\n  local q = x\n  define foe {\n    ${line}\n  }\n  return q\nend\n${SCENE}`;
const inScene = (line: string) => `${TOP}scene start\n  & local q = x\n  & define foe {\n    ${line}\n  }\n  A coin.\nend\n`;

describe("completions beside a definition's types (I-411)", () => {
  it.each([
    ["an empty type", "hp: ¦"],
    ["a type before a value", "hp: num¦ = 10"],
    ["a field of a value", "hp: number = x.¦"],
    ["a name in a value", "hp: number = x¦"],
    ["no value yet", "hp: number = ¦"],
    ["a word of a fixed set", 'mood: Mood = "¦"'],
    ["a property's name below a typed one", "hp: number = 1\n  po¦"],
    ["a value without a type", "hp = x.¦"],
  ])("are none at %s", async (_, line) => {
    for (const place of [define, inFunction, inScene]) expect((await askSparkdown(place(line))).status, place(line)).toBe("none");
  });

  it.each([
    ["a function below a typed definition", `${TOP}define hero {\n  hp: number = 1\n}\nfunction f()\n  local q = x\n  return q.¦\nend\n${SCENE}`],
    ["a function around a typed definition", `${TOP}function f()\n  local q = x\n  define foe { hp: number = 1 }\n  return q.¦\nend\n${SCENE}`],
    ["a scene with a typed definition", `${TOP}scene start\n  & define foe { hp: number = 1 }\n  & local q = x\n  & q.¦\nend\n`],
  ])("are the table's fields in %s", async (_, marked) => {
    const { context, entries } = await sparkdownCompletions(marked);
    expect(context).toBe("property");
    expect(Object.keys(entries).sort()).toEqual(["name", "size"]);
  });
});
