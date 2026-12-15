import { describe, expect, it } from "vitest";
import type { DefinitionPreviewPoint } from "@impower/spark-editor-protocol/src/protocols/preview/DefinitionPreviewMessages";
import type { DefinitionLookupResult, DefinitionTarget } from "@impower/sparkdown/src/compiler/classes/messages/InspectDefinitionMessage";
import { DefinitionPreviewController } from "../src/inspector/DefinitionPreviewController";
import { DefinitionInspectorSet } from "../src/inspector/DefinitionInspectorSet";

const uri = "file:///project/main.sd";
const at = (line: number): DefinitionPreviewPoint => ({ uri, line });

type Lookup = DefinitionLookupResult<DefinitionTarget>;

const target = (name: string, line: number): DefinitionTarget => ({
  uri,
  version: 1,
  name,
  range: { start: { line, character: 0 }, end: { line: line + 2, character: 0 } },
});

function setup(types: readonly string[], onChange?: (type: string, state: unknown, set: DefinitionInspectorSet) => void) {
  const pending = new Map<string, (result: Lookup) => void>();
  const asked: string[] = [];
  const shown = new Map<string, string | null>();
  let set!: DefinitionInspectorSet;
  const controllers = new Map(types.map((type) => [type, new DefinitionPreviewController<DefinitionTarget>({
    lookup: (point) => new Promise<Lookup>((resolve) => {
      const key = `${type}:${point.line}`;
      asked.push(key);
      pending.set(key, resolve);
    }),
    eligible: () => true,
    resume: (point, explicit) => void set.select(point, explicit, undefined, explicit ? type : undefined),
    change: (state) => {
      shown.set(type, state?.target.name ?? null);
      if (state) set.shown(type);
      onChange?.(type, state, set);
    },
  }, () => ({}))] as const));
  set = new DefinitionInspectorSet(controllers);
  const answer = async (key: string, result: Lookup) => {
    for (let i = 0; i < 20 && !pending.has(key); i++) await Promise.resolve();
    const resolve = pending.get(key);
    if (!resolve) throw new Error(`no lookup pending for ${key}`);
    pending.delete(key);
    resolve(result);
    for (let i = 0; i < 20; i++) await Promise.resolve();
  };
  const showing = () => types.filter((type) => controllers.get(type)!.showing);
  return { set, controllers, answer, asked, shown, showing, pending };
}

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

