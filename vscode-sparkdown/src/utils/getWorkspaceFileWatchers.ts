import * as vscode from "vscode";
import { getWorkspaceFilePatterns, isFileOfPattern } from "./getWorkspaceFilePatterns";

const projectEvent = (pattern: string, event: vscode.Event<vscode.Uri>): vscode.Event<vscode.Uri> =>
  (listener, thisArgs, disposables) => event(uri => {
    if (isFileOfPattern(pattern, uri)) listener.call(thisArgs, uri);
  }, undefined, disposables);

export const getWorkspaceFileWatchers = (): [
  scriptWatcher: vscode.FileSystemWatcher,
  imageWatcher: vscode.FileSystemWatcher,
  audioWatcher: vscode.FileSystemWatcher,
  videoWatcher: vscode.FileSystemWatcher,
  fontWatcher: vscode.FileSystemWatcher,
  worldWatcher: vscode.FileSystemWatcher,
  unreadLuauWatcher: vscode.FileSystemWatcher,
] => {
  const workspaceFilePatterns = getWorkspaceFilePatterns();
  return workspaceFilePatterns.map((pattern) => {
    const watcher = vscode.workspace.createFileSystemWatcher(pattern);
    return {
      ignoreCreateEvents: watcher.ignoreCreateEvents,
      ignoreChangeEvents: watcher.ignoreChangeEvents,
      ignoreDeleteEvents: watcher.ignoreDeleteEvents,
      onDidCreate: projectEvent(pattern, watcher.onDidCreate),
      onDidChange: projectEvent(pattern, watcher.onDidChange),
      onDidDelete: projectEvent(pattern, watcher.onDidDelete),
      dispose: () => watcher.dispose(),
    };
  }) as [
    scriptWatcher: vscode.FileSystemWatcher,
    imageWatcher: vscode.FileSystemWatcher,
    audioWatcher: vscode.FileSystemWatcher,
    videoWatcher: vscode.FileSystemWatcher,
    fontWatcher: vscode.FileSystemWatcher,
    worldWatcher: vscode.FileSystemWatcher,
    unreadLuauWatcher: vscode.FileSystemWatcher,
  ];
};
