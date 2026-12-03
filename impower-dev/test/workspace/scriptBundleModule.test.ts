import type { FileData } from "@impower/spark-editor-protocol/src/types";
import { describe, expect, it } from "vitest";
import { bundleScripts } from "../../src/modules/spark-editor/workspace/utils/scriptBundle";

const PROJECT = "proj";
const ROOT = `file://${PROJECT}/`;

const rel = (uri: string) => (uri.startsWith(ROOT) ? uri.slice(ROOT.length) : uri);

const mk = (relativePath: string, text: string): FileData => {
  const base = relativePath.split("/").slice(-1)[0]!;
  const dot = base.lastIndexOf(".");
  const name = dot >= 0 ? base.slice(0, dot) : base;
  const ext = dot >= 0 ? base.slice(dot + 1) : "";
  return {
    uri: ROOT + relativePath,
    name,
    ext,
    type: "script",
    src: "",
    version: 0,
    languageId: "sparkdown",
    text,
  } as FileData;
};

describe("scriptBundle", () => {
  it("keeps nested paths with the same basename distinct in the exported screenplay", () => {
    const files = [
      mk("main.sd", "MAIN"),
      mk("chapters/intro.sd", "CH INTRO"),
      mk("extras/intro.sd", "EX INTRO"),
      mk(".textRevisionId", "old metadata"),
    ];
    expect(bundleScripts(files, "main.sd", rel)).toBe(
      "MAIN\n\n//// chapters/intro.sd ////\n\nCH INTRO\n\n//// extras/intro.sd ////\n\nEX INTRO",
    );
  });

  it("exports a main-only project", () => {
    expect(bundleScripts([mk("main.sd", "ONLY MAIN")], "main.sd", rel)).toBe("ONLY MAIN");
  });
});
