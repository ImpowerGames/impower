import { describe, expect, test } from "vitest";
import { testCompiler } from "../engineUnderTest";
import { makeRuntimeStoryFromSource } from "./runtimeRecordingHarness";

const compile = (text: string) => {
  const compiler = testCompiler();
  compiler.configure({
    files: [
      {
        uri: "inmemory:///main.sd",
        type: "script",
        name: "main",
        ext: "sd",
        text,
        version: 1,
        languageId: "sparkdown",
      } as any,
    ],
  });
  return compiler.compile({ textDocument: { uri: "inmemory:///main.sd" } });
};

describe("OOP define non-scalar context emission", () => {
  test("a layeredimage `assets` table emits {$type,$name} references", () => {
    const result = compile(`define layeredimage.bg_print_shop {
  assets = {
    image.bg_int_print_shop_night__base,
    image.bg_int_print_shop_night__prop,
  }
}
`);
    const li = result.program.context?.["layeredimage"]?.["bg_print_shop"];
    expect(li).toBeDefined();
    expect(li!["$type"]).toBe("layeredimage");
    expect(li!["$name"]).toBe("bg_print_shop");
    expect(li!["assets"]).toEqual([
      { $type: "image", $name: "bg_int_print_shop_night__base" },
      { $type: "image", $name: "bg_int_print_shop_night__prop" },
    ]);
  });

  test("scalar props still emit alongside non-scalar ones", () => {
    const result = compile(`define character.hero {
  name = "HERO"
  color = "red"
  tags = { "brave", "kind" }
}
`);
    const c = result.program.context?.["character"]?.["hero"];
    expect(c).toBeDefined();
    expect(c!["name"]).toBe("HERO");
    expect(c!["color"]).toBe("red");
    expect(c!["tags"]).toEqual(["brave", "kind"]);
  });

  test("a nested keyed table emits as a JS object", () => {
    const result = compile(`define layeredimage.ui_panel {
  assets = {
    base = image.bg_base,
    overlay = image.bg_overlay,
  }
}
`);
    const li = result.program.context?.["layeredimage"]?.["ui_panel"];
    expect(li!["assets"]).toEqual({
      base: { $type: "image", $name: "bg_base" },
      overlay: { $type: "image", $name: "bg_overlay" },
    });
  });

  test("a define whose table holds DOTTED struct refs still compiles to a runnable story", (context) => {
    const source = `define layeredaudio.mus_a_group {
  assets = {
    audio.mus_a_bass,
    audio.mus_a_flute,
  }
}

scene start
  Hello.
  done
end
`;
    const result = compile(source);
    const la = result.program.context?.["layeredaudio"]?.["mus_a_group"];
    expect(la!["assets"]).toEqual([
      { $type: "audio", $name: "mus_a_bass" },
      { $type: "audio", $name: "mus_a_flute" },
    ]);
    expect(result.program.chunks).toBeDefined();
    const story = makeRuntimeStoryFromSource(source, context).story;
    const errors: string[] = [];
    story.onError = (m: string) => errors.push(m);
    const out = story.ContinueMaximally();
    expect(errors).toEqual([]);
    expect(out).toContain("Hello.");
  });

  test("a SCALAR reference emits a {$type,$name} object, not a string", () => {
    const result = compile(`define filteredimage.bunny_angry {
  image = image.bunny_realization
  attributes = {
    "angry",
  }
}
`);
    const fi = result.program.context?.["filteredimage"]?.["bunny_angry"];
    expect(fi).toBeDefined();
    expect(fi!["image"]).toEqual({ $type: "image", $name: "bunny_realization" });
    expect(fi!["attributes"]).toEqual(["angry"]);
  });

  test("a quoted string scalar stays a string (reference fix must not capture it)", () => {
    const result = compile(`define character.panel {
  name = "PANEL"
  color = "surface"
}
`);
    const c = result.program.context?.["character"]?.["panel"];
    expect(c!["name"]).toBe("PANEL");
    expect(c!["color"]).toBe("surface");
  });
});
