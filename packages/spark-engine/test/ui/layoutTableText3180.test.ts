import { describe, expect, test, vi } from "vitest";
import { createHarness, flattenMessages, flushMicrotasks } from "./harness/uiTestHarness";

const NAMED = `setmetatable({ name = "Ada" }, { __tostring = function(t) return "Hero " .. t.name end })`;

const run = async (store: string, expr: string) => {
  const h = createHarness(
    `${store}

replace layout main {
  text "shown: {${expr}}"
}

scene start
  {${expr}}
end
`,
    0,
    { reactive: true },
  );
  await h.ready;
  const written: string[] = [];
  let beat = h.nextBeat();
  while (beat) {
    for (const e of Object.values(beat.text ?? {}).flat() as any[]) {
      written.push(e?.text ?? "");
    }
    await h.display(beat, true);
    await flushMicrotasks(10);
    beat = h.nextBeat();
  }
  const spans = flattenMessages(h.messages)
    .filter((m: any) => typeof m.params?.content?.text === "string")
    .map((m: any) => m.params.content.text as string)
    .filter((t) => t.startsWith("shown: "));
  return { h, layout: spans.at(-1), line: written.join("").trim() };
};

const clicked = async (source: string, read: (m: any) => unknown) => {
  const h = createHarness(source, 0, { reactive: true });
  await h.ready;
  const buttonId = h.observedElementIds().at(-1);
  expect(buttonId).toBeTruthy();
  h.reset();
  const report = vi.spyOn((h.game as any)._runner as Pick<typeof h.game, "reportDiagnostics">, "reportDiagnostics");
  h.emitEvent("click", buttonId!);
  await flushMicrotasks(10);
  const updated = h
    .snapshotFiltered("ui/update")
    .map(read)
    .filter((t: unknown): t is string => typeof t === "string");
  const reported = report.mock.calls.flatMap(([diagnostics]) => diagnostics.map((d) => d.message));
  return { h, updated, reported };
};

