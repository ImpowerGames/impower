import { describe, expect, it, vi } from "vitest";
import type { FakeVscode } from "./fakeVscode";

const state = vi.hoisted(() => ({
  vscode: null as unknown as FakeVscode,
}));

vi.mock("vscode", async () => {
  const { fakeVscode } = await import("./fakeVscode");
  state.vscode = fakeVscode();
  return state.vscode;
});

const MAIN = "file:///project/main.sd";

const SCRIPT = [
  "scene interrogation",
  "  choose",
  "    * [Tell the truth.]",
  "  end",
  "end",
].join("\n");

const textDocument = (uri: string, text: string) => {
  const lines = text.split("\n");
  const starts = lines.map((_, i) =>
    lines.slice(0, i).reduce((sum, line) => sum + line.length + 1, 0),
  );
  return {
    uri: { toString: () => uri },
    lineCount: lines.length,
    lineAt: (line: number) => ({
      text: lines[line]!,
      range: {
        start: { line, character: 0 },
        end: { line, character: lines[line]!.length },
      },
    }),
    offsetAt: (position: { line: number; character: number }) =>
      starts[position.line]! + position.character,
    positionAt: (offset: number) => {
      let line = 0;
      while (line + 1 < starts.length && starts[line + 1]! <= offset) {
        line += 1;
      }
      return { line, character: offset - starts[line]! };
    },
  };
};

const workspaceStateSavedOnDemand = () => {
  const values = new Map<string, unknown>();
  const pendingSaves: (() => void)[] = [];
  return {
    get: (key: string, fallback?: unknown) =>
      values.has(key) ? values.get(key) : fallback,
    update: (key: string, value: unknown) => {
      values.set(key, value);
      return new Promise<void>((resolve) => pendingSaves.push(resolve));
    },
    save: () => {
      for (const resolve of pendingSaves.splice(0)) {
        resolve();
      }
    },
  };
};

const activate = async (
  text: string,
  memento = workspaceStateSavedOnDemand(),
) => {
  const { SparkdownRoutePinsManager } =
    await import("../src/managers/SparkdownRoutePinsManager");
  const document = textDocument(MAIN, text);
  state.vscode.workspace.textDocuments = [document as any];
  const manager = new SparkdownRoutePinsManager();
  manager.activate({ workspaceState: memento, subscriptions: [] } as any);
  return { manager, memento };
};

describe("the extension's answer to a change of pins", () => {
  it("is every pin kept once the change is saved", async () => {
    const { manager, memento } = await activate(SCRIPT);

    const answer = manager.change({ add: [{ uri: MAIN, line: 2, offer: 1 }] });
    memento.save();

    expect(await answer).toEqual({
      pins: [{ uri: MAIN, line: 2, offer: 1 }],
      played: [],
    });
  });

  it("includes a line move an edit made while the change was being saved", async () => {
    const { manager, memento } = await activate(SCRIPT);

    const sent: unknown[] = [];
    manager.onDidChangeChoices(({ pins }) => sent.push(pins));
    const answer = manager.change({ add: [{ uri: MAIN, line: 2, offer: 1 }] });
    const edited = `\n${SCRIPT}`;
    const document = textDocument(MAIN, edited);
    state.vscode.workspace.textDocuments = [document as any];
    manager.moveThroughEdit({
      document,
      contentChanges: [{ rangeOffset: 0, rangeLength: 0, text: "\n" }],
    } as any);
    memento.save();

    expect((await answer).pins).toEqual([{ uri: MAIN, line: 3, offer: 1 }]);
    expect(manager.choices.pins).toEqual([{ uri: MAIN, line: 3, offer: 1 }]);
    expect(sent.at(-1)).toEqual([{ uri: MAIN, line: 3, offer: 1 }]);
  });
});

