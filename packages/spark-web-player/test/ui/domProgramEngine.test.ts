import { describe, expect, test } from "vitest";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";
import { globalOf, madeByTheFactory } from "@impower/sparkdown/test/vmReads";

const SOURCE = `store count = 0
replace layout main {
  column {
    text "Count {count}"
    button "Add" @click=add
    button "Add two" @click=add_by(2)
    button "Add three" @click={ count = count + 3 }
  }
}
function add()
  count = count + 1
end
function add_by(n)
  count = count + n
end
`;

describe("a layout on the program engine", () => {
  test("runs a clicked button's handler through a tracked call and re-evaluates the binding it changed", async () => {
    const h = createDOMHarness(SOURCE, 0);
    await h.ready;
    await flushMicrotasks(10);
    const { vm } = h.game;
    expect(madeByTheFactory(vm)).toBe(true);
    const evaluated: string[] = [];
    const callTracked = vm.callTracked.bind(vm);
    vm.callTracked = (name, args) => {
      evaluated.push(name);
      return callTracked(name, args);
    };
    const text = () => h.overlay.querySelector(".main .text")?.textContent;
    const buttons = [
      ...h.overlay.querySelectorAll(".main .button"),
    ] as HTMLElement[];
    expect(text()).toBe("Count 0");
    expect(buttons.map((button) => button.textContent)).toEqual([
      "Add",
      "Add two",
      "Add three",
    ]);

    buttons[0]!.click();
    await flushMicrotasks(10);
    expect(evaluated).toContain("add");
    expect(text()).toBe("Count 1");

    evaluated.length = 0;
    buttons[1]!.click();
    await flushMicrotasks(10);
    expect(evaluated.some((name) => name.startsWith("__binding$"))).toBe(true);
    expect(text()).toBe("Count 3");

    evaluated.length = 0;
    buttons[2]!.click();
    await flushMicrotasks(10);
    expect(evaluated.some((name) => name.startsWith("__binding$"))).toBe(true);
    expect(text()).toBe("Count 6");
    expect(globalOf(vm, "count")).toBe(6);
  });
});
