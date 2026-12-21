import { describe, expect, test } from "vitest";
import { compileScript } from "../program/programHarness";

const RENAMED_STYLE_NAMES = [
  "speakerinfo",
  "speakername",
  "speakerparen",
  "continuemark",
  "endmark",
  "textline",
  "textword",
  "textspace",
  "textletter",
  "cutscenevideo",
  "screentextbox",
  "layoutdialogue",
  "layoutaction",
  "layouttitle",
  "layoutheading",
  "layouttransitional",
  "layoutchoices",
  "layouttextbox",
  "layouttextstream",
  "loadingbackdrop",
  "loadingcontent",
  "loadingbar",
  "loadingfill",
  "textboxbackground",
  "textboxcontent",
  "exchangenames",
  "exchangename",
  "exchangelines",
  "exchangeline",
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
  "textstreamcolumn",
  "textstreamaction",
  "textstreamdialogue",
  "textstreamname",
  "textstreamheading",
  "textstreamrule",
  "textstreamoptions",
  "textstreamoption",
  "textstreamchosen",
  "textstreamend",
] as const;

const REMOVED_STYLE_PARTS: readonly (readonly string[])[] = [
  ["character", "info"],
  ["character", "name"],
  ["character", "parenthetical"],
  ["continue", "indicator"],
  ["end", "mark"],
  ["text", "line"],
  ["text", "word"],
  ["text", "space"],
  ["text", "letter"],
  ["cutscene", "video"],
  ["screen", "textbox"],
  ["layout", "dialogue"],
  ["layout", "action"],
  ["layout", "title"],
  ["layout", "heading"],
  ["layout", "transitional"],
  ["layout", "choices"],
  ["layout", "textbox"],
  ["layout", "textstream"],
  ["loading", "backdrop"],
  ["loading", "content"],
  ["loading", "bar"],
  ["loading", "fill"],
  ["textbox", "background"],
  ["textbox", "content"],
  ["exchange", "names"],
  ["exchange", "name"],
  ["exchange", "lines"],
  ["exchange", "line"],
  ["chat", "window"],
  ["chat", "thread"],
  ["chat", "message"],
  ["chat", "body"],
  ["chat", "name"],
  ["chat", "row"],
  ["chat", "avatar"],
  ["chat", "bubble"],
  ["chat", "typing"],
  ["chat", "dot"],
  ["chat", "text"],
  ["chat", "note"],
  ["chat", "replies"],
  ["chat", "reply"],
  ["textstream", "column"],
  ["textstream", "action"],
  ["textstream", "dialogue"],
  ["textstream", "name"],
  ["textstream", "heading"],
  ["textstream", "rule"],
  ["textstream", "options"],
  ["textstream", "option"],
  ["textstream", "chosen"],
  ["textstream", "end"],
];

function diagnosticMessages(source: string): string[] {
  const { program } = compileScript(source);
  return Object.values(program.diagnostics ?? {})
    .flat()
    .map((d: any) => (typeof d.message === "string" ? d.message : (d.message?.value ?? "")));
}

describe("builtin speaker, prompt, typewriter, cutscene and layout sub-style names", () => {
  test("defines all renamed builtin styles and typewriters and omits removed underscored names", () => {
    const { program } = compileScript("scene start\n  Hello.\nend\n");
    const styles = (program.context as Record<string, any>)?.["style"];
    const typewriters = (program.context as Record<string, any>)?.["typewriter"];

    for (const name of RENAMED_STYLE_NAMES) {
      expect(styles?.[name], `expected builtin style.${name}`).toBeDefined();
    }
    for (const parts of REMOVED_STYLE_PARTS) {
      const legacy = parts.join("_");
      expect(styles?.[legacy], `legacy style.${legacy} should be removed`).toBeUndefined();
    }

    expect(typewriters?.["speakername"]).toBeDefined();
    expect(typewriters?.["speakerparen"]).toBeDefined();
    expect(typewriters?.[["character", "name"].join("_")]).toBeUndefined();
    expect(typewriters?.[["character", "parenthetical"].join("_")]).toBeUndefined();
  });

  test("accepts renamed targets in @showing, as-inheritance, and animate directives while rejecting removed underscored spellings", () => {
    const valid = [
      "define style.custom_chat as chattext {",
      '  text_color = "white"',
      "}",
      "define style.box {",
      "  (@showing(speakerinfo)) { opacity = 1 }",
      "  (@showing(continuemark)) { opacity = 1 }",
      "}",
      "scene start",
      "  [[animate speakername with fadein]]",
      "end",
      "",
    ].join("\n");
    expect(diagnosticMessages(valid)).toEqual([]);

    const legacySpeakerInfo = ["speaker", "info"].join("_");
    const legacyCharacterInfo = ["character", "info"].join("_");
    const legacyContinue = ["continue", "indicator"].join("_");
    const legacyCharacterName = ["character", "name"].join("_");
    const legacyChatText = ["chat", "text"].join("_");

    const invalid = [
      `define style.bad_chat as ${legacyChatText} {`,
      '  text_color = "white"',
      "}",
      "define style.box {",
      `  (@showing(${legacySpeakerInfo})) { opacity = 1 }`,
      `  (@showing(${legacyCharacterInfo})) { opacity = 1 }`,
      `  (@showing(${legacyContinue})) { opacity = 1 }`,
      "}",
      "scene start",
      `  [[animate ${legacyCharacterName} with fadein]]`,
      "end",
      "",
    ].join("\n");
    const messages = diagnosticMessages(invalid);
    expect(messages.some((m) => m.includes(legacyChatText))).toBe(true);
    expect(messages.some((m) => m.includes(legacySpeakerInfo))).toBe(true);
    expect(messages.some((m) => m.includes(legacyCharacterInfo))).toBe(true);
    expect(messages.some((m) => m.includes(legacyContinue))).toBe(true);
    expect(messages.some((m) => m.includes(legacyCharacterName))).toBe(true);
  });
});
