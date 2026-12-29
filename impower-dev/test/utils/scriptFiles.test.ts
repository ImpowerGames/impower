import { describe, expect, it } from "vitest";
import { globToRegex } from "@impower/jsonrpc/src/common/utils/globToRegex";
import {
  isScriptExtension,
  isScriptPath,
  SCRIPT_FILES_GLOB,
  scriptFilesGlob,
  setScriptFiles,
} from "../../src/modules/spark-editor/utils/scriptFiles";
import WorkspaceConfiguration from "../../src/modules/spark-editor/workspace/WorkspaceConfiguration";

describe("script file typing", () => {
  it("types .sd and .sdm files as scripts and nothing else", () => {
    expect(isScriptExtension("sd")).toBe(true);
    expect(isScriptExtension("sdm")).toBe(true);
    expect(isScriptExtension("lua")).toBe(false);
    expect(isScriptExtension("png")).toBe(false);
    expect(isScriptExtension("")).toBe(false);
  });

  it("types a path by its basename's extension", () => {
    expect(isScriptPath("main.sd")).toBe(true);
    expect(isScriptPath("scripts/lib/util.sdm")).toBe(true);
    expect(isScriptPath("file://proj/scripts/util.sdm")).toBe(true);
    expect(isScriptPath("assets/hero.png")).toBe(false);
    expect(isScriptPath("assets/sdm")).toBe(false);
    expect(isScriptPath("notes.sdm/readme.txt")).toBe(false);
    expect(isScriptPath(".sdm")).toBe(false);
  });

  it("follows the configured script endings, in any case, and falls back to sd and sdm when none are left", () => {
    try {
      setScriptFiles("*.{sd,sdm,story}");
      expect(isScriptPath("scripts/chapter.STORY")).toBe(true);
      expect(scriptFilesGlob.value).toBe("*.{sd,sdm,story}");
      setScriptFiles("*.{story}");
      expect(isScriptExtension("sd")).toBe(false);
      expect(isScriptExtension("story")).toBe(true);
      setScriptFiles("*.{sd,luau}");
      expect(isScriptPath("scripts/helpers.luau")).toBe(false);
      expect(scriptFilesGlob.value).toBe("*.{sd}");
      setScriptFiles("");
      expect(scriptFilesGlob.value).toBe(SCRIPT_FILES_GLOB);
      expect(isScriptExtension("story")).toBe(false);
    } finally {
      setScriptFiles(SCRIPT_FILES_GLOB);
    }
  });

  it("types the workspace configuration's script files with the shared glob, which matches .sd and .sdm", () => {
    expect(new WorkspaceConfiguration().settings.scriptFiles).toBe(
      SCRIPT_FILES_GLOB,
    );
    const pattern = globToRegex(SCRIPT_FILES_GLOB);
    expect(pattern.test("file://proj/scripts/util.sdm")).toBe(true);
    expect(pattern.test("file://proj/main.sd")).toBe(true);
    expect(pattern.test("file://proj/assets/hero.png")).toBe(false);
  });
});
