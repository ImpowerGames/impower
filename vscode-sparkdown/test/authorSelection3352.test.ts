import { describe, expect, it, vi } from "vitest";

vi.mock("vscode", () => ({
  TextEditorSelectionChangeKind: { Keyboard: 1, Mouse: 2, Command: 3 },
}));

const { isAuthorSelectionChange, setEditorSelections } =
  await import("../src/utils/authorSelection");

const selection = (line: number, character: number) => ({
  line,
  character,
  isEqual(other: { line: number; character: number }) {
    return other.line === line && other.character === character;
  },
});

const editor = () => ({ selections: [] as unknown[] });

const change = (
  textEditor: unknown,
  kind: number | undefined,
  line: number,
  character: number,
) =>
  ({
    textEditor,
    kind,
    selections: [selection(line, character)],
  }) as any;

describe("which caret moves retarget the preview", () => {
  it("follows Go to Line and other command-driven caret moves", () => {
    const target = editor();
    expect(isAuthorSelectionChange(change(target, 3, 6, 9))).toBe(true);
  });

  it("follows clicks and keyboard moves", () => {
    const target = editor();
    expect(isAuthorSelectionChange(change(target, 2, 3, 0))).toBe(true);
    expect(isAuthorSelectionChange(change(target, 1, 4, 0))).toBe(true);
  });

  it("ignores caret moves caused by edits", () => {
    expect(isAuthorSelectionChange(change(editor(), undefined, 3, 4))).toBe(
      false,
    );
  });

  it("ignores the caret the extension placed itself, then follows the next command move", () => {
    const target = editor();
    setEditorSelections(target as any, [selection(8, 2) as any]);
    expect(target.selections).toHaveLength(1);
    expect(isAuthorSelectionChange(change(target, 3, 8, 2))).toBe(false);
    expect(isAuthorSelectionChange(change(target, 3, 8, 2))).toBe(true);
  });

  it("gives every preview listener the same answer for one selection change", () => {
    const target = editor();
    setEditorSelections(target as any, [selection(8, 2) as any]);
    const placed = change(target, 3, 8, 2);
    expect(isAuthorSelectionChange(placed)).toBe(false);
    expect(isAuthorSelectionChange(placed)).toBe(false);
    const jump = change(target, 3, 8, 2);
    expect(isAuthorSelectionChange(jump)).toBe(true);
    expect(isAuthorSelectionChange(jump)).toBe(true);
  });

  it("records nothing when the extension places the caret where it already is", () => {
    const target = { selections: [selection(8, 2)] as unknown[] };
    setEditorSelections(target as any, [selection(8, 2) as any]);
    expect(isAuthorSelectionChange(change(target, 3, 8, 2))).toBe(true);
  });

  it("follows a command move that lands elsewhere than the extension's pending placement", () => {
    const target = editor();
    setEditorSelections(target as any, [selection(8, 2) as any]);
    expect(isAuthorSelectionChange(change(target, 3, 2, 0))).toBe(true);
  });
});
