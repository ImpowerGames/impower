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
const OTHER = "file:///project/other.sd";

const SCRIPT = [
  "scene interrogation",
  "  choose",
  "    * [Tell the truth.]",
  "    * [Lie.]",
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

const memento = () => {
  const values = new Map<string, unknown>();
  return {
    get: (key: string, fallback?: unknown) =>
      values.has(key) ? values.get(key) : fallback,
    update: async (key: string, value: unknown) => {
      values.set(key, JSON.parse(JSON.stringify(value)));
    },
  };
};

const activate = async (
  text: string,
  workspaceState: ReturnType<typeof memento> = memento(),
) => {
  const { SparkdownStartingValuesManager } =
    await import("../src/managers/SparkdownStartingValuesManager");
  state.vscode.workspace.textDocuments = [textDocument(MAIN, text) as any];
  const manager = new SparkdownStartingValuesManager();
  manager.activate({ workspaceState, subscriptions: [] } as any);
  return { manager, workspaceState };
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const edit = (
  manager: { moveThroughEdit(change: any): void },
  text: string,
  change: { rangeOffset: number; rangeLength: number; text: string },
) => {
  const document = textDocument(MAIN, text);
  state.vscode.workspace.textDocuments = [document as any];
  manager.moveThroughEdit({ document, contentChanges: [change] });
};

describe("the extension's starting values", () => {
  it("are kept in the workspace state and read again after a window reload", async () => {
    const { manager, workspaceState } = await activate(SCRIPT);

    await manager.change({
      start: "interrogation",
      changes: { "store:trust": "2" },
    });
    const { manager: reloaded } = await activate(SCRIPT, workspaceState);

    expect(reloaded.values).toEqual({
      interrogation: { "store:trust": "2" },
    });
  });

  it("are cleared value by value, and a start with none left is dropped", async () => {
    const { manager } = await activate(SCRIPT);

    await manager.change({
      start: "interrogation",
      changes: {
        "store:trust": "2",
        "param:hour": '"nine"',
      },
    });
    await manager.change({
      start: "interrogation",
      changes: { "store:trust": null },
    });
    expect(manager.values).toEqual({
      interrogation: { "param:hour": '"nine"' },
    });
    await manager.change({
      start: "interrogation",
      changes: { "param:hour": null },
    });
    expect(manager.values).toEqual({});
  });

  it("are sent on as each change is kept", async () => {
    const { manager } = await activate(SCRIPT);
    const sent: unknown[] = [];
    manager.onDidChangeValues((kept) => sent.push(kept));

    await manager.change({
      start: "interrogation",
      changes: { "store:trust": "2" },
    });

    expect(sent).toEqual([
      { values: { interrogation: { "store:trust": "2" } }, played: {} },
    ]);
  });

  it("keep an option's value on its option when lines are inserted above it", async () => {
    const { manager } = await activate(SCRIPT);
    await manager.change({
      start: "interrogation",
      changes: {
        [`place:0:2:${MAIN}`]: "1",
        [`place:0:3:${OTHER}`]: "2",
        "store:trust": "2",
      },
    });
    const sent: unknown[] = [];
    manager.onDidChangeValues((values) => sent.push(values));

    edit(manager, `\n\n${SCRIPT}`, { rangeOffset: 0, rangeLength: 0, text: "\n\n" });
    await settle();

    const moved = {
      interrogation: {
        [`place:0:4:${MAIN}`]: "1",
        [`place:0:3:${OTHER}`]: "2",
        "store:trust": "2",
      },
    };
    expect(manager.values).toEqual(moved);
    expect(sent).toEqual([{ values: moved, played: {} }]);
  });

  it("follow an option through successive edits", async () => {
    const { manager } = await activate(SCRIPT);
    await manager.change({
      start: "interrogation",
      changes: { [`place:0:3:${MAIN}`]: "1" },
    });

    const once = `\n${SCRIPT}`;
    edit(manager, once, { rangeOffset: 0, rangeLength: 0, text: "\n" });
    const firstLineEnd = once.indexOf("\n", 1);
    const twice = `${once.slice(0, firstLineEnd)}\nINSPECTOR:${once.slice(firstLineEnd)}`;
    edit(manager, twice, {
      rangeOffset: firstLineEnd,
      rangeLength: 0,
      text: "\nINSPECTOR:",
    });
    await settle();

    expect(manager.values).toEqual({
      interrogation: { [`place:0:5:${MAIN}`]: "1" },
    });
  });

  it("keep a value whose option's line was deleted, as one no longer in the script", async () => {
    const { manager } = await activate(SCRIPT);
    await manager.change({
      start: "interrogation",
      changes: { [`place:0:2:${MAIN}`]: "1" },
    });
    const lines = SCRIPT.split("\n");
    const deletedStart = lines.slice(0, 2).join("\n").length + 1;
    const deletedLength = lines[2]!.length + 1;

    edit(
      manager,
      [...lines.slice(0, 2), ...lines.slice(3)].join("\n"),
      { rangeOffset: deletedStart, rangeLength: deletedLength, text: "" },
    );
    await settle();

    expect(manager.values).toEqual({
      interrogation: { [`place:0:~2:${MAIN}`]: "1" },
    });
  });

  it("leave every value in place for an edit below their lines", async () => {
    const { manager } = await activate(SCRIPT);
    await manager.change({
      start: "interrogation",
      changes: { [`place:0:2:${MAIN}`]: "1" },
    });
    const sent: unknown[] = [];
    manager.onDidChangeValues((values) => sent.push(values));

    edit(manager, `${SCRIPT}\n`, {
      rangeOffset: SCRIPT.length,
      rangeLength: 0,
      text: "\n",
    });
    await settle();

    expect(manager.values).toEqual({
      interrogation: { [`place:0:2:${MAIN}`]: "1" },
    });
    expect(sent).toEqual([]);
  });
});

const SIT = `place:0:2:${MAIN}`;

const RUN = {
  interrogation: {
    values: {
      "param:hour": '"nine"',
      "store:trust": "2",
      [SIT]: "1",
      seed: "0",
    },
    draw: 7,
    turn: 3,
    visitedAt: { [SIT]: 2 },
  },
};

describe("the extension's played values", () => {
  it("are kept in the workspace state under their own key and read again after a window reload", async () => {
    const { manager, workspaceState } = await activate(SCRIPT);
    await manager.change({
      start: "interrogation",
      changes: { "store:trust": "-1" },
    });

    await manager.recordPlayed(RUN);
    const { manager: reloaded } = await activate(SCRIPT, workspaceState);

    expect(workspaceState.get("sparkdown.gamePreview.playedValues")).toEqual(
      RUN,
    );
    expect(workspaceState.get("sparkdown.gamePreview.startingValues")).toEqual({
      interrogation: { "store:trust": "-1" },
    });
    expect(reloaded.played).toEqual(RUN);
    expect(reloaded.values).toEqual({ interrogation: { "store:trust": "-1" } });
  });

  it("are replaced whole for each scene a run names, and kept for the others", async () => {
    const { manager } = await activate(SCRIPT);
    const market = { values: { "store:gold": "5" }, turn: 1 };
    const cellar = { values: { "store:gold": "9" }, turn: 1 };
    await manager.recordPlayed({ ...RUN, market, cellar });
    const again = { values: { "param:hour": '"ten"' }, turn: 1 };
    const sent: unknown[] = [];
    manager.onDidChangeValues((kept) => sent.push(kept));

    await manager.recordPlayed({
      interrogation: again,
      cellar: { values: {}, turn: 2 },
    });

    const kept = { interrogation: again, market };
    expect(manager.played).toEqual(kept);
    expect(sent).toEqual([{ values: {}, played: kept }]);
  });

  it("are forgotten by key, with what the run left for that key", async () => {
    const { manager } = await activate(SCRIPT);
    await manager.recordPlayed(RUN);
    await manager.change({
      start: "interrogation",
      changes: { [SIT]: "4", "store:trust": "-1" },
    });

    await manager.change({
      start: "interrogation",
      changes: {},
      forget: [SIT, "seed"],
    });

    expect(manager.played).toEqual({
      interrogation: {
        values: { "param:hour": '"nine"', "store:trust": "2" },
        turn: 3,
      },
    });
    expect(manager.values).toEqual({
      interrogation: { [SIT]: "4", "store:trust": "-1" },
    });
  });

  it("are forgotten for one scene, and leave the values set", async () => {
    const { manager } = await activate(SCRIPT);
    const market = { values: { "store:gold": "5" }, turn: 1 };
    await manager.recordPlayed({ ...RUN, market });
    await manager.change({
      start: "interrogation",
      changes: { "store:trust": "-1" },
    });

    await manager.change({
      start: "interrogation",
      changes: {},
      forgetAll: true,
    });

    expect(manager.played).toEqual({ market });
    expect(manager.values).toEqual({ interrogation: { "store:trust": "-1" } });
  });

  it("move with their lines through successive edits, beside a value set on the same line", async () => {
    const { manager } = await activate(SCRIPT);
    await manager.recordPlayed(RUN);
    await manager.change({ start: "interrogation", changes: { [SIT]: "4" } });
    const sent: unknown[] = [];
    manager.onDidChangeValues((kept) => sent.push(kept));

    const insertion = { rangeOffset: 0, rangeLength: 0, text: "\n" };
    edit(manager, `\n${SCRIPT}`, insertion);
    edit(manager, `\n\n${SCRIPT}`, insertion);
    await settle();

    const moved = `place:0:4:${MAIN}`;
    const { [SIT]: sit, ...others } = RUN.interrogation.values;
    const kept = {
      values: { interrogation: { [moved]: "4" } },
      played: {
        interrogation: {
          ...RUN.interrogation,
          values: { ...others, [moved]: sit },
          visitedAt: { [moved]: 2 },
        },
      },
    };
    expect(manager.values).toEqual(kept.values);
    expect(manager.played).toEqual(kept.played);
    expect(sent.at(-1)).toEqual(kept);
  });

  it("follow their lines in a script that was open when the window reloaded", async () => {
    const { manager, workspaceState } = await activate(SCRIPT);
    await manager.recordPlayed(RUN);
    const { manager: reloaded } = await activate(SCRIPT, workspaceState);

    edit(reloaded, `\n${SCRIPT}`, {
      rangeOffset: 0,
      rangeLength: 0,
      text: "\n",
    });
    await settle();

    expect(reloaded.played["interrogation"]!.visitedAt).toEqual({
      [`place:0:3:${MAIN}`]: 2,
    });
  });

  it("are dropped when their line is deleted, where a value set stays as one no longer in the script", async () => {
    const { manager } = await activate(SCRIPT);
    await manager.recordPlayed(RUN);
    await manager.change({ start: "interrogation", changes: { [SIT]: "4" } });
    const lines = SCRIPT.split("\n");

    edit(manager, [...lines.slice(0, 2), ...lines.slice(3)].join("\n"), {
      rangeOffset: lines.slice(0, 2).join("\n").length + 1,
      rangeLength: lines[2]!.length + 1,
      text: "",
    });
    await settle();

    expect(manager.played).toEqual({
      interrogation: {
        values: { "param:hour": '"nine"', "store:trust": "2", seed: "0" },
        draw: 7,
        turn: 3,
      },
    });
    expect(manager.values).toEqual({
      interrogation: { [`place:0:~2:${MAIN}`]: "4" },
    });
  });
});
