import { SparkdownCompiler } from "@impower/sparkdown/src/compiler/classes/SparkdownCompiler";
import { createRasterImageDefinitions } from "@impower/sparkdown/src/attributes/rasterSource";
import { resolveAttributes } from "@impower/sparkdown/src/attributes/resolveAttributes";
import { evaluateAttributeVisibility } from "@impower/sparkdown/src/attributes/visibility";
import { carriedDirectives } from "@impower/sparkdown/src/display/displayStyle";
import { describe, expect, it } from "vitest";
import { imageStacks } from "../../src/modules/spark-editor/utils/imageStacks";
import {
  ALTERNATE,
  AS_IS,
  changedGroups,
  defaultForm,
  fileRows,
  filesSummary,
  referenceOf,
  testerGroups,
  variantOf,
  writableReferenceOf,
  type VariantSelection,
} from "../../src/modules/spark-editor/utils/imageVariants";

const P = "Assets/Images/Portraits";
const IMANI = [
  `${P}/imani.png`,
  `${P}/imani face.happy.png`,
  `${P}/imani face.sad.png`,
  `${P}/imani mouth.open default.png`,
  `${P}/imani mouth.closed.png`,
  `${P}/imani@night.png`,
  `${P}/imani@night face.happy.png`,
];
const MIA_FOLDER = [
  `${P}/mia/90 body.png`,
  `${P}/mia/30 face.neutral default.png`,
  `${P}/mia/30 face.happy.png`,
  `${P}/mia/10 hat.on.png`,
];
const one = (paths: readonly string[]) => imageStacks(paths)[0]!;

const summary = (paths: readonly string[], selection: VariantSelection = {}) =>
  testerGroups(one(paths), selection).map((group) => [group.key, group.options, group.default]);

describe("the tester's groups", () => {
  it("offers an Alternate group first, then the chosen picture's own groups with their resting option", () => {
    expect(summary(IMANI)).toEqual([
      [ALTERNATE, [AS_IS, "night"], AS_IS],
      ["face", [AS_IS, "happy", "sad"], AS_IS],
      ["mouth", ["open", "closed"], "open"],
    ]);
  });

  it("switches to the groups of the alternate chosen and leaves out a group with nothing to choose", () => {
    expect(summary(IMANI, { [ALTERNATE]: "night" })).toEqual([
      [ALTERNATE, [AS_IS, "night"], AS_IS],
      ["face", [AS_IS, "happy"], AS_IS],
    ]);
    expect(summary([`${P}/kai.png`, `${P}/kai face.happy default.png`])).toEqual([]);
  });

  it("offers a switch off then on, and rests it off unless its on layer is the default", () => {
    expect(summary(MIA_FOLDER)).toEqual([
      ["face", ["neutral", "happy"], "neutral"],
      ["hat", ["off", "on"], "off"],
    ]);
  });

  it("shows a folder stack and its file-named twin with the same groups", () => {
    const folder = ["Assets/Images/imani/01 base.png", "Assets/Images/imani/02 face.happy default.png", "Assets/Images/imani/02 face.sad.png"];
    const named = ["Assets/Images/imani.png", "Assets/Images/imani face.happy default.png", "Assets/Images/imani face.sad.png"];
    expect(summary(folder)).toEqual(summary(named));
  });

  it("tells when a choice differs from the resting variant", () => {
    expect(changedGroups(one(IMANI), {}).size > 0).toBe(false);
    expect(changedGroups(one(IMANI), { mouth: "open" }).size > 0).toBe(false);
    expect(changedGroups(one(IMANI), { face: "happy" }).size > 0).toBe(true);
    expect(changedGroups(one(IMANI), { [ALTERNATE]: "night" }).size > 0).toBe(true);
  });
});

