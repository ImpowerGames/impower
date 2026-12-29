import { describe, expect, test } from "vitest";
import { variantLayouts } from "@impower/sparkdown/src/compiler/syntax";
import { routeLine } from "../../src/game/core/classes/presenters/textLayouts";
import { EventMessage } from "../../src/game/core/classes/messages/EventMessage";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";
import { callInStory } from "../harness/gameUnderTest";

const DEFS = `define character.bunny {
  name = "BUNNY"
}

define character.raffles {
  name = "RAFFLES"
}
`;

interface Line {
  text: string;
  script: string;
  kind: string;
  variant?: string;
  speaker?: string;
}

const LINES: Line[] = [
  { text: "one", script: "BUNNY [receive]: one", kind: "dialogue", variant: "receive", speaker: "bunny" },
  { text: "two", script: "BUNNY [send]: two", kind: "dialogue", variant: "send", speaker: "bunny" },
  { text: "three", script: "BUNNY: three", kind: "dialogue", speaker: "bunny" },
  { text: "four", script: "RAFFLES [receive]: four", kind: "dialogue", variant: "receive", speaker: "raffles" },
  { text: "A bell rings.", script: "A bell rings.", kind: "action" },
];

interface Tree {
  name: string;
  source: string;
  showings?: string[];
  states?: boolean;
  undecided?: boolean;
}

