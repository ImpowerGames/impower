import { createMorphHost, inlineMorphSource } from "@impower/sparkdown/src/morph/hosts";
import { MorphBakeService } from "@impower/sparkdown/src/morph/service";
import { blinkScript, talkingPortrait } from "@impower/sparkdown/test/morph/fixtures";
import { describe, expect, test } from "vitest";
import { createHarness, flattenMessages } from "./harness/uiTestHarness";

const LOOKS = Array.from({ length: 8 }, (_, i) => `look${i}`);

const ASSETS = LOOKS.map((name) => ({
  uri: `inmemory:///${name}.svg`,
  type: "image",
  name,
  ext: "svg",
  data: talkingPortrait().replace("</svg>", `<path data-name="${name}" d="M0 0h4v4z"/></svg>`),
})) as any[];

const SOURCE = `${blinkScript()}

scene start
  Line start.
${LOOKS.map((name, i) => `  HERO:\n    [[show portrait ${name}]]\n    Line ${i}.`).join("\n")}
end
`;

const BACKDROPS = SOURCE.replace(/show portrait look(\d)/g, (_, i) => `show backdrop look${i}`);

const STYLED = `screen textbox {
  textbox {
    box { image }
    textboxcontent {
      slot
    }
  }
}

define style.box {
  image = "look0"
}

${SOURCE}`;

const lineOf = (text: string, source = SOURCE) => source.split("\n").findIndex((line) => line.trim() === text);

const turns = async () => {
  for (let i = 0; i < 100; i += 1) await new Promise((resolve) => setImmediate(resolve));
};

async function setup(source = SOURCE) {
  const h = createHarness(source, lineOf("Line start.", source), { assets: ASSETS });
  const ui = h.game.module.ui as any;
  const events: string[] = [];
  const keys = new Map<string, string>();
  const running = new Map<string, () => void>();
  const service = new MorphBakeService({
    bake: (input, { signal }) =>
      new Promise((resolve, reject) => {
        const look = LOOKS.find((name) => input.uri?.includes(`${name}.svg`))!;
        keys.set(look, input.key);
        events.push(`start ${look}`);
        running.set(look, () => {
          running.delete(look);
          events.push(`finish ${look}`);
          resolve({ key: input.key, rest: "", parts: [] } as any);
        });
        signal.addEventListener("abort", () => {
          if (running.delete(look)) events.push(`abort ${look}`);
          reject(signal.reason);
        });
      }),
  });
  ui._morphHost = createMorphHost({
    service,
    channel: () => h.game.program?.morphs,
    readSource: inlineMorphSource(() => ui.context),
  });
  await h.ready;
  return {
    h,
    keys,
    running,
    reconnect: () => h.reconnect(),
    move: async (text: string) => {
      await h.preview(lineOf(text, source));
      await turns();
      return events.splice(0);
    },
    finish: async (look: string) => {
      expect([...running.keys()]).toContain(look);
      running.get(look)!();
      await turns();
      return events.splice(0);
    },
    after: async (act: () => void) => {
      act();
      await turns();
      return events.splice(0);
    },
    answered: () => flattenMessages(h.messages).filter((m: any) => m?.method === "morph/artifact").map((m: any) => m.params.key),
  };
}

