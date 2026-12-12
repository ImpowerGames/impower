import { expect, test } from "vitest";
import { BeatMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/BeatMessage";
import { UpdateElementMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/UpdateElementMessage";
import { WriteTextMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/WriteTextMessage";
import { AudioClock } from "../../src/app/AudioClock";
import UIManager from "../../src/app/managers/UIManager";
import { createDOMHarness, flushMicrotasks, installJSDOM } from "./domTestHarness";

const src = `layout main {
  textbox {
    dialogue.outer {
      text
      line {
        dialogue.inner { text }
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

const nestedTargets = () => {
  const { overlay, restore } = installJSDOM();
  overlay.innerHTML = `<div class="dialogue outer"><div class="text"></div><div class="line"><div class="dialogue inner"><div class="text"></div></div></div></div>`;
  const ids: Record<string, Element> = {
    outer: overlay.querySelector(".outer")!,
    "outer-text": overlay.querySelector(".outer > .text")!,
    line: overlay.querySelector(".line")!,
    inner: overlay.querySelector(".inner")!,
    "inner-text": overlay.querySelector(".inner > .text")!,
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
  const beat = async (messages: unknown[]) => {
    ui.onReceiveNotification(BeatMessage.type.notification({ messages } as any));
    await flushMicrotasks(10);
  };
  const write = (target: string, instructions: unknown[]) =>
    WriteTextMessage.type.request({ target, instructions, instant: true } as any);
  const update = (element: string, params: Record<string, unknown>) =>
    UpdateElementMessage.type.request({ element, breakpoints: {}, ...params } as any);
  return {
    outer: ids["outer-text"]!,
    inner: ids["inner-text"]!,
    beat,
    write,
    update,
    restore,
  };
};

const hi = [{ text: "Hi", after: 0, over: 0 }];

test("a nested target's style updates between a clear and an identical write keep the outer letters", async () => {
  const { outer, inner, beat, write, update, restore } = nestedTargets();
  try {
    await beat([write("dialogue", hi)]);
    expect([outer.textContent, inner.textContent]).toEqual(["Hi", "Hi"]);
    const seen = await records([outer, inner], () =>
      beat([
        write("dialogue", []),
        update("inner", { style: { display: "none" } }),
        update("inner", { style: { display: null } }),
        update("line", { attributes: { "data-mark": "1" } }),
        write("dialogue", hi),
      ]),
    );
    expect(seen).toEqual([0, 0]);
    expect([outer.textContent, inner.textContent]).toEqual(["Hi", "Hi"]);
  } finally {
    restore();
  }
});

test("a change inside the target's own leaf still rebuilds its letters", async () => {
  const { outer, inner, beat, write, update, restore } = nestedTargets();
  try {
    await beat([write("dialogue", hi)]);
    const seen = await records([outer, inner], () =>
      beat([
        write("dialogue", []),
        update("outer-text", { content: { text: "x" } }),
        write("dialogue", hi),
      ]),
    );
    expect(seen[0]).toBeGreaterThan(0);
    expect([outer.textContent, inner.textContent]).toEqual(["Hi", "Hi"]);
  } finally {
    restore();
  }
});