const TREES: Tree[] = [
  {
    name: "an element in the layout",
    source: `layout phone {
  content #kind=dialogue #variant=receive { text }
}`,
  },
  {
    name: "an unlimited element and an action in the layout",
    source: `layout phone {
  content #kind=dialogue { text }
  content #kind=action { text }
}`,
  },
  {
    name: "an element limited to a speaker",
    source: `layout phone {
  content #kind=dialogue #speaker=bunny { text }
}`,
  },
  {
    name: "an exact-named element limited to another variant beside a class match",
    source: `layout phone {
  content #kind=dialogue #variant=send { text }
  content.bubble #kind=dialogue #variant=receive { text }
}`,
  },
  {
    name: "an element matched by its class",
    source: `layout phone {
  content.bubble #kind=dialogue #variant=receive { text }
}`,
  },
  {
    name: "an element in the outer layout's body",
    showings: ["inbox", "inbox/phone"],
    source: `layout inbox {
  content #kind=dialogue #variant=receive { text }
  slot { phone }
}

layout phone {
  decoration
}`,
  },
  {
    name: "a stream template",
    source: `layout phone {
  stream {
    template #kind=dialogue #variant=receive { text }
  }
}`,
  },
  {
    name: "limited and unlimited stream templates",
    source: `layout phone {
  stream {
    template.bubble.incoming #kind=dialogue #variant=receive { text }
    template.bubble #kind=dialogue { text }
  }
}`,
  },
  {
    name: "a stream template in the outer layout's body",
    showings: ["inbox", "inbox/phone"],
    source: `layout inbox {
  stream {
    template #kind=dialogue #variant=receive { text }
  }
  slot { phone }
}

layout phone {
  decoration
}`,
  },
  {
    name: "an element nested inside a stream template",
    source: `layout phone {
  stream {
    template.bubble {
      content #kind=dialogue #variant=receive { text }
    }
  }
}`,
  },
  {
    name: "a stream nested inside a stream template",
    source: `layout phone {
  stream {
    template.bubble {
      stream {
        template #kind=dialogue #variant=receive { text }
      }
    }
  }
}`,
  },
  {
    name: "a stream that carries the kind as a class",
    source: `layout phone {
  stream.dialogue #variant=receive {
    template #kind=action { text }
  }
}`,
  },
  {
    name: "a cast template",
    source: `layout phone {
  cast {
    template.actor {
      content #kind=dialogue #variant=receive { text }
    }
  }
}`,
  },
  {
    name: "a component with one slot",
    source: `component frame {
  box { slot }
}

layout phone {
  frame {
    content #kind=dialogue #variant=receive { text }
  }
}`,
  },
  {
    name: "a component with no slot given children",
    source: `component frame {
  decoration
}

layout phone {
  frame {
    content #kind=dialogue #variant=receive { text }
  }
}`,
  },
  {
    name: "a component whose slot is in a stream template",
    source: `component frame {
  stream {
    template.bubble { slot }
  }
}

layout phone {
  frame {
    content #kind=dialogue #variant=receive { text }
  }
}`,
  },
  {
    name: "a component whose slot is in a cast template",
    source: `component frame {
  cast {
    template.actor { slot }
  }
}

layout phone {
  frame {
    content #kind=dialogue #variant=receive { text }
  }
}`,
  },
  {
    name: "a component call carrying the kind as a class",
    source: `component frame {
  decoration
}

layout phone {
  frame.dialogue #variant=receive
}`,
  },
  {
    name: "a component with several slots",
    source: `component frame {
  top { slot head }
  bottom { slot }
}

layout phone {
  frame {
    fill head {
      content #kind=dialogue #variant=receive { text }
    }
    content #kind=action { text }
  }
}`,
  },
  {
    name: "a component with an unused named fill",
    source: `component frame {
  bottom { slot }
}

layout phone {
  frame {
    fill head {
      content #kind=dialogue #variant=receive { text }
    }
  }
}`,
  },
  {
    name: "a component used twice",
    source: `component incoming {
  content #kind=dialogue #variant=receive { text }
}

layout phone {
  incoming
  incoming
}

layout radio {
  incoming
}`,
  },
  {
    name: "a component used twice, once given the element",
    source: `component frame {
  box { slot }
}

layout phone {
  frame
  frame {
    content #kind=action { text }
  }
}`,
  },
  {
    name: "a component inside its own slot",
    source: `component frame {
  box { slot }
}

layout phone {
  frame {
    frame {
      content #kind=dialogue #variant=receive { text }
    }
  }
}`,
  },
  {
    name: "a slot passed on to another component",
    source: `component inner {
  box { slot }
}

component outer {
  inner { slot }
}

layout phone {
  outer {
    content #kind=dialogue #variant=receive { text }
  }
}`,
  },
  {
    name: "a slot passed on to a component without a slot",
    source: `component inner {
  decoration
}

component outer {
  inner { slot }
}

layout phone {
  outer {
    content #kind=dialogue #variant=receive { text }
  }
}`,
  },
  {
    name: "a slot passed on into a stream template",
    source: `component inner {
  stream {
    template #kind=dialogue #variant=receive { slot }
  }
}

component outer {
  inner { slot }
}

layout phone {
  outer { text }
}`,
  },
  {
    name: "a component as a stream template",
    source: `component incoming {
  content #kind=dialogue #variant=receive { text }
}

layout phone {
  stream {
    template { incoming }
  }
}`,
  },
  {
    name: "a component template carrying the kind",
    source: `component incoming {
  content.bubble #kind=dialogue { text }
}

layout phone {
  stream {
    template #kind=dialogue #variant=receive { incoming }
  }
}`,
  },
  {
    name: "a component template carrying the kind with no element of it",
    source: `component incoming {
  bubble { text }
}

layout phone {
  stream {
    template #kind=dialogue #variant=receive { incoming }
  }
}`,
  },
  {
    name: "a component template that takes children",
    source: `component incoming {
  content.bubble #kind=dialogue { slot }
}

layout phone {
  stream {
    template #kind=dialogue #variant=receive { incoming { text } }
  }
}`,
  },
  {
    name: "a component holding a stream inside a slot of another",
    source: `component frame {
  box { slot }
}

component thread {
  stream {
    template #kind=dialogue #variant=receive { text }
  }
}

layout phone {
  frame {
    thread
  }
}`,
  },
  {
    name: "a component holding a stream, used twice",
    source: `component thread {
  stream {
    template #kind=dialogue #variant=receive { text }
  }
}

layout phone {
  thread
  thread
}`,
  },
  {
    name: "a component used as a template that holds a stream",
    source: `component box {
  stream {
    template #kind=dialogue #variant=receive { text }
  }
}

layout phone {
  stream {
    template { box }
  }
}`,
  },
  {
    name: "a stream in a component slot nested three deep",
    source: `component frame {
  stream {
    template.bubble #kind=dialogue #variant=receive { slot }
  }
}

component wrap {
  box { frame { slot } }
}

layout phone {
  wrap { text }
}`,
  },
  {
    name: "the element in both branches of an if",
    source: `store alt = false

layout phone {
  if alt then
    content.alt #kind=dialogue #variant=receive { text }
  else
    content #kind=dialogue #variant=receive { text }
  end
}`,
    states: true,
  },
  {
    name: "the element in one branch of an if",
    source: `store alt = false

layout phone {
  if alt then
    content #kind=dialogue #variant=receive { text }
  end
}`,
    states: true,
  },
  {
    name: "a slot inside an if in a component",
    source: `store alt = false

component frame {
  if alt then
    box { slot }
  else
    decoration
  end
}

layout phone {
  frame {
    content #kind=dialogue #variant=receive { text }
  }
}`,
    states: true,
  },
  {
    name: "a slot in both branches of an if in a component",
    source: `store alt = false

component frame {
  if alt then
    box { slot }
  else
    panel { slot }
  end
}

layout phone {
  frame {
    content #kind=dialogue #variant=receive { text }
  }
}`,
    states: true,
  },
  {
    name: "a stream inside an if",
    source: `store alt = false

layout phone {
  if alt then
    stream {
      template #kind=dialogue #variant=receive { text }
    }
  end
}`,
    states: true,
  },
  {
    name: "an if inside a component template",
    source: `store alt = false

component incoming {
  if alt then
    content.bubble.changed #kind=dialogue { text }
  else
    content.bubble.original #kind=dialogue { text }
  end
}

layout phone {
  stream {
    template #kind=dialogue #variant=receive { incoming }
  }
}`,
    states: true,
  },
  {
    name: "the element in every case of a match",
    source: `store alt = false

layout phone {
  match alt do
    case true
      content.alt #kind=dialogue #variant=receive { text }
    else
      content #kind=dialogue #variant=receive { text }
  end
}`,
    states: true,
  },
  {
    name: "a slot in one case of a match in a component",
    source: `store alt = false

component frame {
  match alt do
    case true
      box { slot }
    else
      decoration
  end
}

layout phone {
  frame {
    content #kind=dialogue #variant=receive { text }
  }
}`,
    states: true,
  },
  {
    name: "a condition on a component's parameter around its slot",
    source: `store alt = false

component frame(open) {
  if open then
    box { slot }
  else
    decoration
  end
}

layout phone {
  frame(alt) {
    content #kind=dialogue #variant=receive { text }
  }
}`,
    states: true,
  },
  {
    name: "a component whose two uses pick different branches",
    source: `store alt = false

component frame(open) {
  if open then
    box { slot }
  else
    decoration
  end
}

layout phone {
  frame(alt) {
    content #kind=dialogue #variant=receive { text }
  }
  frame(not alt) {
    content.other #kind=dialogue #variant=receive { text }
  }
}`,
    states: true,
    undecided: true,
  },
  {
    name: "a condition on a for loop's local",
    source: `store alt = false

layout phone {
  for row in (alt and { true } or { false }) do
    if row then
      content #kind=dialogue #variant=receive { text }
    end
  end
}`,
    states: true,
  },
  {
    name: "a fill inside a condition",
    source: `store alt = false

component frame {
  top { slot head }
  bottom { slot }
}

layout phone {
  frame {
    if alt then
      fill head {
        content #kind=dialogue #variant=receive { text }
      }
    end
  }
}`,
    states: true,
  },
  {
    name: "an outer layout's slot inside a component",
    showings: ["inbox", "inbox/phone"],
    source: `component frame {
  panel { slot }
}

layout inbox {
  frame { slot { phone } }
}

layout phone {
  content #kind=dialogue #variant=receive { text }
}`,
  },
  {
    name: "a component that passes one named slot on and drops another",
    source: `component inner {
  box { slot kept }
}

component outer {
  inner {
    fill kept { slot a }
  }
}

layout phone {
  outer {
    fill a {
      content #kind=dialogue #variant=receive { text }
    }
    fill b {
      content #kind=action { text }
    }
  }
}`,
  },
  {
    name: "the element in a for loop over the story's state",
    source: `store alt = false

layout phone {
  for row in (alt and { 1 } or {}) do
    content #kind=dialogue #variant=receive { text }
  end
}`,
    states: true,
  },
  {
    name: "a component with a slot in an if, inside a stream template",
    source: `store alt = false

component frame {
  if alt then
    box { slot }
  end
}

layout phone {
  stream {
    template #kind=dialogue #variant=receive {
      frame { text }
    }
  }
}`,
    states: true,
  },
];

