import { describe, expect, test } from "vitest";
import { type MarkupContent } from "vscode-languageserver";
import { compileProject, complete } from "./completionHarness";

const PROJECT = `replace component card(title) {
  box {
    text "{title}"
    slot
    slot footer
  }
}

component plain {
  box { slot }
}

scene start
end
`;

const program = compileProject(PROJECT);

const at = (body: string) => complete(`${PROJECT}\n${body}\n`, { program });

const inLayout = (body: string) => at(`layout sheet {\n${body}\n}`);

const wordsAt = ({ labels }: { labels: string[] }) => labels.filter((label) => label === "slot" || label === "fill");

const described = ({ items }: ReturnType<typeof complete>, label: string) =>
  (items.find((item) => item.label === label)?.documentation as MarkupContent | undefined)?.value;

describe("completion of `slot` and `fill` around components (I-4297)", { timeout: 120_000 }, () => {
  test.each([
    ["at the root", "component hud {\n  sl@0\n}"],
    ["with nothing typed", "component hud {\n  @0\n}"],
    ["inside an element", "component hud {\n  box {\n    sl@0\n  }\n}"],
    ["after a `;`", 'component hud {\n  box { text "x"; sl@0 }\n}'],
  ])("a component's body offers `slot` as the place for the caller's content: %s", (_, body) => {
    const offered = at(body);
    expect(wordsAt(offered)).toEqual(["slot"]);
    expect(offered.detail("slot")).toBe("where the caller's content goes");
    expect(described(offered, "slot")).toContain("block of a component's use");
  });

  test("a layout's body keeps the `slot` that lists layouts", () => {
    const offered = inLayout("  sl@0");
    expect(wordsAt(offered)).toEqual(["slot"]);
    expect(offered.detail("slot")).toBe("where the open layout goes");
  });

  test.each([
    ["of a call", '  card("Bag") {\n    fi@0\n  }'],
    ["with nothing typed", '  card("Bag") {\n    @0\n  }'],
    ["of a use without values", "  plain { fi@0 }"],
    ["of a use with a class and a prop", "  plain.wide #gap=8 { fi@0 }"],
    ["after another fill", '  card("Bag") {\n    fill footer { text "x" }\n    fi@0\n  }'],
    ["after a control block", '  card("Bag") {\n    if true then\n      text "x"\n    end\n    fi@0\n  }'],
    ["inside an element", '  row {\n    card("Bag") { fi@0 }\n  }'],
    ["inside a loop", '  for item in items do\n    card("Bag") { fi@0 }\n  end'],
    ["opened on the next line", "  plain\n  {\n    fi@0\n  }"],
    ["opened after a line of props", "  plain\n    #gap=8 {\n    fi@0\n  }"],
  ])("the block of a component's use offers `fill`: %s", (_, body) => {
    const offered = inLayout(body);
    expect(offered.labels).toContain("fill");
    expect(offered.detail("fill")).toBe("content for a named slot");
    expect(described(offered, "fill")).toContain("Supplies the content for a named slot");
  });

  test("the block of a use inside a component offers both", () => {
    expect(wordsAt(at("component hud {\n  plain {\n    @0\n  }\n}"))).toEqual(["slot", "fill"]);
  });

  test.each([
    ["a layout's body", "  fi@0"],
    ["an element's block", "  row { fi@0 }"],
    ["after a use's block", "  plain { }\n  fi@0"],
    ["an element inside a use", "  plain {\n    row { fi@0 }\n  }"],
    ["the block of a `fill`", "  plain {\n    fill footer { fi@0 }\n  }"],
    ["a control block inside a use", "  plain {\n    if true then\n      fi@0\n    end\n  }"],
  ])("`fill` is not offered where no component takes it: %s", (_, body) => {
    const { labels } = inLayout(body);
    expect(labels).toContain("text");
    expect(labels).not.toContain("fill");
  });

  test.each([
    ["slot", "component hud {\n  slot @0\n}"],
    ["slot, typed", "component hud {\n  slot fo@0\n}"],
    ["fill", 'layout sheet {\n  card("Bag") {\n    fill @0\n  }\n}'],
    ["fill, typed", 'layout sheet {\n  card("Bag") {\n    fill fo@0\n  }\n}'],
    ["fill, before its block", 'layout sheet {\n  card("Bag") {\n    fill fo@0 { text "x" }\n  }\n}'],
  ])("the name after the word is offered nothing: %s", (_, body) => {
    expect(at(body).labels).toEqual([]);
  });
});
