import type {
  Binding,
  BodyNode,
  ComponentNode,
  ContentPart,
  ElementNode,
  ForNode,
  IfNode,
  MatchNode,
  PropValue,
  SlotNode,
  SparkProgram,
} from "@impower/sparkdown/src/compiler/types";
import type { TableId, ValueRef, Vm } from "@impower/sparkdown/src/vm";
import { describe, expect, test } from "vitest";
import { Element } from "../../src/game/modules/ui/classes/helpers/Element";
import { ControlFlow } from "../../src/game/modules/ui/reactive/ControlFlow";
import { PropResolver } from "../../src/game/modules/ui/reactive/PropResolver";
import { makeScope, type ReactiveScope } from "../../src/game/modules/ui/reactive/reactiveRegions";
import { ReactiveTreeReconciler } from "../../src/game/modules/ui/reactive/ReactiveTreeReconciler";
import { SparkleDomRenderer } from "../../src/game/modules/ui/reactive/SparkleDomRenderer";
import { VmBindingRuntime } from "../../src/game/modules/ui/reactive/VmBindingRuntime";

type Plain = string | number | boolean | null;

type Row = { [field: string]: Plain | Row | Row[] };

type Stored = Plain | Row | Row[];

const bindingOf = (source: string, ...params: string[]): Binding =>
  ({ exprId: source, source, params, span: { line: 0, from: 0, to: 0 } }) as never;

const bound = (source: string, ...params: string[]): PropValue => ({ kind: "binding", binding: bindingOf(source, ...params) });

const says = (value: string): ContentPart => ({ kind: "literal", text: value });

const reads = (source: string, ...params: string[]): ContentPart => ({ kind: "binding", binding: bindingOf(source, ...params) });

const element = (tag: string, rest: Partial<ElementNode> = {}): ElementNode =>
  ({ kind: "element", tag, classes: [], props: {}, events: [], children: [], ...rest }) as ElementNode;

const text = (...content: ContentPart[]) => element("text", { content });

const box = (...children: BodyNode[]) => element("box", { children });

const when = (condition: string, children: BodyNode[], otherwise?: BodyNode[]): IfNode => ({
  kind: "if",
  branches: [{ condition: bindingOf(condition), children }],
  ...(otherwise ? { else: otherwise } : {}),
});

const each = (source: Binding, name: string, children: BodyNode[], otherwise?: BodyNode[]): ForNode => ({
  kind: "for",
  bindings: [name],
  each: source,
  children,
  ...(otherwise ? { else: otherwise } : {}),
});

const slot: SlotNode = { kind: "slot" };

const card: ComponentNode = {
  kind: "component",
  name: "card",
  params: ["who"],
  children: [text(says("card: "), reads("who.name", "who"))],
};

const panel: ComponentNode = {
  kind: "component",
  name: "panel",
  params: ["who"],
  children: [text(says("panel: "), reads("who.name", "who")), when("open", [slot])],
};

const cardOf = (who: PropValue) => element("card", { params: [who] });

const panelOf = (who: PropValue, ...children: BodyNode[]) => element("panel", { params: [who], children });

function story(initial: Record<string, Stored>) {
  const globals: Record<string, Stored> = { ...initial };
  const rows: (Row | Row[])[] = [];
  const held = new Map<TableId, number>();
  const changed = new Set<string>();
  const refOf = (value: Stored): ValueRef => {
    if (typeof value !== "object" || value === null) {
      return { kind: "value", value } as ValueRef;
    }
    const at = rows.indexOf(value);
    return { kind: "table", table: (at >= 0 ? at : rows.push(value) - 1) as TableId } as ValueRef;
  };
  const vm = {
    hasFunction: () => true,
    callTracked: (name: string, args: ValueRef[]) => {
      const [first, field] = name.split(".");
      const [arg] = args;
      const from = arg ? (arg.kind === "table" ? rows[arg.table as number]! : (arg as { value: Plain }).value) : globals[first!]!;
      return {
        ok: true,
        values: [refOf(field ? (from as Row)[field]! : from)],
        reads: { globals: arg ? [] : [first], tables: [] },
        draws: 0,
        ambientReads: 0,
        diagnostics: [],
      };
    },
    entries: (table: TableId) =>
      (rows[table as number] as Row[]).map((value, index) => ({ key: index + 1, value: refOf(value) })),
    holdRef: ({ table }: { table: TableId }) => {
      held.set(table, (held.get(table) ?? 0) + 1);
      return true;
    },
    releaseRef: ({ table }: { table: TableId }) => {
      held.set(table, held.get(table)! - 1);
      expect(held.get(table)).toBeGreaterThanOrEqual(0);
    },
    takeChanges: () => {
      const names = [...changed];
      changed.clear();
      return { globals: names, tables: [] };
    },
  } as unknown as Vm;
  return {
    vm,
    set: (values: Record<string, Stored>) =>
      Object.entries(values).forEach(([name, value]) => {
        globals[name] = value;
        changed.add(name);
      }),
    held: () => [...held.values()].reduce((sum, count) => sum + count, 0),
  };
}

