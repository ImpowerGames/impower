import { describe, expect, test, vi } from "vitest";
import type { MorphHost } from "@impower/sparkdown/src/morph/hosts";
import type { MorphArtifact, MorphRef, MorphTiming } from "@impower/sparkdown/src/morph/types";
import { MorphPlayback, type MorphImageContent } from "../../src/app/morph/MorphPlayback";
import { EventMessage } from "../../../spark-engine/src/game/core/classes/messages/EventMessage";
import { PresenceElementsMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/PresenceElementsMessage";
import { UpdateElementMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/UpdateElementMessage";
import { createDOMHarness, flushMicrotasks, installJSDOM } from "./domTestHarness";

vi.setConfig({ testTimeout: 60_000 });

const DEFAULT_STORY = `scene start
  Hello world.
end
`;

const ARROW_STORY = `override config.ui {
  layouts_initial = { }
}

override typewriter.action {
  letter_pause = 0.05
}

define image.ui_arrow {
  src = "https://example.com/arrow.svg"
}

replace layout textbox {
  frame {
    slot { dialogue | action | title | heading | transitional | exchange }
    continuemark { image }
  }
}

replace layout dialogue {
  content #clear { text }
}

override style.textbox {
  (>> continuemark) {
    image = "ui_arrow"
  }
}

scene start
  Hello world.
end
`;

function manualFrames() {
  let id = 0;
  const callbacks = new Map<number, (now: number) => void>();
  return {
    request: (cb: (now: number) => void) => {
      const token = ++id;
      callbacks.set(token, cb);
      return token;
    },
    cancel: (token: number) => {
      callbacks.delete(token);
    },
  };
}

function stubArtifact(key: string): MorphArtifact {
  return {
    key,
    rest: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>`,
    frames: [
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>`,
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="8" height="8"/></svg>`,
    ],
    frameCount: 2,
    width: 10,
    height: 10,
  } as unknown as MorphArtifact;
}

describe("continuemark default styles and idle morph restart on presence show (#3732)", () => {
  test("default builtins.sd style.continuemark uses @initial/@show/@hide for 0.25s linear fade and paused bounce", async () => {
    const h = createDOMHarness(DEFAULT_STORY, 0, { reactive: true });
    try {
      await h.ready;

      const css = [...h.overlay.ownerDocument.querySelectorAll("style")]
        .map((el) => el.textContent ?? "")
        .join("\n");

      const blockStart = css.indexOf(".continuemark {");
      expect(blockStart).toBeGreaterThan(-1);
      const blockEnd = css.indexOf("\nspark-web-player", blockStart);
      const block = css.slice(blockStart, blockEnd === -1 ? undefined : blockEnd);

      expect(block).toMatch(/animation:\s*0\.5s infinite bounce/);
      expect(block).toMatch(/data-presence="initial"[^{]*\{[^}]*opacity:\s*0/);
      expect(block).toMatch(/data-presence="initial"[^{]*\{[^}]*animation-play-state:\s*paused/);
      expect(block).toMatch(/data-presence="show"[^{]*\{[^}]*transition:\s*opacity 0\.25s linear/);
      expect(block).toMatch(/data-presence="hide"[^{]*\{[^}]*opacity:\s*0/);
      expect(block).toMatch(/data-presence="hide"[^{]*\{[^}]*animation-play-state:\s*paused/);
    } finally {
      h.dispose();
    }
  });

  test("style-driven picture on continuemark stays in data-presence=initial while typing with no inline opacity override", async () => {
    const h = createDOMHarness(ARROW_STORY, 0, {
      reactive: true,
      autoOpenAll: false,
    });
    try {
      await h.ready;
      h.game.context.system.previewing = undefined;
      h.game.start();
      await flushMicrotasks(20);
      const coord = (h.game as any)._coordinator;
      coord?.onUpdate({ deltaMS: 16 });
      await flushMicrotasks(30);

      const indicator = h.overlay.querySelector<HTMLElement>(".continuemark");
      expect(indicator).not.toBeNull();
      expect(indicator!.getAttribute("data-presence")).toBe("initial");
      expect(indicator!.style.opacity).toBe("");
      expect(indicator!.style.transition).toBe("");
      expect(indicator!.style.animationPlayState).toBe("");

      coord?.onMessage(EventMessage.type.notification({ type: "pointerdown", button: 0 } as never));
      coord?.onUpdate({ deltaMS: 0 });
      await flushMicrotasks(30);
      expect(indicator!.getAttribute("data-presence")).toBeNull();
      expect(indicator!.style.opacity).toBe("");
      await new Promise((r) => setTimeout(r, 50));
    } finally {
      h.dispose();
    }
  });

  test("MorphPlayback.restartIdleWithin restarts idle morph delay on presence show while leaving speech and change morphs untouched", async () => {
    const env = installJSDOM();
    try {
      const frames = manualFrames();
      const host: MorphHost = {
        resolve: async (ref) => ({
          key: ref.key,
          artifact: stubArtifact(ref.key),
          url: () => "blob:stub",
          release: () => {},
        }),
      };

      const idleTiming: MorphTiming = {
        trigger: "appear",
        delay: 0.24,
        duration: 0.65,
        iterations: "infinite",
        direction: "normal",
        easing: "linear",
        frame_rate: 20,
      };
      const defaultIdleTiming: MorphTiming = {
        delay: 0.24,
        duration: 0.65,
        iterations: "infinite",
        direction: "normal",
        easing: "linear",
        frame_rate: 20,
      };
      const speechTiming: MorphTiming = {
        trigger: "speech",
        delay: 0,
        duration: 0.5,
        iterations: "infinite",
        direction: "normal",
        easing: "linear",
        frame_rate: 20,
      };
      const changeTiming: MorphTiming = {
        trigger: "change",
        delay: 0,
        duration: 0.5,
        iterations: 1,
        direction: "normal",
        easing: "linear",
        frame_rate: 20,
      };

      const idleRef: MorphRef = { key: "idle-breathe", image: "ui_dog_ear" } as unknown as MorphRef;
      const defaultIdleRef: MorphRef = { key: "idle-default", image: "ui_dog_ear" } as unknown as MorphRef;
      const innerIdleRef: MorphRef = { key: "idle-inner", image: "ui_dog_ear_inner" } as unknown as MorphRef;
      const speechRef: MorphRef = { key: "speech-talk", image: "ui_dog_ear" } as unknown as MorphRef;
      const changeRef: MorphRef = { key: "change-pose", image: "ui_dog_ear" } as unknown as MorphRef;

      const playback = new MorphPlayback(env.overlay, {
        host,
        requestFrame: frames.request,
        cancelFrame: frames.cancel,
      });
      playback.setPlaying(true);

      const container = env.win.document.createElement("div");
      const span = env.win.document.createElement("span");
      container.appendChild(span);
      env.win.document.body.appendChild(container);

      const content: MorphImageContent = {
        epoch: 0,
        plays: [
          {
            morph: "ear_breathe",
            layer: "l0",
            ref: idleRef,
            timing: idleTiming,
            picture: {
              span: 1,
              files: [
                {
                  plays: [
                    { morph: "inner_bob", layer: "l3", ref: innerIdleRef, timing: defaultIdleTiming },
                  ],
                },
              ],
            },
          } as any,
          { morph: "ear_default", layer: "l0b", ref: defaultIdleRef, timing: defaultIdleTiming } as any,
          { morph: "talk", layer: "l1", ref: speechRef, timing: speechTiming } as any,
          { morph: "pose", layer: "l2", ref: changeRef, timing: changeTiming } as any,
        ],
      };

      playback.mount(span, content, "", "background", "");
      await flushMicrotasks(20);

      playback.advance(0.6);

      const occs = (playback as any).occurrences as Map<string, any>;
      const idleOcc = [...occs.values()].find((o) => String(o.key).includes("ear_breathe"));
      const defaultIdleOcc = [...occs.values()].find((o) => String(o.key).includes("ear_default"));
      const innerIdleOcc = [...occs.values()].find((o) => String(o.key).includes("inner_bob"));
      const speechOcc = [...occs.values()].find((o) => o.timing.trigger === "speech");
      const changeOcc = [...occs.values()].find((o) => o.timing.trigger === "change");

      expect(idleOcc).toBeDefined();
      expect(defaultIdleOcc).toBeDefined();
      expect(innerIdleOcc).toBeDefined();
      expect(speechOcc).toBeDefined();
      expect(changeOcc).toBeDefined();

      expect(playback.playhead(idleOcc).phase).toBe("playing");
      expect(playback.playhead(defaultIdleOcc).phase).toBe("playing");
      expect(playback.playhead(innerIdleOcc).phase).toBe("playing");
      const speechStartBefore = speechOcc.start;
      const speechCyclesBefore = speechOcc.cycles;
      const changeStartBefore = changeOcc.start;
      const changeCyclesBefore = changeOcc.cycles;

      expect(typeof playback.restartIdleWithin).toBe("function");
      playback.restartIdleWithin(container);

      for (const occ of [idleOcc, defaultIdleOcc, innerIdleOcc]) {
        expect(occ.start).toBeCloseTo(0.6, 5);
        expect(occ.cycles).toBe(1);
        expect(playback.playhead(occ).phase).toBe("waiting");
      }

      expect(speechOcc.start).toBe(speechStartBefore);
      expect(speechOcc.cycles).toBe(speechCyclesBefore);
      expect(changeOcc.start).toBe(changeStartBefore);
      expect(changeOcc.cycles).toBe(changeCyclesBefore);

      playback.advance(0.2);
      expect(playback.playhead(idleOcc).phase).toBe("waiting");
      expect(playback.playhead(defaultIdleOcc).phase).toBe("waiting");
      expect(playback.playhead(innerIdleOcc).phase).toBe("waiting");

      playback.advance(0.1);
      expect(playback.playhead(idleOcc).phase).toBe("playing");
      expect(playback.playhead(defaultIdleOcc).phase).toBe("playing");
      expect(playback.playhead(innerIdleOcc).phase).toBe("playing");

      expect(typeof playback.restartIdleWithin).toBe("function");
      playback.restartIdleWithin(container);
      expect(idleOcc.cycles).toBe(2);
      expect(defaultIdleOcc.cycles).toBe(2);
      expect(innerIdleOcc.cycles).toBe(2);
      expect(playback.playhead(idleOcc).phase).toBe("waiting");
    } finally {
      env.restore();
    }
  });

  test("UIManager invokes MorphPlayback.restartIdleWithin when PresenceElementsMessage plays show", async () => {
    const h = createDOMHarness(DEFAULT_STORY, 0, { reactive: true });
    try {
      await h.ready;

      const indicator = h.overlay.querySelector<HTMLElement>(".continuemark");
      expect(indicator).not.toBeNull();
      const id = (indicator as any).__sdId as string;
      expect(id).toBeTruthy();

      indicator!.setAttribute("data-presence", "initial");

      const morphs = (h.ui as any).morphs;
      expect(morphs).toBeDefined();
      expect(typeof morphs.restartIdleWithin).toBe("function");
      const spy = vi.spyOn(morphs, "restartIdleWithin");

      await h.ui.onReceiveRequest(
        PresenceElementsMessage.type.request({
          effects: [{ element: id, presence: "show" }],
        }),
      );

      expect(spy).toHaveBeenCalledWith(indicator);

      const runInterruptedHide = async (nextPresence: string | null) => {
        let finishHide!: () => void;
        const finished = new Promise<void>((resolve) => {
          finishHide = resolve;
        });
        let anim: Record<string, unknown> | undefined;
        (indicator as any).getAnimations = () => {
          if (indicator!.getAttribute("data-presence") !== "hide") {
            return [];
          }
          anim ??= {
            transitionProperty: "opacity",
            playState: "running",
            finished,
            finish: () => finishHide(),
            cancel: () => finishHide(),
            effect: { getComputedTiming: () => ({ iterations: 1, endTime: 1000 }) },
          };
          return [anim];
        };
        const hidePromise = h.ui.onReceiveRequest(
          PresenceElementsMessage.type.request({
            effects: [{ element: id, presence: "hide" }],
          }),
        );
        await flushMicrotasks(5);
        expect((h.ui as any)._presenceRequests.hiding.has(indicator)).toBe(true);
        expect((h.ui as any)._presenceRequests.hidden.has(indicator)).toBe(false);
        await h.ui.onReceiveRequest(
          UpdateElementMessage.type.request({
            element: id,
            attributes: { "data-presence": nextPresence },
            breakpoints: {},
          }),
        );
        await hidePromise;
        await flushMicrotasks(10);
        expect((h.ui as any)._presenceRequests.hidden.has(indicator)).toBe(false);
        expect((h.ui as any)._presenceRequests.hiding.has(indicator)).toBe(false);
      };

      await runInterruptedHide(null);
      await runInterruptedHide("initial");
    } finally {
      h.dispose();
    }
  });
});
