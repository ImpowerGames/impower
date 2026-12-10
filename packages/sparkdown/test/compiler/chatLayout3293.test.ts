import { describe, expect, test } from "vitest";
import { compileScript } from "../program/programHarness";

const NO_END = "Scene is missing its closing";

const STORY = `define RAFFLES as character with
  name = "Raffles"
end

define BUNNY as character with
  name = "Bunny"
end

scene start
  [[open chat]]
  RAFFLES: slight problem
  RAFFLES: doors locked
  The lights flicker.
  BUNNY [send]: Anything you can do about it?
  choose
    * Pick the lock
      BUNNY: You know how to pick locks?
    * Wait for help
      BUNNY: Someone will come.
  end
end
`;

function compiled(text: string) {
  const { program } = compileScript(text);
  const found = Object.values(program.diagnostics ?? {})
    .flat()
    .map((d) => (typeof d.message === "string" ? d.message : d.message.value))
    .filter((message) => !message.startsWith(NO_END));
  return { program: program as any, found };
}

const childNames = (node: any): string[] =>
  [...(node?.children ?? []), ...(node?.templates ?? [])].flatMap((child: any) =>
    child?.kind === "element" ? [[child.tag, ...(child.classes ?? [])].join("."), ...childNames(child)] : [],
  );

describe("the built-in chat layout (I-3293)", () => {
  test("a story that opens `chat` compiles with no diagnostics", () => {
    const { found } = compiled(STORY);
    expect(found).toEqual([]);
  });

  test("`chat` is a built-in layout holding the thread, its templates and the reply strip", () => {
    const { program } = compiled(STORY);
    const names = childNames(program.sparkle?.layouts?.chat);
    expect(names).toEqual(
      expect.arrayContaining([
        "chat_window",
        "stream.chat_thread",
        "template.dialogue.chat_message",
        "chat_name",
        "character_name",
        "avatar.chat_avatar",
        "chat_bubble",
        "chat_typing",
        "chat_text",
        "dialogue",
        "template.action.chat_note",
        "chat_replies",
        "choice.0.chat_reply",
        "choice.5.chat_reply",
      ]),
    );
  });

  test("the chat's stream advances by itself and stacks from the bottom", () => {
    const { program } = compiled(STORY);
    expect(program.context?.["stream"]?.["chat"]).toMatchObject({ advance: "auto", stack: "bottom" });
  });

  test("the chat's styles and the typing dots' animation are built in", () => {
    const { program } = compiled(STORY);
    for (const name of [
      "chat_window",
      "chat_thread",
      "chat_message",
      "chat_name",
      "chat_row",
      "chat_avatar",
      "chat_bubble",
      "chat_typing",
      "chat_dot",
      "chat_note",
      "chat_replies",
      "chat_reply",
    ]) {
      expect(program.styles?.[name], name).toBeDefined();
    }
    expect(program.context?.["animation"]?.["chat_dot_pulse"]).toBeDefined();
  });

  test("an author's style named for a chat class changes its look", () => {
    const { program, found } = compiled(`style chat_bubble {
  background_color = #3a3a3c
  padding = 12px 16px
}

style chat_avatar {
  width = 48px
  height = 48px
}

${STORY}`);
    expect(found).toEqual([]);
    expect(program.styles?.chat_bubble).toMatchObject({ background_color: "#3a3a3c", padding: "12px 16px" });
    expect(program.styles?.chat_avatar).toMatchObject({ width: "48px", height: "48px" });
  });
});
