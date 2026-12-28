// @vitest-environment node
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { beforeAll, describe, expect, it } from "vitest";
import { complete } from "./completionHarness";
import { coded, isCoded, reportText } from "@impower/sparkdown/test/reportText";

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
    reportText(d),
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
      isCoded(m, "layer-in-show-state"),
    );
    expect(warning).toBe(
      coded("layer-in-show-state", { layer: "action" }),
    );
  });

  it("keeps a name's @ alternates in the hint", () => {
    const warning = messages("define style.box {\n  (@show(menu@pause)) {\n    opacity = 1\n  }\n}\n").find((m) =>
      isCoded(m, "layer-in-show-state"),
    );
    expect(warning).toBe(
      coded("layer-in-show-state", { layer: "menu@pause" }),
    );
  });

  it.each(["@showing", "@showing: action"])("asks for parentheses after %s", (state) => {
    const warning = messages(`define style.box {\n  (${state}) {\n    opacity = 1\n  }\n}\n`).find((m) =>
      isCoded(m, "missing-state-arguments"),
    );
    expect(warning).toBe(
      coded("missing-state-arguments", { state: "showing" }),
    );
  });

  it("keeps the plain hint for @hide()", () => {
    const warning = messages("define style.box {\n  (@hide()) {\n    opacity = 1\n  }\n}\n").find((m) =>
      isCoded(m, "arguments-on-plain-state"),
    );
    expect(warning).toBe(coded("arguments-on-plain-state", { state: "hide" }));
  });
});
