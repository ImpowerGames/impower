import { describe, expect, test } from "vitest";
import { withReadValues } from "../../src/compiler/syntax/contextEntries";
import { compileSource } from "./compileSnapshot";

function ctxOf(source: string, type: string, name: string): any {
  const entries = compileSource(source);
  const e = entries.find((x) => x.block?.context?.[type]?.[name]);
  const struct = e?.block?.context?.[type]?.[name];
  return struct && withReadValues(struct);
}

describe("animation/theme structural lowering", () => {
  test("typed body: numbers stay numbers, quoted CSS stays string, refs resolve, keyframes array", () => {
    const struct = ctxOf(
      `override animation.ping {
  target = layer.self
  keyframes {
    {
      offset = 0.75
      transform = "scale(2)"
      opacity = "0"
    }
    {
      offset = 1
      opacity = "1"
    }
  }
  timing {
    delay = 0
    duration = 0
    easing = "ease"
    iterations = 1
    fill = "both"
  }
}
`,
      "animation",
      "ping",
    );
    expect(struct).toEqual({
      $type: "animation",
      $name: "ping",
      target: { $type: "layer", $name: "self" },
      keyframes: [
        { offset: 0.75, transform: "scale(2)", opacity: 0 },
        { offset: 1, opacity: 1 },
      ],
      timing: {
        delay: 0,
        duration: 0,
        easing: "ease",
        iterations: 1,
        fill: "both",
      },
    });
  });

  test("`as PARENT` overrides the implicit type extend", () => {
    const struct = ctxOf(
      `define animation.fast_show as show {
  timing {
    duration = "200ms"
  }
}
`,
      "animation",
      "fast_show",
    );
    expect(struct.$extends).toBe("show");
    expect(struct.timing).toEqual({ duration: "200ms" });
  });

  test("theme tokens lower with unquoted CSS values as strings", () => {
    const struct = ctxOf(
      `define theme.dusk {
  color = "#112233"
  radius = "8px"
}
`,
      "theme",
      "dusk",
    );
    expect(struct).toEqual({
      $type: "theme",
      $name: "dusk",
      color: "#112233",
      radius: "8px",
    });
  });
});

describe("layout/component structural lowering (static context channel)", () => {
  test("static layout body excises inline `@event` / `#prop` attributes", () => {
    const struct = ctxOf(
      `layout hud {
  column #gap=16 {
    button "Use" @click=use_item
    text "HP: {hp}" #color=red
  }
}
`,
      "layout",
      "hud",
    );
    expect(struct).toEqual({
      $type: "layout",
      $name: "hud",
      $recursive: true,
      column: { button: "Use", text: "HP: {hp}" },
    });
  });
});
