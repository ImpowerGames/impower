import { describe, expect, it, vi } from "vitest";
import type { SynthField } from "@impower/spark-editor-protocol/src/protocols/textDocument/SynthFieldsMessage";

const status = vi.hoisted(() => ({ messages: [] as string[] }));

vi.mock("vscode", async () => {
  const { fakeVscode } = await import("./fakeVscode");
  const vscode = fakeVscode();
  return {
    ...vscode,
    window: { ...vscode.window, setStatusBarMessage: (message: string) => status.messages.push(message) },
  };
});
vi.mock("../src/managers/SparkdownPreviewGamePanelManager", () => ({ SparkdownPreviewGamePanelManager: {} }));
vi.mock("../src/managers/SparkProgramManager", () => ({ SparkProgramManager: {} }));

const { nudgeSynthValue, synthFieldAt } = await import("../src/utils/activateSynthValueNudge");
const { Position } = await import("./fakeVscode");

const uri = "file:///coin.sd";
const lines = ["define coin as synth with", "  envelope = { attack = 0.010, release = 0.080 }", "end", ""];

const attack: SynthField = {
  name: "coin",
  line: 0,
  path: "envelope.attack",
  range: { start: { line: 1, character: 24 }, end: { line: 1, character: 29 } },
  text: "0.010",
  value: 0.01,
  step: 0.001,
  min: 0,
  max: 1,
};

const release: SynthField = {
  ...attack,
  path: "envelope.release",
  range: { start: { line: 1, character: 41 }, end: { line: 1, character: 46 } },
  text: "0.080",
  value: 0.08,
};

const setup = (caret: { line: number; character: number }, version = 3, text = lines) => {
  const edits: { range: unknown; text: string }[] = [];
  const document = {
    uri: { toString: () => uri },
    languageId: "sparkdown",
    version,
    getText: (range: { start: { line: number; character: number }; end: { character: number } }) =>
      text[range.start.line]!.slice(range.start.character, range.end.character),
  };
  const editor = {
    document,
    selection: { active: new Position(caret.line, caret.character) },
    edit: async (build: (builder: { replace: (range: unknown, text: string) => void }) => void) => {
      build({ replace: (range, text) => edits.push({ range, text }) });
      document.version += 1;
      return true;
    },
  };
  const auditions: unknown[] = [];
  const audition = (params: unknown) => auditions.push(params);
  return { editor: editor as unknown as import("vscode").TextEditor, edits, auditions, audition };
};

describe("Increase Value and Decrease Value", () => {
  it("finds the value under or nearest the cursor on its line", () => {
    expect(synthFieldAt([attack, release], { line: 1, character: 26 })).toBe(attack);
    expect(synthFieldAt([attack, release], { line: 1, character: 2 })).toBe(attack);
    expect(synthFieldAt([attack, release], { line: 1, character: 48 })).toBe(release);
    expect(synthFieldAt([attack, release], { line: 0, character: 3 })).toBeUndefined();
  });

  it("applies one schema step as one edit and auditions it once", async () => {
    const { editor, edits, auditions, audition } = setup({ line: 1, character: 26 });
    const request = vi.fn(async () => ({ version: 3, fields: [attack, release] }));
    expect(await nudgeSynthValue(editor, 1, request, audition)).toBe(true);
    expect(edits.map(({ text }) => text)).toEqual(["0.011"]);
    expect(auditions).toEqual([{ uri, line: 1, path: "envelope.attack", value: 0.011, version: 4 }]);
    const lower = setup({ line: 1, character: 43 });
    expect(await nudgeSynthValue(lower.editor, -1, request, lower.audition)).toBe(true);
    expect(lower.edits.map(({ text }) => text)).toEqual(["0.079"]);
  });

  it("writes and plays nothing for a stale answer, a bound or a cursor away from a value", async () => {
    const stale = setup({ line: 1, character: 26 });
    expect(await nudgeSynthValue(stale.editor, 1, async () => ({ version: 2, fields: [attack] }), stale.audition)).toBe(false);
    const zero = ["define coin as synth with", "  envelope = { attack = 0, release = 0.080 }", "end", ""];
    const atZero: SynthField = { ...attack, range: { start: { line: 1, character: 24 }, end: { line: 1, character: 25 } }, text: "0", value: 0 };
    const bound = setup({ line: 1, character: 24 }, 3, zero);
    expect(await nudgeSynthValue(bound.editor, -1, async () => ({ version: 3, fields: [atZero] }), bound.audition)).toBe(false);
    const raised = setup({ line: 1, character: 24 }, 3, zero);
    expect(await nudgeSynthValue(raised.editor, 1, async () => ({ version: 3, fields: [atZero] }), raised.audition)).toBe(true);
    expect(raised.edits.map(({ text }) => text)).toEqual(["0.001"]);
    const away = setup({ line: 0, character: 3 });
    expect(await nudgeSynthValue(away.editor, 1, async () => ({ version: 3, fields: [attack] }), away.audition)).toBe(false);
    expect([...stale.edits, ...bound.edits, ...away.edits]).toEqual([]);
    expect([...stale.auditions, ...bound.auditions, ...away.auditions]).toEqual([]);
    expect(status.messages).toEqual([
      "The script changed before the value could be nudged.",
      "Place the cursor on a synth value to nudge it.",
    ]);
  });

  it("refuses to nudge a calculated value instead of nudging its neighbour", async () => {
    const calculatedLines = ["define coin as synth with", "  envelope = { attack = 0.005 * 2, release = 0.080 }", "end", ""];
    const calculated: SynthField = {
      name: "coin",
      line: 0,
      path: "envelope.attack",
      range: { start: { line: 1, character: 24 }, end: { line: 1, character: 33 } },
      text: "0.005 * 2",
      step: 0.001,
      min: 0,
      max: 1,
      calculated: true,
    };
    const shifted: SynthField = {
      ...release,
      range: { start: { line: 1, character: 45 }, end: { line: 1, character: 50 } },
    };
    const { editor, edits, auditions, audition } = setup({ line: 1, character: 28 }, 3, calculatedLines);
    expect(synthFieldAt([calculated, shifted], { line: 1, character: 28 })).toBe(calculated);
    expect(await nudgeSynthValue(editor, 1, async () => ({ version: 3, fields: [calculated, shifted] }), audition)).toBe(false);
    expect(edits).toEqual([]);
    expect(auditions).toEqual([]);
    expect(status.messages.at(-1)).toBe("This synth value is calculated. Edit it in the script.");
  });
});