describe("a layout that interpolates a value shows the text a story line shows (I-3417)", () => {
  test("a plain table shows its identity", async () => {
    const { layout, line } = await run(`store hero = { name = "Ada" }`, "hero");
    expect(line).toMatch(/^table: 0x[0-9a-f]{8}$/);
    expect(layout).toBe(`shown: ${line}`);
  });

  for (const [label, store, expr, expected] of [
    ["a table with __tostring", `store hero = ${NAMED}`, "hero", "Hero Ada"],
    ["nil", `store hero = {}`, "hero.missing", "nil"],
    ["a boolean", `store hero = { alive = true }`, "hero.alive", "true"],
    ["a whole float", `store hero = { hp = 10 / 2 }`, "hero.hp", "5"],
    ["a function", `function greet()\n  return "hi"\nend`, "greet", "function: greet"],
  ] as const) {
    test(label, async () => {
      const { layout, line } = await run(store, expr);
      expect(line).toBe(expected);
      expect(layout).toBe(`shown: ${expected}`);
    });
  }

  test("an attribute bound to a table or a function shows the same text", async () => {
    const h = createHarness(
      `function greet()
  return "hi"
end
store hero = ${NAMED}

replace layout main {
  text "a" #aria_label={hero}
  text "b" #aria_label={greet}
}
`,
      0,
      { reactive: true },
    );
    await h.ready;
    const labels = flattenMessages(h.messages)
      .map((m: any) => m.params?.attributes?.["aria-label"])
      .filter((t: unknown) => typeof t === "string");
    expect(labels).toContain("Hero Ada");
    expect(labels).toContain("function: greet");
  });

  test("a change __tostring reads updates an attribute bound to the table", async () => {
    const { updated } = await clicked(
      `store hero = ${NAMED}
function rename()
  hero.name = "Bea"
end

replace layout main {
  text "a" #aria_label={hero}
  button "Rename" @click=rename
}
`,
      (m) => m.params?.attributes?.["aria-label"],
    );
    expect(updated.at(-1)).toBe("Hero Bea");
  });

  test("a change __tostring reads updates the layout text", async () => {
    const { updated } = await clicked(
      `store hero = ${NAMED}
function rename()
  hero.name = "Bea"
end

replace layout main {
  text "shown: {hero}"
  button "Rename" @click=rename
}
`,
      (m) => m.params?.content?.text,
    );
    expect(updated.filter((t) => t.startsWith("shown: ")).at(-1)).toBe("shown: Hero Bea");
  });

  test("a label-defaulted option value tracks a table with __tostring in mixed content", async () => {
    const h = createHarness(
      `store hero = ${NAMED}
store choice = ""
function rename()
  hero.name = "Bea"
end

layout sheet {
  select #value={choice} {
    option "Hero: {hero}"
  }
  button "Rename" @click=rename
}
`,
      0,
      { reactive: true },
    );
    await h.ready;
    const created = h
      .snapshotFiltered("ui/create")
      .find((m: any) => m.params?.type === "option") as any;
    expect(created?.params?.attributes?.value).toBe("Hero: Hero Ada");
    const buttonId = h.observedElementIds().at(-1);
    expect(buttonId).toBeTruthy();
    h.reset();
    h.emitEvent("click", buttonId!);
    await flushMicrotasks(10);
    const valueUpdate = h
      .snapshotFiltered("ui/update")
      .find((m: any) => m.params?.attributes?.value === "Hero: Hero Bea");
    expect(valueUpdate).toBeTruthy();
  });

  test("the layout text follows every later change __tostring reads and a switch to a number", async () => {
    const h = createHarness(
      `store n = 0
store hero = setmetatable({}, { __tostring = function() return "N " .. n end })
function bump()
  n = n + 1
  if n == 3 then
    hero = 10 / 4
  end
end

replace layout main {
  text "shown: {hero}"
  button "Bump" @click=bump
}
`,
      0,
      { reactive: true },
    );
    await h.ready;
    const buttonId = h.observedElementIds().at(-1);
    expect(buttonId).toBeTruthy();
    const shown: (string | undefined)[] = [];
    for (let i = 0; i < 3; i += 1) {
      h.reset();
      h.emitEvent("click", buttonId!);
      await flushMicrotasks(10);
      shown.push(
        h
          .snapshotFiltered("ui/update")
          .map((m: any) => m.params?.content?.text)
          .filter((t: unknown): t is string => typeof t === "string" && t.startsWith("shown: "))
          .at(-1),
      );
    }
    expect(shown).toEqual(["shown: N 1", "shown: N 2", "shown: 2.5"]);
  });

  test("an option's label-defaulted value and a number attribute write a number as its label does", async () => {
    const h = createHarness(
      `store choice = ""

layout sheet {
  select #value={choice} {
    option "{1 / 0}"
    option "{-0}"
  }
  text "a" #aria_label={-1 / 0}
}
`,
      0,
      { reactive: true },
    );
    await h.ready;
    const options = h
      .snapshotFiltered("ui/create")
      .filter((m: any) => m.params?.type === "option")
      .map((m: any) => m.params?.attributes?.value);
    expect(options).toEqual(["inf", "-0"]);
    const labels = flattenMessages(h.messages)
      .map((m: any) => m.params?.attributes?.["aria-label"])
      .filter((t: unknown) => typeof t === "string");
    expect(labels).toContain("-inf");
  });

  test("a __tostring that returns no string reports the error and shows nothing for the value", async () => {
    const { updated, reported } = await clicked(
      `store hero = { name = "Ada" }
function spoil()
  hero = setmetatable({}, { __tostring = function() return {} end })
end

replace layout main {
  text "shown: {hero}"
  button "Spoil" @click=spoil
}
`,
      (m) => m.params?.content?.text,
    );
    expect(updated.filter((t) => t.startsWith("shown")).at(-1)?.trim()).toBe("shown:");
    expect(reported.join("\n")).toContain("'__tostring' must return a string");
  });

  test.for([
    ["text", `text "shown: {hero}"`, [0, 6, 15, 6, 21]],
    ["an attribute", `text "a" #aria_label={hero}`, [0, 6, 23, 6, 29]],
  ] as const)("a __tostring that returns no string is reported at the value in %s", async ([, element, location]) => {
    const h = createHarness(
      `store hero = { name = "Ada" }
function spoil()
  hero = setmetatable({}, { __tostring = function() return {} end })
end

replace layout main {
  ${element}
  button "Spoil" @click=spoil
}

scene start
  First.
end
`,
      0,
      { reactive: true },
    );
    await h.ready;
    await h.display(h.nextBeat()!, true);
    await flushMicrotasks(10);
    const report = vi.spyOn((h.game as any)._runner as Pick<typeof h.game, "reportDiagnostics">, "reportDiagnostics");
    h.emitEvent("click", h.observedElementIds().at(-1)!);
    await flushMicrotasks(10);
    const reported = report.mock.calls.flatMap(([diagnostics]) => diagnostics.map((d) => [d.message, h.game.scriptLocationOf(d.address)]));
    expect(reported).toEqual([["'__tostring' must return a string", location]]);
  });

  test("a binding that fails shows nothing", async () => {
    const h = createHarness(
      `store hero = {}

replace layout main {
  text "shown: {hero.a.b}"
}
`,
      0,
      { reactive: true },
    );
    await h.ready;
    const texts = flattenMessages(h.messages)
      .map((m: any) => m.params?.content?.text)
      .filter((t: unknown): t is string => typeof t === "string" && t.startsWith("shown"));
    expect(texts.at(-1)?.trim()).toBe("shown:");
  });
});
