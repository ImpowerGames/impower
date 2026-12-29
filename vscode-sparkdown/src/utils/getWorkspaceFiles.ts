import * as vscode from "vscode";
import { getWorkspaceAudioFile } from "./getWorkspaceAudioFile";
import { getWorkspaceFilePatterns, isFileOfPattern } from "./getWorkspaceFilePatterns";
import { getWorkspaceFontFile } from "./getWorkspaceFontFile";
import { getWorkspaceImageFile } from "./getWorkspaceImageFile";
import { getWorkspaceScriptFile } from "./getWorkspaceScriptFile";
import { getWorkspaceUnreadLuauFile } from "./getWorkspaceUnreadLuauFile";
import { getWorkspaceVideoFile } from "./getWorkspaceVideoFile";
import { getWorkspaceWorldFile } from "./getWorkspaceWorldFile";

export const getWorkspaceFiles = async (): Promise<
  {
    type: string;
    uri: string;
    name: string;
    ext: string;
    text?: string;
    src?: string;
    version?: number | null;
    languageId?: string | null;
  }[]
> => {
  const workspaceFilePatterns = getWorkspaceFilePatterns();
  const [
    scriptFileUris,
    imageFileUris,
    audioFileUris,
    videoFileUris,
    fontFileUrls,
    worldFileUrls,
    unreadLuauFileUris,
  ] = await Promise.all(
    workspaceFilePatterns.map(async (pattern, index) =>
      (await vscode.workspace.findFiles(pattern)).filter((uri) => isFileOfPattern(uri, index)),
    ),
  );
  return Promise.all([
    ...(scriptFileUris || []).map(getWorkspaceScriptFile),
    ...(imageFileUris || []).map(getWorkspaceImageFile),
    ...(audioFileUris || []).map(getWorkspaceAudioFile),
    ...(videoFileUris || []).map(getWorkspaceVideoFile),
    ...(fontFileUrls || []).map(getWorkspaceFontFile),
    ...(worldFileUrls || []).map(getWorkspaceWorldFile),
    ...(unreadLuauFileUris || []).map(getWorkspaceUnreadLuauFile),
  ]);
};
