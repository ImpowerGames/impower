import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";

const MAIN = "file:///proj/main.sd";
const P = "file:///proj/assets/Images/Portraits";

const imageFile = (uri: string) => {
  const leaf = decodeURIComponent(uri.slice(uri.lastIndexOf("/") + 1));
  return {
    uri,
    type: "image",
    name: leaf.slice(0, leaf.lastIndexOf(".")),
    ext: "png",
    src: `/src/${uri.slice(P.length + 1)}`,
    version: 1,
  };
};

const FILES = [
  `${P}/mia/90 base.png`,
  `${P}/mia/50 mouth.closed default.png`,
  `${P}/mia/50 mouth.open.png`,
  `${P}/mia/10 lids.on.png`,
  `${P}/ava.png`,
  `${P}/ava mouth.closed default.png`,
  `${P}/ava mouth.open.png`,
  `${P}/ava lids.on.png`,
  `${P}/kit_base.png`,
  `${P}/kit_closed.png`,
  `${P}/kit_open.png`,
  `${P}/kit_lids.png`,
];

const BLINK = `define morph.blink {
  blend = "cut"
  unless = "mouth.open"
  keyframes {
    (from) {
      lids {
        state = "off"
      }
    }
    (50%) {
      lids {
        state = "on"
      }
    }
    (to) {
      lids {
        state = "off"
      }
    }
  }
}
`;

const DEFINES = `define layeredimage.kit {
  assets = {
    ["base"] = image.kit_base,
    ["mouth.closed default"] = image.kit_closed,
    ["mouth.open"] = image.kit_open,
    ["lids.on"] = image.kit_lids,
  }
}

define filteredimage.mia_open {
  image = image.mia,
  attributes = { "mouth.open" }
}

define filteredimage.ava_open {
  image = image.ava,
  attributes = { "mouth.open" }
}

define filteredimage.kit_talking {
  image = layeredimage.kit,
  attributes = { "mouth.open" }
}
`;

const compile = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      { uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" },
      ...FILES.map(imageFile),
    ] as never,
  });
  return compiler.compile({ textDocument: { uri: MAIN } }).program;
};

const program = compile(`${BLINK}\n${DEFINES}\nscene start\n  [[mia]]\n  [[ava]]\n  [[kit]]\nend\n`);

