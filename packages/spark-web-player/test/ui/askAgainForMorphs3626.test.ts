import { afterEach, describe, expect, test } from "vitest";
import type { MorphRef } from "@impower/sparkdown/src/morph/types";
import { DrawAheadMessage } from "@impower/spark-engine/src/game/modules/assets/classes/messages/DrawAheadMessage";
import UIManager from "../../src/app/managers/UIManager";
import { MorphPlayback } from "../../src/app/morph/MorphPlayback";
import { createStubApp, installJSDOM } from "./domTestHarness";

let restore: (() => void) | undefined;

afterEach(() => {
  restore?.();
  restore = undefined;
});

const ref = (key: string): MorphRef => ({ morphs: ["blink"], key, image: key, selection: "{}", groups: ["eyes"] });

const turn = () => new Promise((resolve) => setImmediate(resolve));

describe("asking the game again for the artifacts a picture still waits for (#3626)", () => {
  test("each new list of pictures to draw ahead asks for the keys still waited for, and not for those put away or delivered", async () => {
    const dom = installJSDOM();
    restore = dom.restore;
    const ui = new UIManager(createStubApp(dom.overlay, () => {}));
    await ui.onInit();
    const playback = MorphPlayback.for(dom.overlay);
    const asked: string[] = [];
    playback.askGame = (key) => asked.push(key);
    const putAway = new AbortController();
    playback.resolver.resolve(ref("shown")).catch(() => {});
    playback.resolver.resolve(ref("put-away"), { signal: putAway.signal }).catch(() => {});
    playback.resolver.resolve(ref("delivered")).catch(() => {});
    await turn();
    expect(asked.splice(0)).toEqual(["shown", "put-away", "delivered"]);
    putAway.abort();
    playback.deliver({ key: "delivered", error: "no artwork" });
    await turn();
    ui.onReceiveNotification(DrawAheadMessage.type.notification({ pictures: [] }));
    expect(asked).toEqual(["shown"]);
  });
});
