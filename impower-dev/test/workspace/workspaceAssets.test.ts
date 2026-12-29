import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  importFiles: vi.fn(async (_projectId: string, items: { rel: string }[]) => items.map((item) => item.rel)),
  recordMove: vi.fn(),
  recordTrashDeletion: vi.fn(async () => undefined),
  recordCreate: vi.fn(),
}));
vi.mock("../../src/modules/spark-editor/utils/importDroppedFiles", () => ({ importFiles: mocks.importFiles }));
vi.mock("../../src/modules/spark-editor/utils/fileUndo", async (original) => ({
  renameFile: (await original<typeof import("../../src/modules/spark-editor/utils/fileUndo")>()).renameFile,
  recordMove: mocks.recordMove,
  recordTrashDeletion: mocks.recordTrashDeletion,
  recordCreate: mocks.recordCreate,
}));

const { default: workspace } = await import("../../src/modules/spark-editor/workspace/WorkspaceStore");
const { default: WorkspaceAssets } = await import("../../src/modules/spark-editor/workspace/WorkspaceAssets");
const { setAssetFiles } = await import("../../src/modules/spark-editor/utils/assetTypes");
const { NAME_MESSAGES } = await import("../../src/modules/spark-editor/utils/fileListModel");
const { isScriptPath } = await import("../../src/modules/spark-editor/utils/scriptFiles");
const { PROJECT_SETTINGS_SCHEMA } = await import("../../src/modules/spark-editor/workspace/settings/settingsSchema");

const PROJECT = "p";
const uri = (path: string) => `file:///${PROJECT}/${path}`;
const relative = (u: string) => u.slice(`file:///${PROJECT}/`.length);

function fakeWorkspace(paths: Record<string, string>, folders: string[] = []) {
  const files = new Map(Object.entries(paths));
  const dirs = new Set(folders);
  const fs = {
    getFiles: vi.fn(async () =>
      Object.fromEntries(
        [...files.entries()].map(([p, text]) => [
          uri(p),
          { uri: uri(p), size: text.length, modified: 1000, src: p.endsWith(".url") ? text : `/src/${p}` },
        ]),
      ),
    ),
    getFolders: vi.fn(async () => [...dirs].sort()),
    getFileUri: (_: string, path: string) => uri(path),
    getFilename: (u: string) => u.split("/").pop()!,
    getRelativePath: (_: string, u: string) => relative(u),
    createFiles: vi.fn(async ({ files: created }: { files: { uri: string; data: ArrayBuffer }[] }) => {
      for (const f of created) files.set(relative(f.uri), new TextDecoder().decode(f.data));
      return [];
    }),
    createFolder: vi.fn(async (_: string, path: string) => {
      dirs.add(path);
      return [path];
    }),
    moveFile: vi.fn(async (_: string, from: string, to: string) => {
      files.set(to, files.get(from)!);
      files.delete(from);
      return [];
    }),
    moveFolder: vi.fn(async () => []),
    renameFileWithReferences: vi.fn(async (_: string, from: string, to: string) => {
      files.set(to, files.get(from)!);
      files.delete(from);
      return { referencesUpdated: 1, scriptsAffected: 1 };
    }),
    deleteFiles: vi.fn(async ({ files: gone }: { files: { uri: string }[] }) => {
      for (const f of gone) files.delete(relative(f.uri));
      return [];
    }),
    deleteFolder: vi.fn(async () => ({ files: [], folders: [] })),
  };
  const ls = { getAssetUsage: vi.fn(async () => null) };
  const settings = { autoRenameFiles: true };
  const assets = new WorkspaceAssets({ fs, ls, autoRenameFiles: () => settings.autoRenameFiles } as never);
  return { assets, fs, ls, files, settings };
}

const dropped = (name: string) => ({ name, getBuffer: async () => new ArrayBuffer(1) });

beforeEach(() => {
  vi.clearAllMocks();
  workspace.current = { ...workspace.current, project: { ...workspace.current.project, id: PROJECT } };
  workspace.assetListing.value = null;
  setAssetFiles({
    imageFiles: PROJECT_SETTINGS_SCHEMA.imageFiles.default,
    audioFiles: PROJECT_SETTINGS_SCHEMA.audioFiles.default,
    videoFiles: PROJECT_SETTINGS_SCHEMA.videoFiles.default,
    fontFiles: PROJECT_SETTINGS_SCHEMA.fontFiles.default,
  });
});

