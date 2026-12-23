import { describe, expect, test } from "vitest";
import { compileSource } from "./compileSnapshot";

function views(source: string): any {
  const entries = compileSource(source);
  return entries.find((e) => e.block?.sparkle?.views)?.block?.sparkle?.views;
}

describe("an inline custom property", () => {
  test("parses, and does not swallow the props after it", () => {
    const props =
      views(`layout main {
  row #__my_var=4 #gap=12 {
    text "x"
  }
}
`)?.main?.children?.[0]?.props ?? {};
    expect(Object.keys(props).sort()).toEqual(["__my_var", "gap"]);
  });
});
