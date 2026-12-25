import { describe, expect, test } from "vitest";
import { SceneObserver } from "../../../src/game/core/execution/SceneObserver";
import { ProgramView } from "../../../src/game/core/program/ProgramView";
import { compileSrc, URI } from "../../harness/startingValuesGame";

const SOURCE = [
  "function __helper()",
  "  local x = 1",
  "  return x",
  "end",
  "",
  "scene start",
  "  From start.",
  "  -> __cellar",
  "end",
  "",
  "scene __cellar",
  "  In the cellar.",
  "  branch __inner",
  "    In the inner room.",
  "  end",
  "end",
];

const lineOf = (text: string) => SOURCE.findIndex((line) => line.includes(text));

const observing = () => {
  const view = new ProgramView();
  view.update(compileSrc(SOURCE.join("\n")).program);
  const entered: [string, string | null][] = [];
  const observer = new SceneObserver(view, {
    observes: true,
    positions: {
      current: () => null,
      next: () => undefined,
      resumes: () => [],
      scene: () => null,
      stack: () => [],
    } as never,
    entered: ({ scene, previous }) => entered.push([scene, previous]),
  });
  const at = (text: string): number => view.locator.addressAt(URI, lineOf(text), { functions: true })!;
  return { view, observer, entered, at };
};

describe("the scenes a game enters (I-4118)", () => {
  test("include a scene whose name starts with two underscores", () => {
    const { observer, entered, at } = observing();
    observer.observe(at("From start."));
    observer.observe(at("In the cellar."));
    expect(entered).toEqual([
      ["start", null],
      ["__cellar", "start"],
    ]);
    expect(observer.current).toBe("__cellar");
  });

  test("include such a scene when it is entered at one of its branches", () => {
    const { observer, entered, at } = observing();
    observer.observe(at("In the inner room."));
    expect(entered).toEqual([["__cellar", null]]);
  });

  test("leave out a function whose name starts with two underscores", () => {
    const { view, observer, entered, at } = observing();
    observer.observe(at("From start."));
    expect(view.sceneOf(at("local x = 1"))).toBe("__helper");
    observer.observe(at("local x = 1"));
    expect(entered).toEqual([["start", null]]);
    expect(observer.current).toBe("start");
  });
});