describe("the reference the tester writes", () => {
  const ref = (paths: readonly string[], selection: VariantSelection, form: "portrait" | "backdrop" = "portrait") =>
    referenceOf(variantOf(one(paths), selection), form);

  it("names the picture alone at rest and adds only the choices that differ", () => {
    expect(ref(IMANI, {})).toBe("[[imani]]");
    expect(ref(IMANI, { mouth: "open" })).toBe("[[imani]]");
    expect(ref(IMANI, { face: "happy" })).toBe("[[imani:happy]]");
    expect(ref(IMANI, { face: "sad", mouth: "closed" })).toBe("[[imani:sad:closed]]");
  });

  it("writes group.option when the option alone could mean another group", () => {
    const paths = ["A/kai.png", "A/kai eyes.open.png", "A/kai mouth.open.png"];
    expect(ref(paths, { eyes: "open" })).toBe("[[kai:eyes.open]]");
  });

  it("turns a switch on by its name and off by name.off", () => {
    expect(ref(MIA_FOLDER, { hat: "on" })).toBe("[[mia:hat]]");
    expect(ref([`A/bo/10 hat.on default.png`, `A/bo/90 body.png`].map((p) => `Assets/${p}`), { hat: "off" })).toBe(
      "[[bo:hat.off]]",
    );
  });

  it("writes an alternate in the form #2109 made the compiler accept", () => {
    const faced = ["Assets/Images/mia.png", "Assets/Images/mia@night.png", "Assets/Images/mia@night face.sad.png"];
    expect(ref(faced, { [ALTERNATE]: "night", face: "sad" })).toBe("[[mia@night:sad]]");
  });

  it("writes alternate references the compiler accepts and shows, as a portrait and as a backdrop", () => {
    const paths = ["Assets/Images/mia.png", "Assets/Images/mia@night.png", "Assets/Images/harbor.png", "Assets/Images/harbor@dusk.png"];
    const portrait = ref(paths.slice(0, 2), { [ALTERNATE]: "night" });
    const backdrop = ref(paths.slice(2), { [ALTERNATE]: "dusk" }, "backdrop");
    expect([portrait, backdrop]).toEqual(["[[mia@night]]", "[[show backdrop harbor@dusk]]"]);
    const main = "file:///project/main.sd";
    const compiler = new SparkdownCompiler();
    compiler.configure({
      files: [
        { uri: main, name: "main", type: "script", ext: "sd", text: `scene start\n  ${backdrop}\n  ${portrait}\n  A beat.\nend\n`, languageId: "sparkdown", version: 1 },
        ...paths.map((path) => {
          const leaf = path.split("/").at(-1)!;
          return { uri: `file:///project/${path}`, type: "image", name: leaf.split(".")[0]!, ext: "png", src: `/src/${path}`, version: 1 };
        }),
      ] as never,
    });
    const program = compiler.compile({ textDocument: { uri: main } }).program!;
    expect(program.diagnostics?.[main] ?? []).toEqual([]);
    const shown = (program.chunks?.table.strings ?? []).flatMap(carriedDirectives).flatMap((directive) => directive.names);
    expect(shown).toContain("mia@night");
    expect(shown).toContain("harbor@dusk");
  });

  it("writes the backdrop form when shown as a backdrop", () => {
    expect(ref(IMANI, { face: "happy" }, "backdrop")).toBe("[[show backdrop imani:happy]]");
    expect(ref(MIA_FOLDER, { face: "happy" }, "backdrop")).toBe("[[show backdrop mia:happy]]");
  });

  it("names a folder stack by its folder", () => {
    expect(variantOf(one(MIA_FOLDER), { face: "happy", hat: "on" })).toEqual({ image: "mia", attributes: ["happy", "hat"] });
  });
});

describe("Show as", () => {
  it("follows the Add-menu folder, then what the scripts do, then the shape", () => {
    expect(defaultForm({ kinds: ["portrait"], lines: ["[[show backdrop x]]"] })).toBe("portrait");
    expect(defaultForm({ kinds: [], lines: ["  [[show backdrop x]]", "[[x:happy]]", "[[show backdrop x]]"] })).toBe("backdrop");
    expect(defaultForm({ kinds: [], lines: ["[[x:happy]]"] })).toBe("portrait");
    expect(defaultForm({ kinds: [], lines: [], pixels: { width: 400, height: 900 } })).toBe("portrait");
    expect(defaultForm({ kinds: [], lines: [], pixels: { width: 1600, height: 900 } })).toBe("backdrop");
  });
});