function layoutOf(initial: Record<string, Stored>, components: ComponentNode[] = [card, panel]) {
  const { vm, set, held: heldByStory } = story(initial);
  const reported: string[] = [];
  const bindings = new VmBindingRuntime({
    vm: () => vm,
    tree: () => undefined,
    building: () => undefined,
    noteCall: () => {},
    diagnosticsAt: (record) => record,
    report: (message) => reported.push(message),
    reported: () => 0,
  });
  const props = new PropResolver(bindings);
  const flow = new ControlFlow(bindings, props);
  const words = new Map<Element, string>();
  const log: string[] = [];
  const said = (el: Element): string => words.get(el) ?? el.children.map(said).join("|");
  let ids = 0;
  const tree = { relimit: () => {}, screenEdits: 0 };
  const updateElement = (el: Element, state: { content?: { text?: string } }) => {
    if (reconciler.refreshing) {
      tree.screenEdits += 1;
    }
    if (state.content?.text !== undefined) {
      words.set(el, state.content.text);
      log.push(`write ${state.content.text}`);
    }
  };
  const dom = new SparkleDomRenderer<ReactiveScope>(bindings, props, {
    createElement: (parent, { type = "div", name = "", content }, before) => {
      const el = new Element(parent, String((ids += 1)), type, name, before);
      tree.screenEdits += 1;
      if (content) {
        updateElement(el, { content: content as { text?: string } });
      }
      return el;
    },
    updateElement: (el, state) => updateElement(el, state as { content?: { text?: string } }),
    createImage: () => {},
    mountChildren: (parent: Element, children: BodyNode[], scope: ReactiveScope) =>
      void reconciler.mountChildren(parent, children, scope, null),
    created: () => {},
    mounted: () => {},
    listen: () => {},
  });
  const destroyElement = (el: Element) => {
    log.push(`destroy ${said(el)}`);
    tree.screenEdits += 1;
    const gone = new Set<Element>();
    const collect = (node: Element) => {
      gone.add(node);
      node.children.forEach(collect);
    };
    collect(el);
    reconciler.elementsGone(gone);
    el.remove();
  };
  const motion = { shows: false, hides: false };
  const leaving: { el: Element; swaps: boolean }[] = [];
  const arrived: string[][] = [];
  const rewritten: number[] = [];
  const reconciler: ReactiveTreeReconciler = new ReactiveTreeReconciler(
    bindings,
    props,
    flow,
    dom,
    {
      moving: () => motion.shows || motion.hides,
      styled: (event: string) => (event === "show" ? motion.shows : motion.hides),
      arrive: (elements: Element[]) => void arrived.push(elements.map(said)),
      arrivesInGroup: () => {},
      comesBack: () => {},
      dropHeldBack: () => false,
      leavesAtOnce: () => false,
      retireElement: (el: Element, ...rest: unknown[]) => {
        el.remove();
        leaving.push({ el, swaps: rest[0] === true });
        return Promise.resolve();
      },
    } as never,
    tree,
    {
      program: () =>
        ({ sparkle: { components: Object.fromEntries(components.map((comp) => [comp.name, comp])) } }) as unknown as SparkProgram,
      nodePath: () => undefined,
      loopPasses: (_node, _env, entries) => entries.map((_entry, index) => String(index)),
      slotPlace: (outer) => outer,
      mountStream: (parent) => new Element(parent, String((ids += 1)), "div", "stream"),
      mountCast: (parent) => new Element(parent, String((ids += 1)), "div", "cast"),
      updateElement: (el, state) => updateElement(el, state as { content?: { text?: string } }),
      moveElement: (el, before) => {
        const { children } = el.parent!;
        if (children[children.indexOf(el) + 1] !== (before ?? undefined)) {
          log.push(`move ${said(el)} before ${before ? said(before) : "nothing"}`);
          el.parent!.moveChildBefore(el, before);
          tree.screenEdits += 1;
        }
      },
      destroyElement,
      rewriteCast: (_cast, id) => void rewritten.push(id),
      rewriteRemounted: (roots) => void log.push(`remounted ${roots.map(said).join(",")}`),
    },
  );
  const root = new Element(null, "root", "div", "");
  const scope = makeScope({});
  return {
    reconciler,
    root,
    scope,
    motion,
    leaving,
    arrived,
    rewritten,
    reported,
    bindings,
    set,
    log,
    mount: (...children: BodyNode[]) => reconciler.mountChildren(root, children, scope, null),
    change: (values: Record<string, Stored> = {}) => {
      set(values);
      log.length = 0;
      reconciler.refresh((refreshScope) => refreshScope(scope));
      return [...log];
    },
    leave: () => leaving.splice(0).forEach(({ el }) => destroyElement(el)),
    shown: () => root.children.map(said),
    stillThere: () => leaving.map(({ el }) => said(el)),
    held: () => {
      expect(bindings.refs.held).toBe(heldByStory());
      return heldByStory();
    },
  };
}