describe("the bakes of draw-ahead pictures that were put away (#3626)", () => {
  test("the clicked beat's bake starts next, and no bake for the place the cursor left starts or goes on", async () => {
    const t = await setup();
    expect(await t.move("Line start.")).toEqual(["start look0", "start look1"]);
    expect(await t.move("Line 7.")).toEqual(["abort look0", "abort look1", "start look7"]);
    expect(await t.finish("look7")).toEqual(["finish look7"]);
    expect(t.running.size).toBe(0);
    expect(t.answered()).toEqual([t.keys.get("look7")]);
  });

  test("a bake already running for the clicked beat goes on, and pictures still ahead of it bake after", async () => {
    const t = await setup();
    await t.move("Line start.");
    expect(await t.move("Line 1.")).toEqual(["abort look0"]);
    expect(await t.finish("look1")).toEqual(["finish look1", "start look2", "start look3"]);
  });

  test("a put-away picture bakes when a later beat shows it", async () => {
    const t = await setup();
    await t.move("Line start.");
    await t.move("Line 7.");
    expect(await t.move("Line 0.")).toEqual(["abort look7", "start look0"]);
    expect(await t.finish("look0")).toEqual(["finish look0", "start look1", "start look2"]);
  });

  test("a put-away picture bakes when the page asks for it, behind the shown beat's", async () => {
    const t = await setup();
    await t.move("Line start.");
    await t.move("Line 7.");
    const need = () =>
      t.h.game.connection.receive({ jsonrpc: "2.0", method: "morph/need", params: { key: t.keys.get("look1") } } as any);
    expect(await t.after(need)).toEqual([]);
    expect(await t.finish("look7")).toEqual(["finish look7", "start look1"]);
    expect(await t.finish("look1")).toEqual(["finish look1"]);
    expect(t.answered()).toEqual([t.keys.get("look7"), t.keys.get("look1")]);
  });

  test("connecting again answers no draw-ahead picture twice and stops no bake still listed", async () => {
    const t = await setup();
    await t.move("Line start.");
    expect(await t.finish("look0")).toEqual(["finish look0", "start look2"]);
    const answered = t.answered().length;
    await t.reconnect();
    expect(await t.move("Line start.")).toEqual([]);
    expect([...t.running.keys()]).toEqual(["look1", "look2"]);
    expect(t.answered().length).toBe(answered);
    const need = () =>
      t.h.game.connection.receive({ jsonrpc: "2.0", method: "morph/need", params: { key: t.keys.get("look0") } } as any);
    await t.after(need);
    expect(t.answered().slice(answered)).toEqual([t.keys.get("look0")]);
  });

  test("settling the same line again stops no bake of the picture on screen", async () => {
    const t = await setup();
    await t.move("Line 7.");
    const settle = () => (t.h.game.module.assets as any).onBeatSettled();
    expect(await t.after(settle)).toEqual([]);
    expect(await t.after(settle)).toEqual([]);
    expect([...t.running.keys()]).toEqual(["look7"]);
  });

  test("settling a line stops no bake of the picture an element's style shows", async () => {
    const t = await setup(STYLED);
    await t.move("Line 7.");
    const settle = () => (t.h.game.module.assets as any).onBeatSettled();
    const [box] = (t.h.game.module.ui as any).styleImageElements();
    const report = () =>
      t.h.game.connection.receive({ jsonrpc: "2.0", method: "ui/style-image", params: { element: box.id, image: "look0" } } as any);
    expect(await t.after(report)).toEqual(["start look0"]);
    expect(await t.after(settle)).toEqual([]);
    expect([...t.running.keys()]).toEqual(["look7", "look0"]);
  });

  describe("a beat shown from a restored checkpoint", () => {
    const checkpoints = async (...lines: string[]) => {
      const t = await setup(BACKDROPS);
      const saves: string[] = [];
      for (const line of lines) {
        await t.move(line);
        saves.push(t.h.game.save());
      }
      return saves;
    };

    test("bakes its own picture and not the restored one it replaces", async () => {
      const [checkpoint] = await checkpoints("Line 5.");
      const t = await setup(BACKDROPS);
      t.h.game.load(checkpoint!);
      await t.reconnect();
      await t.move("Line 6.");
      expect([...t.running.keys()]).toEqual(["look6"]);
    });

    test("bakes only its own picture after displays that were given up before their beat", async () => {
      const saves = await checkpoints("Line 0.", "Line 1.", "Line 2.");
      const t = await setup(BACKDROPS);
      const send = (t.h.game.connection as any)._send;
      for (const save of saves) {
        t.h.game.load(save);
        await t.h.game.redisplay(send, true);
        await turns();
      }
      await t.move("Line 6.");
      expect([...t.running.keys()]).toEqual(["look6"]);
    });
  });

  test("while the game plays, a shown picture's bake goes on through later beats", async () => {
    const t = await setup();
    await t.move("Line 7.");
    t.h.game.context.system.previewing = undefined;
    const settleTwice = () => {
      t.h.game.module.assets.onBeatSettled();
      t.h.game.module.assets.onBeatSettled();
    };
    expect(await t.after(settleTwice)).toEqual([]);
    expect([...t.running.keys()]).toEqual(["look7"]);
    expect(await t.move("Line 6.")).toEqual(["abort look7", "start look6"]);
  });

  describe("a picture on screen is never left waiting", () => {
    async function page(source?: string) {
      const t = await setup(source);
      const { game } = t.h;
      const ui = game.module.ui as any;
      const morphKeys = (content: any): string[] => (content?.morph?.plays ?? []).map((play: any) => play.ref.key);
      const onScreen = (): string[] => ui.image.showing().flatMap((shown: any) => morphKeys(shown.content));
      const mounted = new Set<string>();
      let read = 0;
      const need = (key: string) =>
        game.connection.receive({ jsonrpc: "2.0", method: "morph/need", params: { key } } as any);
      const follow = async () => {
        for (let changed = true; changed; ) {
          changed = false;
          const messages = flattenMessages(t.h.messages);
          for (; read < messages.length; read += 1) {
            const message = messages[read] as any;
            const answered = new Set(t.answered());
            if (message?.method === "ui/write-image") {
              for (const key of message.params.instructions.flatMap((i: any) => morphKeys(i.content))) {
                mounted.add(key);
                if (!answered.has(key)) need(key);
                changed = true;
              }
            }
            if (message?.method === "assets/draw") {
              for (const key of mounted) if (!answered.has(key)) need(key);
              changed = true;
            }
          }
          await turns();
        }
      };
      const finishAll = async () => {
        await follow();
        while (t.running.size > 0) {
          await t.finish([...t.running.keys()][0]!);
          await follow();
        }
        expect(onScreen()).not.toEqual([]);
        return onScreen().filter((key) => !t.answered().includes(key));
      };
      const settle = async () => {
        (game.module.assets as any).onBeatSettled();
        await follow();
      };
      const move = async (text: string) => {
        await t.move(text);
        await follow();
        expect(onScreen()).not.toEqual([]);
      };
      const reconnect = async () => {
        game.load(game.save());
        await t.reconnect();
        await follow();
      };
      return { ...t, game, move, settle, finishAll, reconnect };
    }

    test("on the last line of a scene, settled more than once", async () => {
      const t = await page();
      await t.move("Line 7.");
      await t.settle();
      await t.settle();
      expect(await t.finishAll()).toEqual([]);
    });

    test("when the list of pictures ahead is empty", async () => {
      const t = await page();
      await t.move("Line 3.");
      (t.game.program as any).sceneAssets = {};
      await t.settle();
      await t.settle();
      expect(await t.finishAll()).toEqual([]);
    });

    test("when the preview turns into play", async () => {
      const t = await page();
      await t.move("Line 3.");
      await t.settle();
      t.game.context.system.previewing = undefined;
      await t.settle();
      await t.settle();
      expect(await t.finishAll()).toEqual([]);
    });

    test("after connecting again with no beat settled since", async () => {
      const t = await page(BACKDROPS);
      await t.move("Line 3.");
      await t.reconnect();
      expect(await t.finishAll()).toEqual([]);
    });

    test("after connecting again while playing, with beats settled since", async () => {
      const t = await page(BACKDROPS);
      await t.move("Line 3.");
      t.game.context.system.previewing = undefined;
      await t.reconnect();
      await t.settle();
      await t.settle();
      expect(await t.finishAll()).toEqual([]);
    });
  });

  test("ending the game stops its bakes", async () => {
    const t = await setup();
    await t.move("Line start.");
    expect(await t.after(() => t.h.game.destroy())).toEqual(["abort look0", "abort look1"]);
  });
});
