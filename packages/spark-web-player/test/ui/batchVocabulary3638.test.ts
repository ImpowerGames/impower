import { BatchAudioPlayersMessage } from "@impower/spark-engine/src/game/modules/audio/classes/messages/BatchAudioPlayersMessage";
import { WriteTextMessage } from "@impower/spark-engine/src/game/modules/ui/classes/messages/WriteTextMessage";
import { afterEach, describe, expect, test, vi } from "vitest";
import AudioManager from "../../src/app/managers/AudioManager";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";

const SOURCE = `

scene start
  HERO: Do you understand?
end
`;

const LINE = SOURCE.split("\n").findIndex((l) => l.includes("Do you understand?"));

async function showing() {
  const h = createDOMHarness(SOURCE, LINE, { compose: true });
  await h.ready;
  await h.rerender(SOURCE, LINE);
  await flushMicrotasks(10);
  const dialogue = () => h.overlay.querySelector(".dialogue > .content > .text")?.textContent ?? "";
  const speaker = () => h.overlay.querySelector(".speakername > .text")?.textContent ?? "";
  return { h, dialogue, speaker };
}

const write = (text: string, time?: number, target = "content") => [
  WriteTextMessage.type.request({ target, instructions: [], instant: true }),
  WriteTextMessage.type.request({
    target,
    instructions: [{ text }] as any,
    instant: time == null,
    ...(time != null ? { time } : {}),
  }),
];

const notification = (method: string, params: Record<string, unknown>) =>
  ({ jsonrpc: "2.0", method, params }) as any;

function controlTime(h: { overlay: HTMLElement }) {
  const timeline = h.overlay.ownerDocument.timeline as unknown as {
    currentTime: number;
  };
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  timeline.currentTime = 1_000;
  return {
    async at(time: number) {
      const step = time - timeline.currentTime;
      timeline.currentTime = time;
      vi.advanceTimersByTime(step);
      await flushMicrotasks(10);
    },
    restore() {
      timeline.currentTime = 0;
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the page takes every group of screen changes as one ui/batch (#3638)", () => {
  test("a batch numbered by its beat and stamped with a time goes up at that time", async () => {
    const { h, dialogue } = await showing();
    const time = controlTime(h);
    try {
      h.ui.onReceiveNotification(
        notification("ui/batch", { messages: write("Later", 1_100), time: 1_100, beat: 1 }),
      );
      await time.at(1_050);
      expect(dialogue()).toBe("Do you understand?");

      await time.at(1_300);
      expect(dialogue()).toBe("Later");
    } finally {
      time.restore();
    }
  });

  test("a numbered batch that arrives while another waits for its time puts the waiting one up first", async () => {
    const { h, dialogue, speaker } = await showing();
    const time = controlTime(h);
    try {
      h.ui.onReceiveNotification(
        notification("ui/batch", {
          messages: [...write("ALICE", 1_100, "speakername"), ...write("Waiting", 1_100)],
          time: 1_100,
          beat: 1,
        }),
      );
      await time.at(1_010);
      expect([speaker(), dialogue()]).toEqual(["HERO", "Do you understand?"]);
      h.ui.onReceiveNotification(notification("ui/batch", { messages: write("Next"), beat: 2 }));
      expect([speaker(), dialogue()]).toEqual(["ALICE", "Next"]);
    } finally {
      time.restore();
    }
  });

  test("a plain batch with no beat number goes up as it arrives", async () => {
    const { h, dialogue } = await showing();
    h.ui.onReceiveNotification(notification("ui/batch", { messages: write("Plain") }));
    expect(dialogue()).toBe("Plain");
  });

  test("the old ui/beat name is not taken as a batch", async () => {
    const { h, dialogue } = await showing();
    h.ui.onReceiveNotification(notification("ui/beat", { messages: write("Old"), beat: 1 }));
    await flushMicrotasks(10);
    expect(dialogue()).toBe("Do you understand?");
  });
});

describe("the page takes a channel's group of sound changes as one audio/batch (#3638)", () => {
  const params = { channel: "sound", updates: [{ control: "start", key: "click" }], time: 5 } as any;

  const audioSide = () => {
    const app: any = { overlay: document.createElement("div"), emit: () => {} };
    const audio = new AudioManager(app);
    app.audio = audio;
    const applied = vi.spyOn(audio as any, "onBatchAudioPlayers").mockResolvedValue({});
    return { audio, applied };
  };

  test("an audio/batch is applied once and answered with its changes", async () => {
    const { audio, applied } = audioSide();
    const answer = await audio.onReceiveRequest(BatchAudioPlayersMessage.type.request(params));
    expect(applied.mock.calls).toEqual([[params]]);
    expect(answer).toEqual(BatchAudioPlayersMessage.type.result(params));
  });

  test("the old audio/update name is not taken", async () => {
    const { audio, applied } = audioSide();
    const answer = await audio.onReceiveRequest({ jsonrpc: "2.0", id: "old", method: "audio/update", params } as any);
    expect(applied).not.toHaveBeenCalled();
    expect(answer).toBeUndefined();
  });
});