const row = (name: string): Row => ({ name });

const names = [text(reads("it.name", "it"))];

describe("ReactiveTreeReconciler builds and updates the groups of a layout", () => {
  test("a condition's branch stands where the condition is written, before the element after it", () => {
    const { mount, change, shown, reported } = layoutOf({ open: false });
    mount(text(says("top")), when("open", [text(says("a")), text(says("b"))], [text(says("closed"))]), text(says("bottom")));
    expect(shown()).toEqual(["top", "closed", "bottom"]);
    expect(change({ open: true })).toEqual(["destroy closed", "write a", "write b", "remounted a,b"]);
    expect(shown()).toEqual(["top", "a", "b", "bottom"]);
    expect(change({ open: true })).toEqual([]);
    expect(change({ open: false })).toEqual(["destroy a", "destroy b", "write closed", "remounted closed"]);
    expect(shown()).toEqual(["top", "closed", "bottom"]);
    expect(reported).toEqual([]);
  });

  test("a branch opened inside a branch, a row, a component or a slot stands before what follows the outermost of them", () => {
    const inner = when("open", [text(says("a"))]);
    for (const outer of [when("visible", [inner]), each(bindingOf("items"), "it", [inner]), panelOf(bound("hero"), inner)]) {
      const { mount, change, shown } = layoutOf({ open: false, visible: true, items: [row("sword")], hero: row("Ada") }, [
        card,
        { ...panel, children: [slot] },
      ]);
      mount(outer, text(says("end")));
      expect(shown()).toEqual(["end"]);
      change({ open: true });
      expect(shown()).toEqual(["a", "end"]);
    }
  });

  test("a match shows the case its value equals, and its else when none does", () => {
    const { mount, change, shown } = layoutOf({ mood: "sad", sad: "sad", glad: "glad" });
    const match: MatchNode = {
      kind: "match",
      expr: bindingOf("mood"),
      cases: [
        { value: bindingOf("glad"), children: [text(says("smiles"))] },
        { value: bindingOf("sad"), children: [text(says("cries"))] },
      ],
      else: [text(says("waits"))],
    };
    mount(match, text(says("end")));
    expect(shown()).toEqual(["cries", "end"]);
    change({ mood: "glad" });
    expect(shown()).toEqual(["smiles", "end"]);
    change({ mood: "calm" });
    expect(shown()).toEqual(["waits", "end"]);
  });

  test("a loop keeps each row's elements through a gain, a new order and a loss", () => {
    const [sword, shield, bow] = [row("sword"), row("shield"), row("bow")];
    const { mount, change, shown, root, held } = layoutOf({ items: [sword, shield] });
    mount(each(bindingOf("items"), "it", names), text(says("end")));
    const [first, second, end] = root.children;
    expect(shown()).toEqual(["sword", "shield", "end"]);
    expect(change({ items: [sword, bow, shield] })).toEqual(["write bow", "remounted bow", "move shield before end"]);
    expect(shown()).toEqual(["sword", "bow", "shield", "end"]);
    const added = root.children[1];
    expect(change({ items: [shield, sword, bow] })).toEqual(["move bow before end", "move sword before bow"]);
    expect(root.children).toEqual([second, first, added, end]);
    expect(held()).toBe(3);
    expect(change({ items: [shield, bow] })).toEqual(["destroy sword"]);
    expect(root.children).toEqual([second, added, end]);
    expect(held()).toBe(2);
  });

  test("a loop that empties shows its else before the element after it, and drops the else when it fills", () => {
    const { mount, change, shown, held } = layoutOf({ items: [], hero: row("Ada") });
    mount(each(bindingOf("items"), "it", names, [cardOf(bound("hero"))]), text(says("end")));
    expect(shown()).toEqual(["card: Ada", "end"]);
    expect(held()).toBe(1);
    change({ items: [row("sword"), row("shield")] });
    expect(shown()).toEqual(["sword", "shield", "end"]);
    expect(held()).toBe(2);
    change({ items: [] });
    expect(shown()).toEqual(["card: Ada", "end"]);
    expect(held()).toBe(1);
  });

  test("a component reads its own parameter, and the words between its braces read the caller's", () => {
    const { mount, change, shown, held } = layoutOf({ hero: row("Ada"), items: [row("sword"), row("shield")], open: true });
    mount(each(bindingOf("items"), "it", [panelOf(bound("hero"), text(reads("it.name", "it")))]));
    expect(shown()).toEqual(["panel: Ada", "sword", "panel: Ada", "shield"]);
    expect(held()).toBe(4);
    change({ hero: row("Eve") });
    expect(shown()).toEqual(["panel: Eve", "sword", "panel: Eve", "shield"]);
    expect(held()).toBe(4);
    change({ open: false });
    expect(shown()).toEqual(["panel: Eve", "panel: Eve"]);
    change({ open: true });
    expect(shown()).toEqual(["panel: Eve", "sword", "panel: Eve", "shield"]);
    expect(held()).toBe(4);
  });

  test("a slot appended to a group stands for content that another part mounts in it", () => {
    const { reconciler, root, scope, shown } = layoutOf({});
    const group = reconciler.mountChildren(root, [text(says("frame"))], scope, null);
    const region = reconciler.appendSlot(root, scope, group);
    expect(group.at(-1)).toEqual({ region });
    expect(scope.regions).toEqual([region]);
    region.content = reconciler.mountChildren(root, [text(says("inside"))], makeScope({}), null, region);
    expect(shown()).toEqual(["frame", "inside"]);
    reconciler.destroyGroup(group);
    expect(shown()).toEqual([]);
    expect(region.ended).toBe(true);
  });

  test("the entries of a stream and of a cast refresh, and a cast is written again only for an entry that changed the screen", () => {
    const { reconciler, scope, root, change, shown, rewritten } = layoutOf({ mood: "sad", open: false, late: false });
    const entry = (...children: BodyNode[]) => {
      const within = makeScope({});
      return { scope: within, group: reconciler.mountChildren(root, children, within, null) };
    };
    scope.streams.push({ element: root, entries: [entry(text(reads("mood")))] } as never);
    const still = entry(text(says("still")));
    const moving = entry(when("open", [text(says("new"))]));
    const shut = entry(when("late", [text(says("late"))]));
    const speaking = entry(text(reads("mood")));
    scope.casts.push({ element: root, views: new Map([[1, still], [2, moving], [3, shut], [4, speaking]]) } as never);
    change({ open: true, late: false });
    expect(shown()).toEqual(["sad", "still", "sad", "new"]);
    expect(rewritten.splice(0)).toEqual([2]);
    change({ mood: "glad" });
    expect(shown()).toEqual(["glad", "still", "glad", "new"]);
    expect(rewritten.splice(0)).toEqual([4]);
    change({ open: false });
    expect(rewritten).toEqual([2]);
  });

  test("a full refresh writes unchanged words once more, and only that one time", () => {
    const { reconciler, mount, change } = layoutOf({ mood: "sad" });
    mount(text(reads("mood")));
    expect(change()).toEqual([]);
    reconciler.refreshAllNext();
    expect(reconciler.refreshesAll).toBe(true);
    expect(change()).toEqual(["write sad"]);
    expect(reconciler.refreshesAll).toBe(false);
    expect(change()).toEqual([]);
  });

  test("a refresh that reads everything again draws what differs from what stands, though no change was noted", () => {
    const { reconciler, scope, bindings, mount, change, set, shown, log } = layoutOf({ open: true, mood: "sad", calm: "calm" });
    mount(text(reads("calm")), text(reads("mood")), when("open", [text(says("here"))]));
    set({ open: false, mood: "glad" });
    bindings.takeChanges();
    expect(change()).toEqual([]);
    reconciler.refresh((refreshScope) => refreshScope(scope), true);
    expect([shown(), log]).toEqual([["calm", "glad"], ["write glad", "destroy here", "remounted "]]);
    set({ mood: "sad" });
    bindings.takeChanges();
    expect(change()).toEqual([]);
  });

  test("it says it is refreshing while it is, and stops saying so when a refresh throws", () => {
    const { reconciler } = layoutOf({});
    const seen: boolean[] = [];
    reconciler.refreshAllNext();
    expect(() =>
      reconciler.refresh(() => {
        seen.push(reconciler.refreshing, reconciler.refreshesAll);
        throw new Error("broken");
      }),
    ).toThrow("broken");
    expect(seen).toEqual([true, true]);
    expect([reconciler.refreshing, reconciler.refreshesAll]).toEqual([false, false]);
  });
});

