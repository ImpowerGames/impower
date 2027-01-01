import { describe, expect, test } from "vitest";
import type { SceneAssets, SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { ProgramView } from "../../../src/game/core/program/ProgramView";
import { compileSrc, newGame, URI } from "../../harness/startingValuesGame";

const SOURCE = [
  "store gold = 1",
  "",
  "function pay()",
  "  gold = gold + 1",
  "end",
  "",
  "scene start",
  "  From start.",
  "  -> vault.inner",
  "end",
  "",
  "scene vault",
  "  In the vault.",
  "  branch inner",
  "    In the inner room.",
  "  end",
  "end",
];

const lineOf = (text: string) => SOURCE.findIndex((line) => line.includes(text));

const { program } = compileSrc(SOURCE.join("\n"));

const viewOf = (from: SparkProgram = program): ProgramView => {
  const view = new ProgramView();
  view.update(from);
  return view;
};

const addressOn = (view: ProgramView, text: string): number =>
  view.locator.addressAt(URI, lineOf(text))!;

const contextOf = () => ({ system: {} }) as never as Record<string, any>;

describe("a program view's locations", () => {
  test("place an address in its script, and nothing for no address or one the program does not hold", () => {
    const view = viewOf();
    const address = addressOn(view, "In the vault.");
    const line = lineOf("In the vault.");
    expect(view.locationOf(address)).toMatchObject({ uri: URI, startLine: line });
    const location = view.scriptLocationOf(address)!;
    expect(location.slice(0, 2)).toEqual([view.scripts.indexOf(URI), line]);
    expect(view.documentLocationOf(address)).toEqual({
      uri: URI,
      range: {
        start: { line, character: location[2] },
        end: { line: location[3], character: location[4] },
      },
    });
    expect(view.statementLineOf(address)).toEqual({ script: view.scripts.indexOf(URI), line });
    expect(view.statementLineOf(-12345)).toBeUndefined();
    for (const absent of [null, undefined, -12345]) {
      expect(view.scriptLocationOf(absent)).toBeUndefined();
      expect(view.documentLocationOf(absent)).toBeNull();
    }
  });

  test("fall back to the program's own script for a missing location or an unknown script", () => {
    const view = viewOf();
    const origin = { line: 0, character: 0 };
    expect(view.documentLocation(null)).toEqual({ uri: program.uri, range: { start: origin, end: origin } });
    expect(view.scriptUri(undefined)).toBe(program.uri);
    expect(view.scriptUri(99)).toBe(program.uri);
    expect(view.scriptUri(view.scripts.indexOf(URI))).toBe(URI);
  });

  test("place a scene, a branch and a function by name", () => {
    const view = viewOf();
    expect(view.flowDocumentLocationOf("vault")?.range.start.line).toBe(lineOf("scene vault"));
    expect(view.flowDocumentLocationOf("vault.inner")?.range.start.line).toBe(lineOf("branch inner"));
    expect(view.flowDocumentLocationOf("pay")?.range.start.line).toBe(lineOf("function pay"));
    expect(view.flowDocumentLocationOf("nowhere")).toBeNull();
  });
});

describe("a program view's flows", () => {
  test("name the scene an address is in and where a route to it may start", () => {
    const view = viewOf();
    const inScene = addressOn(view, "In the vault.");
    const inBranch = addressOn(view, "In the inner room.");
    expect(view.sceneOf(inScene)).toBe("vault");
    expect(view.sceneOf(null)).toBeNull();
    expect(view.routeStartsOf(inScene)).toEqual(["vault"]);
    expect(view.routeStartsOf(inBranch)).toEqual(["vault", "vault.inner"]);
    expect(view.jumpStartOf(inBranch)).toBe("vault.inner");
  });

  test("tell a function from a scene, and a jump away from the story's start", () => {
    const view = viewOf();
    expect(view.isFunctionFlow("pay")).toBe(true);
    expect(view.isFunctionFlow("vault")).toBe(false);
    expect(view.jumpEndsTunnelAtBase(addressOn(view, "In the vault."))).toBe(true);
    expect(view.jumpEndsTunnelAtBase(addressOn(view, "From start."))).toBe(false);
  });

  test("tell a function from a scene by what each declares, whatever their names (I-4118)", () => {
    const source = [
      "function __pay()",
      "  return 1",
      "end",
      "",
      "scene start",
      "  Hi.",
      "end",
      "",
      "scene __vault",
      "  Hello.",
      "end",
    ].join("\n");
    const { program: named } = compileSrc(source);
    for (const from of [named, { ...named, sceneAssets: undefined }]) {
      const view = viewOf(from);
      expect(view.isFunctionFlow("__pay")).toBe(true);
      expect(view.isFunctionFlow("__vault")).toBe(false);
    }
  });

  test("list the globals the scripts declare, and list them again for the next program", () => {
    const view = viewOf();
    expect([...view.storyGlobalNames()]).toEqual(["gold"]);
    expect(view.storyGlobalNames()).toBe(view.storyGlobalNames());
    const edited = compileSrc(["store silver = 2", ...SOURCE].join("\n")).program;
    expect(view.update(edited)).toBe(program);
    expect([...view.storyGlobalNames()].sort()).toEqual(["gold", "silver"]);
  });
});

describe("a program view's scene map", () => {
  const scene = (beats: SceneAssets["beats"], more: Partial<SceneAssets> = {}): SceneAssets => ({
    kind: "scene",
    beats,
    image: [],
    audio: [],
    layouts: [],
    loads: [],
    successors: [],
    calls: [],
    ...more,
  });
  const cursor = addressOn(viewOf(), "In the vault.");
  const elsewhere = addressOn(viewOf(), "In the inner room.");
  const withScenes = (sceneAssets: { [flow: string]: SceneAssets }): SparkProgram => ({
    ...program,
    sceneAssets,
  });
  const base = withScenes({
    vault: scene([
      { address: cursor, image: ["door"] },
      { address: elsewhere, image: ["room"] },
    ]),
  });
  const changed = (after: { [flow: string]: SceneAssets }) =>
    viewOf(withScenes(after)).didSceneMapChange(base, cursor);

  test("is the same when only the beat under the cursor loads something else", () => {
    expect(
      changed({
        vault: scene([
          { address: cursor, image: ["window"] },
          { address: elsewhere, image: ["room"] },
        ]),
      }),
    ).toBe(false);
  });

  test("changes when another beat loads something else, or a beat, flow or successor differs", () => {
    const beats = base.sceneAssets!["vault"]!.beats;
    expect(changed({ vault: scene([beats[0]!, { address: elsewhere, image: ["cellar"] }]) })).toBe(true);
    expect(changed({ vault: scene([beats[0]!]) })).toBe(true);
    expect(changed({ vault: scene(beats), attic: scene([]) })).toBe(true);
    expect(changed({ attic: scene(beats) })).toBe(true);
    expect(changed({ vault: scene(beats, { successors: ["attic"] }) })).toBe(true);
    expect(changed({ vault: scene(beats, { dynamic: true }) })).toBe(true);
  });

  const line = (scope?: [number, number][], image?: string[]): SceneAssets["beats"][number] => ({
    address: elsewhere,
    text: true,
    ...(scope ? { scope } : {}),
    ...(image ? { image } : {}),
  });
  const arms = (beats: SceneAssets["beats"], right: [number, number][][] | undefined) =>
    withScenes({ vault: scene(beats, { successors: ["right"], ...(right ? { arms: { right } } : {}) }) });
  const moved = (before: SparkProgram, after: SparkProgram) =>
    viewOf(after).didSceneMapChange(before, null);

  test("changes when a divert or a line that loads something moves to another arm, in or out of one", () => {
    const inElse = arms([line([[7, 0]])], [[[7, 1]]]);
    expect(moved(inElse, arms([line([[7, 0]])], [[[7, 0]]]))).toBe(true);
    expect(moved(inElse, arms([line([[7, 0]])], undefined))).toBe(true);
    expect(moved(arms([line([[7, 0]])], undefined), inElse)).toBe(true);
    const picture = (arm: number) => arms([line([[7, 0]]), line([[7, arm]], ["door"])], undefined);
    expect(moved(picture(0), picture(1))).toBe(true);
  });

  test("changes when a block becomes a loop", () => {
    const before = arms([line([[7, 0]], ["door"])], undefined);
    expect(moved(before, arms([line([[7, -1]], ["door"])], undefined))).toBe(true);
    expect(moved(arms([line([[7, -1]], ["door"])], undefined), arms([line([[9, -2]], ["door"])], undefined))).toBe(false);
  });

  test("is the same when only the numbers of the blocks move, or a line that loads nothing is added to an arm", () => {
    const before = arms([line([[7, 0]]), line([[7, 1], [9, 0]], ["door"])], [[[7, 1]]]);
    expect(moved(before, arms([line([[21, 2]]), line([[21, 3], [30, 1]], ["door"])], [[[21, 3]]]))).toBe(false);
    expect(moved(before, arms([line([[7, 0]]), line([[7, 0]]), line([[7, 1], [9, 0]], ["door"])], [[[7, 1]]]))).toBe(false);
  });

  test("settles once for each program", () => {
    const view = viewOf(base);
    expect(view.settleSceneMap(cursor)).toBe(false);
    view.update(withScenes({ attic: scene([]) }));
    expect(view.sceneProgram).toBe(base);
    expect(view.settleSceneMap(cursor)).toBe(true);
    expect(view.sceneProgram).toBe(view.program);
    expect(view.settleSceneMap(cursor)).toBe(false);
  });
});

describe("a program view's context channels", () => {
  test("carry the story's defines, and read them again only when the declarations ran again", () => {
    const { vm } = newGame(program);
    const view = viewOf();
    let reads = 0;
    const counted = {
      defines: () => {
        reads += 1;
        return vm.defines();
      },
    };
    const context = contextOf();
    view.syncContextChannels(context as never, counted, false);
    expect(context["character"]).toBeDefined();
    expect(context["layout"]).toBe(program.layouts);
    expect(context["style"]).toBeDefined();
    const style = context["style"];
    view.syncContextChannels(context as never, counted, true);
    expect([reads, view.definesContextBuilds]).toEqual([1, 1]);
    expect(context["style"]).toBe(style);
    view.syncContextChannels(context as never, counted, false);
    expect([reads, view.definesContextBuilds]).toEqual([2, 2]);
  });

  test("refuse a program that did not compile", () => {
    expect(() => new ProgramView().update({ ...program, chunks: undefined })).toThrow(
      "Program must be successfully compiled before it can be run",
    );
  });
});
