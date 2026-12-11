import { expect, test } from "vitest";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";

const src = `layout main {
  textbox {
    dialogue.outer {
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
const line = src.split("\n").findIndex((l) => l.includes("HERO:"));

test("identical rerender leaves nested dialogue letters untouched", async () => {
  const h = createDOMHarness(src, line, { compose: true });
  await h.ready;
  await h.rerender(src, line);
  await flushMicrotasks(10);
  const target = h.overlay.querySelector(".inner > .text")!;
  expect(target).not.toBeNull();
  expect(target.textContent).toBe("Do you understand?");
  const records: MutationRecord[] = [];
  const mo = new (target.ownerDocument.defaultView as any).MutationObserver(
    (r: MutationRecord[]) => records.push(...r),
  );
  mo.observe(target, { childList: true, subtree: true, characterData: true });
  await h.rerender(src, line);
  await flushMicrotasks(10);
  records.push(...mo.takeRecords());
  mo.disconnect();
  expect(target.textContent).toBe("Do you understand?");
  expect(records.length).toBe(0);
});
