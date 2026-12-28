import { ensureSyntaxTree, syntaxHighlighting } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { vscodeLanguage } from "@impower/codemirror-vscode-language/src";
import CONFIG_DEFINITION from "@impower/sparkdown/language/sparkdown.language-config.json";
import { sparkdownGrammarFor } from "@impower/sparkdown/src/compiler/syntax";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { scriptAppearance } from "../src/cm-script-appearance/scriptAppearance";
import type { ScriptAppearance } from "../src/cm-script-appearance/scriptAppearanceOptions";
import EDITOR_HIGHLIGHTS from "../src/modules/script-editor/constants/EDITOR_HIGHLIGHTS";
import { scriptSampleSyntaxVariables } from "../src/modules/script-sample/scriptSampleSyntaxVariables";
import { ALL_OFF_APPEARANCE } from "./fixtures/scriptAppearance";

const language = vscodeLanguage({
  name: "sparkdown",
  grammar: sparkdownGrammarFor("file:///main.sd"),
  configs: { sparkdown: CONFIG_DEFINITION as never },
});

let view: EditorView | undefined;

const settle = () => {
  ensureSyntaxTree(view!.state, view!.state.doc.length, 5000);
  view!.dispatch({});
};

const mount = (body: string, appearance: ScriptAppearance) => {
  view = new EditorView({
    state: EditorState.create({
      doc: `scene start\n${body}\nend`,
      extensions: [
        language,
        syntaxHighlighting(EDITOR_HIGHLIGHTS),
        scriptAppearance(appearance),
      ],
    }),
    parent: document.body,
  });
  settle();
};

const close = () => {
  view?.destroy();
  view = undefined;
};

const inked = (target: string, colours: (string | undefined)[]) =>
  colours.filter((_, i) => target[i]!.trim());

const colourReader = () => {
  const text = view!.state.doc.toString();
  const colours: string[] = [];
  const walker = document.createTreeWalker(
    view!.contentDOM,
    NodeFilter.SHOW_TEXT,
  );
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const start = view!.posAtDOM(node, 0);
    const colour = getComputedStyle(node.parentElement!).color;
    for (let i = 0; i < node.textContent!.length; i++) {
      colours[start + i] = colour;
    }
  }
  return (target: string) => {
    const from = text.indexOf(target);
    expect(from, target).toBeGreaterThanOrEqual(0);
    const found = Array.from(
      { length: target.length },
      (_, i) => colours[from + i],
    );
    expect(inked(target, found), target).not.toContain(undefined);
    return found;
  };
};

const coloursOf = (target: string) => colourReader()(target);

const only = (target: string, colour: string) =>
  Array(target.length).fill(colour);

afterEach(close);

const CODES = [
  '{if won then "yes" else "no"}',
  "{name}",
  "{count(1, `a {b} c`) + 2}",
  '{cycle | "left" | name end}',
  "{{shake(2)}}",
];

const PLACES: [string, (line: string) => string][] = [
  ["a dialogue block", (line) => `  ADA:\n    ${line}`],
  ["an inline cue", (line) => `  ADA: ${line}`],
  [
    "an option that starts with a cue",
    (line) => `  choose\n    * ADA: ${line}\n  end`,
  ],
  ["an arm that holds a cue", (line) => `  cycle\n  | ADA: ${line}\n  end`],
  [
    "an arm that holds a dialogue block",
    (line) => `  cycle\n  |\n    ADA:\n      ${line}\n  end`,
  ],
  ["bold dialogue", (line) => `  ADA:\n    *${line}*`],
  [
    "brackets inside a sentence",
    (line) => `  ADA:\n    So (${line}) then.`,
  ],
];

const APPEARANCES: [string, ScriptAppearance, string][] = [
  ["untinted", ALL_OFF_APPEARANCE, "var(--syntax-dialogue-untinted)"],
  [
    "tinted",
    { ...ALL_OFF_APPEARANCE, tintedDialogue: true },
    "var(--syntax-dialogue)",
  ],
];

describe.each(APPEARANCES)(
  "code in braces on a dialogue line, %s (I-4543)",
  (_name, appearance, dialogue) => {
    const codeColours = (place: (line: string) => string) => {
      mount(
        CODES.map((code) => place(`It was ${code} today.`)).join("\n"),
        appearance,
      );
      const read = colourReader();
      close();
      return CODES.map((code) => [code, inked(code, read(code))]);
    };

    let story: ReturnType<typeof codeColours>;

    beforeAll(() => {
      story = codeColours((line) => `  ${line}`);
    }, 60_000);

    it.each(PLACES)("has its story line colours in %s", (_place, place) => {
      for (const [code, colours] of story) {
        expect(new Set(colours).size, String(code)).toBeGreaterThan(1);
      }
      expect(codeColours(place)).toEqual(story);
    });

    it.each([
      '  ADA:\n    It was {if won then "yes" else "no"} today.',
      "  ADA: It was {name} today.",
      "  ADA: It was {{shake(2)}} today.",
    ])("leaves the words around it in the dialogue colour: %j", (body) => {
      mount(body, appearance);
      const read = colourReader();
      for (const words of ["It was ", " today."]) {
        expect(read(words)).toEqual(only(words, dialogue));
      }
    });

    it.each(["  ADA:\n    ", "  ADA: "])(
      "gives the text of a glued alternator's arms the dialogue colour, and its code, divert and tag their own: %j",
      (cue) => {
        const line =
          "You .. cycle | go left | see {name} # aside | run -> away .. now.";
        const own = ["{name}", "cycle", "# aside", "->", "away"];
        mount(`  ${line}`, appearance);
        const readStory = colourReader();
        close();
        mount(`${cue}${line}`, appearance);
        const read = colourReader();
        for (const words of ["You", "go left", "see ", "run", " now."]) {
          expect(read(words), words).toEqual(only(words, dialogue));
        }
        for (const code of own) {
          expect(inked(code, read(code)), code).toEqual(
            inked(code, readStory(code)),
          );
          expect(read(code), code).not.toContain(dialogue);
        }
      },
    );

    it("follows the braces as they are typed and deleted", () => {
      mount("  ADA:\n    It was won today.", appearance);
      const at = view!.state.doc.toString().indexOf("won");
      expect(coloursOf("won")).toEqual(only("won", dialogue));
      view!.dispatch({
        changes: [
          { from: at, insert: "{" },
          { from: at + 3, insert: "}" },
        ],
      });
      settle();
      expect(coloursOf("won")).toEqual(
        only("won", "var(--syntax-variable-name)"),
      );
      expect(coloursOf("It was ")).toEqual(only("It was ", dialogue));
      view!.dispatch({
        changes: [
          { from: at, to: at + 1 },
          { from: at + 4, to: at + 5 },
        ],
      });
      settle();
      expect(coloursOf("won")).toEqual(only("won", dialogue));
    });

    it.each([
      '  ADA:\n    It was {if won then "yes" else "no"} today.',
      "  ADA: Take .. cycle | the left way | the right way .. {name}.",
      "  ADA:\n    (sighs)\n    Fine.",
    ])("lists the colours a script sample shows: %j", (body) => {
      mount(body, appearance);
      const text = view!.state.doc.toString();
      const shown = inked(text, coloursOf(text));
      const variables = new Set(
        shown.map((colour) => /^var\((.+)\)$/.exec(colour ?? "")?.[1]),
      );
      expect(
        [...scriptSampleSyntaxVariables(view!.state, appearance)].sort(),
      ).toEqual([...variables].sort());
    });
  },
);