const HERO_AND_ITEMS = () => {
  const [sword, shield, bow] = [row("sword"), row("shield"), row("bow")];
  return { sword, shield, bow, globals: { open: true, hero: row("Ada"), items: [sword, shield, bow] } };
};

describe("ReactiveTreeReconciler releases every value a removed scope holds", () => {
  const items = each(bindingOf("items"), "it", names);
  const bodies: [string, BodyNode, number][] = [
    ["a component", cardOf(bound("hero")), 1],
    ["a component inside an element", box(cardOf(bound("hero"))), 1],
    ["a loop", items, 3],
    ["a loop inside an element", box(items), 3],
    ["a loop of components inside elements", each(bindingOf("items"), "it", [box(cardOf(bound("it", "it")))]), 6],
    ["a loop between a component's braces", panelOf(bound("hero"), items), 4],
  ];

  test.each(bodies)("%s goes with its branch at once when nothing animates", (_name, body, holds) => {
    const { mount, change, held, shown } = layoutOf(HERO_AND_ITEMS().globals);
    mount(when("visible", [body]));
    expect(held()).toBe(0);
    change({ visible: true });
    expect(held()).toBe(holds);
    change({ visible: false });
    expect(shown()).toEqual([]);
    expect(held()).toBe(0);
  });

  test.each(bodies)("%s goes with its branch once its elements have left", (_name, body, holds) => {
    const { mount, change, held, shown, stillThere, motion, leave } = layoutOf({ ...HERO_AND_ITEMS().globals, visible: true });
    mount(when("visible", [body]));
    const before = shown();
    motion.hides = true;
    change({ visible: false });
    expect(shown()).toEqual([]);
    expect(stillThere()).toEqual(before);
    expect(held()).toBe(holds);
    expect(change({ items: [row("axe")], hero: row("Eve") })).toEqual([]);
    expect(stillThere()).toEqual(before);
    expect(held()).toBe(holds);
    leave();
    expect(held()).toBe(0);
  });

  test("the words between a component's braces stop while they leave: a binding, a component, a branch and a loop, also inside an element", () => {
    const { mount, change, held, shown, stillThere, motion, leave } = layoutOf({ ...HERO_AND_ITEMS().globals, mood: "sad", more: false });
    const parts = [text(reads("mood")), cardOf(bound("hero")), when("more", [text(says("more"))]), items];
    mount(panelOf(bound("hero"), ...parts, box(...parts)));
    expect(held()).toBe(9);
    const words = shown().slice(1);
    motion.hides = true;
    change({ open: false });
    expect(held()).toBe(9);
    expect(stillThere()).toEqual(words);
    expect(change({ mood: "glad", more: true, hero: row("Eve"), items: [row("axe")] })).toEqual(["write panel: Eve"]);
    expect(shown()).toEqual(["panel: Eve"]);
    expect(stillThere()).toEqual(words);
    expect(held()).toBe(9);
    leave();
    expect(held()).toBe(1);
    change({ open: true });
    expect(shown()).toEqual(["panel: Eve", "glad", "card: Eve", "more", "axe", "glad|card: Eve|more|axe"]);
    expect(held()).toBe(5);
  });

  test("the elements of one scope release it only when the last of them has left", () => {
    const { mount, change, held, motion, leaving, reconciler } = layoutOf({ hero: row("Ada"), visible: true });
    mount(when("visible", [cardOf(bound("hero")), text(says("beside"))]));
    motion.hides = true;
    change({ visible: false });
    expect(leaving.map(({ swaps }) => swaps)).toEqual([false, false]);
    const [words, beside] = leaving.map(({ el }) => el);
    reconciler.elementsGone([words!]);
    expect(held()).toBe(1);
    reconciler.elementsGone([beside!]);
    expect(held()).toBe(0);
  });

  test.each([
    ["at once", false],
    ["once its elements have left", true],
  ])("a loop that loses one row of three releases that row's values %s", (_name, hides) => {
    const { sword, shield, bow, globals } = HERO_AND_ITEMS();
    const { mount, change, held, shown, motion, leave, leaving } = layoutOf(globals);
    mount(each(bindingOf("items"), "it", [text(reads("it.name", "it")), box(cardOf(bound("it", "it")))]));
    expect(held()).toBe(6);
    motion.hides = hides;
    change({ items: [sword, bow] });
    expect(leaving.length).toBe(hides ? 2 : 0);
    expect(held()).toBe(hides ? 6 : 4);
    leave();
    expect(shown()).toEqual(["sword", "card: sword", "bow", "card: bow"]);
    expect(held()).toBe(4);
    motion.hides = false;
    change({ items: [shield] });
    expect(shown()).toEqual(["shield", "card: shield"]);
    expect(held()).toBe(2);
    change({ items: [] });
    expect(held()).toBe(0);
  });

  test("a row that returns while its old elements leave is held twice, then once", () => {
    const { sword, shield, globals } = HERO_AND_ITEMS();
    const { mount, change, held, shown, motion, leave } = layoutOf({ ...globals, items: [sword, shield] });
    mount(items);
    motion.hides = true;
    change({ items: [sword] });
    expect(held()).toBe(2);
    change({ items: [sword, shield] });
    expect(held()).toBe(3);
    leave();
    expect(shown()).toEqual(["sword", "shield"]);
    expect(held()).toBe(2);
  });

  test("a closed group releases everything in it, and the elements of a part that is already leaving release it when they go", () => {
    const { reconciler, mount, change, held, motion, leave } = layoutOf({ ...HERO_AND_ITEMS().globals, visible: true });
    const group = mount(box(cardOf(bound("hero"))), when("visible", [items]), panelOf(bound("hero"), cardOf(bound("hero"))));
    expect(held()).toBe(6);
    motion.hides = true;
    change({ visible: false });
    expect(held()).toBe(6);
    reconciler.destroyGroup(group);
    expect(held()).toBe(3);
    leave();
    expect(held()).toBe(0);
  });

  test("the regions inside an element that stays while its layout ends release their values", () => {
    const { reconciler, mount, held, root, shown } = layoutOf(HERO_AND_ITEMS().globals);
    mount(box(cardOf(bound("hero")), box(items)));
    expect(held()).toBe(4);
    reconciler.endRegionsWithin(root.children[0]!);
    expect(shown()).toEqual(["card: Ada|sword|shield|bow"]);
    expect(held()).toBe(0);
  });
});

