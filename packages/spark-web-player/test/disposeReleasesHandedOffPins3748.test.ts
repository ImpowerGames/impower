import { afterEach, beforeEach, expect, it } from "vitest";
import { GamePlayerController, setWorkspace } from "../src/GamePlayerController";
import { getSharedAssetCache } from "../src/main/assets/sharedAssetCache";

let host: HTMLElement;

beforeEach(() => {
  setWorkspace({ gameLink: { detach() {} }, programHeld: async () => {} } as any);
  host = document.createElement("div");
  document.body.append(host);
});

afterEach(() => {
  host.remove();
  setWorkspace(undefined as any);
});

it("lets go of what a disposed player's app last displayed once that app's teardown hands it off, however late in the teardown that is (#3748)", async () => {
  const controller: any = new GamePlayerController(host, { game: host, viewport: host } as any);
  const cache: any = getSharedAssetCache();
  const displayed = () => ["font:raffles-face"];
  cache.setDerivedPins(displayed);
  let handedOff = false;
  controller._app = {
    initializing: Promise.resolve(),
    destroyed: false,
    destroy: async () => {
      for (let i = 0; i < 5; i += 1) {
        await Promise.resolve();
      }
      cache.handOffDerivedPins(displayed);
      handedOff = true;
    },
  };

  controller.dispose();
  await new Promise((resolve) => setTimeout(resolve, 50));

  expect(handedOff).toBe(true);
  expect([...cache._derivedPins()]).toEqual([]);
});
