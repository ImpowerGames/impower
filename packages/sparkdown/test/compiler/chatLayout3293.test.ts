import { describe, expect, test } from "vitest";
import { compileScript, MAIN_URI, scriptFiles } from "../program/programHarness";
import { streamPropsOf } from "./streamPropsOf";

const NO_END = "Scene is missing its closing";

const STORY = `define character.RAFFLES {
  name = "Raffles"
}

define character.BUNNY {
  name = "Bunny"
}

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
        "chatwindow",
        "stream.chatthread",
        "template.chatmessage #kind=dialogue",
        "chatbody",
        "chatname",
        "speakername",
        "avatar.chatavatar",
        "chatbubble",
        "chattyping",
        "chattext",
        "dialogue",
        "template.chatnote #kind=action",
        "chatreplies",
        "choice.0.chatreply",
        "choice.5.chatreply",
      ]),
    );
  });

  test("the chat's stream advances by itself and stacks from the bottom", () => {
    const { program } = compiled(STORY);
    expect(streamPropsOf(program, "chat")).toEqual({ advance: "auto", stack: "bottom" });
  });

  test("the chat's styles and the typing dots' animation are built in", () => {
    const { program } = compiled(STORY);
    for (const name of [
      "chatwindow",
      "chatthread",
      "chatmessage",
      "chatbody",
      "chatname",
      "chatrow",
      "chatavatar",
      "chatbubble",
      "chattyping",
      "chatdot",
      "chattext",
      "chatnote",
      "chatreplies",
      "chatreply",
    ]) {
      expect(program.styles?.[name], name).toBeDefined();
    }
    expect(program.context?.["animation"]?.["dotpulse"]).toBeDefined();
  });

  test("an author's style named for a chat class changes its look", () => {
    const { program, found } = compiled(`override style.chatbubble {
  background_color = "#3a3a3c"
  padding = "12px 16px"
}

override style.chatavatar {
  width = "48px"
  height = "48px"
}

${STORY}`);
    expect(found).toEqual([]);
    expect(program.styles?.chatbubble).toMatchObject({ background_color: "#3a3a3c", padding: "12px 16px" });
    expect(program.styles?.chatavatar).toMatchObject({ width: "48px", height: "48px" });
  });

  test.each([false, true])(
    "the built-in streams set their pacing with props, and an author's own `layout chat` replaces them with no diagnostic (builtins seeded: %s)",
    (seedBuiltinsIntoStory) => {
      const text = `replace layout chat {
  chatwindow {
    stream.chatthread #advance=auto #pause=1s #stack=bottom {
      template.chatmessage #kind=dialogue { text }
      template.chatnote #kind=action { text }
    }
  }
}

${STORY}`;
      const { program } = compileScript(text, { seedBuiltinsIntoStory } as never);
      const found = Object.values(program.diagnostics ?? {})
        .flat()
        .map((d) => (typeof d.message === "string" ? d.message : d.message.value))
        .filter((message) => !message.startsWith(NO_END));
      expect(found).toEqual([]);
      expect(streamPropsOf(program, "chat")).toEqual({ advance: "auto", pause: "1s", stack: "bottom" });
      expect(streamPropsOf(program, "exchange")).toEqual({ advance: "auto" });
      const { program: plain } = compileScript(STORY, { seedBuiltinsIntoStory } as never);
      expect(streamPropsOf(plain, "chat")).toEqual({ advance: "auto", stack: "bottom" });
    },
  );

  const AVATAR_STORY = (avatar: string, quote = '"') => `define character.RAFFLES {
  name = "Raffles"
  avatar = ${quote}${avatar}${quote}
}

scene start
  [[open chat]]
  RAFFLES: slight problem
end
`;

  const image = (name: string) => ({
    uri: `inmemory:///assets/${name}.svg`,
    type: "image",
    name,
    ext: "svg",
    src: `/assets/${name}.svg`,
  });

  test.each(['"', "'"])("an `avatar` that names no picture gets the missing-image warning at its name (quote %s)", (quote) => {
    const text = AVATAR_STORY("raffles_fcae", quote);
    const { program } = compileScript(text);
    const lines = text.split("\n");
    const found = Object.values(program.diagnostics ?? {})
      .flat()
      .filter((d) => (typeof d.message === "string" ? d.message : d.message.value).startsWith("Cannot find image"))
      .map((d) => ({
        severity: d.severity,
        text: lines[d.range.start.line]!.slice(d.range.start.character, d.range.end.character),
        message: typeof d.message === "string" ? d.message : d.message.value,
      }));
    expect(found).toEqual([{ severity: 2, text: "raffles_fcae", message: "Cannot find image named `raffles_fcae`" }]);
  });

  test("an `avatar` that names a picture of the project gets no warning", () => {
    const text = AVATAR_STORY("raffles_face");
    const { program } = compileScript(text, {
      files: [...scriptFiles({ [MAIN_URI]: text }), image("raffles_face")],
    } as never);
    const messages = Object.values(program.diagnostics ?? {})
      .flat()
      .map((d) => (typeof d.message === "string" ? d.message : d.message.value))
      .filter((message) => !message.startsWith(NO_END));
    expect(messages).toEqual([]);
  });
});
