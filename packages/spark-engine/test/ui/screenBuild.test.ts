import { describe, expect, test } from "vitest";
import { ScreenBuild } from "../../src/game/modules/ui/reactive/ScreenBuild";

const program = (fields: Record<string, unknown> = {}) =>
  ({
    contextRevision: "defines:1",
    sparkle: { layouts: { main: { kind: "layout" } }, screens: {}, components: {} },
    ...fields,
  }) as never;

function buildOf() {
  const now = {
    program: program() as any,
    declarations: 1,
    values: {} as Record<string, unknown>,
    sources: { room: ["room.png"] } as Record<string, string[] | null>,
    watches: [] as { calls: boolean; writes: boolean }[],
  };
  const watching: string[] = [];
  const build = new ScreenBuild(
    {
      watch: () => void watching.push("watch"),
      endWatch: () => {
        watching.push("end");
        return now.watches.shift() ?? { calls: false, writes: false };
      },
      global: (name) =>
        (Object.hasOwn(now.values, name) ? { ok: true, value: now.values[name] } : { ok: false }) as never,
    },
    { getImageSrcsByName: (name) => now.sources[name] ?? null },
    { program: () => now.program, declarations: () => now.declarations },
  );
  const built = (during: () => void = () => {}) => {
    build.begin();
    during();
    build.finish();
  };
  return { build, built, now, watching };
}

describe("why a build cannot keep the screen for the next beat", () => {
  test("nothing is built before the first build finishes, or once the next one begins", () => {
    const { build, built } = buildOf();
    expect(build.refusal()).toBe("unshown");
    build.begin();
    expect(build.refusal()).toBe("unshown");
    build.finish();
    expect(build.refusal()).toBeNull();
    build.begin();
    expect(build.refusal()).toBe("unshown");
    built();
    expect(build.refusal()).toBeNull();
  });

  test("a binding called a function or wrote to the story while the screen was built, in any of the watches", () => {
    const { build, built, now, watching } = buildOf();
    now.watches = [{ calls: true, writes: false }, { calls: false, writes: false }];
    built(() => {
      expect(build.watched(() => watching.push("work"))).toBe(true);
      build.watched(() => {});
    });
    expect(watching).toEqual(["watch", "work", "end", "watch", "end"]);
    expect(build.refusal()).toBe("calls");
    now.watches = [{ calls: false, writes: true }];
    built(() => build.watched(() => {}));
    expect(build.refusal()).toBe("bindings");
    built(() => {
      build.building!.writes = true;
    });
    expect(build.refusal()).toBe("bindings");
    now.watches = [{ calls: true, writes: true }];
    built(() => build.watched(() => {}));
    expect(build.refusal()).toBe("calls");
  });

  test("work outside a build is done and not watched", () => {
    const { build, watching } = buildOf();
    let done = 0;
    expect(build.watched(() => (done += 1))).toBe(false);
    build.begin();
    build.drop();
    expect(build.watched(() => (done += 1))).toBe(false);
    expect([done, watching]).toEqual([2, []]);
  });

  test("the declarations ran again", () => {
    const { build, built, now } = buildOf();
    built();
    now.declarations = 2;
    expect(build.refusal()).toBe("declarations");
    now.program = program({ contextRevision: "others:1" });
    expect(build.refusal()).toBe("declarations");
  });

  test("the defines changed: the part of the revision before its last colon differs, or one is missing", () => {
    const { build, built, now } = buildOf();
    built();
    now.program = program({ contextRevision: "defines:2" });
    expect(build.refusal()).toBeNull();
    now.program = program({ contextRevision: "others:1", styles: {} });
    expect(build.refusal()).toBe("context");
    now.program = program({ contextRevision: undefined });
    expect(build.refusal()).toBe("context");
    built();
    expect(build.refusal()).toBeNull();
    now.program = program({ contextRevision: undefined });
    expect(build.refusal()).toBe("context");
  });

  test.each([
    ["a layout changed", { sparkle: { layouts: { main: { kind: "other" } }, screens: {}, components: {} } }],
    ["a layout was added", { sparkle: { layouts: { main: { kind: "layout" }, hud: {} }, screens: {}, components: {} } }],
    ["a screen was added", { sparkle: { layouts: { main: { kind: "layout" } }, screens: { menu: {} }, components: {} } }],
    ["a component was added", { sparkle: { layouts: { main: { kind: "layout" } }, screens: {}, components: { card: {} } } }],
    ["the styles were compiled again", { styles: {} }],
    ["the older layouts were compiled again", { layouts: {} }],
    ["the older components were compiled again", { components: {} }],
    ["the older screens were compiled again", { screens: {} }],
  ])("the interface differs: %s", (_, fields) => {
    const { build, built, now } = buildOf();
    built();
    now.program = program();
    expect(build.refusal()).toBeNull();
    now.program = program(fields);
    expect(build.refusal()).toBe("layouts");
  });

  test("a picture the build drew has another file now", () => {
    const { build, built, now } = buildOf();
    build.noteSources("lamp", ["lamp.png"]);
    built(() => {
      build.noteSources("room", ["room.png"]);
      build.noteSources("nobody", null);
    });
    expect(build.refusal()).toBeNull();
    now.sources["room"] = ["night.png"];
    expect(build.refusal()).toBe("layouts");
  });
});

describe("what a build read", () => {
  test("belongs to the build in progress and then to the one that finished, each with its own number", () => {
    const { build } = buildOf();
    expect([build.reads, build.number, build.building]).toEqual([undefined, undefined, undefined]);
    build.begin();
    const { reads } = build;
    reads!.globals.add("score");
    expect(build.number).toBeUndefined();
    build.finish();
    expect(build.building).toBeUndefined();
    expect(build.reads).toBe(reads);
    expect(build.number).toBe(1);
    build.finish();
    expect(build.number).toBe(1);
    build.begin();
    build.drop();
    expect([build.reads, build.number]).toEqual([undefined, undefined]);
    build.begin();
    build.finish();
    expect(build.number).toBe(3);
  });

  test("its plain values are kept while they stay what they were when it finished", () => {
    const { build, built, now } = buildOf();
    expect(build.keptValues()).toBeUndefined();
    now.values = { score: 1, name: "Ana", gone: null };
    built(() => ["score", "name", "gone"].forEach((name) => build.reads!.globals.add(name)));
    const kept = build.keptValues()!;
    expect([...kept]).toEqual([["score", 1], ["name", "Ana"], ["gone", null]]);
    expect(build.shows(kept)).toBe(true);
    now.values["score"] = 2;
    expect(build.keptValues()).toBeUndefined();
    expect(build.shows(kept)).toBe(false);
    expect(build.shows(new Map<string, string | number | null>([["score", 2], ["name", "Ana"], ["gone", null]]))).toBe(true);
    expect(build.shows(new Map([["score", 2]]))).toBe(false);
    expect(build.shows(new Map<string, string | number | null>([["score", 2], ["name", "Ana"], ["other", null]]))).toBe(false);
  });

  test("a table, a global that cannot be read and a computed name leave no values", () => {
    const { build, built, now } = buildOf();
    now.values = { bag: { items: 1 } };
    built(() => build.reads!.globals.add("bag"));
    expect(build.keptValues()).toBeUndefined();
    expect(build.shows(new Map())).toBe(false);
    built(() => build.reads!.globals.add("missing"));
    expect(build.keptValues()).toBeUndefined();
    built(() => {
      build.reads!.computed = true;
    });
    expect(build.keptValues()).toBeUndefined();
    built();
    expect(build.keptValues()).toEqual(new Map());
  });
});
