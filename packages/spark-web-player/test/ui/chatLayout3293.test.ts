import { describe, expect, test } from "vitest";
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

const STORY = `define RAFFLES as character with
  name = "Raffles"
  avatar = "raffles_face"
end

define BUNNY as character with
  name = "Bunny"
  avatar = "bunny_face"
end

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

const entries = (h: DOMHarness) => [...h.overlay.querySelectorAll<HTMLElement>(".chat_thread > *")];

const avatarOf = (entry: HTMLElement) =>
  [...entry.querySelectorAll<HTMLElement>(".avatar .image *")]
    .map((el) => el.style.getPropertyValue("background-image"))
    .find((value) => value && value !== "none") ?? "";

describe("the built-in chat layout (I-3293)", () => {
  test("each speaker's line is a message with its name, each narration line a note, in script order", async () => {
    const { h } = await play(6);
    expect(
      entries(h).map((entry) => [
        entry.classList.contains("chat_note") ? "note" : "message",
        entry.getAttribute("data-variant") ?? "",
        entry.querySelector(".chat_name")?.textContent ?? "",
        (entry.querySelector(".chat_text") ?? entry.querySelector(":scope > .text"))?.textContent ?? "",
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
    const messages = entries(h).filter((entry) => entry.classList.contains("chat_message"));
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
    const messages = entries(h).filter((entry) => entry.classList.contains("chat_message"));
    expect(messages.map(avatarOf), h.overlay.innerHTML).toEqual([
      expect.stringContaining("raffles_face"),
      expect.stringContaining("raffles_face"),
      expect.stringContaining("bunny_face"),
      expect.stringContaining("raffles_face"),
    ]);
  });

  test("a story's `stream chat` block keeps the thread advancing by itself and stacking from the bottom", async () => {
    const { h } = await play(3, `stream chat {\n  pause = 0.2s\n}\n\n${STORY}`);
    const thread = h.overlay.querySelector<HTMLElement>(".chat_thread");
    expect(thread?.getAttribute("data-stream-stack"), h.overlay.innerHTML).toBe("bottom");
    expect(streamSettings(h.game, "chat")).toMatchObject({ advance: "auto", stack: "bottom", pause: 0.2 });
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
    expect(textsAt(h, ".chat_window > .chat_replies > .chat_reply").filter(Boolean)).toEqual([
      "Pick the lock",
      "Wait for help",
    ]);
    expect(h.overlay.querySelector(".choices"), "the built-in choices layout stays closed").toBeNull();
  });

  test("the chat's styles place a send message on the right with no name or avatar, hide a repeated name, and swap the text for the dots while typing", async () => {
    const { h } = await play(1);
    const css = [...h.overlay.querySelectorAll("style")].map((el) => el.textContent ?? "").join("\n");
    expect(css).toMatch(/&\[data-variant=send\] \{[^}]*?align-self: flex-end;/);
    expect(css).toMatch(/&\[data-variant=send\] \{[^]*?>\.chat_row>\.chat_body>\.chat_name \{\s*display: none;/);
    expect(css).toMatch(/&\[data-variant=send\] \{[^]*?>\.chat_row>\.chat_avatar \{\s*display: none;/);
    expect(css).toMatch(/&\[data-speaker-repeated\] \{\s*>\.chat_row>\.chat_body>\.chat_name \{\s*display: none;/);
    expect(css).toMatch(
      /&\[data-typing\] \{\s*>\.chat_row>\.chat_body>\.chat_bubble>\.chat_typing \{\s*display: flex;\s*\}\s*>\.chat_row>\.chat_body>\.chat_bubble>\.chat_text \{\s*visibility: hidden;/,
    );
  });
});
