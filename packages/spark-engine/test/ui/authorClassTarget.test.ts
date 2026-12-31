import { describe, expect, test } from "vitest";
import {
  createHarness,
  flattenMessages,
  flushMicrotasks,
} from "./harness/uiTestHarness";
import { layoutHeader } from "@impower/sparkdown/test/amendedHeaders";

const inventory = (element: string) => `layout inventory {
  column.panel #child_gap=8 {
    ${element}
    text "Rope"
  }
}

scene start
  [[open inventory]]
  You rummage through your pack.
end
`;

async function run(source: string) {
  const h = createHarness(source, 0, { reactive: true });
  await h.ready;
  let beat = h.nextBeat();
  while (beat) {
    await h.display(beat, true);
    await flushMicrotasks(10);
    beat = h.nextBeat();
  }
  const ops = flattenMessages(h.messages);
  const names = new Map<string, string>();
  const parents = new Map<string, string | null>();
  for (const m of ops) {
    if (m.method === "ui/create") {
      names.set(m.params.element, m.params.name);
      parents.set(m.params.element, m.params.parent);
    }
  }
  const hiddenIds = ops
    .filter(
      (m) => m.method === "ui/update" && m.params?.style?.display === "none",
    )
    .map((m) => m.params.element as string);
  const hidden = hiddenIds.map((id) => names.get(id));
  const writes = ops.filter(
    (m) => m.method === "ui/write-text" || m.method === "ui/write-image",
  );
  const idsNamed = (name: string) =>
    [...names].filter(([, n]) => n === name).map(([id]) => id);
  const parentOf = (name: string) =>
    idsNamed(name).map((id) => parents.get(id));
  return {
    h,
    hidden,
    hiddenIds,
    parentOf,
    writes,
    idsNamed,
    created: [...names.values()].join(" | "),
  };
}

describe("an author's element whose class names a builtin target", () => {
  for (const target of [
    "title",
    "heading",
    "transitional",
    "dialogue",
    "action",
    "speakername",
    "speakerparen",
    "portrait",
  ]) {
    test(`\`text.${target}\` is not hidden by the \`${target}\` target`, async () => {
      const { h, hidden, idsNamed, created } = await run(
        inventory(`text.${target} "Inventory"`),
      );
      const [authored] = idsNamed(`text ${target}`);
      expect(authored, created).toBeTruthy();
      expect(hidden).not.toContain(`text ${target}`);
      const ids = h.game.module.ui.findIds(target);
      expect(ids).not.toContain(authored);
      const contents = idsNamed("content").filter((id) => id.includes(`-${target}-0-content-`));
      expect(ids).toEqual(contents.length > 0 ? contents : idsNamed(target));
    });
  }

  test("a container whose class names a builtin target keeps its content", async () => {
    const { h, hidden, idsNamed, created } = await run(
      inventory(`row.title { text "Inventory" }`),
    );
    const [authored] = idsNamed("row title");
    expect(authored, created).toBeTruthy();
    expect(hidden).not.toContain("row title");
    expect(h.game.module.ui.findIds("title")).not.toContain(authored);
  });

  test("a choice target leaves an author's element with the choice's classes alone", async () => {
    const { h, idsNamed, created } = await run(
      inventory(`text.choice.0 "Inventory"`),
    );
    const [authored] = idsNamed("text choice 0");
    expect(authored, created).toBeTruthy();
    const ids = h.game.module.ui.findIds("choice 0");
    expect(ids).not.toContain(authored);
    expect(ids).toEqual(idsNamed("choice 0"));
  });

  test("`text.title` in a layout that replaces `main` is not written by the story's title", async () => {
    const { h, hidden, writes, idsNamed, created } = await run(
      `replace layout main {
  column.panel {
    text.title "Inventory"
    text "Rope"
  }
}

scene start
  ^: Chapter One

  You rummage through your pack.
end
`,
    );
    const [authored] = idsNamed("text title");
    expect(authored, created).toBeTruthy();
    expect(hidden).not.toContain("text title");
    expect(h.game.module.ui.findIds("title")).not.toContain(authored);
    expect(writes.flatMap((m) => m.params.elements ?? [])).not.toContain(authored);
  });
});

