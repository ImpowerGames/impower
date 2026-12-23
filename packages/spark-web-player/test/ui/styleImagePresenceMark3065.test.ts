import { describe, expect, test } from "vitest";
import PresencePlayer from "../../../spark-dom/src/classes/PresencePlayer";

const PRESENCE = "data-presence";

describe("the presence player's show mark (#3065)", () => {
  test("calls back while the show mark is on, even when the arrival has no motion and the mark clears at once", async () => {
    const element = document.createElement("div");
    document.body.append(element);
    element.setAttribute(PRESENCE, "initial");
    const seen: (string | null)[] = [];
    const player = new PresencePlayer({ add: () => Promise.resolve() } as any, () =>
      seen.push(element.getAttribute(PRESENCE)),
    );
    await player.play(element, "show");
    expect(seen).toEqual(["show"]);
    expect(element.hasAttribute(PRESENCE)).toBe(false);
  });

  test("a show for an element that is leaving leaves its departure running", async () => {
    const element = document.createElement("div");
    document.body.append(element);
    element.setAttribute(PRESENCE, "hide");
    const player = new PresencePlayer({ add: () => Promise.resolve() } as any);
    const ended: Element[] = [];
    const end = player.end.bind(player);
    player.end = (target: Element) => {
      ended.push(target);
      end(target);
    };
    await player.play(element, "show");
    expect(ended).toEqual([]);
    expect(element.getAttribute(PRESENCE)).toBe("hide");
  });

  test("does not call back when the element was not marked initial", async () => {
    const element = document.createElement("div");
    document.body.append(element);
    let called = false;
    const player = new PresencePlayer({ add: () => Promise.resolve() } as any, () => {
      called = true;
    });
    await player.play(element, "show");
    expect(called).toBe(false);
  });
});
