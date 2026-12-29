import { describe, expect, it } from "vitest";
import {
  assetDetails,
  neighborsOf,
  NOT_USED_NOTES,
  NOT_USED_VARIANTS_NOTE,
  notUsedNote,
  titleLine,
  UNWRITABLE_NAME_NOTE,
  whereOf,
  type InspectedAsset,
  type MeasuredAsset,
} from "../../src/modules/spark-editor/utils/assetDetails";
import { imageStacks, isStacked } from "../../src/modules/spark-editor/utils/imageStacks";

const FOLDERS = { backdrop: "Backdrops", portrait: "Portraits", music: "Music", sound: "Sounds" };

const asset = (path: string, type: InspectedAsset["type"], more: Partial<InspectedAsset> = {}): InspectedAsset => ({
  path,
  name: path.slice(path.lastIndexOf("/") + 1).split(".")[0]!,
  type,
  files: [{ path, size: 1_258_291 }],
  ...more,
});

const rows = (target: InspectedAsset, measured: MeasuredAsset = {}) =>
  assetDetails({ asset: target, home: "Assets", folders: FOLDERS, measured }).map(
    ({ label, value }) => `${label}: ${value}`,
  );

describe("the inspector's details rows", () => {
  it.each<[string, InspectedAsset, MeasuredAsset, string[]]>([
    [
      "a backdrop in a folder the Add menu lists",
      asset("Assets/Images/Backdrops/harbor.png", "image"),
      { pixels: { width: 1920, height: 1080 } },
      [
        "Type: Image · PNG",
        "Add menu: Backdrop, from the Backdrops folder",
        "Size: 1920 × 1080",
        "File: 1.2 MB",
        "Where: Images/Backdrops",
      ],
    ],
    [
      "a picture not yet measured, outside the Add menu's folders",
      asset("Assets/Images/bunny.webp", "image", { files: [{ path: "Assets/Images/bunny.webp", size: 600 }] }),
      { pixels: null },
      ["Type: Image · WEBP", "File: 600 B", "Where: Images"],
    ],
    [
      "a stack of three files",
      asset("Assets/Images/Portraits/imani.png", "image", {
        files: [
          { path: "Assets/Images/Portraits/imani.png", size: 1024 },
          { path: "Assets/Images/Portraits/imani@night.png", size: 2048 },
          { path: "Assets/Images/Portraits/imani face.happy.png", size: 1024 },
        ],
        variantCount: 3,
      }),
      { pixels: { width: 300, height: 600 } },
      [
        "Type: Image · PNG",
        "Add menu: Portrait, from the Portraits folder",
        "Size: 300 × 600",
        "Files: 3 files · 4 kB",
        "Where: Images/Portraits",
      ],
    ],
    [
      "a sound under Sounds, with its length",
      asset("Assets/Audio/Sounds/chime.wav", "audio", { files: [{ path: "Assets/Audio/Sounds/chime.wav", size: 22_444 }] }),
      { seconds: 84.4 },
      ["Type: Audio · WAV", "Add menu: Sound, from the Sounds folder", "Length: 1:24", "File: 22 kB", "Where: Audio/Sounds"],
    ],
    [
      "a video before its length is known",
      asset("Assets/Video/intro.webm", "video", { files: [{ path: "Assets/Video/intro.webm", size: 20_352 }] }),
      { seconds: null },
      ["Type: Video · WEBM", "File: 20 kB", "Where: Video"],
    ],
    [
      "a font at the assets root",
      asset("Assets/courier_prime.ttf", "font", { files: [{ path: "Assets/courier_prime.ttf", size: 2048 }] }),
      {},
      ["Type: Font · TTF", "File: 2 kB", "Where: Assets root"],
    ],
    [
      "a text note",
      asset("Assets/Text/notes.txt", "text", { files: [{ path: "Assets/Text/notes.txt", size: 180 }] }),
      {},
      ["Type: Text · TXT", "File: 180 B", "Where: Text"],
    ],
    [
      "a linked picture",
      asset("Assets/Images/Backdrops/sky.url", "image", {
        link: true,
        address: "https://example.com/sky.jpg",
        files: [{ path: "Assets/Images/Backdrops/sky.url", size: 27 }],
      }),
      {},
      ["Type: Image · JPG · link", "Add menu: Backdrop, from the Backdrops folder", "File: 27 B", "Where: Images/Backdrops"],
    ],
    [
      "a file of another kind, with an infinite length ignored",
      asset("Assets/Other/table.csv", "other", { files: [{ path: "Assets/Other/table.csv", size: 19 }] }),
      { seconds: Number.POSITIVE_INFINITY },
      ["Type: File · CSV", "File: 19 B", "Where: Other"],
    ],
  ])("%s", (_name, target, measured, expected) => {
    expect(rows(target, measured)).toEqual(expected);
  });

  it("names the Add menu folder as the path spells it", () => {
    expect(rows(asset("assets/images/backdrops/harbor.png", "image"), {})[1]).toBe(
      "Add menu: Backdrop, from the backdrops folder",
    );
  });

  it("reads lengths as minutes and seconds, flooring part seconds, and hours past an hour", () => {
    const length = (seconds: number) => rows(asset("Assets/Audio/a.wav", "audio"), { seconds }).find((row) => row.startsWith("Length"));
    expect([0.4, 1.5, 6.9, 9.6, 84, 600, 3725].map(length)).toEqual(["Length: 0:00", "Length: 0:01", "Length: 0:06", "Length: 0:09", "Length: 1:24", "Length: 10:00", "Length: 1:02:05"]);
  });

  it("says Assets root for a file directly under the assets folder", () => {
    expect(whereOf("Assets/harbor.png", "Assets")).toBe("Assets root");
    expect(whereOf("Elsewhere/harbor.png", "Assets")).toBe("Elsewhere");
    expect(whereOf("helpers.luau", "Assets")).toBe("Project root");
  });
});

