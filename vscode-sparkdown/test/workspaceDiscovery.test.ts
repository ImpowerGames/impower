import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ watchers: [] as any[], videos: [] as string[], luau: [] as string[], scripts: "*.sd" }));
const root = "/workspace/.checkout/author";
const uri = (relative: string) => ({ path: `${root}/${relative}`, toString() { return this.path; } });
vi.mock("vscode", () => ({ workspace: {
  getConfiguration: () => ({ scriptFiles: state.scripts, imageFiles: "*.png", audioFiles: "*.mp3", videoFiles: "*.mp4", fontFiles: "*.ttf", worldFiles: "*.js" }),
  getWorkspaceFolder: () => ({ uri: { path: "/workspace/.checkout/author" } }),
  findFiles: async (pattern: string) => pattern === "**/*.{sd,luau}" ? [uri("project/main.sd"), ...state.luau.map(uri)] : pattern.endsWith(".sd") ? [
    uri("project/main.sd"), uri(".claude/worktrees/old/main.sd"), uri("project/.cache/broken.sd"), uri("node_modules/example/main.sd"),
  ] : pattern.endsWith(".mp4") ? state.videos.map(uri) : pattern === "**/*.luau" ? state.luau.map(uri) : [],
  createFileSystemWatcher: () => {
    const callbacks: Record<string, ((value: any) => void)[]> = { create: [], change: [], delete: [] };
    const event = (kind: string) => (callback: (value: any) => void) => { callbacks[kind]!.push(callback); return { dispose() {} }; };
    const watcher = { callbacks, ignoreCreateEvents: false, ignoreChangeEvents: false, ignoreDeleteEvents: false, onDidCreate: event("create"), onDidChange: event("change"), onDidDelete: event("delete"), dispose: vi.fn() };
    state.watchers.push(watcher);
    return watcher;
  },
} }));
vi.mock("../src/utils/getWorkspaceScriptFile", () => ({ getWorkspaceScriptFile: async (value: any) => ({ uri: value.path }) }));
vi.mock("../src/utils/getWorkspaceImageFile", () => ({ getWorkspaceImageFile: vi.fn() }));
vi.mock("../src/utils/getWorkspaceAudioFile", () => ({ getWorkspaceAudioFile: vi.fn() }));
vi.mock("../src/utils/getWorkspaceFontFile", () => ({ getWorkspaceFontFile: vi.fn() }));
vi.mock("../src/utils/getWorkspaceWorldFile", () => ({ getWorkspaceWorldFile: vi.fn() }));

import { getWorkspaceFiles } from "../src/utils/getWorkspaceFiles";
import { getWorkspaceFileWatchers } from "../src/utils/getWorkspaceFileWatchers";

describe("repository-root discovery (#1762)", () => {
  beforeEach(() => { state.watchers.length = 0; state.videos.length = 0; state.luau.length = 0; state.scripts = "*.sd"; });
  it("loads project scripts without importing dependencies or hidden nested checkouts", async () => {
    expect((await getWorkspaceFiles()).map(file => file.uri)).toEqual([uri("project/main.sd").path]);
  });
  it("lists files matching the videoFiles pattern as video files", async () => {
    state.videos.push("project/intro.mp4");
    const files = await getWorkspaceFiles();
    expect(files.filter(file => file.type === "video").map(file => [file.uri, file.name, file.ext])).toEqual([[uri("project/intro.mp4").path, "intro", "mp4"]]);
    expect(getWorkspaceFileWatchers()).toHaveLength(7);
  });
  it("lists a .luau file by its name, without its text or a type, so a run line can say it is not read", async () => {
    state.luau.push("project/lib/helpers.luau", "node_modules/pkg/init.luau");
    const files = await getWorkspaceFiles();
    expect(files.filter(file => file.ext === "luau")).toEqual([
      { type: "", uri: uri("project/lib/helpers.luau").path, name: "helpers", ext: "luau", version: null, languageId: null },
    ]);
  });
  it.each([["*.{sd,luau}", ["project/main.sd"]], ["*.luau", []]])("lists and watches a .luau file once, still without its text, where the scriptFiles setting is %s", async (scripts, listed) => {
    state.scripts = scripts;
    state.luau.push("project/lib/helpers.luau");
    const helpers = uri("project/lib/helpers.luau").path;
    expect((await getWorkspaceFiles()).map(({ uri, type }) => [uri, type])).toEqual([
      ...listed.map((path) => [uri(path).path, undefined]),
      [helpers, ""],
    ]);
    const events: [number, string][] = [];
    getWorkspaceFileWatchers().forEach((watcher, index) => watcher.onDidCreate((value) => { events.push([index, value.path]); }));
    for (const index of [0, 6]) {
      for (const callback of state.watchers[index].callbacks.create) callback(uri("project/lib/helpers.luau"));
    }
    for (const callback of state.watchers[0].callbacks.create) callback(uri("project/main.sd"));
    expect(events).toEqual([[6, helpers], [0, uri("project/main.sd").path]]);
  });
  it("applies the same boundary to create, change and delete notifications", () => {
    const [watcher] = getWorkspaceFileWatchers();
    const events: string[] = [];
    const receive = (value: any) => { events.push(value.path); };
    watcher.onDidCreate(receive);
    watcher.onDidChange(receive);
    watcher.onDidDelete(receive);
    for (const callbacks of Object.values(state.watchers[0].callbacks) as any[]) {
      for (const callback of callbacks) {
        callback(uri("node_modules/lib/toString.js"));
        callback(uri(".claude/worktrees/old/main.sd"));
        callback(uri("project/main.sd"));
      }
    }
    expect(events).toEqual(Array(3).fill(uri("project/main.sd").path));
    watcher.dispose();
    expect(state.watchers[0].dispose).toHaveBeenCalledOnce();
  });
});
