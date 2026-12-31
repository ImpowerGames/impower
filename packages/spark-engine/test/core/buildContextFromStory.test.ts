import { describe, expect, test } from "vitest";
import { createHarness } from "../ui/harness/uiTestHarness";
import { buildDefinesContext } from "@impower/sparkdown/src/compiler/context";

function defines(source: string) {
  const harness = createHarness(source);
  return { harness, read: () => harness.game.vm.defines() };
}

const SRC = `define animation.pan_right {
  keyframes {
    background_position = "right"
  }
}

define character.companion {
  store trust = 0
  speak()
    print("hi")
  end
}

define character.O as companion {
  name = "Orion"
}

define layeredimage.stack {
  assets = { animation.pan_right, character.O }
}


scene start
  Hello.
end
`;

describe("buildDefinesContext (runtime __def → JS)", () => {
  test("a field named __proto__ is an own field at every level", async () => {
    const { harness, read } = defines(`define widget {
  base = "ordinary"
  inherited = { __proto__ = "parent", kept = 1 }
}
define widget.cfg {
  __proto__ = "outer"
  details = { __proto__ = "inner", other = 2 }
  inherited = { kept = 3 }
}

scene start
  Hello.
end
`);
    await harness.ready;
    const cfg = buildDefinesContext(read())["widget"]?.["cfg"] as Record<string, any>;

    expect(cfg["base"]).toBe("ordinary");
    expect(Object.hasOwn(cfg, "__proto__")).toBe(true);
    expect(cfg["__proto__"]).toBe("outer");
    expect(Object.getPrototypeOf(cfg)).toBe(Object.prototype);
    expect(Object.hasOwn(cfg["details"], "__proto__")).toBe(true);
    expect(cfg["details"]["__proto__"]).toBe("inner");
    expect(cfg["details"]["other"]).toBe(2);
    expect(Object.hasOwn(cfg["inherited"], "__proto__")).toBe(true);
    expect(cfg["inherited"]["__proto__"]).toBe("parent");
    expect(cfg["inherited"]["kept"]).toBe(3);
  });

  test("authored defines convert with $type/$name; methods + meta stripped", async () => {
    const { harness, read } = defines(SRC);
    await harness.ready;
    const ctx = buildDefinesContext(read());

    expect(ctx["animation"]?.["pan_right"]).toMatchObject({
      keyframes: [{ background_position: "right" }],
      $type: "animation",
      $name: "pan_right",
    });

    expect(ctx["character"]?.["companion"]).toMatchObject({
      trust: 0,
      $type: "character",
      $name: "companion",
    });
    expect(ctx["character"]?.["companion"]).not.toHaveProperty("speak");
    expect(ctx["character"]?.["companion"]).not.toHaveProperty("__storeProps");
  });

  test("inheritance: child inherits store defaults and is listed only under its kind", async () => {
    const { harness, read } = defines(SRC);
    await harness.ready;
    const ctx = buildDefinesContext(read());

    const expected = {
      trust: 0,
      name: "Orion",
      $type: "character",
      $name: "O",
    };
    expect(ctx["character"]?.["O"]).toMatchObject(expected);
    expect(ctx["companion"]).toBeUndefined();
  });

  test("array-valued prop (struct refs) converts to a JS array of inert refs", async () => {
    const { harness, read } = defines(SRC);
    await harness.ready;
    const ctx = buildDefinesContext(read());

    const stack = ctx["layeredimage"]?.["stack"] as any;
    expect(stack?.$name).toBe("stack");
    expect(Array.isArray(stack?.assets)).toBe(true);
    expect(stack.assets).toHaveLength(2);
    expect(stack.assets[0]).toEqual({ $type: "animation", $name: "pan_right" });
    expect(stack.assets[1]).toEqual({ $type: "character", $name: "O" });
  });

  test("type-namespace tables (implicit parents) are not emitted as entries", async () => {
    const { harness, read } = defines(SRC);
    await harness.ready;
    const ctx = buildDefinesContext(read());
    expect(ctx[""]).toBeUndefined();
    expect(ctx["animation"]).not.toHaveProperty("animation");
    expect(ctx["character"]).not.toHaveProperty("character");
  });

  test("a style takes the fields it does not write from the style defaults", async () => {
    const { harness, read } = defines(`store wide = 3

define style {
  text_color = "red"
}

define style.box {
  width = wide
}

scene start
  Hello.
end
`);
    await harness.ready;
    const reports = Object.values(harness.game.program.diagnostics ?? {}).flat();
    expect(reports.map(({ code }) => code)).toContain("redefined-builtin");
    const ctx = buildDefinesContext(read());
    expect(ctx["style"]?.["box"]).toMatchObject({ width: 3, text_color: "red" });
  });

  test("root type tables emit their own props as the type's $default", async () => {
    const { harness, read } = defines(SRC);
    await harness.ready;
    const ctx = buildDefinesContext(read());

    const tw = ctx["typewriter"]?.["$default"] as any;
    expect(tw).toBeDefined();
    expect(tw.$name).toBe("$default");
    expect(tw.phrase_pause_scale).toBe(5);
    expect(tw.em_dash_pause_scale).toBe(16);
    expect(tw.min_syllable_length).toBe(3);

    const prosody = ctx["prosody"]?.["$default"] as any;
    expect(prosody).toBeDefined();
    expect(prosody.question).toBeTruthy();

    const inflection = ctx["inflection"]?.["$default"] as any;
    expect(inflection).toBeDefined();
    expect(Array.isArray(inflection.question)).toBe(true);

    expect(ctx["color"]?.["$default"]).toBeUndefined();
  });
});