describe("a morph mints references for pictures made of image files (#2629)", () => {
  test.each([
    ["a portrait folder", "mia"],
    ["a picture with layer files beside it", "ava"],
    ["a hand-written layeredimage", "kit"],
  ])("%s gets one reference that plays the blink", (_kind, name) => {
    const refs = program.morphs?.variants[name];
    expect(refs).toHaveLength(1);
    expect(refs![0]).toMatchObject({ morphs: ["blink"], image: name, groups: ["lids"] });
    expect(refs![0]!.src).toBeUndefined();
  });

  test("the three pictures get three different keys", () => {
    const keys = ["mia", "ava", "kit"].map((name) => program.morphs?.variants[name]?.[0]?.key);
    expect(new Set(keys).size).toBe(3);
  });

  test.each(["mia_open", "ava_open", "kit_talking"])("the look %s, which the blink's `unless` keeps out, gets none", (name) => {
    expect(program.morphs?.variants[name]).toBeUndefined();
  });

  test("a key changes when a layer file's source changes", () => {
    const before = program.morphs?.variants["kit"]?.[0]?.key;
    const compiler = new SparkdownCompiler();
    compiler.configure({
      files: [
        { uri: MAIN, type: "script", name: "main", ext: "sd", text: `${BLINK}\n${DEFINES}`, version: 1, languageId: "sparkdown" },
        ...FILES.map(imageFile).map((file) => (file.name === "kit_lids" ? { ...file, src: "/src/other.png" } : file)),
      ] as never,
    });
    const after = compiler.compile({ textDocument: { uri: MAIN } }).program.morphs?.variants["kit"]?.[0]?.key;
    expect(after).toBeDefined();
    expect(after).not.toBe(before);
  });

  test("a morph clause that names a painted portrait's speech morph is accepted", () => {
    const talk = `define morph.talk {\n  blend = "cut"\n  keyframes {\n    (from) {\n      mouth {\n        state = "closed"\n      }\n    }\n    (50%) {\n      mouth {\n        state = "open"\n      }\n    }\n    (to) {\n      mouth {\n        state = "closed"\n      }\n    }\n  }\n  timing {\n    trigger = "speech"\n  }\n}\n`;
    const text = `define character.ava {\n  name = "AVA"\n}\n\n${talk}\nscene start\n  AVA:\n    [[ava morph talk]]\n    Hello.\nend\n`;
    const painted = compile(text);
    const messages = (painted.diagnostics?.[MAIN] ?? []).map((d) => (typeof d.message === "string" ? d.message : d.message.value));
    expect(painted.morphs?.picks?.["ava"]?.["talk"]).toHaveLength(1);
    expect(messages.filter((message) => message.includes("plays on no image"))).toEqual([]);
  });

  const messagesOf = (text: string) =>
    (compile(text).diagnostics?.[MAIN] ?? []).map((d) => (typeof d.message === "string" ? d.message : d.message.value));

  test("a morph clause that names the speech morph of a picture with no layer shown at rest is accepted", () => {
    const talk = `define morph.chatter {\n  blend = "cut"\n  keyframes {\n    (from) {\n      lids {\n        state = "off"\n      }\n    }\n    (to) {\n      lids {\n        state = "on"\n      }\n    }\n  }\n  timing {\n    trigger = "speech"\n  }\n}\n`;
    const overlay = `define layeredimage.jaw {\n  assets = {\n    ["lids.on"] = image.kit_lids,\n  }\n}\n`;
    const messages = messagesOf(`define character.ava {\n  name = "AVA"\n}\n\n${talk}\n${overlay}\nscene start\n  AVA:\n    [[jaw morph chatter]]\n    Hello.\nend\n`);
    expect(messages.filter((message) => message.includes("chatter"))).toEqual([]);
  });

  test("a morph clause naming a picture's speech morph plays on the picture beside its SVG layer's own morph (#2632)", () => {
    const face = { uri: "file:///proj/face.svg", type: "image", name: "face", ext: "svg", data: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 30"><rect data-name="mouth.closed default" width="40" height="30"/><circle data-name="mouth.open" cx="20" cy="15" r="10"/></svg>' };
    const smile = `define morph.smile {\n  blend = "cut"\n  keyframes {\n    (from) {\n      mouth {\n        state = "closed"\n      }\n    }\n    (to) {\n      mouth {\n        state = "open"\n      }\n    }\n  }\n}\n`;
    const chatter = `define morph.chatter {\n  blend = "cut"\n  keyframes {\n    (from) {\n      lids {\n        state = "off"\n      }\n    }\n    (to) {\n      lids {\n        state = "on"\n      }\n    }\n  }\n  timing {\n    trigger = "speech"\n  }\n}\n`;
    const define = `define layeredimage.jaw {\n  assets = {\n    ["base"] = image.face,\n    ["lids.on"] = image.kit_lids,\n  }\n}\n`;
    const compiler = new SparkdownCompiler();
    const text = `define character.ava {\n  name = "AVA"\n}\n\n${smile}\n${chatter}\n${define}\nscene start\n  AVA:\n    [[jaw morph chatter]]\n    Hello.\nend\n`;
    compiler.configure({
      files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }, ...FILES.map(imageFile), face] as never,
    });
    const messages = (compiler.compile({ textDocument: { uri: MAIN } }).program.diagnostics?.[MAIN] ?? []).map((d) =>
      typeof d.message === "string" ? d.message : d.message.value,
    );
    expect(messages.filter((message) => message.startsWith("`chatter` plays on no image"))).toEqual([]);
  });

  test("a picture whose SVG layer plays a morph of its own gets the same diagnostics for its own morph's rest as a picture without one (#2632)", () => {
    const face = { uri: "file:///proj/face.svg", type: "image", name: "face", ext: "svg", data: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 30"><rect data-name="mouth.closed default" width="40" height="30"/><circle data-name="mouth.open" cx="20" cy="15" r="10"/></svg>' };
    const cut = (name: string, group: string, from: string, to: string) =>
      `define morph.${name} {\n  blend = "cut"\n  keyframes {\n    (from) {\n      ${group} {\n        state = "${from}"\n      }\n    }\n    (to) {\n      ${group} {\n        state = "${to}"\n      }\n    }\n  }\n}\n`;
    const define = `define layeredimage.pip {\n  assets = {\n    ["base"] = image.face,\n    ["eyes.open default"] = image.kit_open,\n    ["eyes.closed"] = image.kit_closed,\n    ["look.left default"] = image.kit_lids,\n  }\n}\n`;
    const text = `${cut("shut", "eyes", "open", "closed")}\n${cut("smile", "mouth", "closed", "open")}\n${define}\nscene start\n  [[pip:look.left]]\nend\n`;
    const compiler = new SparkdownCompiler();
    compiler.configure({
      files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }, ...FILES.map(imageFile), face] as never,
    });
    const program = compiler.compile({ textDocument: { uri: MAIN } }).program;
    const messages = (program.diagnostics?.[MAIN] ?? []).map((d) => (typeof d.message === "string" ? d.message : d.message.value));
    expect(messages.filter((message) => message.includes("closed eyes"))).toHaveLength(1);
    const shown = compile(`${cut("shut", "eyes", "open", "closed")}\n${define}\nscene start\n  [[pip:look.left]]\nend\n`);
    const warned = (shown.diagnostics?.[MAIN] ?? []).map((d) => (typeof d.message === "string" ? d.message : d.message.value));
    expect(warned.filter((message) => message.includes("closed eyes"))).toHaveLength(1);
  });

  test("a painted portrait warns where its morph's rest replaces a written choice, as an SVG image does", () => {
    const messages = messagesOf(`${BLINK}\nscene start\n  [[ava:lids.on]]\nend\n`);
    expect(messages.filter((message) => message.startsWith("`blink` plays on this look and rests its `lids` on `off`"))).toHaveLength(1);
  });
});
