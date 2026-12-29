import path from "path";
import * as vscode from "vscode";

export const getWorkspaceUnreadLuauFile = (fileUri: vscode.Uri) => {
  const uri = fileUri.toString();
  const { name, ext } = path.parse(uri);
  return { type: "", uri, name, ext: ext.slice(1), version: null, languageId: null };
};