describe("the Assets page's file intents", () => {
  it("lists the files under the assets folder, with a link's address and without scripts or dot files", async () => {
    const { assets } = fakeWorkspace({
      "main.sd": "x",
      "Scripts/intro.sd": "x",
      "assets/music/theme.wav": "wav",
      "assets/urls/horn.url": "https://example.com/horn.mp3",
      "assets/notes/.folder": "",
      "assets/chapter.sd": "x",
    });
    const listing = (await assets.load())!;
    expect(Object.keys(listing.files).sort()).toEqual(["assets/music/theme.wav", "assets/urls/horn.url"]);
    expect(listing.files["assets/urls/horn.url"]!.address).toBe("https://example.com/horn.mp3");
    expect(listing.files["assets/music/theme.wav"]!.src).toBe("/src/assets/music/theme.wav");
    expect(workspace.assetListing.value).toBe(listing);
  });

  it("lists files under every spelling of the assets folder", async () => {
    const { assets } = fakeWorkspace({ "Assets/Images/bunny.png": "png", "assets/Audio/theme.wav": "wav" }, [
      "Assets",
      "Assets/Images",
      "assets",
      "assets/Audio",
    ]);
    const listing = (await assets.load())!;
    expect(Object.keys(listing.files).sort()).toEqual(["Assets/Images/bunny.png", "assets/Audio/theme.wav"]);
  });

  it("creates Assets/Fonts when the first font is added to a new project", async () => {
    const { assets } = fakeWorkspace({ "main.sd": "x" });
    await assets.load();
    const landed = await assets.upload([dropped("Mono Regular.ttf")], "Assets/Fonts");
    expect(mocks.importFiles).toHaveBeenCalledWith(PROJECT, [
      expect.objectContaining({ rel: "Assets/Fonts/Mono Regular.ttf" }),
    ]);
    expect(landed).toEqual(["Assets/Fonts/Mono Regular.ttf"]);
  });

  it("lands each upload in the folder in view when it is under the file's type folder, else in that type folder", async () => {
    const { assets } = fakeWorkspace({ "assets/Audio/Music/theme.wav": "wav", "assets/music/old.wav": "wav" });
    await assets.load();
    await assets.upload([dropped("rain.ogg"), dropped("bunny.png"), dropped("table.csv")], "assets/Audio/Music");
    expect(mocks.importFiles.mock.calls[0]![1].map((item: { rel: string }) => item.rel)).toEqual([
      "assets/Audio/Music/rain.ogg",
      "assets/Images/bunny.png",
      "assets/Other/table.csv",
    ]);
    await assets.upload([dropped("wind.wav")], "assets/music");
    expect(mocks.importFiles.mock.calls[1]![1][0].rel).toBe("assets/Audio/wind.wav");
  });

  it("places an unpacked zip's files in one batch, each keeping its zip folder under the folder its type lands in", async () => {
    const { assets } = fakeWorkspace({ "Assets/Images/Portraits/imani.png": "png", "scripts/main.sd": "x" }, ["scripts"]);
    await assets.load();
    mocks.importFiles.mockClear();
    await assets.upload(
      [
        dropped("Cast/Main Cast/hero.png"),
        dropped("sfx/rain.wav"),
        dropped("story/intro.sd"),
        dropped("../escape/./bo.png"),
        dropped("win\\style\\door knock.wav"),
        dropped("Old\\Cast/ada.png"),
        dropped("inner.zip"),
      ],
      "Assets/Images/Portraits",
    );
    expect(mocks.importFiles).toHaveBeenCalledTimes(1);
    expect(mocks.importFiles.mock.calls[0]![1].map((item: { rel: string }) => item.rel)).toEqual([
      "Assets/Images/Portraits/Cast/Main Cast/hero.png",
      "Assets/Audio/sfx/rain.wav",
      "scripts/story/intro.sd",
      "Assets/Images/Portraits/escape/bo.png",
      "Assets/Audio/win_style_door knock.wav",
      "Assets/Images/Portraits/Old_Cast/ada.png",
      "Assets/Other/inner.zip",
    ]);
  });

  it("stores an uploaded or dropped file under the name it was uploaded with", async () => {
    const { assets } = fakeWorkspace({ "Assets/Images/imani.png": "png" });
    await assets.load();
    mocks.importFiles.mockClear();
    await assets.upload(
      [
        dropped("imani face.happy.png"),
        dropped("imani@night.png"),
        dropped("imani 20 hair_top hat.off.png"),
        dropped("imani-alt face.look_left!.png"),
        dropped("café ñame.png"),
        dropped("door knock.wav"),
        dropped("door-bell!.wav"),
        dropped("café ñame.ogg"),
        dropped("scene two.sd"),
      ],
      "",
    );
    expect(mocks.importFiles.mock.calls[0]![1].map((item: { rel: string }) => item.rel)).toEqual([
      "Assets/Images/imani face.happy.png",
      "Assets/Images/imani@night.png",
      "Assets/Images/imani 20 hair_top hat.off.png",
      "Assets/Images/imani-alt face.look_left!.png",
      "Assets/Images/café ñame.png",
      "Assets/Audio/door knock.wav",
      "Assets/Audio/door-bell!.wav",
      "Assets/Audio/café ñame.ogg",
      "Scripts/scene two.sd",
    ]);
  });

  it("keeps the names of a dropped folder's files and replaces only a backslash, which the file store cannot hold", async () => {
    const { assets } = fakeWorkspace({});
    await assets.load();
    mocks.importFiles.mockClear();
    await assets.upload([dropped("cast/imani-alt face.look_left!.png"), dropped("sfx/door knock.wav"), dropped("a\\b.wav")], "");
    expect(mocks.importFiles.mock.calls[0]![1].map((item: { rel: string }) => item.rel)).toEqual([
      "Assets/Images/cast/imani-alt face.look_left!.png",
      "Assets/Audio/sfx/door knock.wav",
      "Assets/Audio/a_b.wav",
    ]);
  });

  it("names a link as it was typed, and refuses a name some computers cannot hold", async () => {
    const { assets } = fakeWorkspace({});
    await assets.load();
    mocks.importFiles.mockClear();
    expect(await assets.addLink("https://cdn.example.com/knock.mp3", "door knock! #2 café", "Assets/Audio")).toBe(
      "Assets/Audio/door knock! #2 café.url",
    );
    await expect(assets.addLink("https://cdn.example.com/knock.mp3", "a/b", "Assets/Audio")).rejects.toThrow(
      NAME_MESSAGES.characters,
    );
    await expect(assets.addLink("https://cdn.example.com/knock.mp3", "what?", "Assets/Audio")).rejects.toThrow(
      NAME_MESSAGES.characters,
    );
    expect(mocks.importFiles).toHaveBeenCalledTimes(1);
  });

  it("adds a link under the type its address names through the upload conflict check", async () => {
    const { assets } = fakeWorkspace({ "Assets/Audio/horn.wav": "wav", "Assets/Images/horn.url": "https://cdn.example.com/horn.png" });
    await assets.load();
    mocks.importFiles.mockClear();
    const path = await assets.addLink("https://cdn.example.com/horn.mp3", "horn", "Assets/Images");
    expect(path).toBe("Assets/Audio/horn.url");
    const [[projectId, items]] = mocks.importFiles.mock.calls as unknown as [[string, { rel: string; address?: string; getBuffer: () => Promise<ArrayBuffer> }[]]];
    expect(projectId).toBe(PROJECT);
    expect(items).toMatchObject([{ rel: "Assets/Audio/horn.url", address: "https://cdn.example.com/horn.mp3" }]);
    expect(new TextDecoder().decode(await items[0]!.getBuffer())).toBe("https://cdn.example.com/horn.mp3");
    expect(await assets.addLink("https://example.com/about", "about", "")).toBe("Assets/Other/about.url");
  });

  it("lets a .luau file take the extension of a module, and keeps its own under any other name", async () => {
    const { assets } = fakeWorkspace({ "lib/helpers.luau": "x", "lib/tools.luau": "x", "lib/old.sdm": "x" });
    await assets.load();
    await expect(assets.rename("lib/helpers.luau", "old.sdm")).rejects.toThrow(NAME_MESSAGES.taken);
    expect(await assets.rename("lib/helpers.luau", "helpers.sdm")).toBe("lib/helpers.sdm");
    expect(Object.keys(workspace.assetListing.value!.files)).toEqual(["lib/tools.luau"]);
    expect(isScriptPath("lib/helpers.sdm")).toBe(true);
    expect(await assets.rename("lib/tools.luau", "kit")).toBe("lib/kit.luau");
  });

  it("renames a file in place, keeping its extension, and moves its references when scripts use it", async () => {
    const { assets, fs, settings } = fakeWorkspace({ "Assets/Audio/theme.wav": "wav", "Assets/Audio/rain.wav": "wav" });
    await assets.load();
    expect(await assets.rename("Assets/Audio/theme.wav", "harbor")).toBe("Assets/Audio/harbor.wav");
    expect(fs.renameFileWithReferences).toHaveBeenCalledWith(PROJECT, "Assets/Audio/theme.wav", "Assets/Audio/harbor.wav");
    expect(mocks.recordMove).toHaveBeenCalledWith(PROJECT, "Assets/Audio/theme.wav", "Assets/Audio/harbor.wav", false);
    settings.autoRenameFiles = false;
    await assets.rename("Assets/Audio/harbor.wav", "bay");
    expect(fs.moveFile).toHaveBeenCalledWith(PROJECT, "Assets/Audio/harbor.wav", "Assets/Audio/bay.wav");
    expect(fs.renameFileWithReferences).toHaveBeenCalledTimes(1);
    expect(mocks.recordMove).toHaveBeenCalledTimes(2);
    await expect(assets.rename("Assets/Audio/bay.wav", "rain")).rejects.toThrow(NAME_MESSAGES.taken);
  });

  it("sends deleted files and folders to the recycle bin", async () => {
    const { assets, fs } = fakeWorkspace({ "Assets/Audio/theme.wav": "wav", "Assets/Audio/Music/a.wav": "wav" });
    await assets.load();
    await assets.remove(["Assets/Audio/theme.wav", "Assets/Audio/Music"]);
    const fileKey = (fs.deleteFiles.mock.calls[0]![0] as { batchKey?: string }).batchKey;
    const folderKey = (fs.deleteFolder.mock.calls[0] as unknown[])[3];
    expect(fs.deleteFiles).toHaveBeenCalledWith({ files: [{ uri: uri("Assets/Audio/theme.wav") }], mode: "trash", batchKey: expect.any(String) });
    expect(fs.deleteFolder).toHaveBeenCalledWith(PROJECT, "Assets/Audio/Music", "trash", expect.any(String));
    expect(fileKey).not.toBe(folderKey);
    expect(mocks.recordTrashDeletion).toHaveBeenCalledWith(PROJECT, [uri("Assets/Audio/theme.wav")], "2 items", [fileKey, folderKey], []);
  });

  it("creates a folder in the folder in view", async () => {
    const { assets, fs } = fakeWorkspace({ "Assets/Audio/theme.wav": "wav" });
    await assets.load();
    expect(await assets.createFolder("Assets/Audio", "Ambience")).toBe("Assets/Audio/Ambience");
    expect(fs.createFolder).toHaveBeenCalledWith(PROJECT, "Assets/Audio/Ambience");
  });
});

