import type { SparkProgram, StreamNode } from "@impower/sparkdown/src/compiler/types";
import { describe, expect, test } from "vitest";
import { TemplatedMounts } from "../../src/game/modules/ui/channels/TemplatedMounts";
import type { Element } from "../../src/game/modules/ui/classes/helpers/Element";
import { makeScope, type MountedCast, type MountedStream } from "../../src/game/modules/ui/reactive/reactiveRegions";
import { elementParts } from "./harness/elementParts";

const node = (tag: string): StreamNode =>
  ({ kind: "element", tag, classes: [], props: {}, events: [], children: [], templates: [] }) as unknown as StreamNode;

const FIRST = node("stream");
const SECOND = node("stream");
const CAST = node("cast");
const LOOSE = node("stream");

const SPARKLE = {
  components: {},
  layouts: { phone: { kind: "layout", name: "phone", children: [CAST, FIRST, SECOND] } },
} as unknown as SparkProgram["sparkle"];

function mountsOf() {
  const { tree, root, add } = elementParts();
  const layout = add(root, "phone");
  const thread = add(layout, "thread");
  const showing = { key: "phone@2", name: "phone", element: layout, frame: undefined as string | undefined };
  const now = { stack: "top", restacks: false, sparkle: SPARKLE as SparkProgram["sparkle"] | undefined };
  const log: unknown[][] = [];
  const mounts = new TemplatedMounts(
    {
      dom: { mountElement: (parent: Element, { tag }: StreamNode, _scope: unknown, before: Element | null) => add(parent, tag, before ?? undefined) } as never,
      elements: { updateElement: (el, state) => void log.push(["update", el.id, state?.attributes]) },
      tree,
      layouts: { around: (el: Element) => (el === root ? undefined : showing) } as never,
      settings: {
        stackAtMount: ((_node: unknown, at: unknown, env: unknown) => {
          log.push(["stack", at, env]);
          return now.stack;
        }) as never,
        restacks: () => now.restacks,
      },
      streams: { mounted: (stream: MountedStream) => void log.push(["stream", stream]) },
      casts: { mounted: (cast: MountedCast) => void log.push(["cast", cast]) },
    },
    { sparkle: () => now.sparkle as SparkProgram["sparkle"] },
  );
  const taken = () => log.splice(0);
  return { mounts, tree, root, layout, thread, add, showing, now, taken };
}

const FOLLOW = { "data-follow": "end" };

describe("mounting a stream", () => {
  test("follows its end with the element around it, and is known by its layout and its place among the streams", () => {
    const { mounts, tree, thread, add, taken } = mountsOf();
    const env = {} as never;
    const scope = makeScope(env);
    const el = mounts.mountStream(thread, SECOND, scope, null);
    const at = { layout: "phone@2", index: 1 };
    const stream = { key: "phone@2/1", at, element: el, node: SECOND, scope, entries: [], rendered: [], bottom: false };
    expect(taken()).toEqual([
      ["update", el.id, FOLLOW],
      ["update", thread.id, FOLLOW],
      ["stack", at, env],
      ["stream", stream],
    ]);
    expect(scope.streams).toEqual([stream]);
    expect(tree.insideStream(add(el, "bubble"))).toBe(true);
    expect(tree.insideStream(el)).toBe(false);
  });

  test("is stacked from the bottom when its settings say so, and marked when they can change", () => {
    const { mounts, thread, now, taken } = mountsOf();
    const stacked = () => taken().filter(([kind]) => kind === "update").slice(2).map(([, , attributes]) => attributes);
    now.stack = "bottom";
    const scope = makeScope({} as never);
    mounts.mountStream(thread, FIRST, scope, null);
    expect(stacked()).toEqual([{ "data-stream-stack": "bottom" }]);
    expect(scope.streams[0]!.bottom).toBe(true);
    now.stack = "top";
    now.restacks = true;
    mounts.mountStream(thread, FIRST, scope, null);
    expect(stacked()).toEqual([{ "data-stream-stack": null }]);
    expect(scope.streams[1]!.bottom).toBe(false);
  });

  test("goes before the element it is given, and is only drawn where no layout can name it", () => {
    const { mounts, root, thread, add, showing, now, taken } = mountsOf();
    const last = add(thread, "last");
    const scope = makeScope({} as never);
    const kinds = () => taken().map(([kind]) => kind);
    const el = mounts.mountStream(thread, LOOSE, scope, last);
    expect(thread.children).toEqual([el, last]);
    expect(kinds()).toEqual(["update", "update"]);
    mounts.mountStream(root, FIRST, scope, null);
    expect(kinds()).toEqual(["update"]);
    showing.frame = "textbox";
    mounts.mountStream(thread, FIRST, scope, null);
    expect(kinds()).toEqual(["update", "update"]);
    showing.frame = undefined;
    now.sparkle = undefined;
    mounts.mountStream(thread, FIRST, scope, null);
    expect(kinds()).toEqual(["update", "update"]);
    expect(scope.streams).toEqual([]);
  });
});

describe("mounting a cast", () => {
  test("is known by its layout and its place among the casts, and follows nothing", () => {
    const { mounts, tree, thread, add, taken } = mountsOf();
    const scope = makeScope({} as never);
    const last = add(thread, "last");
    const el = mounts.mountCast(thread, CAST, scope, last);
    expect(thread.children).toEqual([el, last]);
    const cast = { key: "phone@2/0", element: el, node: CAST, scope, views: new Map() };
    expect(taken()).toEqual([["cast", cast]]);
    expect(scope.casts).toEqual([cast]);
    expect(tree.insideCast(add(el, "actor"))).toBe(true);
    mounts.mountCast(thread, node("cast"), scope, null);
    expect(taken()).toEqual([]);
    expect(scope.casts).toHaveLength(1);
  });
});
