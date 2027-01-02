import type { BodyNode, ContentPart, ElementNode, EventBinding, PropValue } from "@impower/sparkdown/src/compiler/types";
import type { Vm } from "@impower/sparkdown/src/vm";
import { describe, expect, test } from "vitest";
import type { Event } from "../../src/game/core/types/Event";
import { Element } from "../../src/game/modules/ui/classes/helpers/Element";
import { PropResolver } from "../../src/game/modules/ui/reactive/PropResolver";
import {
  INPUT_WIDGETS,
  SparkleDomRenderer,
  type ElementScope,
} from "../../src/game/modules/ui/reactive/SparkleDomRenderer";
import { VmBindingRuntime } from "../../src/game/modules/ui/reactive/VmBindingRuntime";

type Globals = Record<string, string | number | boolean | null>;

const bindingOf = (name: string) => ({ exprId: name, source: name, span: { line: 0, from: 0, to: 0 } }) as never;

const literal = (value: string | number | boolean): PropValue => ({ kind: "literal", value });

const bound = (name: string): PropValue => ({ kind: "binding", binding: bindingOf(name) });

const text = (value: string): ContentPart => ({ kind: "literal", text: value });

const shown = (name: string): ContentPart => ({ kind: "binding", binding: bindingOf(name) });

const element = (
  tag: string,
  { props = {}, content, events = [], children = [] }: {
    props?: Record<string, PropValue>;
    content?: ContentPart[];
    events?: EventBinding[];
    children?: BodyNode[];
  } = {},
): ElementNode =>
  ({ kind: "element", tag, classes: ["own"], props, events, children, ...(content ? { content } : {}) }) as ElementNode;

const CHANGE: EventBinding[] = [{ event: "change", handler: { kind: "ref", name: "changed" } }];

function rendererOver(globals: Globals = {}) {
  const log: string[] = [];
  const calls: unknown[] = [];
  const listeners = new Map<string, (event: Event) => void>();
  const mounted: string[] = [];
  const vm = {
    callTracked: (name: string, args: unknown[]) => {
      if (args.length > 0) calls.push([name, args]);
      return {
        ok: true,
        values: [{ kind: "value", value: globals[name] ?? null }],
        reads: { globals: [name], tables: [] },
        draws: 0,
        ambientReads: 0,
        diagnostics: [],
      };
    },
    textTracked: ({ value }: { value: unknown }) => ({
      ok: true,
      text: String(value),
      reads: { globals: [], tables: [] },
      draws: 0,
      ambientReads: 0,
      diagnostics: [],
    }),
  } as unknown as Vm;
  const bindings = new VmBindingRuntime({
    vm: () => vm,
    tree: () => undefined,
    building: () => undefined,
    noteCall: () => {},
    diagnosticsAt: (record) => record,
    report: (message) => log.push(message),
    reported: () => 0,
  });
  let ids = 0;
  const label = (el: Element) => `${el.type}#${el.id}`;
  const props = new PropResolver(bindings);
  const renderer = new SparkleDomRenderer<ElementScope>(bindings, props, {
    createElement: (parent, state, before) => {
      const { type = "div", name = "", ...rest } = state;
      const el = new Element(parent, String((ids += 1)), type, name, before);
      log.push(`create ${label(el)} in ${parent.id} ${JSON.stringify({ name, ...rest })}`);
      return el;
    },
    updateElement: (el, state) => log.push(`update ${label(el)} ${JSON.stringify(state)}`),
    createImage: (parent, images, property) => {
      log.push(`image in ${label(parent)} ${property} ${JSON.stringify(images)}`);
      return parent;
    },
    mountChildren: (parent, children, scope) => {
      for (const child of children) renderer.mountElement(parent, child as ElementNode, scope, null);
    },
    created: (el, node, _scope, { labels }) => log.push(`created ${label(el)} ${node.tag} ${JSON.stringify(labels)}`),
    mounted: (el) => mounted.push(label(el)),
    listen: (el, event, respond) => {
      log.push(`listen ${label(el)} ${event}`);
      listeners.set(event, respond);
    },
  });
  const root = new Element(null, "root", "div", "");
  const newScope = (): ElementScope => ({ env: {}, texts: [], attrs: [], styles: [], sliderFills: [], images: [] });
  const mount = (node: ElementNode, scope = newScope(), before: Element | null = null) => ({
    el: renderer.mountElement(root, node, scope, before),
    scope,
  });
  return { renderer, mount, log, calls, listeners, mounted, root, newScope };
}

