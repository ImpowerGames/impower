import { describe, expect, test } from "vitest";
import type { Clock } from "../../src/game/core/classes/Clock";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import { createHarness, flattenMessages, flushMicrotasks, type UIHarness } from "./harness/uiTestHarness";

const FONTS = [
  {
    uri: "inmemory:///fancy.ttf",
    type: "font",
    name: "Fancy",
    ext: "ttf",
    src: "/file:/proj/fancy.ttf?v=1",
  } as any,
];

const source = (phone: string, lines: string) => `define MIA as character with
  name = "MIA"
end

define SAM as character with
  name = "SAM"
end

layout phone {
  handset {
    stream.thread {
      template.dialogue.bubble #variant=receive { text }
    }
    compose {
${phone}
    }
  }
}

layout notification {
  notification_slab {
    character_name.sender_name #variant=notify #clear { text }
    dialogue.message #variant=notify #clear { text }
  }
}

style notification_slab {
  font_family = "Fancy"
}

stream phone {
  advance = auto
  pause = 0.2s
}

scene start
  [[open phone]]
${lines
  .trim()
  .split("\n")
  .map((line) => `  ${line.trim()}`)
  .join("\n")}
end
`;

const DRAFTS = `      dialogue.draft #variant=send #clear { text }
      dialogue.draft #variant=unsent #clear { text }`;

async function play(script: string): Promise<UIHarness> {
  const h = createHarness(script, 0, {
    reactive: true,
    autoOpenAll: false,
    holdAssets: true,
    assets: FONTS,
    beforeConnect: (game) => {
      game.context.system.previewing = undefined;
      game.context.system.composeBeats = true;
    },
  });
  const settle = async () => {
    h.releaseAssets();
    await flushMicrotasks(20);
  };
  await settle();
  await h.ready;
  expect(h.errors).toEqual([]);
  h.jumpToFlow("start");
  let beat = h.nextBeat();
  while (beat) {
    const coordinator = new Coordinator(h.game, beat);
    for (let i = 0; i < 10; i += 1) {
      await settle();
      coordinator.onUpdate({ deltaMS: 100 } as Clock);
    }
    beat = h.nextBeat();
  }
  await settle();
  return h;
}

const idOf = (h: UIHarness, name: string): string => {
  const created = flattenMessages(
    h.messages.flatMap((m: any) => (m.method === "ui/beat" ? m.params.messages : [m])),
  ).find((m: any) => m.method === "ui/create" && m.params.name === name);
  expect(created).toBeDefined();
  return created.params.element;
};

const shownIn = (h: UIHarness, id: string): string => {
  const writes = flattenMessages(
    h.messages.flatMap((m: any) => (m.method === "ui/beat" ? m.params.messages : [m])),
  ).filter((m: any) => m.method === "ui/write-text" && (m.params.elements ?? []).includes(id));
  return (writes.at(-1)?.params.instructions ?? []).map((e: any) => e.text ?? "").join("");
};

describe("a line whose layout mounts after its font loads", () => {
  test.each([
    ["no element of its kind is open", ""],
    ["only elements limited to other variants are open", DRAFTS],
  ])("shows in that layout when %s", async (_, phone) => {
    const h = await play(source(phone, `MIA [receive]: one\nSAM [notify]: hello there`));
    expect(shownIn(h, idOf(h, "character_name sender_name"))).toBe("SAM");
    expect(shownIn(h, idOf(h, "dialogue message"))).toBe("hello there");
  });

  test("shows in a plain element that joins one already showing it, without writing that one again", async () => {
    const h = await play(`define SAM as character with
  name = "SAM"
end

layout box {
  dialogue.near #clear { text }
}

layout aside {
  dialogue.far #clear { text }
}

style far {
  font_family = "Fancy"
}

scene start
  [[open box]]
  SAM:
    [[open aside]]
    hello there
end
`);
    const near = idOf(h, "dialogue near");
    expect(shownIn(h, near)).toBe("hello there");
    expect(shownIn(h, idOf(h, "dialogue far"))).toBe("hello there");
    const nearWrites = flattenMessages(
      h.messages.flatMap((m: any) => (m.method === "ui/beat" ? m.params.messages : [m])),
    ).filter(
      (m: any) =>
        m.method === "ui/write-text" &&
        (m.params.elements ?? []).includes(near) &&
        m.params.instructions.length > 0,
    );
    expect(nearWrites).toHaveLength(1);
  });
});