type Harness = ReturnType<typeof createHarness>;
const ui = (h: Harness): any => h.game.module.ui;
const coordinator = (h: Harness): any => (h.game as any)._coordinator;

const wire = (messages: any[]): any[] =>
  messages.flatMap((m) => (Array.isArray(m?.params?.messages) ? wire(m.params.messages) : [m]));

const current = (h: Harness): string =>
  Object.values(coordinator(h)?._instructions?.text ?? {})
    .flatMap((events: any) => events)
    .map((event: any) => event.text ?? "")
    .join("");

async function tick(h: Harness) {
  for (let i = 0; i < 12; i += 1) {
    coordinator(h)?.onUpdate({ deltaMS: 100 });
    await flushMicrotasks(10);
  }
}

async function advanceTo(h: Harness, text: string) {
  for (let i = 0; i < 12 && !current(h).includes(text); i += 1) {
    await tick(h);
    coordinator(h)?.onMessage(EventMessage.type.notification({ type: "pointerdown", button: 0 } as never));
    await tick(h);
  }
  expect(current(h)).toContain(text);
}

const descendants = (el: any): any[] => (el ? [el, ...el.children.flatMap(descendants)] : []);

const showingsOf = (tree: Tree): string[] => tree.showings ?? ["phone"];

function openedElements(h: Harness, tree: Tree): Set<string> {
  return new Set(
    showingsOf(tree)
      .flatMap((showing) => descendants(ui(h)._mountedLayouts.get(showing)?.element))
      .filter((el) => !ui(h).elementTree.insideCast(el))
      .map((el) => el.id),
  );
}

