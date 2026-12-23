import { describe, expect, test } from "vitest";
import type { Clock } from "../../../spark-engine/src/game/core/classes/Clock";
import { Coordinator } from "../../../spark-engine/src/game/core/classes/Coordinator";
import { createCutsceneElement } from "../../../spark-dom/src/utils/createVideoElement";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";

const STORY = `define character.MIA {
  name = "Mia"
}

scene start
  MIA (softly): Hello world!
end
`;

type IndicatorPresenter = {
  finish(): void;
  writeIndicator(instant?: boolean): void;
};

describe("builtin display target, typewriter, cutscene and layout sub-style names", () => {
  test("routes dialogue speaker name/parenthetical, continuemark, disambiguated roots, and typewriter chunk classes", async () => {
    const h = createDOMHarness(STORY, 0, { reactive: true, autoOpenAll: false });
    await h.ready;
    h.jumpTo("start");

    const beat = h.nextBeat();
    expect(beat).toBeDefined();
    expect(Object.keys(beat!.text ?? {})).toContain("speakername");
    expect(Object.keys(beat!.text ?? {})).toContain("speakerparen");

    const coordinator = new Coordinator(h.game, beat!);
    coordinator.onUpdate({ deltaMS: 0 } as Clock);
    await flushMicrotasks(30);

    expect(h.overlay.querySelector(".screentextbox")).not.toBeNull();
    expect(h.overlay.querySelector(".textboxbackground")).not.toBeNull();
    expect(h.overlay.querySelector(".textboxcontent")).not.toBeNull();
    expect(h.overlay.querySelector(".layoutdialogue")).not.toBeNull();
    expect(h.overlay.querySelector(".speakerinfo")).not.toBeNull();

    const speakerName = h.overlay.querySelector(".speakername") as HTMLElement | null;
    const speakerParen = h.overlay.querySelector(".speakerparen") as HTMLElement | null;
    expect(speakerName).not.toBeNull();
    expect(speakerParen).not.toBeNull();
    expect(speakerName?.getAttribute("data-display-target")).toContain("speakername");
    expect(speakerParen?.getAttribute("data-display-target")).toContain("speakerparen");
    expect(speakerName?.textContent).toContain("Mia");
    expect(speakerParen?.textContent).toContain("softly");

    const dialogueEl = h.overlay.querySelector(".dialogue") as HTMLElement | null;
    expect(dialogueEl?.querySelector(".textline")).not.toBeNull();
    expect(dialogueEl?.querySelector(".textword")).not.toBeNull();
    expect(dialogueEl?.querySelector(".textspace")).not.toBeNull();
    expect(dialogueEl?.querySelector(".textletter")).not.toBeNull();

    const continueMark = h.overlay.querySelector(".continuemark") as HTMLElement | null;
    expect(continueMark).not.toBeNull();

    const presenters = (
      coordinator as unknown as { _presenters: IndicatorPresenter[] }
    )._presenters;
    for (const presenter of presenters) {
      presenter.writeIndicator(false);
    }
    await flushMicrotasks(30);
    expect(continueMark?.getAttribute("data-presence")).toBe("initial");

    for (const presenter of presenters) {
      presenter.finish();
    }
    await flushMicrotasks(30);
    expect(continueMark?.getAttribute("data-presence")).toBeNull();

    const typewriters = (h.game.program?.context as Record<string, any>)?.["typewriter"];
    expect(typewriters?.speakername).toBeDefined();
    expect(typewriters?.speakerparen).toBeDefined();
  });

  test("mounts builtin loading, ending, exchange, chat, and textstream renamed classes", async () => {
    const h = createDOMHarness(
      `define character.MIA {
  name = "Mia"
}

scene start
  [[open chat]]
  MIA: Hi there.
end
`,
      0,
      { reactive: true, autoOpenAll: true },
    );
    await h.ready;
    await flushMicrotasks(20);
    await h.game.module.ui.openLayout("chat", undefined, true);
    await flushMicrotasks(20);

    expect(h.overlay.querySelector(".loading .loadingbackdrop")).not.toBeNull();
    expect(h.overlay.querySelector(".loading .loadingcontent > .loadingbar > .loadingfill")).not.toBeNull();
    expect(h.overlay.querySelector(".ending .endmark")).not.toBeNull();
    expect(h.overlay.querySelector(".exchange .exchangenames .speakername.exchangename")).not.toBeNull();
    expect(h.overlay.querySelector(".exchange .exchangelines")).not.toBeNull();
    expect(h.overlay.querySelector(".chat .chatwindow .chatthread")).not.toBeNull();
    expect(h.overlay.querySelector(".chat .chatreplies .chatreply")).not.toBeNull();
    expect(h.overlay.querySelector(".layouttextstream .textstreamcolumn")).not.toBeNull();
    expect(h.overlay.querySelector(".layoutchoices")).not.toBeNull();
    expect(h.overlay.querySelector(".layouttransitional")).not.toBeNull();
  });

  test("`define style.layoutdialogue` styles the root of the built-in `dialogue` layout (I-3860)", async () => {
    const h = createDOMHarness(
      `define style.layoutdialogue {
  background_color = "rgb(1, 2, 3)"
}

${STORY}`,
      0,
      { reactive: true, autoOpenAll: false },
    );
    await h.ready;
    h.jumpTo("start");
    new Coordinator(h.game, h.nextBeat()!).onUpdate({ deltaMS: 0 } as Clock);
    await flushMicrotasks(30);

    const root = h.overlay.querySelector<HTMLElement>(".layoutdialogue");
    expect(root, h.overlay.innerHTML).not.toBeNull();
    expect(root!.querySelector(".dialogue")?.textContent).toContain("Hello world!");
    const css = [...h.overlay.querySelectorAll("style")]
      .map((style) => style.textContent ?? "")
      .join("\n");
    expect(css).toMatch(/\.layoutdialogue \{[^}]*background-color: rgb\(1, 2, 3\)/);
  });

  test("creates cutscene video elements with the cutscenevideo class", () => {
    const parent = document.createElement("div");
    const cutscene = createCutsceneElement(parent, {
      src: "/intro.webm",
      fileSrc: "/intro.webm",
      loop: false,
      muted: true,
    });
    const video = cutscene.querySelector("video");
    expect(video?.className).toBe("object cutscenevideo");
  });
});