describe("the choices last played", () => {
  const MENU = [
    "scene start",
    "choose",
    "+ [A]",
    "A beat.",
    "+ [B]",
    "B beat.",
    "end",
    "end",
  ].join("\n");
  const PLAYED = { uri: MAIN, line: 4, offer: 1 };

  const keeping = async (
    change: Parameters<
      Awaited<ReturnType<typeof activate>>["manager"]["change"]
    >[0],
    text = MENU,
  ) => {
    const { manager, memento } = await activate(text);
    const kept = async (next: typeof change) => {
      const answer = manager.change(next);
      memento.save();
      return answer;
    };
    await kept(change);
    const edit = (rangeOffset: number, rangeLength: number, inserted: string) => {
      const edited =
        text.slice(0, rangeOffset) +
        inserted +
        text.slice(rangeOffset + rangeLength);
      const document = textDocument(MAIN, edited);
      state.vscode.workspace.textDocuments = [document as any];
      manager.moveThroughEdit({
        document,
        contentChanges: [{ rangeOffset, rangeLength, text: inserted }],
      } as any);
      memento.save();
      return manager.choices;
    };
    return { manager, memento, kept, edit };
  };

  it("are kept under a key of their own, beside the pins", async () => {
    const { memento } = await keeping({
      add: [{ uri: MAIN, line: 2, offer: 1 }],
      played: { add: [PLAYED] },
    });

    expect(memento.get("sparkdown.gamePreview.routePins")).toEqual({
      [MAIN]: [{ line: 2, offer: 1 }],
    });
    expect(memento.get("sparkdown.gamePreview.playedChoices")).toEqual({
      [MAIN]: [{ line: 4, offer: 1 }],
    });
  });

  it("change apart from the pins", async () => {
    const pin = { uri: MAIN, line: 4, offer: 1 };
    const { kept } = await keeping({ add: [pin], played: { add: [PLAYED] } });

    expect(await kept({ removeAll: true })).toEqual({
      pins: [],
      played: [PLAYED],
    });
    expect(await kept({ add: [pin] })).toEqual({ pins: [pin], played: [PLAYED] });
    expect(await kept({ played: { removeAll: true } })).toEqual({
      pins: [pin],
      played: [],
    });
    expect(
      await kept({ played: { add: [PLAYED], remove: [pin] } }),
    ).toEqual({ pins: [pin], played: [PLAYED] });
    expect(await kept({ played: { remove: [PLAYED] } })).toEqual({
      pins: [pin],
      played: [],
    });
  });

  it("are the same after the workspace state is loaded again", async () => {
    const { memento } = await keeping({ played: { add: [PLAYED] } });

    const reloaded = await activate(MENU, memento);

    expect(reloaded.manager.choices).toEqual({ pins: [], played: [PLAYED] });
  });

  it("move with their line, one after a reload included", async () => {
    const { edit } = await keeping({ played: { add: [PLAYED] } });
    expect(edit(0, 0, "store a = 0\n").played).toEqual([{ ...PLAYED, line: 5 }]);

    const { memento } = await keeping({ played: { add: [PLAYED] } });
    const { manager } = await activate(MENU, memento);
    manager.moveThroughEdit({
      document: textDocument(MAIN, `\n${MENU}`),
      contentChanges: [{ rangeOffset: 0, rangeLength: 0, text: "\n" }],
    } as any);
    expect(manager.choices.played).toEqual([{ ...PLAYED, line: 5 }]);
  });

  const at = MENU.indexOf("+ [B]");

  it.each([
    ["the line is deleted", at, "+ [B]\n".length, "", 0],
    ["its mark is deleted", at, "+ ".length, "", 1],
    ["it is commented out", at, 0, "-- ", 1],
    ["it joins the line above", at - 1, 1, "", 1],
  ])(
    "are dropped when %s, and a pin only with its line",
    async (_when, offset, length, inserted, pinsLeft) => {
      const { edit, memento } = await keeping({
        add: [PLAYED],
        played: { add: [PLAYED] },
      });

      const { pins, played } = edit(offset, length, inserted);

      expect(played).toEqual([]);
      expect(pins).toHaveLength(pinsLeft);
      expect(memento.get("sparkdown.gamePreview.playedChoices")).toEqual({});
    },
  );

  it("stay when the option's words are edited or an empty line above it goes", async () => {
    const words = await keeping({ played: { add: [PLAYED] } });
    expect(words.edit(at + 3, 1, "Bring it.").played).toEqual([PLAYED]);

    const spaced = MENU.replace("+ [B]", "\n+ [B]");
    const { edit } = await keeping(
      { played: { add: [{ ...PLAYED, line: 5 }] } },
      spaced,
    );
    expect(edit(at, 1, "").played).toEqual([PLAYED]);
  });
});