describe("ReactiveTreeReconciler hands motion to the timeline", () => {
  test("the elements a refresh adds arrive when they have a motion for it, and the ones first mounted do not", () => {
    const { mount, change, arrived, motion } = layoutOf({ open: false, items: [row("sword")], hero: row("Ada") });
    motion.shows = true;
    mount(when("open", [text(says("a")), text(says("b"))]), each(bindingOf("items"), "it", names, [text(says("none"))]));
    expect(arrived).toEqual([]);
    change({ open: true });
    expect(arrived.splice(0)).toEqual([["a", "b"]]);
    change({ items: [] });
    expect(arrived.splice(0)).toEqual([["none"]]);
    change({ items: [row("bow"), row("axe")] });
    expect(arrived.splice(0)).toEqual([["bow"], ["axe"]]);
    motion.shows = false;
    change({ items: [] });
    expect(arrived).toEqual([]);
  });

  test("a group that leaves tells the timeline whether another takes its place, and returns the elements that stay", () => {
    const { reconciler, root, motion, leaving } = layoutOf({});
    const group = () => reconciler.mountChildren(root, [text(says("a"))], makeScope({}), null);
    const [first, second, third] = [group(), group(), group()];
    const [one, two] = root.children;
    motion.hides = true;
    expect(reconciler.removeGroup(first)).toEqual([one]);
    expect(reconciler.removeGroup(second, true)).toEqual([two]);
    expect(leaving.map(({ swaps }) => swaps)).toEqual([false, true]);
    motion.hides = false;
    expect(reconciler.removeGroup(third, true)).toEqual([]);
    expect(root.children).toEqual([]);
  });
});
