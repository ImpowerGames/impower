import { describe, expect, test } from "vitest";
import { createHarness } from "./harness/uiTestHarness";

const LAYOUT = `layout main {
  stage {
    backdrop #clear {
      image
    }
    portrait #clear {
      mask.shadow_1
      image
    }
  }
  textbox {
    speakerinfo {
      speakername #clear {
        text
      }
      speakerparen #clear {
        text
      }
    }
    dialogue #clear {
      stroke
      text
    }
    continuemark
  }
}
`;

describe.each(["system", "dark"])("reactive mount (Phase 3 I1), ui.color_scheme %s (#2062)", (colorScheme) => {
  const SCREEN = `define config.ui {\n  color_scheme = "${colorScheme}"\n}\n\n${LAYOUT}`;
  test("AST-driven static mount matches the static constructLayout stream", async () => {
    const staticH = createHarness(SCREEN, 0, { staticFallback: true });
    const reactiveH = createHarness(SCREEN);
    await Promise.all([staticH.ready, reactiveH.ready]);
    const withoutFillStyle = (ops: any[]) =>
      ops.map((op) =>
        op?.method === "ui/create" && op?.params?.name === "loadingfill"
          ? { ...op, params: { ...op.params, style: undefined } }
          : op,
      );
    expect(withoutFillStyle(reactiveH.snapshotFiltered("ui/"))).toEqual(
      withoutFillStyle(staticH.snapshotFiltered("ui/")),
    );
  });

  test("the builtin `loading` screen is mounted from the prelude AST", async () => {
    const reactiveH = createHarness(SCREEN, 0, { reactive: true });
    await reactiveH.ready;
    const created = reactiveH
      .snapshotFiltered("ui/create")
      .map((m: any) => m.params?.name);
    expect(created).toContain("loading");
    expect(created).toContain("loadingbar");
    expect(created).toContain("loadingfill");
    expect(created).toContain("main");
    expect(created).toContain("mask shadow_1");
  });
});