describe("the Files rows", () => {
  const sizes = (paths: readonly string[]) => Object.fromEntries(paths.map((path, index) => [path, (index + 1) * 1024]));

  it("gives every member its role", () => {
    const paths = [...IMANI, `${P}/imani@night face.happy mouth.open default.png`];
    const roles = Object.fromEntries(fileRows(one(paths), sizes(paths)).map((row) => [row.name, row.role]));
    expect(roles).toEqual({
      "imani.png": "Alternate · plain",
      "imani@night.png": "Alternate · night",
      "imani@night face.happy.png": "Layer · face.happy · on night",
      "imani@night face.happy mouth.open default.png": "Layer · face.happy · mouth.open · default · on night",
      "imani face.happy.png": "Layer · face.happy",
      "imani face.sad.png": "Layer · face.sad",
      "imani mouth.closed.png": "Layer · mouth.closed",
      "imani mouth.open default.png": "Layer · mouth.open · default",
    });
  });

  it("names the base of a single picture and the order number of a folder stack's layers", () => {
    const single = ["A/kai.png", "A/kai glow.png"];
    expect(fileRows(one(single), {}).map((row) => row.role)).toEqual(["Base", "Layer · always shown"]);
    const paths = [...MIA_FOLDER, `${P}/mia/2 face.happy.png`, `${P}/mia/11 face.sad.png`];
    expect(fileRows(one(paths), {}).map((row) => [row.name, row.role])).toEqual([
      ["2 face.happy.png", "Layer 2 · face.happy"],
      ["10 hat.on.png", "Layer 10 · hat.on"],
      ["11 face.sad.png", "Layer 11 · face.sad"],
      ["30 face.neutral default.png", "Layer 30 · face.neutral · default"],
      ["30 face.happy.png", "Layer 30 · face.happy"],
      ["90 body.png", "Base"],
    ]);
  });

  it("sums the files", () => {
    const rows = fileRows(one(IMANI), sizes(IMANI));
    expect(filesSummary(rows)).toBe("7 files · 28 kB");
  });
});

describe("the snippet the tester offers to copy or insert", () => {
  const snippet = (paths: readonly string[], selection: VariantSelection = {}, form: "portrait" | "backdrop" = "backdrop") =>
    writableReferenceOf(variantOf(one(paths.map((path) => `Assets/Images/${path}`)), selection), form);

  it("offers nothing for a picture whose name no script can write", () => {
    expect(snippet(["a@-b.png"])).toBeNull();
    expect(snippet(["a@@b.png"])).toBeNull();
    expect(snippet(["@foo.png"])).toBeNull();
    expect(snippet(["@foo.png", "@foo face.happy.png"], { face: "happy" }, "portrait")).toBeNull();
    expect(snippet(["~foo.png"])).toBeNull();
    expect(snippet(["foo~bar.png"])).toBeNull();
    expect(snippet(["a.png", "a@-b.png"], { [ALTERNATE]: "-b" })).toBeNull();
  });

  it("offers the reference for a picture a script can write", () => {
    expect(snippet(["bar.png"])).toBe("[[show backdrop bar]]");
    expect(snippet(["é@x.png"])).toBe("[[show backdrop é@x]]");
    expect(snippet(["a.png", "a@-b.png"])).toBe("[[show backdrop a]]");
    expect(snippet(["ava.png", "ava@night.png"], { [ALTERNATE]: "night" }, "portrait")).toBe("[[ava@night]]");
    expect(snippet(["ava.png", "ava face.happy.png"], { face: "happy" }, "portrait")).toBe("[[ava:happy]]");
  });
});

