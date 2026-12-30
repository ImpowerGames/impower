import { expect, test } from "vitest";
import { compileProject, labelsAt } from "./completionHarness";

test.each([
  ["a layout", "layout home {\n  caption { text }\n}\n"],
  ["the layout around the open one", "layout menu {\n  caption { text }\n  slot { home }\n}\n\nlayout home {\n  home_page\n}\n"],
])("an element that %s holds is offered as a write target (I-2736)", (_, layouts) => {
  const project = `${layouts}\nscene start\nend\n`;
  const labels = labelsAt(`${project}\nscene other\n  @ca@0: Hello.\nend\n`, { program: compileProject(project) });
  expect(labels).toContain("caption");
}, 120000);

test("the parts of a built-in component are offered only where a layout uses it (I-3608)", () => {
  const offered = (layouts: string) => {
    const project = `${layouts}\nscene start\nend\n`;
    return labelsAt(`${project}\nscene other\n  (write @0\nend\n`, { program: compileProject(project) }).includes("box");
  };
  expect(offered("")).toBe(false);
  expect(offered("layout home {\n  card { text }\n}\n")).toBe(true);
}, 120000);