describe("reading sound lengths for the rows on screen", () => {
  const probes: string[] = [];
  const pending = new Map<string, { fire: (seconds: number) => void; fail: () => void }>();
  class FakeAudio {
    preload = "";
    duration = Number.NaN;
    onloadedmetadata: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(value: string) {
      probes.push(value);
      pending.set(value, {
        fire: (seconds) => {
          this.duration = seconds;
          this.onloadedmetadata?.();
        },
        fail: () => this.onerror?.(),
      });
    }
    removeAttribute() {}
  }
  const answer = async (path: string, seconds: number | "fail") => {
    const src = `/src/${path}`;
    const waiting = pending.get(src)!;
    pending.delete(src);
    if (seconds === "fail") waiting.fail();
    else waiting.fire(seconds);
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  const SOUNDS = Array.from({ length: 10 }, (_, i) => `Assets/Audio/Sounds/s${i}.wav`);

  beforeEach(() => {
    probes.length = 0;
    pending.clear();
    workspace.assetDurations.value = {};
    vi.stubGlobal("Audio", FakeAudio);
  });

  afterEach(async () => {
    while (pending.size) {
      const reads = [...pending.values()];
      pending.clear();
      for (const read of reads) read.fail();
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    vi.unstubAllGlobals();
  });

  const loaded = async () => {
    const { assets } = fakeWorkspace({ ...Object.fromEntries(SOUNDS.map((path) => [path, "wav"])), "Assets/Audio/web.url": "https://example.com/a.mp3" });
    await assets.load();
    return assets;
  };

  it("reads a sound's length once into the durations the Add panel reads, and measureDurations then reads nothing", async () => {
    const assets = await loaded();
    assets.requestDuration(SOUNDS[0]!);
    assets.requestDuration(SOUNDS[0]!);
    await answer(SOUNDS[0]!, 1.5);
    expect(workspace.assetDurations.value).toEqual({ [`/src/${SOUNDS[0]}`]: 1.5 });
    assets.requestDuration(SOUNDS[0]!);
    await assets.measureDurations([SOUNDS[0]!]);
    expect(probes).toEqual([`/src/${SOUNDS[0]}`]);
  });

  it("reads at most eight at once, and starts the next as one finishes", async () => {
    const assets = await loaded();
    for (const path of SOUNDS) assets.requestDuration(path);
    expect(probes).toEqual(SOUNDS.slice(0, 8).map((path) => `/src/${path}`));
    await answer(SOUNDS[3]!, 2);
    expect(probes.at(-1)).toBe(`/src/${SOUNDS[8]}`);
  });

  it("drops a waiting request whose row left the screen, and reads it when the row comes back", async () => {
    const assets = await loaded();
    for (const path of SOUNDS.slice(0, 8)) assets.requestDuration(path);
    const leave = assets.requestDuration(SOUNDS[8]!);
    assets.requestDuration(SOUNDS[9]!);
    leave();
    await answer(SOUNDS[0]!, 1);
    expect(probes.at(-1)).toBe(`/src/${SOUNDS[9]}`);
    expect(probes).not.toContain(`/src/${SOUNDS[8]}`);
    assets.requestDuration(SOUNDS[8]!);
    await answer(SOUNDS[1]!, 1);
    expect(probes.at(-1)).toBe(`/src/${SOUNDS[8]}`);
  });

  it("records no length for a sound it cannot read or a link, and does not ask again", async () => {
    const assets = await loaded();
    assets.requestDuration(SOUNDS[0]!);
    assets.requestDuration("Assets/Audio/web.url");
    await answer(SOUNDS[0]!, "fail");
    expect(workspace.assetDurations.value).toEqual({ [`/src/${SOUNDS[0]}`]: null });
    assets.requestDuration(SOUNDS[0]!);
    expect(probes).toEqual([`/src/${SOUNDS[0]}`]);
  });
});

describe("measuring pictures for a folder's tile shape", () => {
  it("reads each picture's header once through a ranged request, skipping links and recording failures", async () => {
    const { assets } = fakeWorkspace({
      "Assets/Images/Cast/a.png": "png",
      "Assets/Images/Cast/b.png": "png",
      "Assets/Images/Cast/web.url": "https://example.com/c.png",
    });
    await assets.load();
    workspace.assetSizes.value = {};
    const png = new Uint8Array(45);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    new DataView(png.buffer).setUint32(8, 13);
    png.set([0x49, 0x48, 0x44, 0x52], 12);
    png.set([0x49, 0x44, 0x41, 0x54], 37);
    new DataView(png.buffer).setUint32(16, 300);
    new DataView(png.buffer).setUint32(20, 400);
    const fetch = vi.fn(async (src: string) =>
      src.endsWith("a.png") ? new Response(png, { status: 206 }) : new Response("", { status: 404 }),
    );
    vi.stubGlobal("fetch", fetch);
    try {
      const paths = ["Assets/Images/Cast/a.png", "Assets/Images/Cast/b.png", "Assets/Images/Cast/web.url"];
      await assets.measureImages(paths);
      await assets.measureImages(paths);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch).toHaveBeenCalledWith("/src/Assets/Images/Cast/a.png", { headers: { Range: "bytes=0-65535" } });
    expect(workspace.assetSizes.value).toEqual({
      "/src/Assets/Images/Cast/a.png": { width: 300, height: 400 },
      "/src/Assets/Images/Cast/b.png": null,
    });
  });
});
