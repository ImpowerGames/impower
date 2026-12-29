import { hasUnreadLuauExtension, UNREAD_LUAU_EXTENSION } from "@impower/sparkdown/src/program/luauExtensions";
import * as vscode from "vscode";
import { isWorkspaceProjectFile } from "./isWorkspaceProjectFile";

export const isFileOfPattern = (pattern: string, uri: vscode.Uri): boolean =>
  isWorkspaceProjectFile(uri) &&
  hasUnreadLuauExtension(uri.path) === hasUnreadLuauExtension(pattern);

export const getWorkspaceFilePatterns = (): [
  scriptFiles: string,
  imageFiles: string,
  audioFiles: string,
  videoFiles: string,
  fontFiles: string,
  worldFiles: string,
  unreadLuauFiles: string,
] => {
  const sparkdownConfig = vscode.workspace.getConfiguration("sparkdown");
  const scriptFiles = sparkdownConfig["scriptFiles"];
  const imageFiles = sparkdownConfig["imageFiles"];
  const audioFiles = sparkdownConfig["audioFiles"];
  const videoFiles = sparkdownConfig["videoFiles"];
  const fontFiles = sparkdownConfig["fontFiles"];
  const worldFiles = sparkdownConfig["worldFiles"];
  const workspaceFilePatterns = [
    scriptFiles,
    imageFiles,
    audioFiles,
    videoFiles,
    fontFiles,
    worldFiles,
    `*${UNREAD_LUAU_EXTENSION}`,
  ].map((pattern) => "**/" + pattern) as [
    scriptFiles: string,
    imageFiles: string,
    audioFiles: string,
    videoFiles: string,
    fontFiles: string,
    worldFiles: string,
    unreadLuauFiles: string,
  ];
  return workspaceFilePatterns;
};
