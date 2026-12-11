import * as vscode from "vscode";

const extensionSelections = new WeakMap<
  vscode.TextEditor,
  readonly vscode.Selection[]
>();

export const setEditorSelections = (
  editor: vscode.TextEditor,
  selections: readonly vscode.Selection[],
) => {
  extensionSelections.set(editor, selections);
  editor.selections = [...selections];
};

const sameSelections = (
  a: readonly vscode.Selection[],
  b: readonly vscode.Selection[],
) => a.length === b.length && a.every((s, i) => s.isEqual(b[i]!));

export const isAuthorSelectionChange = (
  change: vscode.TextEditorSelectionChangeEvent,
): boolean => {
  const expected = extensionSelections.get(change.textEditor);
  extensionSelections.delete(change.textEditor);
  if (
    change.kind === vscode.TextEditorSelectionChangeKind.Mouse ||
    change.kind === vscode.TextEditorSelectionChangeKind.Keyboard
  ) {
    return true;
  }
  if (change.kind !== vscode.TextEditorSelectionChangeKind.Command) {
    return false;
  }
  return !expected || !sameSelections(expected, change.selections);
};
