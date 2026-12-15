import * as vscode from "vscode";

const extensionSelections = new WeakMap<
  vscode.TextEditor,
  readonly vscode.Selection[]
>();

const classifiedChanges = new WeakMap<
  vscode.TextEditorSelectionChangeEvent,
  boolean
>();

const sameSelections = (
  a: readonly vscode.Selection[],
  b: readonly vscode.Selection[],
) => a.length === b.length && a.every((s, i) => s.isEqual(b[i]!));

export const setEditorSelections = (
  editor: vscode.TextEditor,
  selections: readonly vscode.Selection[],
) => {
  if (sameSelections(editor.selections, selections)) {
    extensionSelections.delete(editor);
    return;
  }
  extensionSelections.set(editor, selections);
  editor.selections = [...selections];
};

const classify = (change: vscode.TextEditorSelectionChangeEvent): boolean => {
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

export const isAuthorSelectionChange = (
  change: vscode.TextEditorSelectionChangeEvent,
): boolean => {
  const known = classifiedChanges.get(change);
  if (known !== undefined) {
    return known;
  }
  const result = classify(change);
  classifiedChanges.set(change, result);
  return result;
};