describe("a portrait folder with layer folders", () => {
  const MIA = `${P}/mia`;
  const NESTED = [
    `${MIA}/90 body.png`,
    `${MIA}/60 face.happy/40 pupils eyes.open default.png`,
    `${MIA}/60 face.happy/40 lids eyes.closed.png`,
    `${MIA}/60 face.happy/30 mouth.png`,
    `${MIA}/60 face.neutral default/40 pupils eyes.open look.camera default.png`,
    `${MIA}/60 face.neutral default/40 pupils eyes.open look.left.png`,
    `${MIA}/60 face.neutral default/40 lids eyes.closed.png`,
    `${MIA}/60 face.neutral default/30 mouth.png`,
    `${MIA}/20 hair-top hat.off.png`,
    `${MIA}/10 hat.on.png`,
  ];

  it("lists the Files rows in stacking order, top first, naming a nested file by its path from the portrait folder and its folders' conditions", () => {
    expect(fileRows(one(NESTED), {}).map((row) => [row.name, row.role])).toEqual([
      ["10 hat.on.png", "Layer 10 · hat.on"],
      ["20 hair-top hat.off.png", "Layer 20 · hat.off"],
      ["60 face.neutral default/30 mouth.png", "Layer 30 · face.neutral"],
      ["60 face.neutral default/40 pupils eyes.open look.left.png", "Layer 40 · face.neutral · eyes.open · look.left"],
      ["60 face.neutral default/40 pupils eyes.open look.camera default.png", "Layer 40 · face.neutral · eyes.open · look.camera · default"],
      ["60 face.neutral default/40 lids eyes.closed.png", "Layer 40 · face.neutral · eyes.closed"],
      ["60 face.happy/30 mouth.png", "Layer 30 · face.happy"],
      ["60 face.happy/40 pupils eyes.open default.png", "Layer 40 · face.happy · eyes.open · default"],
      ["60 face.happy/40 lids eyes.closed.png", "Layer 40 · face.happy · eyes.closed"],
      ["90 body.png", "Base"],
    ]);
  });

  it("lists equally numbered files and folders top first in the reverse of the order the game draws them", () => {
    const tied = [
      `${MIA}/90 body.png`,
      `${MIA}/60 shirt/40 cloth.png`,
      `${MIA}/60 pants/40 cloth.png`,
      `${MIA}/50 clothes/40 a.png`,
      `${MIA}/50 clothes/40 b.png`,
    ];
    const files = tied.map((path) => ({
      uri: `file:///project/${path}`,
      type: "image" as const,
      name: path.slice(path.lastIndexOf("/") + 1, path.lastIndexOf(".")),
      ext: "png",
      src: `/${path}`,
    }));
    const drawn = createRasterImageDefinitions(files as never).layeredImages["mia"].assets.map((asset: { $name: string }) =>
      asset.$name.slice("$raster:file:///project/".length),
    ) as string[];
    expect(drawn).toEqual([
      `${MIA}/90 body.png`,
      `${MIA}/60 pants/40 cloth.png`,
      `${MIA}/60 shirt/40 cloth.png`,
      `${MIA}/50 clothes/40 a.png`,
      `${MIA}/50 clothes/40 b.png`,
    ]);
    expect(fileRows(one(tied), {}).map((row) => row.path)).toEqual([...drawn].reverse());
    for (const paths of [NESTED, MIA_FOLDER]) {
      expect(fileRows(one(paths), {}).map((row) => row.path)).toEqual([...one(paths).members].reverse().map((member) => member.path));
    }
  });

  it("offers the options nested files name, with eyes resting open in each face", () => {
    expect(summary(NESTED)).toEqual([
      ["face", ["neutral", "happy"], "neutral"],
      ["eyes", ["open", "closed"], "open"],
      ["look", ["camera", "left"], "camera"],
      ["hat", ["off", "on"], "off"],
    ]);
    expect(summary(NESTED, { face: "happy" }).find(([key]) => key === "eyes")).toEqual(["eyes", ["open", "closed"], "open"]);
    expect(variantOf(one(NESTED), { face: "happy" })).toEqual({ image: "mia", attributes: ["happy"] });
  });

  it("rests a group on the option the shown face's own folder marks", () => {
    const sleepy = NESTED.map((path) =>
      path
        .replace("happy/40 pupils eyes.open default", "happy/40 pupils eyes.open")
        .replace("happy/40 lids eyes.closed", "happy/40 lids eyes.closed default"),
    );
    expect(summary(sleepy, { face: "happy" }).find(([key]) => key === "eyes")).toEqual(["eyes", ["open", "closed"], "closed"]);
    expect(summary(sleepy).find(([key]) => key === "eyes")).toEqual(["eyes", ["open", "closed"], "open"]);
    expect(variantOf(one(sleepy), { face: "happy", eyes: "open" })).toEqual({ image: "mia", attributes: ["happy", "open"] });
    expect(variantOf(one(sleepy), { face: "happy", eyes: "closed" })).toEqual({ image: "mia", attributes: ["happy"] });
  });

  it("writes a reference that shows what every choice in the tester shows", () => {
    const sleepy = NESTED.map((path) =>
      path
        .replace("happy/40 pupils eyes.open default", "happy/40 pupils eyes.open")
        .replace("happy/40 lids eyes.closed", "happy/40 lids eyes.closed default"),
    );
    const selfNamed = [
      `${MIA}/60 face.happy default/20 paint face.happy default.png`,
      `${MIA}/60 face.sad/20 paint face.sad default.png`,
    ];
    const crossed = [
      `${MIA}/60 outfit.formal/40 paint face.smile default.png`,
      `${MIA}/60 outfit.formal/40 paint face.frown.png`,
      `${MIA}/60 face.smile/40 coat outfit.formal default.png`,
      `${MIA}/60 face.smile/40 coat outfit.casual.png`,
    ];
    const scoped = [
      `${MIA}/90 body.png`,
      `${MIA}/70 shirt/20 cloth color.red default.png`,
      `${MIA}/70 shirt/20 cloth color.blue.png`,
      `${MIA}/60 pants/20 cloth color.blue default.png`,
      `${MIA}/60 pants/20 cloth color.red.png`,
    ];
    for (const paths of [NESTED, sleepy, selfNamed, crossed, scoped]) {
      const stack = one(paths);
      const vocabulary = stack.pictures[0]!.vocabulary!;
      const groups = testerGroups(stack, {});
      const selections = groups.reduce<VariantSelection[]>(
        (all, group) => all.flatMap((chosen) => group.options.map((option) => ({ ...chosen, [group.key]: option }))),
        [{}],
      );
      selections.push({});
      for (const selection of selections) {
        const picked = Object.fromEntries(Object.entries(selection).filter(([, option]) => option !== AS_IS));
        const written = resolveAttributes(vocabulary, variantOf(stack, selection).attributes).selection;
        expect([selection, evaluateAttributeVisibility(vocabulary, written).visible]).toEqual([
          selection,
          evaluateAttributeVisibility(vocabulary, picked).visible,
        ]);
      }
    }
    expect(variantOf(one(selfNamed), { face: "sad" })).toEqual({ image: "mia", attributes: ["sad"] });
    expect(changedGroups(one(selfNamed), { face: "sad" }).size > 0).toBe(true);
    expect(variantOf(one(crossed), { face: "smile", outfit: "formal" })).toEqual({ image: "mia", attributes: ["smile", "formal"] });
    expect([variantOf(one(scoped), {}), changedGroups(one(scoped), {}).size > 0]).toEqual([{ image: "mia", attributes: [] }, false]);
    expect([variantOf(one(scoped), { color: "red" }), changedGroups(one(scoped), { color: "red" }).size > 0]).toEqual([
      { image: "mia", attributes: ["red"] },
      true,
    ]);
  });

  it("marks a group changed exactly when the reference it writes names that group's choice", () => {
    const scoped = [
      `${MIA}/90 body.png`,
      `${MIA}/70 shirt/20 cloth color.red default.png`,
      `${MIA}/70 shirt/20 cloth color.blue.png`,
      `${MIA}/60 pants/20 cloth color.blue default.png`,
      `${MIA}/60 pants/20 cloth color.red.png`,
    ];
    expect([...changedGroups(one(scoped), {})]).toEqual([]);
    expect([...changedGroups(one(scoped), { color: "red" })]).toEqual(["color"]);
    expect([...changedGroups(one(NESTED), { face: "happy", eyes: "open" })]).toEqual(["face"]);
    expect([...changedGroups(one(MIA_FOLDER), { face: "happy" })]).toEqual(["face"]);
    expect([...changedGroups(one(MIA_FOLDER), { face: "neutral" })]).toEqual([]);
  });

  it("rests a group on the nearest folder's option over the portrait folder's own, as the game does", () => {
    const sleepy = [
      ...NESTED.map((path) =>
        path
          .replace("happy/40 pupils eyes.open default", "happy/40 pupils eyes.open")
          .replace("happy/40 lids eyes.closed", "happy/40 lids eyes.closed default"),
      ),
      `${MIA}/95 whites eyes.open default.png`,
    ];
    expect(summary(sleepy, { face: "happy" }).find(([key]) => key === "eyes")).toEqual(["eyes", ["open", "closed"], "closed"]);
    expect(summary(sleepy).find(([key]) => key === "eyes")).toEqual(["eyes", ["open", "closed"], "open"]);
  });
});
