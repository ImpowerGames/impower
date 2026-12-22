import { createMorphHost, inlineMorphSource } from "@impower/sparkdown/src/morph/hosts";
import { MorphBakeService } from "@impower/sparkdown/src/morph/service";
import { blinkScript, talkingPortrait, talkScript } from "@impower/sparkdown/test/morph/fixtures";
import { describe, expect, test } from "vitest";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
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

const SPEECH = `  timing {
    trigger = "speech"
  }
`;

const OWNED = `define character.look0 {
  name = "OWNER"
}

${talkScript(SPEECH)}

${STYLED}`;

const CAST = `layout main {
  stage {
    cast {
      template.actor {
        portrait { image }
      }
    }
  }
}

${SOURCE}`;

const CHANGE = `define morph.bend {
  method = "match"
  timing {
    trigger = "change"
    duration = 0.5
  }
}

scene start
  Line start.
  [[show portrait look0:mouth.open]]
  Line open.
  [[show portrait look0:mouth.closed]]
  Line closed.
end
`;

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
    expect(await t.move("Line 0.")).toEqual(["start look0"]);
    expect(await t.finish("look0")).toEqual(["finish look0"]);
    expect(await t.finish("look7")).toEqual(["finish look7", "start look1", "start look2"]);
  });

  test("the picture shown last bakes next, before those of places the cursor left", async () => {
    const t = await setup();
    expect(await t.move("Line 5.")).toEqual(["start look5"]);
    expect(await t.move("Line 3.")).toEqual(["start look3"]);
    expect(await t.move("Line 1.")).toEqual([]);
    expect(await t.move("Line 7.")).toEqual([]);
    expect(await t.finish("look5")).toEqual(["finish look5", "start look7"]);
    expect(await t.move("Line 1.")).toEqual([]);
    expect(await t.finish("look3")).toEqual(["finish look3", "start look1"]);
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

  test("a picture the page lost is answered again at once, while other bakes hold every slot", async () => {
    const t = await setup();
    await t.move("Line 7.");
    await t.finish("look7");
    await t.move("Line 5.");
    await t.move("Line 3.");
    const need = () =>
      t.h.game.connection.receive({ jsonrpc: "2.0", method: "morph/need", params: { key: t.keys.get("look7") } } as any);
    expect(await t.after(need)).toEqual([]);
    expect([...t.running.keys()]).toEqual(["look5", "look3"]);
    expect(t.answered()).toEqual([t.keys.get("look7"), t.keys.get("look7")]);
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
    expect(await t.after(need)).toEqual([]);
    expect([...t.running.keys()]).toEqual(["look1", "look2"]);
    expect(t.answered().slice(answered)).toEqual([t.keys.get("look0")]);
  });

  test("showing a picture again after connecting again answers it at once and stops no draw-ahead bake", async () => {
    const t = await setup(BACKDROPS);
    await t.move("Line 0.");
    expect(await t.finish("look0")).toEqual(["finish look0", "start look1", "start look2"]);
    t.h.game.load(t.h.game.save());
    await t.reconnect();
    expect(await t.move("Line 0.")).toEqual([]);
    expect([...t.running.keys()]).toEqual(["look1", "look2"]);
    expect(t.answered()).toEqual([t.keys.get("look0"), t.keys.get("look0")]);
  });

  test("settling the same line again stops no bake of the picture on screen", async () => {
    const t = await setup();
    await t.move("Line 7.");
    const settle = () => (t.h.game.module.assets as any).onBeatSettled();
    expect(await t.after(settle)).toEqual([]);
    expect(await t.after(settle)).toEqual([]);
    expect([...t.running.keys()]).toEqual(["look7"]);
  });

  describe("while the game plays, settling a line", () => {
    async function played(source: string) {
      const t = await setup(source);
      t.h.game.context.system.previewing = undefined;
      t.h.jumpToFlow("start");
      const step = async () => {
        const events: string[] = [];
        const coordinator = new Coordinator(t.h.game, t.h.nextBeat()! as any);
        for (let i = 0; i < 10; i += 1) {
          events.push(...(await t.after(() => (coordinator as any)._onTick?.(100))));
        }
        return events;
      };
      return { ...t, step, settle: () => (t.h.game.module.assets as any).onBeatSettled() };
    }

    test("stops no bake of the pictures a cast's entries show", async () => {
      const t = await played(CAST);
      expect(await t.step()).toEqual(["start look0", "start look1"]);
      expect(await t.step()).toEqual(["abort look1"]);
      expect(await t.step()).toEqual(["start look1"]);
      expect(await t.after(t.settle)).toEqual([]);
      expect([...t.running.keys()]).toEqual(["look0", "look1"]);
    });

    test("stops no bake of the morph that plays a change of picture", async () => {
      const t = await played(CHANGE);
      expect(await t.step()).toEqual([]);
      expect(await t.step()).toEqual([]);
      expect(await t.step()).toEqual(["start look0"]);
      expect(await t.after(t.settle)).toEqual([]);
      expect(await t.after(t.settle)).toEqual([]);
      expect([...t.running.keys()]).toEqual(["look0"]);
    });
  });

  describe("when an element's style names a picture", () => {
    async function styled(source = STYLED) {
      const t = await setup(source);
      const ui = t.h.game.module.ui as any;
      await t.move("Line 7.");
      const receive = (message: object) => () => t.h.game.connection.receive({ jsonrpc: "2.0", ...message } as any);
      return {
        ...t,
        ui,
        settle: () => (t.h.game.module.assets as any).onBeatSettled(),
        report: receive({ method: "ui/style-image", params: { element: ui.styleImageElements()[0].id, image: "look0" } }),
        need: (key: string) => receive({ method: "morph/need", params: { key } }),
      };
    }

    test.each([
      ["", STYLED],
      [" and it is a character's own", OWNED],
    ])("settling a line stops no bake of it while it shows%s", async (_, source) => {
      const t = await styled(source);
      expect(await t.after(t.report)).toEqual(["start look0"]);
      expect(await t.after(t.settle)).toEqual([]);
      expect([...t.running.keys()]).toEqual(["look7", "look0"]);
    });

    test("offering it to the page bakes nothing until the page shows it and asks, and then nothing stops the bake", async () => {
      const t = await styled();
      let writes: any[] = [];
      const offer = () => {
        writes = t.ui.candidateStylePictures(t.ui.styleImageElements(), true);
      };
      expect(await t.after(offer)).toEqual([]);
      const key = writes[0].params.instructions[0].content.morph.plays[0].ref.key;
      expect(await t.after(t.need(key))).toEqual(["start look0"]);
      expect(t.keys.get("look0")).toBe(key);
      expect(await t.after(t.settle)).toEqual([]);
      expect(await t.finish("look7")).toEqual(["finish look7"]);
      expect(await t.after(t.settle)).toEqual([]);
      expect(await t.finish("look0")).toEqual(["finish look0"]);
      expect(t.answered()).toEqual([t.keys.get("look7"), key]);
    });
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

    test("bakes its own picture beside the restored one it replaces", async () => {
      const [checkpoint] = await checkpoints("Line 5.");
      const t = await setup(BACKDROPS);
      t.h.game.load(checkpoint!);
      await t.reconnect();
      await t.move("Line 6.");
      expect([...t.running.keys()]).toEqual(["look5", "look6"]);
    });

    test("bakes its own picture next after displays that were given up before their beat", async () => {
      const saves = await checkpoints("Line 0.", "Line 1.", "Line 2.");
      const t = await setup(BACKDROPS);
      const send = (t.h.game.connection as any)._send;
      for (const save of saves) {
        t.h.game.load(save);
        await t.h.game.redisplay(send, true);
        await turns();
      }
      await t.move("Line 6.");
      expect([...t.running.keys()]).toEqual(["look0", "look1"]);
      expect(await t.finish("look0")).toEqual(["finish look0", "start look6"]);
      expect(await t.finish("look1")).toEqual(["finish look1", "start look2"]);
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
    expect(await t.move("Line 6.")).toEqual(["start look6"]);
  });

  describe("a picture on screen is never left waiting", () => {
    async function page(source?: string) {
      const t = await setup(source);
      const { game } = t.h;
      const ui = game.module.ui as any;
      const morphKeys = (content: any): string[] => (content?.morph?.plays ?? []).map((play: any) => play.ref.key);
      const onScreen = (): string[] => ui.image.showing().flatMap((shown: any) => morphKeys(shown.content));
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
                if (!answered.has(key)) need(key);
                changed = true;
              }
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
    await t.move("Line 5.");
    await t.move("Line 3.");
    expect(await t.after(() => t.h.game.destroy())).toEqual(["abort look5", "abort look3"]);
  });
});