describe("a layout named after a builtin target", () => {
  for (const target of [
    "title",
    "heading",
    "transitional",
    "dialogue",
    "action",
    "speakername",
    "speakerparen",
    "portrait",
  ]) {
    test(`\`layout ${target}\` is not hidden when it opens`, async () => {
      const { hiddenIds, parentOf, created } = await run(`${layoutHeader(target)} {
  column {
    text "My Game"
  }
}

scene start
  [[open ${target}]]
  You rummage.
end
`);
      const [root] = parentOf("column");
      expect(root, created).toBeTruthy();
      expect(hiddenIds).not.toContain(root);
    });
  }

  test("a layout that `menu` lists is not hidden when opened there", async () => {
    const { hiddenIds, parentOf, created } = await run(`layout menu {
  slot { title }
}

replace layout title {
  column {
    text "My Game"
  }
}

scene start
  [[open menu to title]]
  You rummage.
end
`);
    const [root] = parentOf("column");
    expect(root, created).toBeTruthy();
    expect(hiddenIds).not.toContain(root);
  });

  test("a layout that `menu` lists is not hidden inside its slot", async () => {
    const { hiddenIds, parentOf, created } = await run(`layout menu {
  row {
    slot { title }
  }
}

replace layout title {
  column {
    text "My Game"
  }
}

scene start
  [[open menu to title]]
  You rummage.
end
`);
    const [root] = parentOf("column");
    expect(root, created).toBeTruthy();
    expect(hiddenIds).not.toContain(root);
  });

  test("a layout named after a builtin target is not hidden when a layout it lists opens", async () => {
    const { hiddenIds, parentOf, created } = await run(`layout speakername {
  column {
    slot { home }
  }
}

layout home {
  row {
    text "My Game"
  }
}

scene start
  [[open speakername to home]]
  You rummage.
end
`);
    const [root] = parentOf("column");
    expect(root, created).toBeTruthy();
    expect(hiddenIds).not.toContain(root);
  });
});

describe("a target no element is named after", () => {
  test("takes a container carrying its class as its slot in a layout that replaces `main`", async () => {
    const { h, writes, idsNamed, created } = await run(
      `replace layout main {
  column.panel {
    row.caption { text "Inventory" }
    text "Rope"
  }
}

scene start
  @caption: Chapter One

  You rummage through your pack.
end
`,
    );
    const [slot] = idsNamed("row caption");
    expect(slot, created).toBeTruthy();
    expect(h.game.module.ui.findIds("caption")).toEqual([slot]);
    const written = writes.filter(
      (m) =>
        m.method === "ui/write-text" &&
        m.params.target === "caption" &&
        m.params.instructions.length > 0,
    );
    expect(written).toHaveLength(1);
    expect(written[0].params.elements).toEqual([slot]);
    expect(
      written[0].params.instructions.map((i: any) => i.text).join(""),
    ).toContain("Chapter One");
  });

  test("still reveals an author's `text.continuemark` in a layout that replaces `main`", async () => {
    const { hidden, idsNamed, created, h } = await run(
      `replace layout main {
  column.panel {
    text "Rope"
    text.continuemark "Next"
  }
}

scene start
  You rummage through your pack.
end
`,
    );
    const [indicator] = idsNamed("text continuemark");
    expect(indicator, created).toBeTruthy();
    expect(hidden).not.toContain("text continuemark");
    const updates = flattenMessages(h.messages).filter(
      (m) => m.method === "ui/update" && m.params.element === indicator,
    );
    await h.game.module.ui.style.update("continuemark", {
      opacity: "1",
    });
    (h.game.module.ui as any).composer.flush();
    await flushMicrotasks(10);
    const after = flattenMessages(h.messages).filter(
      (m) => m.method === "ui/update" && m.params.element === indicator,
    );
    expect(after.length).toBeGreaterThan(updates.length);
    expect(after.at(-1).params.style).toMatchObject({ opacity: "1" });
  });

  test("reaches the layer with its classes and not a label with them, and the write names it", async () => {
    const { h, hidden, writes, idsNamed, created } = await run(
      `layout hud {
  box.avatar #clear { image }
  text.avatar "Label"
}

define image.HERO {
  src = "https://example.com/hero.png"
}

scene start
  [[show avatar HERO]]
  You rummage through your pack.
end
`,
    );
    const [layer] = idsNamed("box avatar");
    const [label] = idsNamed("text avatar");
    expect(layer, created).toBeTruthy();
    expect(label, created).toBeTruthy();
    expect(h.game.module.ui.findIds("avatar")).toEqual([layer]);
    expect(hidden).not.toContain("text avatar");
    const shown = writes.filter(
      (m) =>
        m.method === "ui/write-image" &&
        m.params.target === "avatar" &&
        m.params.instructions.length > 0,
    );
    expect(shown).toHaveLength(1);
    expect(shown[0].params.elements).toEqual([layer]);
  });
});
