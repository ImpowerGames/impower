import { describe, expect, test } from "vitest";
import { createDOMHarness, flushMicrotasks, type DOMHarness } from "./domTestHarness";

async function render(source: string): Promise<DOMHarness> {
  const h = createDOMHarness(source, 0, { reactive: true });
  await h.ready;
  await flushMicrotasks(20);
  return h;
}

const all = (h: DOMHarness, selector: string): HTMLElement[] => [
  ...h.overlay.querySelectorAll<HTMLElement>(`.main ${selector}`),
];

const some = (h: DOMHarness, selector: string, count: number): HTMLElement[] => {
  const found = all(h, selector);
  expect(found.length, selector).toBe(count);
  return found;
};

const one = (h: DOMHarness, selector: string): HTMLElement => some(h, selector, 1)[0]!;

const press = async (h: DOMHarness, selector: string): Promise<void> => {
  one(h, selector).click();
  await flushMicrotasks(20);
};

const words = (el: HTMLElement): string[] => [...el.classList].filter((word) => !word.startsWith("style-"));

const TILE = `component tile {
  box.framed #text_color="red" #child_gap=2 {
    slot
  }
}
`;

describe("what is written on a component's use goes to its outer element (I-3603)", () => {
  test("the outer element takes the component's name and the use's classes beside its own", async () => {
    const h = await render(`${TILE}
replace layout main {
  tile.wide #child_gap=8 {
    text "Inside"
  }
  tile
}
`);
    const [wide, plain] = some(h, ".tile", 2);
    expect(words(wide!)).toEqual(["box", "framed", "tile", "wide"]);
    expect(words(plain!)).toEqual(["box", "framed", "tile"]);
    expect(wide!.textContent).toContain("Inside");
  });

  test("the use's prop wins over the body's, and the body keeps the props the use leaves out", async () => {
    const h = await render(`replace component badge {
  box #opacity=0.2 #title="own"
}

replace layout main {
  badge.changed #opacity=0.7 #lang="fr"
  badge
}
`);
    const [changed, plain] = some(h, ".badge", 2);
    expect(changed!.style.opacity).toBe("0.7");
    expect(changed!.getAttribute("title")).toBe("own");
    expect(changed!.getAttribute("lang")).toBe("fr");
    expect(plain!.style.opacity).toBe("0.2");
    expect(plain!.hasAttribute("lang")).toBe(false);
  });

  test("a reactive prop follows its value and goes when the value is nil", async () => {
    const h = await render(`store hint = "first"

${TILE}
replace layout main {
  tile.wide #title={hint}
  button.change @click={ hint = "second" }
  button.drop @click={ hint = nil }
}
`);
    expect(one(h, ".tile").getAttribute("title")).toBe("first");
    await press(h, ".change");
    expect(one(h, ".tile").getAttribute("title")).toBe("second");
    await press(h, ".drop");
    expect(one(h, ".tile").hasAttribute("title")).toBe(false);
  });

  test("a click runs the component's own handler first, then the use's", async () => {
    const h = await render(`store log = ""

component press_me(word) {
  button.inner @click={ log = log .. word }
}

replace layout main {
  text.log "{log}"
  for name in {"b", "c"} do
    press_me("a").looped @click={ log = log .. name }
  end
  press_me("x").last @click={ log = log .. "y" }
}
`);
    const looped = some(h, ".looped", 2);
    looped[1]!.click();
    await flushMicrotasks(20);
    expect(one(h, ".log").textContent).toBe("ac");
    await press(h, ".last");
    expect(one(h, ".log").textContent).toBe("acxy");
  });

  test("props and events are read in the caller's scope, whatever the component calls its own names", async () => {
    const h = await render(`store log = ""

component row_of(item) {
  for item in {"p", "q"} do
    box.cell_look { text "{item}" }
  end
}

replace layout main {
  text.log "{log}"
  for item in {"one", "two"} do
    row_of("own") #title={item} @click={ log = log .. item }
  end
}
`);
    expect(all(h, ".row_of").map((el) => [el.textContent, el.getAttribute("title")])).toEqual([
      ["p", "one"],
      ["q", "one"],
      ["p", "two"],
      ["q", "two"],
    ]);
    all(h, ".row_of")[3]!.click();
    await flushMicrotasks(20);
    expect(one(h, ".log").textContent).toBe("two");
  });

  test("the branch that is showing gets them, before and after it changes", async () => {
    const h = await render(`store open = false
store hint = "a"

component door {
  if open then
    box.opened
  else
    row.shut
  end
}

component mood(word) {
  match word do
    case "glad"
      box.smile
    else
      box.frown
  end
}

replace layout main {
  door.wide #title={hint}
  mood("glad").left #lang="fr"
  mood("sad").right #lang="de"
  button.toggle @click={ open = true }
  button.change @click={ hint = "b" }
}
`);
    expect(words(one(h, ".door"))).toEqual(["row", "shut", "door", "wide"]);
    await press(h, ".toggle");
    expect(words(one(h, ".door"))).toEqual(["box", "opened", "door", "wide"]);
    expect(one(h, ".door").getAttribute("title")).toBe("a");
    await press(h, ".change");
    expect(one(h, ".door").getAttribute("title")).toBe("b");
    expect(all(h, ".mood").map((el) => [words(el), el.getAttribute("lang")])).toEqual([
      [["box", "smile", "mood", "left"], "fr"],
      [["box", "frown", "mood", "right"], "de"],
    ]);
  });

  test("a component used as the outer element of another passes them on", async () => {
    const h = await render(`store hint = "a"
store log = ""

component inner(word) {
  button.core #title="inner" @click={ log = log .. "1" }
}

component outer(word) {
  inner("x").middle #title={word} #lang={word} @click={ log = log .. "2" }
}

replace layout main {
  text.log "{log}"
  for name in {"n"} do
    outer("w").use #title="{name} {hint}" @click={ log = log .. "3" .. name }
  end
  button.change @click={ hint = "b" }
}
`);
    const core = one(h, ".core");
    expect(words(core)).toEqual(["button", "core", "inner", "middle", "outer", "use"]);
    expect(core.getAttribute("title")).toBe("n a");
    expect(core.getAttribute("lang")).toBe("w");
    core.click();
    await flushMicrotasks(20);
    expect(one(h, ".log").textContent).toBe("123n");
    await press(h, ".change");
    expect(one(h, ".core").getAttribute("title")).toBe("n b");
  });

  test("several outer elements take the name and the classes, and neither props nor events", async () => {
    const h = await render(`store log = ""

component pair {
  box.first
  box.second
}

replace layout main {
  text.log "{log}"
  pair.wide #title="lost" @click={ log = "lost" }
}
`);
    expect(all(h, ".pair").map((el) => [words(el), el.hasAttribute("title")])).toEqual([
      [["box", "first", "pair", "wide"], false],
      [["box", "second", "pair", "wide"], false],
    ]);
    await press(h, ".first");
    expect(one(h, ".log").textContent).toBe("");
  });

  test("a caller's children in an outer slot are left as they are", async () => {
    const h = await render(`component passing {
  slot
}

replace layout main {
  passing.wide #title="lost" {
    box.child
  }
}
`);
    expect(words(one(h, ".child"))).toEqual(["box", "child"]);
    expect(one(h, ".child").hasAttribute("title")).toBe(false);
  });
});
