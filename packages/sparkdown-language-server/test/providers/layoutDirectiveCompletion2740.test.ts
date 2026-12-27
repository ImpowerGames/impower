import { describe, expect, it } from "vitest";
import { compileProject, complete } from "./completionHarness";

const SOURCE = (line: string) => `define image.BG {
  src = "https://example.com/bg.png"
}

layout menu {
  slot { pause }
}

layout hud {
  meter { text "HP" }
}

layout pause {
  text "Paused"
}

scene start
  ${line}
end
`;

const labelsAfter = (line: string) => {
  const source = SOURCE(line);
  const at = complete(source, { program: compileProject(source.replace("@1", "")) });
  return { labels: at.labels, detail: at.detail };
};

describe("completion after a layout directive offers what the directive may name (I-2740)", { timeout: 60_000 }, () => {
  it.each(["open", "close", "clear"])("[[%s ]] offers layouts and screens, not picture layers", (verb) => {
    const { labels, detail } = labelsAfter(`[[${verb} @1]]`);
    expect(labels).toEqual(expect.arrayContaining(["hud", "textbox", "menu"]));
    expect(labels.includes("dialogue"), "listed in textbox").toBe(verb === "clear");
    expect(labels.includes("pause"), "listed in menu").toBe(verb === "clear");
    expect(labels).not.toContain("backdrop");
    expect(labels).not.toContain("portrait");
    expect(detail("hud")).toBe("layout");
    expect(detail("textbox")).toBe("layout");
    expect(detail("menu")).toBe("layout");
  });

  it.each(["[[open menu to @1]]", "[[open menu to pa@1]]"])("%s offers the layouts joined to `menu`, and nothing else", (line) => {
    const { labels, detail } = labelsAfter(line);
    expect(labels).toEqual(["pause"]);
    expect(detail("pause")).toBe("layout, default");
  });

  it("[[open hud to ]] offers nothing, since `hud` shows no layout", () => {
    expect(labelsAfter("[[open hud to @1]]").labels).toEqual([]);
  });

  it.each(["[[open menu to ]]@1", "[[open menu ]]@1", "[[open menu # to @1]]", "[[open menu # @1]]"])(
    "%s offers neither `to` nor a layout: the caret is past the command's words",
    (line) => {
      const { labels } = labelsAfter(line);
      expect(labels).not.toContain("to");
      expect(labels).not.toContain("pause");
    },
  );

  it.each([
    "[[open menu @1]]",
    "[[open menu u@1]]",
    "[[open menu to pause @1]]",
    "[[open menu settings @1]]",
    "[[close menu @1]]",
    "[[close menu u@1]]",
    "[[clear dialogue @1]]",
    "[[clear dialogue w@1]]",
  ])("%s offers clauses and no picture", (line) => {
    const { labels } = labelsAfter(line);
    expect(labels).toContain("wait");
    expect(labels).not.toContain("BG");
  });

  it.each([
    ["[[open menu @1]]", true],
    ["[[open menu t@1]]", true],
    ["[[open hud @1]]", false],
    ["[[close menu @1]]", false],
    ["[[clear menu @1]]", false],
    ["[[open menu to pause @1]]", false],
    ["[[open menu using fade @1]]", false],
  ])("%s offers `to`: %s", (line, offered) => {
    expect(labelsAfter(line).labels.includes("to")).toBe(offered);
  });

  it("after a path, the clauses are offered", () => {
    expect(labelsAfter("[[open menu to pause @1]]").labels).toEqual(expect.arrayContaining(["using", "with", "over", "wait"]));
  });

  it("`navigate` is not offered as a command", () => {
    const { labels } = labelsAfter("[[@1]]");
    expect(labels).toContain("open");
    expect(labels).not.toContain("navigate");
  });

  it("[[show ]] still offers picture layers", () => {
    const { labels } = labelsAfter("[[show @1]]");
    expect(labels).toEqual(expect.arrayContaining(["backdrop", "portrait"]));
    expect(labels).not.toContain("hud");
  });
});