function writtenTo(h: Harness, text: string): string[] {
  const live = descendants(ui(h)._root);
  const ids = new Set(live.map((el) => el.id));
  const found = new Set<string>();
  for (const m of wire(h.messages)) {
    if (m?.method !== "ui/write-text") continue;
    if ((m.params?.instructions ?? []).map((i: any) => i.text ?? "").join("") !== text) continue;
    const named = live.filter((el) => el.name === m.params.target);
    const matched = named.length > 0 ? named : live.filter((el) => el.isMatch(m.params.target));
    const targets: string[] = m.params.elements ?? matched.map((el) => el.id);
    for (const id of targets) {
      if (ids.has(id)) found.add(id);
    }
  }
  return [...found];
}

interface Observed {
  shown: boolean[];
  held: boolean[];
  claimed: boolean[];
}

async function observe(tree: Tree, alt: boolean): Promise<Observed> {
  const source = alt ? tree.source.replace("store alt = false", "store alt = true") : tree.source;
  const h = createHarness(
    `${DEFS}\n${source}\n\nscene start\n  [[close textbox]]\n  [[open ${showingsOf(tree)[0]}]]\n${LINES.map((line) => `  ${line.script}\n`).join("")}end\n`,
    0,
    { autoOpenAll: false, reactive: true },
  );
  await h.ready;
  expect(h.errors).toEqual([]);
  h.game.context.system.previewing = undefined;
  h.game.start();
  await tick(h);
  const shown: boolean[] = [];
  for (const line of LINES) {
    await advanceTo(h, line.text);
    const opened = openedElements(h, tree);
    shown.push(writtenTo(h, line.text).some((id) => opened.has(id)));
  }
  const sparkle = h.game.program?.sparkle;
  return {
    shown,
    held: LINES.map((line) =>
      showingsOf(tree).some((showing) =>
        ui(h).showingHoldsLine(showing, line.kind, { variant: line.variant, speaker: line.speaker }),
      ),
    ),
    claimed: LINES.map((line) =>
      line.variant
        ? variantLayouts(sparkle, line.kind, line.variant).some((name) => ["inbox", "phone"].includes(name))
        : false,
    ),
  };
}

