import {
  SynthFieldsMessage,
  type SynthField,
  type SynthFieldsResult,
} from "@impower/spark-editor-protocol/src/protocols/textDocument/SynthFieldsMessage";
import { formatSynthNumber, nudgeSynthNumber } from "@impower/sparkdown/src/compiler/utils/formatSynthNumber";
import * as vscode from "vscode";
import { SparkdownPreviewGamePanelManager } from "../managers/SparkdownPreviewGamePanelManager";
import { SparkProgramManager } from "../managers/SparkProgramManager";

type Point = { line: number; character: number };

const before = (a: Point, b: Point) => a.line < b.line || (a.line === b.line && a.character <= b.character);

export function synthFieldAt(fields: readonly SynthField[], position: Point): SynthField | undefined {
  const containing = fields.find(({ range }) => before(range.start, position) && before(position, range.end));
  if (containing) return containing;
  const distance = ({ range }: SynthField) =>
    position.character < range.start.character
      ? range.start.character - position.character
      : position.character - range.end.character;
  return fields
    .filter(({ range }) => range.start.line === position.line && range.end.line === position.line)
    .sort((a, b) => distance(a) - distance(b))[0];
}

export async function nudgeSynthValue(
  editor: vscode.TextEditor,
  direction: 1 | -1,
  request: (uri: string) => Promise<SynthFieldsResult>,
  audition: (params: { uri: string; line: number; path: string; value: number; version: number }) => void,
): Promise<boolean> {
  const { document } = editor;
  if (document.languageId !== "sparkdown") return false;
  const uri = document.uri.toString();
  const version = document.version;
  const result = await request(uri);
  if (!result || result.version !== version || document.version !== version) {
    vscode.window.setStatusBarMessage("The script changed before the value could be nudged.", 2500);
    return false;
  }
  const field = synthFieldAt(result.fields, editor.selection.active);
  if (!field) {
    vscode.window.setStatusBarMessage("Place the cursor on a synth value to nudge it.", 2500);
    return false;
  }
  if (field.calculated) {
    vscode.window.setStatusBarMessage("This synth value is calculated. Edit it in the script.", 2500);
    return false;
  }
  const value = nudgeSynthNumber(field.value, direction, [field.step, field.min, field.max]);
  if (value === field.value) return false;
  const range = new vscode.Range(
    new vscode.Position(field.range.start.line, field.range.start.character),
    new vscode.Position(field.range.end.line, field.range.end.character),
  );
  if (document.getText(range) !== field.text) return false;
  const applied = await editor.edit((builder) => builder.replace(range, formatSynthNumber(value, field.step, field.text)));
  if (!applied) return false;
  audition({ uri, line: field.range.start.line, path: field.path, value, version: document.version });
  return true;
}

export function activateSynthValueNudge(context: vscode.ExtensionContext) {
  const request = async (uri: string) => {
    const client = await SparkProgramManager.instance.languageClientReady;
    return client.sendRequest<SynthFieldsResult>(SynthFieldsMessage.method, { textDocument: { uri } });
  };
  const audition = (params: { uri: string; line: number; path: string; value: number; version: number }) =>
    SparkdownPreviewGamePanelManager.instance.auditionSynthField(params);
  context.subscriptions.push(
    vscode.commands.registerTextEditorCommand("sparkdown.increaseValue", (editor) =>
      nudgeSynthValue(editor, 1, request, audition)),
    vscode.commands.registerTextEditorCommand("sparkdown.decreaseValue", (editor) =>
      nudgeSynthValue(editor, -1, request, audition)),
  );
}
