import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { materializeMorphChannel, prepareMorphChannelBase } from "../../src/morph/channel";
import { isCoded, reportText } from "../reportText";

const ROOT = "file:///proj/";
const MAIN = `${ROOT}main.sd`;
const CAST = `${ROOT}scripts/cast.sd`;

const MIA = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">
<g data-name="eyes.open default"><path d="M0,0H4V4Z"/></g>
<g data-name="eyes.closed"><path d="M0,0H4V4Z"/></g>
<g data-name="mouth.shut default"><path d="M0,5H4V9Z"/></g>
<g data-name="mouth.open"><path d="M0,5H4V9Z"/></g>
<g data-name="gloves"><path d="M5,5H9V9Z"/></g>
<g data-name="hat"><path d="M5,0H9V4Z"/></g>
</svg>`;

const kitFile = (name: string, width: number, uri = `${ROOT}${name}.png`) => ({
  uri,
  type: "image",
  name,
  ext: "png",
  src: `/src/${name}.png`,
  width,
  height: 100,
  version: 1,
});

const IMAGES = [
  { uri: `${ROOT}mia.svg`, type: "image", name: "mia", ext: "svg", data: MIA, version: 1 },
  { uri: `${ROOT}rival.svg`, type: "image", name: "rival", ext: "svg", data: MIA, version: 1 },
  kitFile("kit_base", 100),
  kitFile("kit_open", 100),
  kitFile("kit_closed", 90),
  { ...kitFile("kit_shut", 100), width: undefined, height: undefined },
  kitFile("kit_wide", 100),
];

const CAST_TEXT = `define morph.blink {
  blend = "cut"
  unless = "hat"
  keyframes {
    (from) {
      eyes {
        state = "open"
      }
    }
    (to) {
      eyes {
        state = "closed"
      }
    }
  }
}

define morph.talk {
  blend = "cut"
  timing {
    trigger = "speech"
  }
  keyframes {
    (from) {
      mouth {
        state = "shut"
      }
    }
    (to) {
      mouth {
        state = "open"
      }
    }
  }
}

define layeredimage.kit {
  assets = {
    ["base"] = image.kit_base,
    ["eyes.open default"] = image.kit_open,
    ["eyes.closed"] = image.kit_closed,
    ["mouth.shut default"] = image.kit_shut,
    ["mouth.open"] = image.kit_wide,
  }
}

define filteredimage.mia_grin {
  image = image.mia,
  attributes = { "mouth.open" }
}

override style.title {
  height = "100%"
}
`;

const MAIN_TEXT = `include "scripts/cast.sd"

scene start
  [[mia:gloves]]
  [[rival:gloves]]
  [[mia_grin:gloves]]
  [[kit:mouth.open]]
  [[mia:eyes.closed]]
  The rain will not stop tonight.
