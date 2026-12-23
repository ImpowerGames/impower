import { describe, expect, test } from "vitest";
import { compileProject, complete } from "./completionHarness";

const PROJECT = `component card {
  body { caption }
}

scene start
end
`;

const program = compileProject(PROJECT);

const assigns = (source: string) =>
  complete(source, { program })
    .items.filter((item) => /^\s*[\w-]+\s*[=:]\s/.test(String(item.insertText ?? item.label)) || /\s=\s/.test(String(item.insertText ?? "")))
    .map((item) => String(item.label));

describe("completion in a tree body offers no `name = ` line (I-3310)", () => {
  test.each([
    ["view", "layout"],
    ["component", "component"],
    ["screen", "screen"],
  ])("a %s body", (_kind, keyword) => {
    for (const body of [
      `${keyword} hud {\n  @0\n}\n`,
      `${keyword} hud {\n  te@0\n}\n`,
      `${keyword} hud {\n  image@0\n}\n`,
      `${keyword} hud {\n  row {\n    te@0\n  }\n}\n`,
      `${keyword} hud {\n  row {\n    image@0\n  }\n}\n`,
      `${keyword} hud {\n  row { text "x"; @0 }\n}\n`,
      `${keyword} hud {\n  stage {\n    backdrop {\n      @0\n    }\n  }\n}\n`,
    ]) {
      expect(assigns(`${PROJECT}\n${body}`), body).toEqual([]);
    }
  });
});
