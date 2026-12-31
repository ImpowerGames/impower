import { type File } from "@impower/sparkdown/src/compiler/types";
import { describe, expect, test } from "vitest";
import { cloneMessage } from "../harness/cloneMessage";
import {
  createHarness,
  flattenMessages,
  flushMicrotasks,
} from "./harness/uiTestHarness";

const DEFS = `define character.HERO {
  name = "HERO"
}

define audio.beep {
  src = "https://example.com/beep.wav"
}

define image.SPRITE {
  src = "https://example.com/hero.png"
}

define image.SHADOW {
  src = "https://example.com/shadow.png"
}

replace layout stage {
  portrait #clear {
    image
  }
}
replace layout main {
  talkbox {
    speakerinfo {
      speakername #clear {
        text
      }
    }
    content #kind=dialogue #clear {
      text
    }
  }
}
`;

function story(body: string) {
  return `${DEFS}\n-> start\n\nscene start\n${body}\nend\n`;
}

async function runBeat(body: string, instant: boolean) {
  const harness = createHarness(story(body));
  await harness.ready;
  harness.jumpToFlow("start");
  harness.reset();
  const beat = harness.nextBeat();
  await harness.display(beat!, instant);
  await flushMicrotasks(10);
  return harness;
}

describe("page messages", () => {
  test("every connect starts a stream that opens a reconcile pass, and the sweep closes it", async () => {
    const harness = createHarness(story("  Hi."));
    await harness.ready;
    const first = [...harness.messages];
    expect(first.length).toBeGreaterThan(0);
    expect(new Set(first.map((m) => m.epoch))).toEqual(new Set([1]));
    const ui = first.filter((m) => m.method.startsWith("ui/"));
    expect(ui[0].method).toBe("ui/reconcile-begin");

    harness.reset();
    await harness.reconnect();
    await flushMicrotasks(10);
    harness.game.module.ui.sweepReconcile();
    const second = [...harness.messages];
    expect(new Set(second.map((m) => m.epoch))).toEqual(new Set([2]));
    expect(second.filter((m) => m.method.startsWith("ui/"))[0].method).toBe(
      "ui/reconcile-begin",
    );
    expect(second.at(-1).method).toBe("ui/reconcile-sweep");
  });

  test("a connect that a newer one superseded while it waited sends nothing more", async () => {
    const fonts: File[] = [
      {
        uri: "inmemory:///fancy.ttf",
        type: "font",
        name: "Fancy",
        ext: "ttf",
        src: "/file:/proj/fancy.ttf?v=1",
      } as File,
    ];
    const harness = createHarness(
      `override style.main {\n  font_family = "Fancy"\n}\n\n${story("  Hi.")}`,
      0,
      { assets: fonts, holdAssets: true },
    );
    await flushMicrotasks(20);
    const fontLoads = () =>
      harness.messages.filter((m) => m.method === "assets/load");
    expect(fontLoads()).toHaveLength(1);
    const first = harness.ready;
    const second = harness.reconnect();
    await flushMicrotasks(20);
    const [olderLoad, newerLoad] = fontLoads();
    const answer = (load: any) =>
      harness.game.connection.receive({
        jsonrpc: "2.0",
        id: load.id,
        method: load.method,
        result: { loaded: [], failed: [], pinned: [] },
      } as any);
    answer(newerLoad);
    await second;
    await flushMicrotasks(20);
    const newer = flattenMessages(
      harness.messages.filter((m) => m.epoch === 2),
    ).map((m) => m.method);
    expect(newer).toContain("ui/create");
    expect(newer).toContain("ui/write-text");
    const mark = harness.messages.length;
    answer(olderLoad);
    await first;
    await flushMicrotasks(20);
    expect(harness.messages.slice(mark).map((m) => m.method)).toEqual([]);
  });

  test("a restore superseded while a re-opened layout's font loads does not mount it", async () => {
    const fonts: File[] = [
      {
        uri: "inmemory:///fancy.ttf",
        type: "font",
        name: "Fancy",
        ext: "ttf",
        src: "/file:/proj/fancy.ttf?v=1",
      } as File,
    ];
    const source = `define style.hud {\n  font_family = "Fancy"\n}\n\nlayout hud {\n  stats {\n    text\n  }\n}\n\n${story("  Hi.")}`;
    const restoreHud = async (supersede: boolean) => {
      const harness = createHarness(source, 0, {
        assets: fonts,
        holdAssets: true,
        autoOpenAll: false,
      });
      await harness.ready;
      const ui: any = harness.game.module.ui;
      expect(ui._mountedLayouts.has("hud")).toBe(false);
      ui._state.layout = [{ path: ["hud"] }];
      const restoring = ui.onRestore();
      await flushMicrotasks(20);
      expect(harness.heldAssetLoadCount()).toBe(1);
      if (supersede) {
        harness.game.connection.beginEpoch();
      }
      const mark = harness.messages.length;
      harness.releaseAssets();
      await restoring;
      await flushMicrotasks(20);
      return flattenMessages(harness.messages.slice(mark))
        .filter((m) => m.method === "ui/create")
        .map((m) => m.params.name);
    };
    expect(await restoreHud(false)).toContain("hud");
    expect(await restoreHud(true)).toEqual([]);
  });

  test("an audio restore superseded while its loop loads does not start it", async () => {
    const restoreLoop = async (supersede: boolean) => {
      const harness = createHarness(story("  Hi."), 0, {
        beforeConnect: (game) => {
          game.context.system.previewing = undefined;
        },
      });
      await harness.ready;
      const connection = harness.game.connection;
      const sent: any[] = [];
      connection.connectOutput((message) => sent.push(cloneMessage(message)));
      const audio: any = harness.game.module.audio;
      audio._state.channels = {
        music: { looping: [{ key: "audio.beep", to: 1 }] },
      };
      const restoring = audio.onRestore();
      await flushMicrotasks(20);
      const load = sent.find((m) => m.method === "audio/load");
      expect(load?.params.key).toContain("beep");
      if (supersede) {
        connection.beginEpoch();
      }
      const mark = sent.length;
      connection.receive({
        jsonrpc: "2.0",
        id: load.id,
        method: load.method,
        result: load.params,
      } as any);
      await restoring;
      await flushMicrotasks(20);
      return sent.slice(mark).map((m) => m.method);
    };
    expect(await restoreLoop(false)).toContain("audio/batch");
    expect(await restoreLoop(true)).toEqual([]);
  });

  test("audio/load names the mixer its channel plays through and the gain it starts at", async () => {
    const harness = await runBeat(`  ((play sound beep))\n  HERO: Hello.`, false);
    const loads = flattenMessages(harness.messages).filter(
      (m) => m.method === "audio/load",
    );
    expect(loads.map((m) => m.params.channel).sort()).toEqual([
      "sound",
      "typewriter",
    ]);
    const context: any = harness.game.context;
    for (const load of loads) {
      const channel = load.params.channel;
      const named = context.channel?.[channel]?.mixer;
      const mixer =
        (typeof named === "string" ? named : named?.$name) || channel;
      expect(load.params.mixer).toBe(mixer);
      expect(load.params.mixerGain).toBe(context.mixer?.[mixer]?.gain ?? 1);
      expect(typeof load.params.mixerGain).toBe("number");
    }
  });

  test("ui/write-image carries every src a layered image paints", async () => {
    const harness = await runBeat(`  [[show portrait SPRITE+SHADOW]]`, true);
    const writes = flattenMessages(harness.messages).filter(
      (m) => m.method === "ui/write-image" && m.params.target === "portrait",
    );
    const contents = writes.flatMap((m) =>
      m.params.instructions.map((i: any) => i.content).filter(Boolean),
    );
    expect(contents).toHaveLength(1);
    expect(contents[0].imageNames).toBe("SPRITE SHADOW");
    expect(contents[0].srcs).toEqual([
      "https://example.com/hero.png",
      "https://example.com/shadow.png",
    ]);
  });
});

describe("cloneMessage", () => {
  test("delivers a plain message unchanged", () => {
    const message = {
      jsonrpc: "2.0",
      method: "ui/write-text",
      id: "1",
      params: { target: "dialogue", instructions: [{ text: "Hi" }], none: undefined },
      epoch: 3,
    };
    expect(cloneMessage(message)).toStrictEqual(message);
  });

  test("refuses a message carrying a function", () => {
    expect(() =>
      cloneMessage({ method: "ui/animate", params: { onDone: () => {} } }),
    ).toThrow(/`ui\/animate` cannot cross a thread/);
  });

  test("refuses a message whose class instance would arrive as a plain object", () => {
    class Keyframes {
      opacity = 1;
    }
    expect(() =>
      cloneMessage({ method: "ui/animate", params: { frames: [new Keyframes()] } }),
    ).toThrow(/params\.frames\.0: sent a Keyframes, received a plain copy/);
  });
});
