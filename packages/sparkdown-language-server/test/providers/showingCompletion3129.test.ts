// @vitest-environment node
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler/classes/SparkdownCompiler";
import { beforeAll, describe, expect, it } from "vitest";
import { complete } from "./completionHarness";

const MAIN = "file:///proj/main.sd";

const compile = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: MAIN, name: "main", type: "script", ext: "sd", text, languageId: "sparkdown", version: 1 }] as never,
  });
  return compiler.compile({ textDocument: { uri: MAIN } }).program!;
};

const messages = (text: string) =>
  (compile(text).diagnostics?.[MAIN] ?? []).map((d: any) =>
    typeof d.message === "string" ? d.message : d.message.value,
  );

beforeAll(() => {
  compile("define style.box {\n}\n");
}, 60_000);

describe("@showing is offered beside @show (#3129)", () => {
  it("offers @showing(...) at @sho with the hover's documentation", () => {
    const { items, labels } = complete("define style.box {\n  (@sho@1\n}\n");
    expect(labels).toEqual(expect.arrayContaining(["@show", "@showing(…)"]));
    const showing = items.find((item) => item.label === "@showing(…)");
    expect((showing?.textEdit as { newText: string }).newText).toBe("@showing($0)) {  }");
    expect((showing?.documentation as { value: string }).value).toContain(
      "`@showing(name)` applies while a layout or an element named `name` is on screen",
    );
  });
});

describe("@show(name) points to @showing(name) (#3129)", () => {
  it("names @showing(action) in the hint", () => {
    const warning = messages("define style.box {\n  (@show(action)) {\n    opacity = 1\n  }\n}\n").find((m) =>
      m.startsWith("`@show` takes no arguments"),
    );
    expect(warning).toBe(
      "`@show` takes no arguments, so this block never applies\n> Write `@showing(action)` to apply while `action` is on screen, or remove the parentheses after `@show`",
    );
  });

  it("keeps a name's @ alternates in the hint", () => {
    const warning = messages("define style.box {\n  (@show(menu@pause)) {\n    opacity = 1\n  }\n}\n").find((m) =>
      m.startsWith("`@show` takes no arguments"),
    );
    expect(warning).toBe(
      "`@show` takes no arguments, so this block never applies\n> Write `@showing(menu@pause)` to apply while `menu@pause` is on screen, or remove the parentheses after `@show`",
    );
  });

  it.each(["@showing", "@showing: action"])("asks for parentheses after %s", (state) => {
    const warning = messages(`define style.box {\n  (${state}) {\n    opacity = 1\n  }\n}\n`).find((m) =>
      m.startsWith("`@showing`"),
    );
    expect(warning).toBe(
      "`@showing` needs its arguments in parentheses right after it, so this block never applies\n> e.g. `@showing(…)`, with no space before `(`",
    );
  });

  it("keeps the plain hint for @hide()", () => {
    const warning = messages("define style.box {\n  (@hide()) {\n    opacity = 1\n  }\n}\n").find((m) =>
      m.startsWith("`@hide` takes no arguments"),
    );
    expect(warning).toBe("`@hide` takes no arguments, so this block never applies\n> Remove the parentheses after `@hide`");
  });
});
