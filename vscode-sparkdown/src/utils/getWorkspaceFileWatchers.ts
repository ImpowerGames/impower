import * as vscode from "vscode";
import { getWorkspaceFilePatterns, isFileOfPattern } from "./getWorkspaceFilePatterns";

const projectEvent = (patternIndex: number, event: vscode.Event<vscode.Uri>): vscode.Event<vscode.Uri> =>
  (listener, thisArgs, disposables) => event(uri => {
    if (isFileOfPattern(uri, patternIndex)) listener.call(thisArgs, uri);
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
  return workspaceFilePatterns.map((pattern, index) => {
    const watcher = vscode.workspace.createFileSystemWatcher(pattern);
    return {
      ignoreCreateEvents: watcher.ignoreCreateEvents,
      ignoreChangeEvents: watcher.ignoreChangeEvents,
      ignoreDeleteEvents: watcher.ignoreDeleteEvents,
      onDidCreate: projectEvent(index, watcher.onDidCreate),
      onDidChange: projectEvent(index, watcher.onDidChange),
      onDidDelete: projectEvent(index, watcher.onDidDelete),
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
