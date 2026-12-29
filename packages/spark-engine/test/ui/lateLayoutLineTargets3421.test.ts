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

const indent = (lines: string, by: string) =>
  lines
    .trim()
    .split("\n")
    .map((line) => `${by}${line.trim()}`)
    .join("\n");

const source = (phone: string, lines: string) => `define character.MIA {
  name = "MIA"
}

define character.SAM {
  name = "SAM"
}

layout phone {
  handset {
    stream.thread #advance=auto #pause=0.2s {
      template.bubble #kind=dialogue #variant=receive { text }
    }
    compose {
${phone}
    }
  }
}

layout notification {
  notification_slab {
    speakername.sender_name #variant=notify #clear { text }
    content.message #kind=dialogue #variant=notify #clear { text }
  }
}

define style.notification_slab {
  font_family = "Fancy"
}

scene start
  [[open phone]]
${indent(lines, "  ")}
end
`;

const DRAFTS = `      content.draft #kind=dialogue #variant=send #clear { text }
      content.draft #kind=dialogue #variant=unsent #clear { text }`;

const joining = (late: string, line: string) => `define character.SAM {
  name = "SAM"
}

layout box {
  content.near #kind=dialogue #clear { text }
}

layout other {
  content.kept #kind=dialogue #clear { text }
}

layout aside {
  ${late}
}

define style.aside {
  font_family = "Fancy"
}

scene start
  [[open box]]
  [[open other]]
  SAM [notify]:
${indent(line, "    ")}
end
`;

async function play(script: string): Promise<UIHarness> {
  const h = createHarness(script, 0, {
    reactive: true,
    autoOpenAll: false,
    holdAnimations: true,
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

const sent = (h: UIHarness): any[] =>
  flattenMessages(h.messages.flatMap((m: any) => ((m.method === "ui/batch" && m.params?.beat !== undefined) ? m.params.messages : [m])));

const idOf = (h: UIHarness, name: string): string => {
  const created = sent(h).find((m: any) => m.method === "ui/create" && m.params.name === name);
  expect(created).toBeDefined();
  return created.params.element;
};

const writesTo = (h: UIHarness, id: string): string[] => {
  const held = new Set<string>();
  return sent(h)
    .filter((m: any) => m.method === "ui/write-text" && (m.params.elements ?? []).includes(id))
    .flatMap((m: any) => {
      const text = m.params.instructions.map((e: any) => e.text ?? "").join("");
      const key = JSON.stringify([m.params.elements, text]);
      if (m.params.held) {
        held.add(key);
        return [text];
      }
      return held.delete(key) ? [] : [text];
    });
};

const shownIn = (h: UIHarness, id: string): string => writesTo(h, id).at(-1) ?? "";

describe("a line whose layout mounts after its font loads", () => {
  test.each([
    ["no element of its kind is open", ""],
    ["only elements limited to other variants are open", DRAFTS],
    ["only an element named after its kind, limited to another variant, is open", "      content #kind=dialogue #variant=send #clear { text }"],
  ])("shows in that layout when %s", async (_, phone) => {
    const h = await play(source(phone, "MIA [receive]: one\nSAM [notify]: hello there"));
    expect(shownIn(h, idOf(h, "speakername sender_name"))).toBe("SAM");
    expect(shownIn(h, idOf(h, "dialogue message"))).toBe("hello there");
  });

  test.each([
    ["joins plain elements already showing it", "content.far #kind=dialogue #clear { text }", "[[open aside]]\nhello there", "dialogue far"],
    [
      "is named after its kind and joins plain elements already showing it",
      "content #kind=dialogue #variant=notify #clear { text }",
      "[[open aside]]\nhello there",
      "dialogue",
    ],
    [
      "replaces one element showing it while another stays",
      "content.far #kind=dialogue #clear { text }",
      "[[close box]]\n[[open aside]]\nhello there",
      "dialogue far",
    ],
  ])("shows in an element that %s, without writing the one that stays again", async (_, late, line, arriving) => {
    const h = await play(joining(late, line));
    expect(shownIn(h, idOf(h, arriving))).toBe("hello there");
    expect(writesTo(h, idOf(h, "dialogue kept")).filter((text) => text !== "")).toEqual(["hello there"]);
  });

  test("leaves an arriving element that carries its own text alone", async () => {
    const h = await play(joining(`content.far #kind=dialogue { text "Label" }`, "[[open aside]]\nhello there"));
    expect(writesTo(h, idOf(h, "dialogue far"))).not.toContain("hello there");
    expect(writesTo(h, idOf(h, "dialogue kept")).filter((text) => text !== "")).toEqual(["hello there"]);
  });
});