const every = {
  color: literal("red"),
  background_color: bound("tone"),
  title: literal("fixed"),
  tooltip: bound("who"),
  disabled: literal(true),
  hidden: bound("off"),
};

const GLOBALS = { tone: "blue", who: "Ada", off: false, level: 4 };

const STYLE = { color: "red", background_color: "blue" };

const ATTRIBUTES = { title: "fixed", "data-tooltip": "Ada", disabled: "", hidden: null };

const styled = (scope: ElementScope) => scope.styles.map(({ element: el, prop, last }) => [el.type, prop, last]);

const attributed = (scope: ElementScope) =>
  scope.attrs.map(({ element: el, prop, last, boolean }) => [el.type, prop, last, boolean]);

const created = (name: string, attributes: object, style?: object) =>
  JSON.stringify({ name, attributes, ...(style ? { style } : {}) });

describe("SparkleDomRenderer", () => {
  test.each([
    ["box", "div"],
    ["button", "button"],
    ["orderedlist", "ol"],
    ["modal", "dialog"],
  ])("a %s keeps its styles, attributes, labels and handler, then mounts its content and children", (tag, type) => {
    const { mount, log, mounted } = rendererOver(GLOBALS);
    const { scope } = mount(
      element(tag, {
        props: { ...every, variant: bound("who"), clear: literal(true) },
        content: [text("Hi")],
        events: CHANGE,
        children: [element("span")],
      }),
    );
    expect(log).toEqual([
      `create ${type}#1 in root ${JSON.stringify({
        name: `${tag} own`,
        style: STYLE,
        attributes: { ...ATTRIBUTES, "data-variant": "Ada" },
      })}`,
      `created ${type}#1 ${tag} {"variant":"Ada"}`,
      `create span#2 in 1 ${JSON.stringify({ name: "", content: { text: "Hi" }, style: { display: "inline" } })}`,
      `listen ${type}#1 change`,
      `create span#3 in 1 ${JSON.stringify({ name: "span own" })}`,
      "created span#3 span {}",
    ]);
    expect(mounted).toEqual(["span#3", `${type}#1`]);
    expect(styled(scope)).toEqual([[type, "background_color", "blue"]]);
    expect(attributed(scope)).toEqual([
      [type, "data-tooltip", "Ada", false],
      [type, "hidden", null, true],
      [type, "data-variant", "Ada", false],
    ]);
  });

  test("an entry's labels replace those of the element made for it, and only of that one", () => {
    const { mount, log, root, newScope } = rendererOver(GLOBALS);
    const scope: ElementScope = { ...newScope(), labels: { parent: root, entry: { speaker: "Bo" } as never } };
    const props = { variant: literal("plain"), speaker: literal("Ada") };
    mount(element("box", { props, children: [element("box", { props })] }), scope);
    expect(log).toEqual([
      `create div#1 in root ${created("box own", { "data-speaker": "Bo" })}`,
      'created div#1 box {"speaker":"Bo"}',
      `create div#2 in 1 ${created("box own", { "data-variant": "plain", "data-speaker": "Ada" })}`,
      'created div#2 box {"variant":"plain","speaker":"Ada"}',
    ]);
  });

  test("an element is placed before the one it is given", () => {
    const { mount, root } = rendererOver();
    const { el: second } = mount(element("box"));
    const { el: first } = mount(element("textarea"), undefined, second);
    expect(root.children).toEqual([first, second]);
  });

  test("a foldout's content goes in its summary, and a picture's in an image", () => {
    const { mount, log } = rendererOver(GLOBALS);
    mount(element("foldout", { content: [text("Open")] }));
    mount(element("image", { content: [shown("tone")] }));
    mount(element("mask"));
    expect(log.filter((line) => !line.startsWith("created"))).toEqual([
      `create details#1 in root ${JSON.stringify({ name: "foldout own" })}`,
      `create summary#2 in 1 ${JSON.stringify({ name: "foldoutlabel" })}`,
      `create span#3 in 2 ${JSON.stringify({ name: "", content: { text: "Open" }, style: { display: "inline" } })}`,
      `create div#4 in root ${JSON.stringify({ name: "image own" })}`,
      'image in div#4 background_image ["blue"]',
      `create div#5 in root ${JSON.stringify({ name: "mask own" })}`,
      "image in div#5 mask_image [null]",
    ]);
  });

  test.each([
    ["input", "input", { type: "text" }],
    ["checkbox", "input", { type: "checkbox" }],
    ["radio", "input", { type: "radio" }],
    ["switch", "input", { type: "checkbox", role: "switch" }],
    ["slider", "input", { type: "range" }],
    ["textarea", "textarea", {}],
    ["select", "select", {}],
  ])("a %s without content keeps its styles, attributes and handler on one element", (tag, type, own) => {
    const { mount, log } = rendererOver(GLOBALS);
    const { el, scope } = mount(element(tag, { props: every, events: CHANGE }));
    expect(log).toEqual([
      `create ${type}#1 in root ${created(`${tag} own`, { ...own, ...ATTRIBUTES }, STYLE)}`,
      `listen ${type}#1 change`,
    ]);
    expect(el.type).toBe(type);
    expect(styled(scope)).toEqual([[type, "background_color", "blue"]]);
    expect(attributed(scope)).toEqual([
      [type, "data-tooltip", "Ada", false],
      [type, "hidden", null, true],
    ]);
    expect([...scope.styles[0]!.deps.globals]).toEqual(["tone"]);
  });

  test.each([
    ["input", ["text", "control"]],
    ["slider", ["text", "control"]],
    ["checkbox", ["control", "text"]],
    ["radio", ["control", "text"]],
    ["switch", ["control", "text"]],
  ])("a labelled %s keeps styles on the label and attributes on the control", (tag, order) => {
    const { mount, log } = rendererOver(GLOBALS);
    const { el, scope } = mount(element(tag, { props: every, content: [text("Hi "), shown("who")], events: CHANGE }));
    const { inputType, attributes: own } = INPUT_WIDGETS[tag]!;
    const lines: Record<string, (id: number) => string[]> = {
      text: (id) => [
        `create span#${id} in 1 ${JSON.stringify({ name: "", content: { text: "Hi Ada" }, style: { display: "inline" } })}`,
      ],
      control: (id) => [
        `create input#${id} in 1 ${created("control", { type: inputType, ...own, "data-widget-control": "", ...ATTRIBUTES })}`,
        `listen input#${id} change`,
      ],
    };
    expect(log).toEqual([
      `create label#1 in root ${JSON.stringify({ name: `${tag} own`, style: STYLE })}`,
      ...order.flatMap((part, i) => lines[part]!(i + 2)),
    ]);
    expect(el.type).toBe("label");
    expect(styled(scope)).toEqual([["label", "background_color", "blue"]]);
    expect(attributed(scope)).toEqual([
      ["input", "data-tooltip", "Ada", false],
      ["input", "hidden", null, true],
    ]);
    expect(scope.texts.map(({ element: span, last }) => [span.type, last])).toEqual([["span", JSON.stringify(["Hi ", "Ada"])]]);
  });

  test("a select's value is set once its options exist, and is updated before its other attributes", () => {
    const { mount, log } = rendererOver(GLOBALS);
    const { scope } = mount(
      element("select", {
        props: { title: bound("who"), value: bound("tone") },
        children: [element("option", { props: { value: literal("a"), title: bound("who") } })],
        events: CHANGE,
      }),
    );
    expect(log).toEqual([
      `create select#1 in root ${created("select own", { title: "Ada" })}`,
      `create option#2 in 1 ${created("option own", { value: "a", title: "Ada" })}`,
      `update select#1 ${JSON.stringify({ attributes: { value: "blue" } })}`,
      "listen select#1 change",
    ]);
    expect(attributed(scope)).toEqual([
      ["option", "title", "Ada", false],
      ["select", "value", "blue", false],
      ["select", "title", "Ada", false],
    ]);
  });

  test("a select's literal value is set after its options and never updated", () => {
    const { mount, log } = rendererOver();
    const { scope } = mount(element("select", { props: { value: literal("a") }, children: [element("option")] }));
    expect(log.map((line) => line.split(" ")[0])).toEqual(["create", "create", "update"]);
    expect(scope.attrs).toEqual([]);
  });

  test("an option writes every prop as an attribute, except a reserved one", () => {
    const { mount, log } = rendererOver(GLOBALS);
    const { scope } = mount(
      element("option", { props: { ...every, "data-ui-handler": literal("x"), value: literal("a") }, events: CHANGE }),
    );
    expect(log).toEqual([
      `create option#1 in root ${created("option own", {
        color: "red",
        "background-color": "blue",
        title: "fixed",
        tooltip: "Ada",
        disabled: "",
        hidden: null,
        value: "a",
      })}`,
      "listen option#1 change",
    ]);
    expect(scope.styles).toEqual([]);
    expect(attributed(scope)).toEqual([
      ["option", "background-color", "blue", false],
      ["option", "tooltip", "Ada", false],
      ["option", "hidden", null, true],
    ]);
  });

  test.each([
    ["written text", [text("Plain")], "Plain", undefined],
    ["one binding", [shown("who")], "Ada", "binding"],
    ["text around a binding", [text("Hi "), shown("who")], "Hi Ada", "content"],
  ])("an option without a value takes it from its content: %s", (_, content, value, kind) => {
    const { mount, log } = rendererOver(GLOBALS);
    const { scope } = mount(element("option", { content }));
    expect(log[0]).toBe(`create option#1 in root ${created("option own", { value })}`);
    expect(log).toHaveLength(2);
    expect(scope.attrs.map(({ prop, propValue }) => [prop, propValue.kind])).toEqual(kind ? [["value", kind]] : []);
  });

  test.each([
    ["value={level}", { value: bound("level") }, "4%", true],
    ["value={level} min=2 max=6", { value: bound("level"), min: literal(2), max: literal(6) }, "50%", true],
    ["value=50 max={level}", { value: literal(50), max: bound("level") }, "100%", true],
    ["value=5", { value: literal(5) }, "5%", false],
    ["value={who}", { value: bound("who") }, "0%", true],
    ["value=5 min=3 max=3", { value: literal(5), min: literal(3), max: literal(3) }, "0%", false],
  ])("a slider's fill is written after it is created: %s", (_, props, pct, live) => {
    const { mount, log } = rendererOver(GLOBALS);
    const { scope } = mount(element("slider", { props, events: CHANGE }));
    expect(log.slice(1)).toEqual([
      `update input#1 ${JSON.stringify({ style: { "--_fill-percentage": pct } })}`,
      "listen input#1 change",
    ]);
    expect(scope.sliderFills.map(({ last }) => last)).toEqual(live ? [pct] : []);
  });

  test("a slider without a value has no fill, and a labelled one fills its control", () => {
    const { mount, log } = rendererOver();
    mount(element("slider"));
    expect(log).toHaveLength(1);
    mount(element("slider", { props: { value: literal(5) }, content: [text("Volume")] }));
    expect(log.filter((line) => line.startsWith("update"))).toEqual([
      `update input#4 ${JSON.stringify({ style: { "--_fill-percentage": "5%" } })}`,
    ]);
  });

  test("a named handler gets the event's fields, and a closure gets them beside its scope", () => {
    const { mount, calls, listeners } = rendererOver();
    const closure = { ...(bindingOf("closure") as object), params: ["row", "event"] } as never;
    const scope: ElementScope = { env: { row: 7 }, texts: [], attrs: [], styles: [], sliderFills: [], images: [] };
    mount(
      element("input", {
        events: [...CHANGE, { event: "input", handler: { kind: "closure", binding: closure } }],
      }),
      scope,
    );
    listeners.get("change")!({ value: "typed", checked: 0, key: 5, type: "change" } as never);
    const table = { kind: "value", value: { value: "typed", checked: false, key: "5", type: "change" } };
    expect(calls).toEqual([["changed", [table]]]);
    listeners.get("input")!({ value: 3 } as never);
    expect(calls[1]).toEqual(["closure", [{ kind: "value", value: 7 }, { kind: "value", value: { value: 3 } }]]);
  });

  test("styled runs of text become one element each inside the text's span", () => {
    const { renderer, log, root } = rendererOver();
    renderer.mountRichTextSegments(root, [
      { text: "a", tag: "strong" },
      { text: "b", classes: ["loud", "red"], style: { color: "red" } },
    ]);
    expect(log).toEqual([
      `create strong#1 in root ${JSON.stringify({ name: "", content: { text: "a" }, style: { display: "inline" } })}`,
      `create span#2 in root ${JSON.stringify({ name: "loud red", content: { text: "b" }, style: { display: "inline", color: "red" } })}`,
    ]);
  });

  test("empty content makes no element, and written content is never updated", () => {
    const { mount, log } = rendererOver();
    mount(element("box", { content: [] }));
    const { scope } = mount(element("box", { content: [text("still")] }));
    expect(log.filter((line) => line.startsWith("create "))).toHaveLength(3);
    expect(scope.texts).toEqual([]);
  });
});
