import { SPARKDOWN_LANGUAGE_CONFIGS } from "@impower/sparkdown/src/compiler/syntax";
import { beforeAll, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  commands: new Map<string, () => unknown>(),
  editor: null as any,
}));

vi.mock("vscode", async () => {
  const fake = await import("./fakeVscode");
  class Position extends fake.Position {
    with({ character }: { character: number }) {
      return new Position(this.line, character);
    }
  }
  class Range extends fake.Range {
    constructor(line: number, character: number, endLine: number, endCharacter: number) {
      super(new Position(line, character), new Position(endLine, endCharacter));
    }
    get isEmpty() {
      return this.start.isEqual(this.end);
    }
  }
  class WorkspaceEdit {
    edits: { range: Range; text: string }[] = [];
    replace(_uri: unknown, range: Range, text: string) {
      this.edits.push({ range, text });
    }
  }
  return {
    Position,
    Range,
    Selection: fake.Selection,
    SnippetString: fake.SnippetString,
    WorkspaceEdit,
    commands: {
      registerCommand: (id: string, run: () => unknown) => {
        state.commands.set(id, run);
        return { dispose: () => state.commands.delete(id) };
      },
    },
    window: {
      get activeTextEditor() {
        return state.editor;
      },
    },
    workspace: {
      getConfiguration: () => ({ editor: {} }),
      applyEdit: async ({ edits }: WorkspaceEdit) => {
        for (const { range, text } of edits) {
          state.editor.replace(range, text);
        }
        return true;
      },
    },
  };
});

const vscode = await import("vscode");
const { activateAutoFormatting } = await import(
  "../src/utils/activateAutoFormatting"
);

const { wordPattern } = SPARKDOWN_LANGUAGE_CONFIGS.sparkdown;
const LANGUAGE_WORD = new RegExp(wordPattern.pattern, wordPattern.flags);

type Position = InstanceType<typeof vscode.Position>;
type Range = InstanceType<typeof vscode.Range>;

const open = (source: string) => {
  let line = source.replace("|", "");
  const caret = new vscode.Position(0, source.indexOf("|"));
  state.editor = {
    selections: [new vscode.Selection(caret, caret)],
    document: {
      uri: "file:///main.sd",
      getText: ({ start, end }: Range) =>
        line.slice(start.character, end.character),
      getWordRangeAtPosition: (
        { character }: Position,
        word = LANGUAGE_WORD,
      ) => {
        for (const match of line.matchAll(
          new RegExp(word.source, `g${word.flags}`),
        )) {
          const end = match.index + match[0].length;
          if (match.index <= character && character <= end) {
            return new vscode.Range(0, match.index, 0, end);
          }
        }
        return undefined;
      },
    },
    replace: ({ start, end }: Range, text: string) => {
      line = line.slice(0, start.character) + text + line.slice(end.character);
    },
    withCaret: () => {
      const { character } = state.editor.selections[0].active;
      return `${line.slice(0, character)}|${line.slice(character)}`;
    },
  };
};

beforeAll(() => {
  activateAutoFormatting({ subscriptions: [] } as never);
});

describe("a text shortcut styles the word and leaves the marks beside it alone (I-4614)", () => {
  it.each([
    ["toggleBold", "_underlined te|xt_ stays.", "_underlined *te|xt*_ stays."],
    ["toggleBold", "_under|lined text_ stays.", "_*under|lined* text_ stays."],
    ["toggleBold", "One _wo|rd_ here.", "One _*wo|rd*_ here."],
    ["toggleBold", "Do ___not th|at___ now.", "Do ___not *th|at*___ now."],
    ["toggleItalic", "_underlined te|xt_ stays.", "_underlined /te|xt/_ stays."],
    ["toggleUnderline", "One _wo|rd_ here.", "One __wo|rd__ here."],
    ["toggleBoldAsterisk", "One *wo|rd* here.", "One **wo|rd** here."],
    ["toggleBold", "Press foo_b|ar now.", "Press *foo_b|ar* now."],
    ["toggleBold", "I do|n't know.", "I *do|n't* know."],
  ])("%s in %s", async (command, before, after) => {
    open(before);
    await state.commands.get(`sparkdown.extension.editing.${command}`)!();
    expect(state.editor.withCaret()).toBe(after);
  });
});
