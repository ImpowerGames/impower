import { describe, expect, test } from "vitest";
import { compileProject, labelsAt } from "./completionHarness";

const PROJECT = `layout home {
  home_page { text "Home" }
}

replace component card {
  body { caption }
}

scene start
end
`;

const program = compileProject(PROJECT);

const KEYWORDS = [
  "layout",
  "component",
];

describe("completion in a compiled project's layout and component bodies", () => {
  test.each(KEYWORDS)(
    "a %s body offers elements and components at the root and inside blocks",
    (keyword) => {
      for (const body of [
        `${keyword} hud {\n  @0\n}\n`,
        `${keyword} hud {\n  te@0\n}\n`,
        `${keyword} hud {\n  row {\n    te@0\n  }\n}\n`,
        `${keyword} hud {\n  row.entry { te@0 }\n}\n`,
        `${keyword} hud {\n  row { text "x"; @0 }\n}\n`,
      ]) {
        const labels = labelsAt(`${PROJECT}\n${body}`, { program });
        expect(labels, body).toContain("text");
        expect(labels, body).toContain("home_page");
        expect(labels, body).toContain("caption");
        expect(labels, body).toContain("card");
      }
    },
  );

  test("an element with the name of a layout is not offered, and one with the name of a component is", () => {
    const text = `${PROJECT}
layout desk {
  home
  textbox { lamp { home_page } }
  card
}
`;
    for (const keyword of KEYWORDS) {
      const labels = labelsAt(`${text}\n${keyword} hud {\n  @0\n}\n`, { program: compileProject(text) });
      expect(labels).toEqual(expect.arrayContaining(["lamp", "home_page", "card"]));
      expect(labels).not.toContain("home");
      expect(labels).not.toContain("textbox");
    }
  });

  test("a class offers no name of a layout, a component or a built-in element", () => {
    for (const typed of ["row.@0", "row.ca@0", "row.ho@0", "row.bu@0"]) {
      const labels = labelsAt(`${PROJECT}\nlayout hud {\n  ${typed}\n}\n`, { program });
      for (const name of ["home", "card", "main", "button", "portrait"]) {
        expect(labels, typed).not.toContain(name);
      }
    }
  });

  test("an element's property value offers no elements", () => {
    const labels = labelsAt(`${PROJECT}\nlayout hud {\n  row #gap=@0\n}\n`, {
      program,
    });
    expect(labels).not.toContain("home_page");
  });
}, 120000);