describe("routing between registered definition types", () => {
  it("does not resume a superseded caret of another type after blur and focus", async () => {
    const f = setup(["synth", "layout"]);
    void f.set.select(at(8));
    await f.answer("synth:8", null);
    const newer = f.set.select(at(3));
    f.set.blur();
    await f.answer("layout:8", target("panel", 8));
    await f.answer("synth:3", target("coin", 3));
    await newer;
    const asked = f.asked.length;
    f.set.focus();
    await flush();
    expect(f.asked.slice(asked)).toEqual(["synth:3"]);
  });

  it("does not resume a superseded caret after the newer lookup was dropped", async () => {
    const f = setup(["synth", "layout"]);
    void f.set.select(at(8));
    await f.answer("synth:8", null);
    const newer = f.set.select(at(3));
    await f.answer("synth:3", undefined);
    expect(await newer).toEqual({ type: "synth", result: undefined });
    await f.answer("layout:8", target("panel", 8));
    const asked = f.asked.length;
    f.set.blur();
    f.set.focus();
    await flush();
    expect(f.asked.slice(asked)).toEqual([]);
  });

  it("does not resume a caret that another type's later-rejected request held back", async () => {
    const f = setup(["synth", "layout"]);
    void f.set.select(at(8));
    await f.answer("synth:8", null);
    const explicit = f.set.select(at(3), true, undefined, "synth");
    f.set.blur();
    await f.answer("layout:8", target("panel", 8));
    await f.answer("synth:3", target("coin", 3));
    f.set.focus();
    await f.answer("synth:3", undefined);
    expect(await explicit).toEqual({ type: "synth", result: undefined });
    const asked = f.asked.length;
    f.set.blur();
    f.set.focus();
    await flush();
    expect(f.asked.slice(asked)).toEqual([]);
  });

  it("keeps asking later types when an explicit request is rejected", async () => {
    const f = setup(["synth", "layout"]);
    const following = f.set.select(at(8));
    const explicit = f.set.select(at(3), true, undefined, "synth");
    await f.answer("synth:8", null);
    await f.answer("synth:3", undefined);
    expect(await explicit).toEqual({ type: "synth", result: undefined });
    expect(f.pending.has("layout:8")).toBe(true);
    await f.answer("layout:8", target("panel", 8));
    expect(await following).toEqual({ type: "layout", result: true });
    expect(f.showing()).toEqual(["layout"]);
  });

  it("keeps asking later types after an explicit request for an unregistered type", async () => {
    const f = setup(["synth", "layout"]);
    const following = f.set.select(at(8));
    expect(await f.set.select(at(3), true, undefined, "unknown")).toEqual({ result: undefined });
    await f.answer("synth:8", null);
    expect(f.pending.has("layout:8")).toBe(true);
    await f.answer("layout:8", target("panel", 8));
    expect(await following).toEqual({ type: "layout", result: true });
    expect(f.showing()).toEqual(["layout"]);
  });

  it("stops asking later types once the preview is cleared", async () => {
    let armed = false;
    const f = setup(["synth", "layout"], (type, state, set) => {
      if (armed && type === "synth" && state === null) {
        armed = false;
        set.clear();
      }
    });
    const initial = f.set.select(at(8));
    await f.answer("synth:8", target("coin", 8));
    await initial;
    armed = true;
    const following = f.set.select(at(8));
    await f.answer("synth:8", null);
    await flush();
    expect(f.pending.has("layout:8")).toBe(false);
    expect(await following).toEqual({ type: "layout", result: undefined });
  });

  it("releases the first type when a later type claims the caret", async () => {
    const f = setup(["synth", "layout"]);
    const first = f.set.select(at(3));
    await f.answer("synth:3", target("coin", 3));
    expect(await first).toEqual({ type: "synth", result: true });
    const point = at(8);
    const second = f.set.select(point);
    await f.answer("synth:8", null);
    await f.answer("layout:8", target("panel", 8));
    expect(await second).toEqual({ type: "layout", result: true });
    expect(f.showing()).toEqual(["layout"]);
    expect(f.controllers.get("synth")!.selection).toBeUndefined();
    expect(f.set.selectionAmong([point])).toEqual({ type: "layout", point });
  });

  it("keeps a newer caret selection when an older caret lookup on a later type finishes first", async () => {
    const f = setup(["synth", "layout"]);
    const older = f.set.select(at(8));
    await f.answer("synth:8", null);
    const newer = f.set.select(at(3));
    await f.answer("layout:8", target("panel", 8));
    expect(await older).toEqual({ type: "layout", result: undefined });
    await f.answer("synth:3", target("coin", 3));
    expect(await newer).toEqual({ type: "synth", result: true });
    expect(f.showing()).toEqual(["synth"]);
  });

  it("keeps a newer explicit request of another type when an older caret lookup finishes", async () => {
    const f = setup(["synth", "layout"]);
    const following = f.set.select(at(3));
    const explicit = f.set.select(at(8), true, undefined, "layout");
    await f.answer("synth:3", target("coin", 3));
    expect(await following).toEqual({ type: "synth", result: true });
    expect(f.controllers.get("layout")!.commands.map(({ state }) => state)).toEqual(["pending"]);
    await f.answer("layout:8", target("panel", 8));
    expect(await explicit).toEqual({ type: "layout", result: true });
    expect(f.showing()).toEqual(["layout"]);
  });

  it("does not resume another type's caret on focus while an explicit request is pending", async () => {
    const f = setup(["synth", "layout"]);
    void f.set.select(at(8));
    await f.answer("synth:8", null);
    const explicit = f.set.select(at(3), true, undefined, "synth");
    f.set.blur();
    await f.answer("layout:8", target("panel", 8));
    await f.answer("synth:3", target("coin", 3));
    expect(f.controllers.get("synth")!.commands.map(({ parked }) => parked)).toEqual(["window"]);
    f.set.focus();
    await f.answer("synth:3", target("coin", 3));
    expect(await explicit).toEqual({ type: "synth", result: true });
    expect(f.showing()).toEqual(["synth"]);
  });

  it("asks a later type before taking an earlier type's request to compile first", async () => {
    const f = setup(["synth", "layout"]);
    const selecting = f.set.select(at(8));
    await f.answer("synth:8", { target: null, compileUri: uri });
    await f.answer("layout:8", target("panel", 8));
    expect(await selecting).toEqual({ type: "layout", result: true });
    expect(f.showing()).toEqual(["layout"]);
    expect(f.controllers.get("synth")!.selection).toBeUndefined();
  });

  it("keeps the compile request when no later type claims the line", async () => {
    const f = setup(["synth", "layout"]);
    const selecting = f.set.select(at(8));
    await f.answer("synth:8", { target: null, compileUri: uri });
    await f.answer("layout:8", null);
    expect(await selecting).toEqual({ type: "synth", result: { compileUri: uri, showing: false, point: at(8) } });
  });

  it("keeps the showing type when every type asks to compile first", async () => {
    const f = setup(["synth", "layout"]);
    const caret = f.set.select(at(8));
    await f.answer("synth:8", null);
    await f.answer("layout:8", target("panel", 8));
    await caret;
    const again = f.set.select(at(9));
    await f.answer("synth:9", { target: null, compileUri: uri });
    await f.answer("layout:9", { target: null, compileUri: uri });
    expect(await again).toEqual({ type: "layout", result: { compileUri: uri, showing: false, point: at(9) } });
    expect(f.showing()).toEqual(["layout"]);
  });

  it("drops a caret lookup that is still running when another type admits an explicit request", async () => {
    const f = setup(["synth", "layout"]);
    const following = f.set.select(at(3));
    const explicit = f.set.select(at(8), true, undefined, "layout");
    await f.answer("layout:8", target("panel", 8));
    expect(await explicit).toEqual({ type: "layout", result: true });
    await f.answer("synth:3", target("coin", 3));
    expect(await following).toEqual({ type: "synth", result: undefined });
    expect(f.showing()).toEqual(["layout"]);
  });

  it("retires an older explicit request of another type when a newer one is admitted", async () => {
    const f = setup(["synth", "layout"]);
    const older = f.set.select(at(3), true, undefined, "synth");
    const newer = f.set.select(at(8), true, undefined, "layout");
    await f.answer("layout:8", target("panel", 8));
    expect(await newer).toEqual({ type: "layout", result: true });
    expect(await older).toEqual({ type: "synth", result: undefined });
    expect(f.controllers.get("synth")!.commands).toEqual([]);
    expect(f.showing()).toEqual(["layout"]);
  });

  it("keeps a newer explicit request of another type pending when an older one is admitted first", async () => {
    const f = setup(["synth", "layout"]);
    const older = f.set.select(at(3), true, undefined, "synth");
    const newer = f.set.select(at(8), true, undefined, "layout");
    await f.answer("synth:3", target("coin", 3));
    expect(await older).toEqual({ type: "synth", result: true });
    expect(f.controllers.get("layout")!.commands.map(({ state }) => state)).toEqual(["pending"]);
    await f.answer("layout:8", target("panel", 8));
    expect(await newer).toEqual({ type: "layout", result: true });
    expect(f.showing()).toEqual(["layout"]);
    expect(f.controllers.get("synth")!.explicitSelections).toEqual([]);
  });

  it("retires another type's pending explicit request when the caret claims a line", async () => {
    const f = setup(["synth", "layout"]);
    const parked = f.set.select(at(8), true, undefined, "layout");
    const following = f.set.select(at(3));
    await f.answer("synth:3", target("coin", 3));
    expect(await following).toEqual({ type: "synth", result: true });
    expect(await parked).toEqual({ type: "layout", result: undefined });
    expect(f.controllers.get("layout")!.commands).toEqual([]);
  });

  it("shows one type at a time when a type shows while another is showing", async () => {
    const f = setup(["synth", "layout"]);
    const caret = f.set.select(at(8));
    await f.answer("synth:8", null);
    await f.answer("layout:8", target("panel", 8));
    await caret;
    const explicit = f.set.select(at(3), true, undefined, "synth");
    await f.answer("synth:3", target("coin", 3));
    await explicit;
    expect(f.showing()).toEqual(["synth"]);
    expect(f.shown.get("layout")).toBeNull();
    expect(f.set.invalidate(uri, [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }, text: "x" }], 2)).toBe(false);
  });
});
