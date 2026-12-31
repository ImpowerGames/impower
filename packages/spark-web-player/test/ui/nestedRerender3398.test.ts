import { expect, test } from "vitest";
import { BatchElementsMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/BatchElementsMessage";
import { BeginReconcileMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/BeginReconcileMessage";
import { WriteTextMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/WriteTextMessage";
import { AudioClock } from "../../src/app/AudioClock";
import UIManager from "../../src/app/managers/UIManager";
import { createDOMHarness, flushMicrotasks, installJSDOM } from "./domTestHarness";

let beatNumber = 0;

const script = (dialogue: string) => `replace layout main {
  talkbox {
    ${dialogue}
  }
}


scene start
  HERO: Do you understand?
end
`;

const records = async (target: Element, act: () => Promise<void>) => {
  const seen: MutationRecord[] = [];
  const mo = new (target.ownerDocument.defaultView as any).MutationObserver(
    (r: MutationRecord[]) => seen.push(...r),
  );
  mo.observe(target, { childList: true, subtree: true, characterData: true });
  await act();
  await flushMicrotasks(10);
  seen.push(...mo.takeRecords());
  mo.disconnect();
  return seen.length;
};

const rerenderTwice = async (dialogue: string) => {
  const src = script(dialogue);
  const line = src.split("\n").findIndex((l) => l.includes("HERO:"));
  const h = createDOMHarness(src, line, { compose: true });
  await h.ready;
  await h.rerender(src, line);
  await flushMicrotasks(10);
  const target = h.overlay.querySelector(".inner > .text")!;
  expect(target).not.toBeNull();
  expect(target.textContent).toBe("Do you understand?");
  const count = await records(target, () => h.rerender(src, line));
  expect(target.textContent).toBe("Do you understand?");
  return count;
};

test("identical rerender leaves nested dialogue letters untouched", async () => {
  const count = await rerenderTwice(`content.outer #kind=dialogue {
      line {
        content.inner #kind=dialogue { text }
      }
    }`);
  expect(count).toBe(0);
});

test("identical rerender leaves letters untouched three dialogue targets deep", async () => {
  const count = await rerenderTwice(`content.outer #kind=dialogue {
      content.mid #kind=dialogue {
        content.inner #kind=dialogue { text }
      }
    }`);
  expect(count).toBe(0);
});

const twoTargets = () => {
  const { overlay, restore } = installJSDOM();
  overlay.innerHTML = `<div id="a" class="dialogue a"><div class="text"></div></div><div id="b" class="dialogue b"><div class="text"></div></div>`;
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
  const reconcile = () => BeginReconcileMessage.type.notification({} as any);
  return {
    a: overlay.querySelector("#a .text")!,
    b: overlay.querySelector("#b .text")!,
    batch,
    write,
    reconcile,
    restore,
  };
};

const hi = [{ text: "Hi", after: 0, over: 0 }];

test("separate clears of two targets are undone by one identical write to both", async () => {
  const { a, b, batch, write, restore } = twoTargets();
  try {
    await batch([write("dialogue", hi)]);
    expect([a.textContent, b.textContent]).toEqual(["Hi", "Hi"]);
    const inA = await records(a, async () => {
      const inB = await records(b, () =>
        batch([write("dialogue a", []), write("dialogue b", []), write("dialogue", hi)]),
      );
      expect(inB).toBe(0);
    });
    expect(inA).toBe(0);
    expect([a.textContent, b.textContent]).toEqual(["Hi", "Hi"]);
  } finally {
    restore();
  }
});

test("a write to fewer targets than were cleared leaves the rest cleared", async () => {
  const { a, b, batch, write, restore } = twoTargets();
  try {
    await batch([write("dialogue", hi)]);
    await batch([write("dialogue a", []), write("dialogue", []), write("dialogue a", hi)]);
    expect([a.textContent, b.textContent]).toEqual(["Hi", ""]);
  } finally {
    restore();
  }
});

test("a clear before a reconcile pass is undone by the pass's identical write", async () => {
  const { a, batch, write, reconcile, restore } = twoTargets();
  try {
    await batch([write("dialogue a", hi)]);
    const inA = await records(a, () =>
      batch([write("dialogue a", []), reconcile(), write("dialogue a", hi)]),
    );
    expect(inA).toBe(0);
    expect(a.textContent).toBe("Hi");
  } finally {
    restore();
  }
});

test("a clear of one target before a reconcile pass is undone by an identical write to both", async () => {
  const { a, b, batch, write, reconcile, restore } = twoTargets();
  try {
    await batch([write("dialogue", hi)]);
    const inA = await records(a, async () => {
      const inB = await records(b, () =>
        batch([write("dialogue a", []), reconcile(), write("dialogue", hi)]),
      );
      expect(inB).toBe(0);
    });
    expect(inA).toBe(0);
    expect([a.textContent, b.textContent]).toEqual(["Hi", "Hi"]);
  } finally {
    restore();
  }
});