end
`;

const quiet = <T>(fn: () => T): T => {
  const { warn, error } = console;
  console.warn = () => {};
  console.error = () => {};
  try {
    return fn();
  } finally {
    console.warn = warn;
    console.error = error;
  }
};

const positionOf = (text: string, offset: number) => {
  const before = text.slice(0, offset).split("\n");
  return { line: before.length - 1, character: before.at(-1)!.length };
};

interface Edit {
  uri: string;
  find: string;
  by: string;
}

type Texts = Record<string, string>;

const applied = (texts: Texts, edit: Edit): Texts => {
  expect(texts[edit.uri]).toContain(edit.find);
  return { ...texts, [edit.uri]: texts[edit.uri]!.replace(edit.find, () => edit.by) };
};

const configured = (texts: Texts) => {
  const compiler = new SparkdownCompiler();
  const script = (uri: string) => {
    const leaf = uri.slice(uri.lastIndexOf("/") + 1);
    return { uri, type: "script", name: leaf.replace(/\.sd$/, ""), ext: "sd", text: texts[uri], version: 1, languageId: "sparkdown" };
  };
  compiler.configure({ files: [script(MAIN), script(CAST), ...IMAGES] as never });
  return compiler;
};

const compiled = (compiler: SparkdownCompiler) => quiet(() => compiler.compile({ textDocument: { uri: MAIN } }).program);

const morphsOf = (program: SparkProgram) => ({
  morphs: JSON.stringify(program.morphs),
  imageSizeRequests: program.imageSizeRequests,
  sizeWarnings: Object.entries(program.diagnostics ?? {}).flatMap(([uri, list]) =>
    list
      .map((d) => (reportText(d)))
      .filter((message) => isCoded(message, "mismatched-layer-size", "unchecked-layer-size"))
      .map((message) => [uri, message]),
  ),
});

const session = () => {
  let texts: Texts = { [MAIN]: MAIN_TEXT, [CAST]: CAST_TEXT };
  const versions: Record<string, number> = { [MAIN]: 1, [CAST]: 1 };
  const compiler = configured(texts);
  const first = compiled(compiler);
  const changesOf = ({ uri, find, by }: Edit) => {
    const from = texts[uri]!.indexOf(find);
    expect(from).toBeGreaterThanOrEqual(0);
    return [{ range: { start: positionOf(texts[uri]!, from), end: positionOf(texts[uri]!, from + find.length) }, text: by }];
  };
  const counted = <T>(run: () => T) => {
    const before = { ...compiler.morphWorkStats };
    const value = run();
    const after = compiler.morphWorkStats;
    return {
      value,
      bases: after.basesPrepared - before.basesPrepared,
      looks: after.looksEvaluated - before.looksEvaluated,
      issues: after.issueCollections - before.issueCollections,
    };
  };
  return {
    compiler,
    first,
    edit(edit: Edit) {
      return counted(() => {
        versions[edit.uri]! += 1;
        compiler.updateDocument({
          textDocument: { uri: edit.uri, version: versions[edit.uri] },
          contentChanges: changesOf(edit),
        } as never);
        texts = applied(texts, edit);
        return compiled(compiler);
      });
    },
    preview(edit: Edit) {
      return counted(() =>
        quiet(() => {
          const result = compiler.previewCompile({
            root: { uri: MAIN },
            textDocument: { uri: edit.uri, version: versions[edit.uri] },
            contentChanges: changesOf(edit),
          } as never);
          return (result as { program: SparkProgram }).program;
        }),
      );
    },
    cold: (edit?: Edit) => compiled(configured(edit ? applied(texts, edit) : texts)),
  };
};

const NEW_LOOK: Edit = { uri: MAIN, find: "[[mia:gloves]]", by: "[[mia:gloves:mouth.open]]" };
const NEW_LOOK_OF_LAYERED: Edit = { uri: MAIN, find: "[[kit:mouth.open]]", by: "[[kit:eyes.closed]]" };
const LOOK_OF_OTHER_PICTURE: Edit = { uri: MAIN, find: "[[mia:gloves]]", by: "[[rival:gloves]]" };
const STORY_WORD: Edit = { uri: MAIN, find: "The rain", by: "The snow" };
const MORPH: Edit = { uri: CAST, find: '  unless = "hat"\n', by: '  unless = "gloves"\n' };
const PICTURE: Edit = { uri: CAST, find: `["eyes.closed"] = image.kit_closed`, by: `["eyes.closed"] = image.kit_wide` };
const STYLE: Edit = { uri: CAST, find: 'height = "100%"', by: 'height = "90%"' };

const OUTCOMES: [string, Edit, { bases: number; looks: number | "every" }][] = [
  ["a portrait's expression to a look no line shows", NEW_LOOK, { bases: 0, looks: 1 }],
  ["a layered picture's expression to a look no line shows", NEW_LOOK_OF_LAYERED, { bases: 0, looks: 1 }],
  ["a portrait's expression to a look another line shows", LOOK_OF_OTHER_PICTURE, { bases: 0, looks: 0 }],
  ["a word of the story", STORY_WORD, { bases: 0, looks: 0 }],
  ["a style", STYLE, { bases: 0, looks: 0 }],
  ["a morph", MORPH, { bases: 1, looks: "every" }],
  ["one layered picture", PICTURE, { bases: 1, looks: "every" }],
];

describe("an edit or a preview binds the morphs only on the looks it adds (I-3446)", () => {
  test("the fixture's morphs play on its implicit looks, warn about a layer's size and ask for another's", () => {
    const { first, compiler } = session();
    expect(Object.keys(first.morphs!.variants)).toEqual(
      expect.arrayContaining(["mia", "rival", "mia:gloves", "rival:gloves", "mia_grin:gloves"]),
    );
    const { sizeWarnings, imageSizeRequests } = morphsOf(first);
    expect(sizeWarnings).toHaveLength(1);
    expect(imageSizeRequests).toEqual([`${ROOT}kit_shut.png`]);
    expect(compiler.morphWorkStats.basesPrepared).toBe(1);
  });

  describe.each(OUTCOMES)("changing %s", (_name, edit, { bases, looks }) => {
    const expectWork = (run: { bases: number; looks: number }, every: number) => {
      expect(run.bases).toBe(bases);
      expect(run.looks).toBe(looks === "every" ? every : looks);
    };

    test("a compile binds what changed and equals a cold compile", () => {
      const run = session();
      const every = run.compiler.morphWorkStats.looksEvaluated;
      const result = run.edit(edit);
      expectWork(result, every);
      expect(morphsOf(result.value)).toEqual(morphsOf(run.cold()));
    });

    test("a preview binds what changed and equals a cold compile", () => {
      const run = session();
      const every = run.compiler.morphWorkStats.looksEvaluated;
      const result = run.preview(edit);
      expectWork(result, every);
      expect(morphsOf(result.value)).toEqual(morphsOf(run.cold(edit)));
    });

    test("after its preview, the accepted edit and the next preview of it bind nothing", () => {
      const run = session();
      run.preview(edit);
      const unchanged = run.edit({ uri: MAIN, find: "will not stop", by: "will never stop" });
      expect(unchanged).toMatchObject({ bases: 0, looks: 0 });
      expect(morphsOf(unchanged.value)).toEqual(morphsOf(run.first));
      expect(run.preview(edit)).toMatchObject({ bases: 0, looks: 0 });
      const accepted = run.edit(edit);
      expect(accepted).toMatchObject({ bases: 0, looks: 0 });
      expect(morphsOf(accepted.value)).toEqual(morphsOf(run.cold()));
    });
  });

  test("the new look's references join those the other looks already had", () => {
    const run = session();
    const { value } = run.edit(NEW_LOOK);
    expect(value.morphs!.variants["mia:gloves:mouth.open"]?.length).toBeGreaterThan(0);
    expect(value.morphs!.variants["mia:gloves"]).toBeUndefined();
    expect(value.morphs!.variants["rival:gloves"]).toBe(run.first.morphs!.variants["rival:gloves"]);
  });

  test("a story edit keeps the channel itself", () => {
    const run = session();
    expect(run.edit(STORY_WORD).value.morphs).toBe(run.first.morphs);
    expect(run.edit(STYLE).value.morphs).toBe(run.first.morphs);
  });

  test.each<[string, Edit[]]>([
    ["expressions", [NEW_LOOK, { ...NEW_LOOK, by: "[[mia:gloves:eyes.closed]]" }, NEW_LOOK_OF_LAYERED]],
    ["morphs", [MORPH, { ...MORPH, by: '  unless = "mouth.open"\n' }, { ...MORPH, by: "" }]],
    ["pictures", [PICTURE, { ...PICTURE, by: `["eyes.closed"] = image.kit_open` }]],
  ])("previews of several %s leave the last compile's morphs and their checks in place", (_kind, previews) => {
    const run = session();
    for (const edit of previews) {
      expect(morphsOf(run.preview(edit).value)).toEqual(morphsOf(run.cold(edit)));
    }
    const result = run.edit(STORY_WORD);
    expect(result.value.morphs).toBe(run.first.morphs);
    expect(result).toMatchObject({ bases: 0, looks: 0, issues: 0 });
  });

  test("a written look with a layer's name leaves the picture alone until the layer draws the look", () => {
    const run = session();
    const shadow: Edit = {
      uri: CAST,
      find: "override style.title {",
      by: "define filteredimage.kit_open {\n  image = image.mia,\n  attributes = { \"gloves\" }\n}\n\noverride style.title {",
    };
    const written = run.edit(shadow);
    expect(written.bases).toBe(0);
    expect(morphsOf(written.value)).toEqual(morphsOf(run.cold()));
    const drawn = run.edit({ uri: CAST, find: "= image.kit_open", by: "= filteredimage.kit_open" });
    expect(drawn.bases).toBe(1);
    expect(morphsOf(drawn.value)).toEqual(morphsOf(run.cold()));
  });

  test("a written look whose picture changes moves the looks built on it to the new picture", () => {
    const run = session();
    const result = run.edit({ uri: CAST, find: "  image = image.mia,\n", by: "  image = image.rival,\n" });
    expect(result.bases).toBe(0);
    expect(result.value.morphs!.variants["mia_grin:gloves"]![0]!.image).toBe("rival");
    expect(morphsOf(result.value)).toEqual(morphsOf(run.cold()));
  });

  test("a look that shares a picture's name equals a cold compile", () => {
    const run = session();
    const result = run.edit({
      uri: CAST,
      find: "define filteredimage.mia_grin {\n  image = image.mia,",
      by: "define filteredimage.rival {\n  image = image.mia,",
    });
    expect(morphsOf(result.value)).toEqual(morphsOf(run.cold()));
  });

  test("looks no longer shown are dropped past a limit, and the ones still shown are not bound again", () => {
    const run = session();
    const { image, morph } = run.first.context!;
    const morphs = new Map(Object.entries(morph!).filter(([name]) => name === "blink" || name === "talk"));
    const look = (name: string, attributes: string[]) => ({ $type: "filteredimage", $name: name, image: { $name: "mia" }, attributes });
    const contextWith = (extra: number) => ({
      image: { mia: image!["mia"] },
      filteredimage: { kept: look("kept", ["gloves"]), extra: look("extra", [`extra_${extra}`]) },
    });
    const base = prepareMorphChannelBase(morphs, contextWith(0));
    const rounds = Array.from({ length: 1500 }, (_, i) => materializeMorphChannel(base, contextWith(i)));
    expect(rounds[0]).toMatchObject({ evaluatedLooks: 3, reusedLooks: 0 });
    expect(rounds.slice(1).filter(({ evaluatedLooks }) => evaluatedLooks !== 1)).toEqual([]);
    expect(Math.max(...base.pictures.map(({ looks }) => looks.size))).toBeLessThan(1100);
    expect(Object.keys(rounds.at(-1)!.channel.variants)).toEqual(expect.arrayContaining(["mia", "kept", "extra"]));
    const settled = materializeMorphChannel(base, contextWith(0));
    for (let i = 1; i < 1500; i++) materializeMorphChannel(base, contextWith(i), true);
    const again = materializeMorphChannel(base, contextWith(0));
    expect(again.evaluatedLooks).toBe(0);
    expect(again.channel).toBe(settled.channel);
  });
});