describe("the walker holds a line exactly when the mounted layout shows it (I-2744)", () => {
  test.each(TREES)("$name", async (tree) => {
    const runs: Observed[] = [];
    for (const alt of tree.states ? [false, true] : [false]) {
      runs.push(await observe(tree, alt));
    }
    const report = LINES.map((line, index) => ({
      line: line.script,
      held: runs.map((run) => run.held[index]),
      claimed: runs.map((run) => run.claimed[index]),
      shown: runs.map((run) => run.shown[index]),
    }));
    for (const row of report) {
      if (tree.undecided) {
        expect(row.held.every((held, run) => !held || row.shown[run]), JSON.stringify(row)).toBe(true);
      } else {
        expect(row.held, JSON.stringify(row)).toEqual(row.shown);
      }
      row.claimed.forEach((claimed, run) => {
        if (claimed) {
          expect(row.shown[run], JSON.stringify(row)).toBe(true);
        }
      });
    }
  });
});

describe("routing reads the mounted branch without running story logic (I-2744)", () => {
  test("a condition that changes the story's state runs only when the layout mounts", async () => {
    const h = createHarness(
      `store calls = 0

function bump()
  calls = calls + 1
  return true
end

function getCalls()
  return calls
end

layout main {
  if bump() then
    content #kind=dialogue { text }
  end
}

scene start
  Hello.
end
`,
      0,
      { autoOpenAll: false },
    );
    await h.ready;
    expect(h.errors).toEqual([]);
    const before = callInStory(h.game, "getCalls");
    routeLine(h.game, { text: { dialogue: [{ text: "hello" }] } } as any);
    expect(ui(h).showingHoldsLine("main", "dialogue", {})).toBe(true);
    expect(callInStory(h.game, "getCalls")).toBe(before);
  });

  test("a condition in a template the line does not use reports no error", async () => {
    const h = createHarness(
      `store payload = {}

layout phone {
  stream {
    template #kind=action {
      if payload.missing.value then
        decoration
      end
    }
    template #kind=dialogue #variant=receive { text }
  }
}

scene start
  Hello.
end
`,
      0,
      { autoOpenAll: true },
    );
    await h.ready;
    expect(h.errors).toEqual([]);
    const before = h.game.runtimeErrorsReported;
    expect(ui(h).showingHoldsLine("phone", "dialogue", { variant: "receive" })).toBe(true);
    expect(h.game.runtimeErrorsReported).toBe(before);
  });
});

describe("a content limited to a variant beside one with no limit in another open layout (I-2744)", () => {
  test("the line shows in at least one open layout", async () => {
    const h = createHarness(
      `${DEFS}
layout radio {
  content #kind=dialogue { text }
}

layout phone {
  content.bubble #kind=dialogue #variant=receive { text }
}

scene start
  [[close textbox]]
  [[open radio]]
  [[open phone]]
  BUNNY [receive]: one
end
`,
      0,
      { autoOpenAll: false, reactive: true },
    );
    await h.ready;
    expect(h.errors).toEqual([]);
    h.game.context.system.previewing = undefined;
    h.game.start();
    await tick(h);
    await advanceTo(h, "one");
    const open = [...ui(h)._mountedLayouts.values()].flatMap((mounted: any) =>
      descendants(mounted.element).map((el: any) => el.id),
    );
    expect(writtenTo(h, "one").some((id) => open.includes(id))).toBe(true);
    expect(ui(h).showingHoldsLine("phone", "dialogue", { variant: "receive", speaker: "bunny" })).toBe(true);
    expect(ui(h).showingHoldsLine("radio", "dialogue", { variant: "receive", speaker: "bunny" })).toBe(true);
  });
});
