import { ensureSyntaxTree, syntaxHighlighting } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { vscodeLanguage } from "@impower/codemirror-vscode-language/src";
import CONFIG_DEFINITION from "@impower/sparkdown/language/sparkdown.language-config.json";
import { sparkdownGrammarFor } from "@impower/sparkdown/src/compiler/syntax";
import { beforeAll, describe, expect, it } from "vitest";
import { scriptAppearance } from "../src/cm-script-appearance/scriptAppearance";
import type { ScriptAppearance } from "../src/cm-script-appearance/scriptAppearanceOptions";
import EDITOR_HIGHLIGHTS from "../src/modules/script-editor/constants/EDITOR_HIGHLIGHTS";
import EDITOR_THEME from "../src/modules/script-editor/constants/EDITOR_THEME";
import { ALL_OFF_APPEARANCE, ALL_ON_APPEARANCE } from "./fixtures/scriptAppearance";

const language = vscodeLanguage({
  name: "sparkdown",
  grammar: sparkdownGrammarFor("file:///main.sd"),
  configs: { sparkdown: CONFIG_DEFINITION as never },
});

const ESCAPE = "var(--syntax-escape)";

const CUE = "  MC (sighs):\n    Fine.";

const ALONE = [
  ["under a cue", "  MC:\n    (sighs)\n    Fine."],
  ["action", "  (sighs)"],
  ["inline action", "  : (sighs)"],
  ["block action", "  :\n    (sighs)"],
  ["inline dialogue", "  MC: (sighs)"],
  ["heading", "  $: (sighs)"],
  ["title", "  ^: (sighs)"],
  ["transitional", "  %: (sighs)"],
  ["write line", "  @note: (sighs)"],
  ["after a break", "  MC: Hello > (sighs)"],
  ["before a break", "  MC: (sighs) > Hello"],
  ["before a chain", "  MC: (sighs) \\\n    more"],
  ["after a chain", "  MC: Hello \\\n    (sighs)"],
  ["after a glue", "  .. (sighs)"],
  ["before a glue", "  (sighs) .."],
  ["inside a text command", "  <slow>(sighs)</slow>"],
  ["inside a text command in dialogue", "  MC: <slow>(sighs)</slow>"],
  ["before a tag", "  (sighs) # tag"],
  ["before a line comment", "  (sighs) // note"],
  ["before a block comment", "  (sighs) /* note */"],
] as const;

const NOT_ALONE = [
  ["inside a sentence", "  She pauses (sighs) by the door."],
  ["after a sentence", "  MC: I mean it. (sighs)"],
  ["before a sentence", "  (sighs) Then leaves."],
  ["after an interpolation", "  {name} (sighs)"],
  ["before an interpolation", "  (sighs) {name}"],
  ["beside another", "  (sighs) (beat)"],
] as const;

const LONGHAND = ["(write banner sighs)", "(erase sighs)"];

const AROUND = [
  ["  MC:\n    (sighs)\n    Fine.", "Fine."],
  ["  MC: (sighs) > Hello", "Hello"],
  ["  MC: I mean it. (sighs)", "(sighs)"],
] as const;

const BODIES = [
  ...new Set([
    CUE,
    ...[...ALONE, ...NOT_ALONE].map(([, body]) => body),
    ...LONGHAND.map((line) => `  ${line}`),
    ...AROUND.map(([body]) => body),
  ]),
];

const SCENES_ON_SCREEN = 6;

const PAGES = Array.from({ length: Math.ceil(BODIES.length / SCENES_ON_SCREEN) }, (_, page) =>
  BODIES.slice(page * SCENES_ON_SCREEN, (page + 1) * SCENES_ON_SCREEN),
);

const mount = (doc: string, appearance: ScriptAppearance) => {
  const view = new EditorView({
    state: EditorState.create({
      doc,
      extensions: [
        language,
        syntaxHighlighting(EDITOR_HIGHLIGHTS),
        scriptAppearance(appearance),
        EditorView.theme(EDITOR_THEME, { dark: true }),
      ],
    }),
    parent: document.body,
  });
  ensureSyntaxTree(view.state, doc.length, 5000);
  view.dispatch({});
  return view;
};

const renderedColours = (view: EditorView) => {
  const colours: string[] = [];
  const walker = document.createTreeWalker(view.contentDOM, NodeFilter.SHOW_TEXT);
  for (let text = walker.nextNode(); text; text = walker.nextNode()) {
    const start = view.posAtDOM(text, 0);
    const colour = getComputedStyle(text.parentElement!).getPropertyValue("color");
    for (let i = 0; i < (text.textContent ?? "").length; i++) colours[start + i] = colour;
  }
  return colours;
};

const colourBodies = (appearance: ScriptAppearance) => {
  const byBody = new Map<string, string[]>();
  for (const page of PAGES) {
    let doc = "";
    const starts = page.map((body, i) => {
      doc += `scene s${i}\n`;
      const start = doc.length;
      doc += `${body}\nend\n\n`;
      return start;
    });
    const view = mount(doc, appearance);
    const colours = renderedColours(view);
    view.destroy();
    page.forEach((body, i) => byBody.set(body, colours.slice(starts[i]!, starts[i]! + body.length)));
  }
  return byBody;
};

const APPEARANCES: [string, ScriptAppearance, string][] = [
  ["untinted", ALL_OFF_APPEARANCE, "var(--syntax-dialogue-untinted)"],
  ["tinted", ALL_ON_APPEARANCE, "var(--syntax-dialogue)"],
];

describe.each(APPEARANCES)(
  "a parenthetical alone on its line is coloured like a cue's parenthetical, %s (I-3763)",
  (_name, appearance, dialogue) => {
    let byBody: Map<string, string[]>;

    beforeAll(() => {
      byBody = colourBodies(appearance);
    });

    const coloursOf = (body: string, target: string) => {
      const from = body.indexOf(target);
      const found = byBody.get(body)!.slice(from, from + target.length);
      expect(found.filter(Boolean)).toHaveLength(target.length);
      return found;
    };

    it("the cue's parenthetical", () => {
      expect(coloursOf(CUE, "(sighs)")).toEqual(Array(7).fill(ESCAPE));
    });

    it.each(ALONE)("%s", (_case, body) => {
      expect(coloursOf(body, "(sighs)")).toEqual(Array(7).fill(ESCAPE));
    });

    it.each(NOT_ALONE)("not %s", (_case, body) => {
      expect(coloursOf(body, "sighs")).not.toContain(ESCAPE);
    });

    it.each(LONGHAND)("not %s", (line) => {
      expect(coloursOf(`  ${line}`, line)).not.toContain(ESCAPE);
    });

    it.each(AROUND)("keeps the dialogue colour around it: %j", (body, target) => {
      expect(coloursOf(body, target)).toEqual(Array(target.length).fill(dialogue));
    });
  },
);
