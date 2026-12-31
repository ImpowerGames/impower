import { expect, test } from "vitest";
import { BatchElementsMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/BatchElementsMessage";
import { CreateElementMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/CreateElementMessage";
import { UpdateElementMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/UpdateElementMessage";
import { WriteTextMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/WriteTextMessage";
import { AudioClock } from "../../src/app/AudioClock";
import UIManager from "../../src/app/managers/UIManager";
import { createDOMHarness, flushMicrotasks, installJSDOM } from "./domTestHarness";

let beatNumber = 0;

const src = `replace layout main {
  talkbox {
    content.outer #kind=dialogue {
      text
      line {
        content.inner #kind=dialogue { text }
      }
    }
  }
}


scene start
  HERO: Do you understand?
end
`;

const records = async (targets: Element[], act: () => Promise<void>) => {
  const seen = targets.map(() => 0);
  const observers = targets.map((target, i) => {
    const mo = new (target.ownerDocument.defaultView as any).MutationObserver(
      (r: MutationRecord[]) => (seen[i]! += r.length),
    );
    mo.observe(target, { childList: true, subtree: true, characterData: true });
    return mo;
  });
  await act();
  await flushMicrotasks(10);
  observers.forEach((mo, i) => {
    seen[i]! += mo.takeRecords().length;
    mo.disconnect();
  });
  return seen;
};

test("identical rerender keeps letters when the outer dialogue target has its own text", async () => {
  const line = src.split("\n").findIndex((l) => l.includes("HERO:"));
  const h = createDOMHarness(src, line, { compose: true });
  await h.ready;
  await h.rerender(src, line);
  await flushMicrotasks(10);
  const outer = h.overlay.querySelector(".outer > .text")!;
  const inner = h.overlay.querySelector(".inner > .text")!;
  expect(outer.textContent).toBe("Do you understand?");
  expect(inner.textContent).toBe("Do you understand?");
  const seen = await records([outer, inner], () => h.rerender(src, line));
  expect(outer.textContent).toBe("Do you understand?");
  expect(inner.textContent).toBe("Do you understand?");
  expect(seen).toEqual([0, 0]);
});

const nestedTargets = (leaf = "text") => {
  const { overlay, restore } = installJSDOM();
  overlay.innerHTML = `<div class="dialogue outer"><div class="${leaf}"></div><div class="slot"></div><div class="line"><div class="dialogue inner"><div class="${leaf}"></div></div></div></div>`;
  const ids: Record<string, Element> = {
    outer: overlay.querySelector(".outer")!,
    "outer-leaf": overlay.querySelector(`.outer > .${leaf}`)!,
    slot: overlay.querySelector(".slot")!,
    line: overlay.querySelector(".line")!,
    inner: overlay.querySelector(".inner")!,
    "inner-leaf": overlay.querySelector(`.inner > .${leaf}`)!,
  };
  for (const [id, el] of Object.entries(ids)) {
    (el as any).__sdId = id;
  }
  const ui = new UIManager({
    previewing: true,
    overlay,
    audioClock: new AudioClock(0, () => 0),
    emit: () => {},
  } as any);
  const batch = async (messages: unknown[]) => {
    ui.onReceiveNotification(BatchElementsMessage.type.notification({ beat: ++beatNumber, messages } as any));
    await flushMicrotasks(10);
  };
  const write = (target: string, instructions: unknown[]) =>
    WriteTextMessage.type.request({ target, instructions, instant: true } as any);
  const update = (element: string, params: Record<string, unknown>) =>
    UpdateElementMessage.type.request({ element, breakpoints: {}, ...params } as any);
  const create = (element: string, params: Record<string, unknown>) =>
    CreateElementMessage.type.request({ element, type: "div", breakpoints: {}, ...params } as any);
  return {
    outer: ids["outer-leaf"]!,
    inner: ids["inner-leaf"]!,
    slot: ids["slot"]!,
    batch,
    write,
    update,
    create,
    restore,
  };
};

const hi = [{ text: "Hi", after: 0, over: 0 }];

test.each(["text", "stroke"])(
  "a nested target's style updates between a clear and an identical write keep the outer %s letters",
  async (leaf) => {
    const { outer, inner, batch, write, update, restore } = nestedTargets(leaf);
    try {
      await batch([write("dialogue", hi)]);
      expect([outer.textContent, inner.textContent]).toEqual(["Hi", "Hi"]);
      const seen = await records([outer, inner], () =>
        batch([
          write("dialogue", []),
          update("inner", { style: { display: "none" } }),
          update("inner", { style: { display: null } }),
          update("line", { attributes: { "data-mark": "1" } }),
          update("slot", { style: { color: "red" } }),
          write("dialogue", hi),
        ]),
      );
      expect(seen).toEqual([0, 0]);
      expect([outer.textContent, inner.textContent]).toEqual(["Hi", "Hi"]);
    } finally {
      restore();
    }
  },
);

test("an update that changes nothing keeps the target's letters", async () => {
  const { outer, batch, write, update, restore } = nestedTargets();
  try {
    await batch([write("dialogue", hi)]);
    const seen = await records([outer], () =>
      batch([write("dialogue", []), update("outer-leaf", {}), write("dialogue", hi)]),
    );
    expect(seen).toEqual([0]);
    expect(outer.textContent).toBe("Hi");
  } finally {
    restore();
  }
});

test.each([
  ["its content replaced", { content: { text: "x" } }],
  ["its style changed", { style: { color: "red" } }],
])("the target's own leaf with %s still rebuilds its letters", async (_, change) => {
  const { outer, inner, batch, write, update, restore } = nestedTargets();
  try {
    await batch([write("dialogue", hi)]);
    const seen = await records([outer, inner], () =>
      batch([write("dialogue", []), update("outer-leaf", change), write("dialogue", hi)]),
    );
    expect(seen[0]).toBeGreaterThan(0);
    expect([outer.textContent, inner.textContent]).toEqual(["Hi", "Hi"]);
  } finally {
    restore();
  }
});

test("a child renamed in place into a text leaf with content is written", async () => {
  const { outer, slot, batch, write, create, restore } = nestedTargets();
  try {
    await batch([write("dialogue", hi)]);
    await batch([
      create("slot", { parent: "outer", before: "line", name: "text", content: { text: "placeholder" } }),
      write("dialogue", hi),
    ]);
    expect(slot.className).toBe("text");
    expect([outer.textContent, slot.textContent]).toEqual(["Hi", "Hi"]);
  } finally {
    restore();
  }
});

test("a style update on a child reclassed into a leaf earlier in the beat counts as a change to that leaf", async () => {
  const { outer, slot, batch, write, update, restore } = nestedTargets();
  try {
    await batch([write("dialogue", hi)]);
    await batch([
      update("slot", { attributes: { class: "text" } }),
      write("dialogue", hi),
      write("dialogue", []),
      update("slot", { style: { color: "red" } }),
      write("dialogue", hi),
    ]);
    expect([outer.textContent, slot.textContent]).toEqual(["Hi", "Hi"]);
    const seen = await records([outer, slot], () =>
      batch([write("dialogue", []), write("dialogue", hi)]),
    );
    expect(seen).toEqual([0, 0]);
    expect([outer.textContent, slot.textContent]).toEqual(["Hi", "Hi"]);
  } finally {
    restore();
  }
});
