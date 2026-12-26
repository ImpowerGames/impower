import { describe, expect, test } from "vitest";
import { FastTier } from "../../src/compiler/documents/FastTier";
import { SYNTAX_ERROR_CODE, TOP_LEVEL_STATEMENT_CODE } from "../../src/compiler/types/diagnosticTypes";
import { BUILTINS_PRELUDE_URI } from "../../src/compiler/builtins/preludeTypes";

const USER_URI = "file:///proj/main.sd";

function fastTierOf(uri: string, text: string) {
  const tier = new FastTier();
  tier.documents.add({ textDocument: { uri, languageId: "sparkdown", version: 1, text } });
  const found = tier.diagnostics(uri)!;
  return { syntax: found.luauSyntax.length, codes: found.diagnostics.map((d) => d.code) };
}

describe("the fast tier on the builtins prelude", () => {
  test("skips Luau syntax diagnostics that a user script reports", () => {
    const source = ["function broken()", "  local x = = 1", "end", ""].join("\n");
    const user = fastTierOf(USER_URI, source);
    expect(user.syntax).toBeGreaterThan(0);
    expect(user.codes).toContain(SYNTAX_ERROR_CODE);
    const prelude = fastTierOf(BUILTINS_PRELUDE_URI, source);
    expect(prelude.syntax).toBe(0);
    expect(prelude.codes).not.toContain(SYNTAX_ERROR_CODE);
  });

  test("skips lowering diagnostics that a user script reports", () => {
    const source = ["print(1)", ""].join("\n");
    expect(fastTierOf(USER_URI, source).codes).toEqual([TOP_LEVEL_STATEMENT_CODE]);
    expect(fastTierOf(BUILTINS_PRELUDE_URI, source).codes).toEqual([]);
  });
});
