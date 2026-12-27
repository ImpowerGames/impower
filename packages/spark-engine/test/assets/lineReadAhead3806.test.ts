import { LayoutVerb } from "@impower/sparkdown/language/sparkdown.layout-verbs";
import { describe, expect, it } from "vitest";
import { beatOf } from "../../src/game/modules/assets/utils/predictedBeats";
import { createHarness } from "../ui/harness/uiTestHarness";

describe("a line read ahead keeps what the story gave it (#3806)", () => {
  it("in the order of its directives, with its files", () => {
    expect(
      beatOf({
        end: 0,
        text: { dialogue: [{ text: "Hello." }] },
        image: {
          portrait: [{ control: "show", assets: ["iris"], at: "close", with: [{ name: "fade" }] }, { control: "animate", to: "far" }],
          iris: [{ control: "hide", using: "dissolve" }],
          backdrop: [{ control: "show", assets: ["hall+rain"], morph: "none" }],
        },
        imageOrder: ["portrait", "iris", "portrait"],
        audio: { music: [{ control: "play", assets: ["theme"] }], sound: [{ control: "stop", assets: ["wind"] }] },
        layout: { map: [{ control: LayoutVerb.open, name: "map" }], menu: [{ control: LayoutVerb.close, name: "menu" }] },
        cutscene: [{ name: "intro" }],
      }),
    ).toEqual({
      text: true,
      image: ["iris", "hall", "rain", "intro"],
      audio: ["theme"],
      layouts: ["map"],
      writes: [
        { target: "portrait", image: ["iris"], at: "close", with: ["fade"] },
        { target: "iris", hide: true, using: "dissolve" },
        { target: "portrait", image: [], animate: true, to: "far" },
        { target: "backdrop", image: ["hall", "rain"], morph: "none" },
      ],
    });
  });

  it("with the layouts the compiled beat of the same line names", async () => {
    const h = createHarness(`layout menu {
  frame { slot { settings } }
}

layout settings {
  text "Settings"
  slot { credits }
}

layout credits {
  text "Credits"
}

layout hud {
  text "Score"
}

scene start
  [[open hud]] One.
  [[open menu to settings]] Two.
  [[open menu to settings to credits]] Three.
  [[close hud]] Four.
end
`, 0, { autoOpenAll: false });
    await h.ready;
    h.jumpToFlow("start");
    const compiled = h.game.program.sceneAssets!["start"]!.beats.map(({ layouts }) => layouts);
    expect(compiled).toEqual([["hud"], ["settings"], ["settings", "credits"], undefined]);
    expect(compiled.map(() => beatOf(h.nextBeat()!).layouts)).toEqual(compiled);
  });
});
