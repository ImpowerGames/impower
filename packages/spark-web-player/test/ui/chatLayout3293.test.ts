import { describe, expect, test } from "vitest";
import { layoutStreams } from "../../../sparkdown/src/compiler/syntax/layoutStreams";
import type { Clock } from "../../../spark-engine/src/game/core/classes/Clock";
import { Coordinator } from "../../../spark-engine/src/game/core/classes/Coordinator";
import { streamSettings } from "../../../spark-engine/src/game/core/classes/presenters/streamRuns";
import { createDOMHarness, flushMicrotasks, type DOMHarness } from "./domTestHarness";

const IMAGES = "inmemory:///assets/Images";

const imageFile = (name: string) => ({
  uri: `${IMAGES}/${name}.png`,
  type: "image",
  name,
  ext: "png",
  src: `/src/${name}.png`,
});

const STORY = `define character.RAFFLES {
  name = "Raffles"
  avatar = "raffles_face"
}

define character.BUNNY {
  name = "Bunny"
  avatar = "bunny_face"
}

scene start
  [[open chat]]
  RAFFLES: slight problem
  RAFFLES: doors locked
  The lights flicker.
  BUNNY [send]: Anything you can do about it?
  RAFFLES: maybe
  choose
    * Pick the lock
      BUNNY [send]: You know how to pick locks?
    * Wait for help
      BUNNY [send]: Someone will come.
  end
end
`;

const chatSettings = (h: DOMHarness) =>
  streamSettings(h.game, layoutStreams(h.game.program?.sparkle, "chat")[0]!, { layout: "chat", index: 0 });

const textsAt = (h: DOMHarness, selector: string) =>
  [...h.overlay.querySelectorAll<HTMLElement>(selector)].map((el) => el.textContent ?? "");

async function play(beats: number, story = STORY): Promise<{ h: DOMHarness }> {
  const h = createDOMHarness(story, 0, {
    reactive: true,
    autoOpenAll: false,
    files: [imageFile("raffles_face"), imageFile("bunny_face")] as never,
  });
  await h.ready;
  h.jumpTo("start");
  for (let i = 0; i < beats; i += 1) {
    const beat = h.nextBeat();
    if (!beat) {
      break;
    }
    new Coordinator(h.game, beat).onUpdate({ deltaMS: 0 } as Clock);
    await flushMicrotasks(30);
  }
  return { h };
}

const entries = (h: DOMHarness) => [...h.overlay.querySelectorAll<HTMLElement>(".chatthread > *")];

const avatarOf = (entry: HTMLElement) =>
  [...entry.querySelectorAll<HTMLElement>(".avatar .image *")]
    .map((el) => el.style.getPropertyValue("background-image"))
    .find((value) => value && value !== "none") ?? "";

describe("the built-in chat layout (I-3293)", () => {
  test("each speaker's line is a message with its name, each narration line a note, in script order", async () => {
    const { h } = await play(6);
    expect(
      entries(h).map((entry) => [
        entry.classList.contains("chatnote") ? "note" : "message",
        entry.getAttribute("data-variant") ?? "",
        entry.querySelector(".chatname")?.textContent ?? "",
        (entry.querySelector(".chattext") ?? entry.querySelector(":scope > .text"))?.textContent ?? "",
      ]),
      h.overlay.innerHTML,
    ).toEqual([
      ["message", "", "Raffles", "slight problem"],
      ["message", "", "Raffles", "doors locked"],
      ["note", "", "", "The lights flicker."],
      ["message", "send", "Bunny", "Anything you can do about it?"],
      ["message", "", "Raffles", "maybe"],
    ]);
  });

  test("each message shows its speaker's avatar picture", async () => {
    const { h } = await play(6);
    const messages = entries(h).filter((entry) => entry.classList.contains("chatmessage"));
    expect(messages.map(avatarOf), h.overlay.innerHTML).toEqual([
      expect.stringContaining("raffles_face"),
      expect.stringContaining("raffles_face"),
      expect.stringContaining("bunny_face"),
      expect.stringContaining("raffles_face"),
    ]);
  });

  test("an avatar written as `image.<name>` or in single quotes shows that picture", async () => {
    const story = STORY.replace('avatar = "bunny_face"', "avatar = image.bunny_face").replace(
      'avatar = "raffles_face"',
      "avatar = 'raffles_face'",
    );
    const { h } = await play(6, story);
    const messages = entries(h).filter((entry) => entry.classList.contains("chatmessage"));
    expect(messages.map(avatarOf), h.overlay.innerHTML).toEqual([
      expect.stringContaining("raffles_face"),
      expect.stringContaining("raffles_face"),
      expect.stringContaining("bunny_face"),
      expect.stringContaining("raffles_face"),
    ]);
  });

  test("the thread's props make it advance by itself and stack from the bottom", async () => {
    const { h } = await play(3);
    const thread = h.overlay.querySelector<HTMLElement>(".chatthread");
    expect(thread?.getAttribute("data-stream-stack"), h.overlay.innerHTML).toBe("bottom");
    expect(chatSettings(h)).toEqual({ advance: "auto", pause: 0.4, replace: undefined, carry: 0, stack: "bottom" });
  });

  test("a story's own `layout chat` sets the thread's pacing", async () => {
    const { h } = await play(
      3,
      `layout chat {
  chatwindow {
    stream.chatthread #advance=auto #pause=0.2s #stack=bottom {
      template.dialogue.chatmessage { text }
      template.action.chatnote { text }
    }
  }
}

${STORY}`,
    );
    const thread = h.overlay.querySelector<HTMLElement>(".chatthread");
    expect(thread?.getAttribute("data-stream-stack"), h.overlay.innerHTML).toBe("bottom");
    expect(chatSettings(h)).toMatchObject({ advance: "auto", stack: "bottom", pause: 0.2 });
  });

  test("a message is @speaker_repeated only when the entry before it has the same speaker", async () => {
    const { h } = await play(6);
    expect(entries(h).map((entry) => entry.hasAttribute("data-speaker-repeated"))).toEqual([
      false,
      true,
      false,
      false,
      false,
    ]);
  });

  test("the menu's options show as replies in the strip under the thread", async () => {
    const { h } = await play(7);
    expect(textsAt(h, ".chatwindow > .chatreplies > .chatreply").filter(Boolean)).toEqual([
      "Pick the lock",
      "Wait for help",
    ]);
    expect(h.overlay.querySelector(".choices"), "the built-in choices layout stays closed").toBeNull();
  });

  test("the chat's styles place a send message on the right with no name or avatar, hide a repeated name, and swap the text for the dots while typing", async () => {
    const { h } = await play(1);
    const css = [...h.overlay.querySelectorAll("style")].map((el) => el.textContent ?? "").join("\n");
    expect(css).toMatch(/&\[data-variant=send\] \{[^}]*?align-self: flex-end;/);
    expect(css).toMatch(/&\[data-variant=send\] \{[^]*?>\.chatrow>\.chatbody>\.chatname \{\s*display: none;/);
    expect(css).toMatch(/&\[data-variant=send\] \{[^]*?>\.chatrow>\.chatavatar \{\s*display: none;/);
    expect(css).toMatch(/&\[data-speaker-repeated\] \{\s*>\.chatrow>\.chatbody>\.chatname \{\s*display: none;/);
    expect(css).toMatch(
      /&\[data-typing\] \{\s*>\.chatrow>\.chatbody>\.chatbubble>\.chattyping \{\s*display: flex;\s*\}\s*>\.chatrow>\.chatbody>\.chatbubble>\.chattext \{\s*visibility: hidden;/,
    );
  });
});
