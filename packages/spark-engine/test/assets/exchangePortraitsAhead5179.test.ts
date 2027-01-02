import { type File } from "@impower/sparkdown/src/compiler/types";
import { describe, expect, it } from "vitest";
import { EventMessage } from "../../src/game/core/classes/messages/EventMessage";
import { type Game } from "../../src/game/core/classes/Game";
import { createHarness, flushMicrotasks } from "../ui/harness/uiTestHarness";

const image = (name: string, data?: string): File =>
  ({
    uri: `inmemory:///${name}.svg`,
    type: "image",
    name,
    ext: "svg",
    ...(data ? { data } : {}),
    src: `/file:/proj/${name}.svg?v=1`,
  }) as File;

const looks = (group: string, first: string, second: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">
<g data-name="${group}.${first} default"><path data-name="rim" d="M0,0 L100,0 L100,100 L0,100Z" fill="#000"/></g>
<g data-name="${group}.${second}"><path data-name="rim" d="M10,10 L90,10 L90,90 L10,90Z" fill="#000"/></g>
<g data-name="${group}.other"><path data-name="rim" d="M20,20 L80,20 L80,80 L20,80Z" fill="#000"/></g>
</svg>`;

const playing = (game: Game) => {
  game.context.system.previewing = undefined;
  game.context.system.composeBeats = true;
};

const described = (content: any) => ({
  name: content.imageNames,
  from: (content.pictures ?? []).flatMap((picture: any) => (picture.start ?? []).map((file: any) => file.src)),
  plays: (content.morph?.plays ?? []).map((play: any) => `${play.timing.trigger} ${play.ref.key}`),
});

const writes = (messages: any[], target: string) =>
  messages
    .flatMap((m) => (m?.method === "ui/batch" ? m.params.messages : [m]))
    .filter((m) => m?.method === "ui/write-image" && m.params.target === target)
    .flatMap((m) => m.params.instructions)
    .filter((instruction: any) => instruction?.content)
    .map((instruction: any) => described(instruction.content));

async function play(story: string, assets: File[]) {
  const h = createHarness(story, 0, { autoOpenAll: false, assets, beforeConnect: playing });
  await h.ready;
  const game = h.game as any;
  const from = h.messages.length;
  game.start();
  await flushMicrotasks(10);
  let queued = 0;
  return {
    h,
    async lines(clicks: number) {
      for (let click = 0; click <= clicks; click++) {
        for (let step = 0; step < 12; step++) {
          game._coordinator?.onUpdate({ deltaMS: 200 });
          await flushMicrotasks(5);
          queued = Math.max(queued, game.module.interpreter.queuedBeats.length);
        }
        if (click < clicks) {
          game._coordinator?.onMessage(EventMessage.type.notification({ type: "pointerdown", button: 0 } as any));
        }
      }
    },
    messages: () => h.messages.slice(from),
    lists: () => h.messages.slice(from).filter((m) => m?.method === "assets/draw").map((m) => m.params.pictures as any[]),
    changes: () =>
      h.messages
        .slice(from)
        .filter((m) => m?.method === "assets/draw")
        .map((m) => m.params.pictures.map((p: any) => ({ distance: p.distance, ...described(p.content) })) as any[]),
    readAhead: () => queued,
  };
}

const MORPH = `define morph.turning {
  method = "match"
  timing {
    trigger = "change"
    duration = 0.08
  }
}
`;

const MIA = [image("mia", looks("face", "calm", "smile"))];

const CAST = `define character.raffles {
  name = "RAFFLES"
}

define character.bunny {
  name = "BUNNY"
}
`;

const exchange = (lines: string[]) => `${MORPH}
${CAST}
scene start
  Opening.
${lines.map((picture, index) => `  ${index % 2 ? "BUNNY [right]" : "RAFFLES [left]"}:\n${picture ? `    [[show portrait ${picture}]]\n` : ""}    Said ${index + 1}.`).join("\n")}
  Outside.
end
`;

const LOOKS = ["mia", "mia:face.smile", "mia:face.other"];

const lineBatches = (messages: any[]) =>
  messages
    .filter((m) => m?.method === "ui/batch" && /Said \d/.test(JSON.stringify(m.params.messages)))
    .map((m) => `${/Said (\d)/.exec(JSON.stringify(m.params.messages))![1]}${m.params.passes ? " passes" : ""}`);

async function clickInto(story: string) {
  const t = await play(story, MIA);
  await t.lines(0);
  const game = t.h.game as any;
  const press = async () => {
    game._coordinator?.onMessage(EventMessage.type.notification({ type: "pointerdown", button: 0 } as any));
    await flushMicrotasks(20);
  };
  await press();
  for (let step = 0; step < 3; step++) {
    game._coordinator?.onUpdate({ deltaMS: 1 });
    await flushMicrotasks(5);
  }
  expect(game.module.interpreter.queuedBeats.length).toBeGreaterThan(1);
  const from = t.messages().length;
  await press();
  for (let step = 0; step < 3; step++) {
    game._coordinator?.onUpdate({ deltaMS: 0 });
    await flushMicrotasks(20);
  }
  return lineBatches(t.messages().slice(from)).filter((line) => !line.startsWith("1"));
}

describe("a spoken exchange lists the portrait changes one click can show (I-5179)", () => {
  it("each with the picture it changes from, as its line then draws it, for the eight lines ahead, and for every line of the exchange once it is read", async () => {
    const lines = [...LOOKS, "mia", "", "", "", "", "", "", "", "", "mia:face.other"];
    const t = await play(exchange(lines), MIA);
    await t.lines(0);
    const list = t.changes()[0]!;
    const changes = list.filter((p) => p.plays.length > 0);
    expect(changes.map((p) => [p.name, p.distance])).toEqual([["mia:face.smile", 2], ["mia:face.other", 3], ["mia", 4]]);
    await t.lines(1);
    const read = t.changes()[1]!;
    expect(t.readAhead()).toBeGreaterThan(8);
    expect(read.filter((p) => p.plays.length > 0).map((p) => [p.name, p.distance])).toEqual([["mia:face.smile", 1], ["mia:face.other", 2], ["mia", 3], ["mia:face.other", 12]]);
    await t.lines(12);
    const written = writes(t.messages(), "portrait");
    for (const { name, from, plays } of changes) {
      expect(written).toContainEqual({ name, from, plays });
    }
  });
});

describe("a click that shows the rest of an exchange marks the lines it passes (I-5179)", () => {
  it("so they wait for the last line, when a line after them shows a picture", async () => {
    expect(await clickInto(exchange(["mia", "mia:face.smile", "mia:face.other", "mia"]))).toEqual(["2 passes", "3 passes", "4"]);
  });

  it("and not when no line after them shows one", async () => {
    expect(await clickInto(exchange(["mia", "mia:face.smile", "", ""]))).toEqual(["2", "3", "4"]);
  });
});
