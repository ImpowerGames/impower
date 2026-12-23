import { describe, expect, test } from "vitest";
import {
  accept,
  bracesBalanced,
  completeAt,
  insertedText,
  insideBraces,
} from "./braceCompletionHarness";
import { compileProject } from "./completionHarness";

const program = {
  context: {
    animation: {
      $default: {
        $type: "animation",
        $name: "$default",
        target: { $type: "layer", $name: "self" },
        keyframes: [],
        timing: {
          delay: 0,
          duration: 0,
          easing: "ease",
          iterations: 1,
          fill: "both",
          direction: "normal",
        },
      },
    },
  },
} as any;

const itemAt = (source: string, label: string) => {
  const items = completeAt(source, program);
  const item = items.find((i) => i.label === label);
  expect(item, `${label} in ${items.map((i) => i.label)}`).toBeDefined();
  return item!;
};

describe("provider · animation property completion in brace bodies", () => {
  const ROOT = `define animation.fade {
  target = layer.self
  keyframes { (from) { opacity = 0 } }
  tim|
}
`;

  test("a container property inserts a balanced block with the cursor inside", () => {
    for (const label of ["timing", "keyframes"]) {
      const item = itemAt(ROOT, label);
      expect(insertedText(item)).toBe(`${label} {  }`);
      const { text, cursor } = accept(ROOT, item);
      expect(bracesBalanced(text), text).toBe(true);
      expect(insideBraces(text, cursor), text).toBe(true);
      expect(text).toContain(`\n  ${label} {  }\n}`);
    }
  });

  test("a scalar property inserts ` = `", () => {
    const item = itemAt(ROOT, "target");
    expect(insertedText(item)).toBe("target = ");
    const { text } = accept(ROOT, item);
    expect(bracesBalanced(text)).toBe(true);
    expect(text).toContain("\n  target = \n}");
  });

  test("inside a block, the block's own properties complete", () => {
    for (const source of [
      `define animation.fade {
  timing {
    dur|
  }
}
`,
      `define animation.fade {
  timing { delay = 1, dur| }
}
`,
    ]) {
      const labels = completeAt(source, program).map((i) => String(i.label));
      expect(labels).toEqual(
        expect.arrayContaining(["duration", "delay", "easing", "iterations"]),
      );
      expect(labels).not.toContain("keyframes");
      const item = itemAt(source, "duration");
      expect(insertedText(item)).toBe("duration = ");
      const { text } = accept(source, item);
      expect(bracesBalanced(text), text).toBe(true);
    }
  });

  test("a value inside a block completes from the schema at the block's path", () => {
    const schemaProgram = {
      context: {
        animation: {
          ...program.context.animation,
          $schema: { timing: { easing: ["ease", "linear"] } },
        },
      },
    };
    const labels = completeAt(
      `define animation.fade {
  timing { easing = | }
}
`,
      schemaProgram,
    ).map((i) => String(i.label));
    expect(labels).toEqual(expect.arrayContaining(["ease", "linear"]));
  });

  test("a `;` or brace inside a quoted value starts no new entry", () => {
    for (const source of [
      `define animation.fade {
  timing { easing = "custom; dur|" }
}
`,
      `define animation.fade {
  timing { easing = "a { dur|" }
}
`,
    ]) {
      const labels = completeAt(source, program).map((i) => String(i.label));
      expect(labels, source).not.toContain("duration");
    }
  });

  test("a single quote in a value is text, so the entry after its `;` completes", () => {
    for (const value of ["don't", "'tis", "ease-'", "ease[", "[data[a]"]) {
      const labels = completeAt(
        `define animation.fade {
  timing { easing = "${value}", dur| }
}
`,
        program,
      ).map((i) => String(i.label));
      expect(labels, value).toContain("duration");
    }
  });
});

describe("provider · element completion in view and component brace blocks", () => {
  const elementProgram = compileProject(
    `layout parts {\n  row { text "x" }\n}\n\nscene start\nend\n`,
  );
  const labelsIn = (source: string) =>
    completeAt(source, elementProgram).map((i) => String(i.label));

  const KEYWORDS = [
    ["view", "layout"],
    ["component", "component"],
  ];

  test.each(KEYWORDS)(
    "a %s block offers elements at the root and inside blocks",
    (_kind, keyword) => {
      expect(labelsIn(`${keyword} hud {\n  te|\n}\n`)).toContain("text");
      expect(labelsIn(`${keyword} hud {\n  row {\n    te|\n  }\n}\n`)).toContain(
        "text",
      );
      expect(labelsIn(`${keyword} hud {\n  row.item { te| }\n}\n`)).toContain(
        "text",
      );
    },
  );

  test("a `;` inside quoted element content starts no new element", () => {
    for (const source of [
      `layout hud {\n  row { text "a; te|" }\n}\n`,
      `layout hud {\n  row { text 'a; te|' }\n}\n`,
      `layout hud {\n  row { text'a; te|' }\n}\n`,
      `layout hud {\n  row { text.title'a; te|' }\n}\n`,
      `layout hud {\n  row { text #label='a; te|' }\n}\n`,
      `component hud {\n  row { text #label='a; te|' }\n}\n`,
    ]) {
      expect(labelsIn(source), source).not.toContain("text");
    }
  });

  test.each(KEYWORDS)(
    "after closed content holding a quote or bracket, the next %s entry completes",
    (_kind, keyword) => {
      for (const content of [`'a"b'`, "'a`b'", "'a[b'", `"a'b"`]) {
        const source = `${keyword} hud {\n  row { text ${content}; te| }\n}\n`;
        expect(labelsIn(source), source).toContain("text");
      }
    },
  );
});