describe("the inspector's head", () => {
  it("reads the kind and the variants, without the file type", () => {
    expect(titleLine(asset("Assets/Images/harbor.png", "image"))).toBe("Image");
    expect(titleLine(asset("Assets/Images/Portraits/imani.png", "image", { variantCount: 3 }))).toBe("Image · 3 variants");
    expect(titleLine(asset("Assets/Images/one.png", "image", { variantCount: 1 }))).toBe("Image");
    expect(titleLine(asset("Assets/Audio/rain.mp3", "audio"))).toBe("Audio");
    expect(titleLine(asset("Assets/Fonts/serif.ttf", "font"))).toBe("Font");
    expect(titleLine(asset("Assets/notes.csv", "other"))).toBe("File");
    expect(titleLine(asset("Assets/Images/sky.url", "image", { link: true, address: "https://example.com/sky.png" }))).toBe("Link");
  });

  it("has a note for each type with no uses", () => {
    expect(NOT_USED_NOTES.image).toBe("Nothing shows it yet. Copy its name into a line of the script.");
    expect(NOT_USED_VARIANTS_NOTE).toBe(
      "Nothing shows it yet. Copy its name into a line of the script, or insert a variant from above.",
    );
    expect(NOT_USED_NOTES.audio).toBe("Nothing plays it yet.");
    expect(NOT_USED_NOTES.font).toBe("No style uses it yet.");
    expect(NOT_USED_NOTES.other).toBe("Nothing in the story refers to it.");
    expect(UNWRITABLE_NAME_NOTE).toBe(
      "Nothing shows it yet. A script can't write this name: it must start with a letter or _, hold only letters, digits, _, - and @, not end with -, and put each @ between two letters, digits or _. Rename the file to use it.",
    );
  });

  it.each(["@foo", "foo@", "@", "~foo", "foo~bar", "a@@b", "a@-b", "é@", "@é", "my!pic", "my,pic", "1pic", "pic-", "-pic"])(
    "tells the author to rename an unused image named %s, which no script can write",
    (name) => {
      const target = asset(`Assets/Images/${name}.png`, "image", { name });
      expect(notUsedNote(target, false)).toBe(UNWRITABLE_NAME_NOTE);
      expect(notUsedNote(target, true)).toBe(UNWRITABLE_NAME_NOTE);
    },
  );

  it("keeps the copy hint for an unused image whose name a script can write", () => {
    expect(notUsedNote(asset("Assets/Images/bar.png", "image"), false)).toBe(NOT_USED_NOTES.image);
    expect(notUsedNote(asset("Assets/Images/ava@night.png", "image", { name: "ava@night" }), false)).toBe(
      NOT_USED_NOTES.image,
    );
    expect(notUsedNote(asset("Assets/Images/foo_@bar.png", "image", { name: "foo_@bar" }), false)).toBe(
      NOT_USED_NOTES.image,
    );
    expect(notUsedNote(asset("Assets/Images/é@x.png", "image", { name: "é@x" }), false)).toBe(NOT_USED_NOTES.image);
    expect(notUsedNote(asset("Assets/Images/x@é.png", "image", { name: "x@é" }), false)).toBe(NOT_USED_NOTES.image);
    expect(notUsedNote(asset("Assets/Images/café.png", "image", { name: "café" }), false)).toBe(NOT_USED_NOTES.image);
    expect(notUsedNote(asset("Assets/Images/my-pic.png", "image", { name: "my-pic" }), false)).toBe(
      NOT_USED_NOTES.image,
    );
    expect(notUsedNote(asset("Assets/Images/ava.png", "image", { name: "ava" }), true)).toBe(NOT_USED_VARIANTS_NOTE);
    expect(notUsedNote(asset("Assets/Music/@foo.mp3", "audio", { name: "@foo" }), false)).toBe(NOT_USED_NOTES.audio);
  });

  const noteOfRow = (...files: string[]) => {
    const [row] = imageStacks(files.map((file) => `Assets/Images/${file}`));
    const target = asset(row!.paths[0]!, "image", {
      name: row!.name,
      files: row!.paths.map((path) => ({ path, size: 1 })),
    });
    return notUsedNote(target, isStacked(row!));
  };

  it.each([["a@-b.png"], ["a@@b.png"], ["@foo.png"], ["~foo.png"], ["foo~bar.png"], ["@foo~face.png"], ["@foo face.png"], ["my!pic.png"], ["1pic.png"], ["1pic face.png"]])(
    "tells the author to rename the Assets row the page builds from %s alone",
    (file) => {
      expect(noteOfRow(file)).toBe(UNWRITABLE_NAME_NOTE);
    },
  );

  it("keeps the hint for an Assets row holding at least one writable picture", () => {
    expect(noteOfRow("bar.png")).toBe(NOT_USED_NOTES.image);
    expect(noteOfRow("ava.png", "ava@night.png")).toBe(NOT_USED_VARIANTS_NOTE);
    expect(noteOfRow("a.png", "a@-b.png")).toBe(NOT_USED_VARIANTS_NOTE);
    expect(noteOfRow("é@x.png")).not.toBe(UNWRITABLE_NAME_NOTE);
    expect(noteOfRow("my pic.png")).not.toBe(UNWRITABLE_NAME_NOTE);
    expect(noteOfRow("café.png")).toBe(NOT_USED_NOTES.image);
  });
});

describe("the inspector's neighbours", () => {
  const items = ["a", "b", "c"].map((path) => ({ path }));

  it("steps through the list in its own order and stops at either end", () => {
    expect(neighborsOf(items, "a")).toEqual({ at: 0, count: 3, previous: null, next: { path: "b" } });
    expect(neighborsOf(items, "b")).toEqual({ at: 1, count: 3, previous: { path: "a" }, next: { path: "c" } });
    expect(neighborsOf(items, "c")).toEqual({ at: 2, count: 3, previous: { path: "b" }, next: null });
  });

  it("has no neighbours for an item the list does not show", () => {
    expect(neighborsOf(items, "z")).toEqual({ at: -1, count: 3, previous: null, next: null });
  });
});
