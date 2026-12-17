// @vitest-environment node
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler/classes/SparkdownCompiler";
import { beforeAll, describe, expect, it } from "vitest";

const MAIN = "file:///proj/main.sd";

const LAYOUTS = `layout hud {
  frame {
    text = HUD
  }
}
`;

const compile = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: MAIN, name: "main", type: "script", ext: "sd", text, languageId: "sparkdown", version: 1 }] as never,
  });
  return compiler.compile({ textDocument: { uri: MAIN } }).program!;
};

beforeAll(() => {
  compile(LAYOUTS);
}, 60_000);

const keyed = (selector: string) => `${LAYOUTS}
define style.frame {
  (${selector}) {
    opacity = 1
  }
}
`;

const keyword = (selector: string) => `${LAYOUTS}
style frame {
  ${selector} {
    opacity = 1
  }
}
`;

const warnings = (selector: string, code: string, source = keyed) =>
  (compile(source(selector)).diagnostics?.[MAIN] ?? [])
    .filter((d: any) => d.code === code)
    .map((d: any) => ({
      message: typeof d.message === "string" ? d.message : d.message.value,
      line: d.range.start.line,
      from: d.range.start.character,
      to: d.range.end.character,
    }));

const listWarning = (selector: string, written: string, consequence = "this block never applies") => {
  const from = 3 + selector.indexOf(written);
  return {
    message: `\`${/^@[\w-]+/.exec(written)![0]}\` is not on every selector of this comma list, so ${consequence}.\n> Write each selector of the list as its own key`,
    line: 7,
    from,
    to: from + written.length,
  };
};

describe("a comma list whose selectors hold different at-rule states is reported on each at-rule state (#2785)", () => {
  it.each([
    ["@hovered, @media (min-width: 1px)", ["@media (min-width: 1px)"]],
    ["@hovered @container_size(sm), @focused", ["@container_size(sm)"]],
    ["@hovered @container_size(sm), text", ["@container_size(sm)"]],
  ])("%s", (selector, written) => {
    expect(warnings(selector, "at-rule-list")).toEqual(written.map((w) => listWarning(selector, w)));
  });

  it.each([
    ["@theme(dark), @hovered", ["@theme(dark)"]],
    ["@theme(dark), @theme(light)", ["@theme(dark)", "@theme(light)"]],
  ])("says the screen preview drops %s, whose selectors hold different @theme states", (selector, written) => {
    expect(warnings(selector, "at-rule-list")).toEqual(
      written.map((w) => listWarning(selector, w, "the screen preview drops this block")),
    );
  });

  it.each([
    "@hovered @media (min-width: 1px)",
    "@media (min-width: 1px) @hovered",
    "@hovered @theme(dark)",
    "@media (min-width: 1px)",
    "@hovered, @focused",
    "@hovered @container_size(sm), @focused @container_size(640px)",
    "@hovered @screen_size(sm) @screen_size(sm), @focused @screen_size(sm)",
  ])("does not warn on %s", (selector) => {
    expect(warnings(selector, "at-rule-list")).toEqual([]);
  });
});

const queryListWarning = (selector: string, state: string, consequence = "this block never applies", column = 3) => {
  const from = column + selector.indexOf(`@${state} `);
  return {
    message: `\`@${state}\` lists queries with a comma beside a selector or state, so ${consequence}.\n> Nest the blocks, as in \`(@${state} (…), (…)) { (@hovered) { … } }\`, or write each query as its own key`,
    line: 7,
    from,
    to: column + selector.length,
  };
};

describe("a raw at-rule that lists queries with a comma beside a selector or state is reported on the at-rule (#2785)", () => {
  it.each([
    ["@hovered @media (min-width: 1px), print", "media"],
    ["@media (min-width: 1px), @hovered", "media"],
    ["@media (min-width: 1px), (min-width: 2px) @hovered", "media"],
    ["@hovered @media (min-width: 1px), text", "media"],
    ["@hovered @media (min-width: 1px), text @focused", "media"],
    ["@hovered @media (min-width: 1px), #selected", "media"],
    ["@hovered @media (min-width: 1px), :focus", "media"],
    ["@hovered @media (min-width: 1px), [selected]", "media"],
    ["@hovered @media (min-width: 1px), frame :is(:not(.absent)) @focused", "media"],
    ["@hovered @media (min-width: 1px), frame :is(@focused)", "media"],
    ["@hovered @media (min-width: 1px), text.headline", "media"],
    ["@hovered @media (min-width: 1px), @focused @media (min-width: 2px)", "media"],
    ["@hovered @media (min-width: 1px), @focused @media (min-width: 1px)", "media"],
    ["frame @container (min-width: 1px), sidebar (min-width: 2px)", "container"],
    ['@hovered @container style(--mode: dark), style(--mode: "@night")', "container"],
    ["@showing(hud) @media (min-width: 1px), print", "media"],
    ["@media (min-width: 1px), print @theme(dark)", "media"],
  ])("%s", (selector, state) => {
    expect(warnings(selector, "at-rule-query-list")).toEqual([queryListWarning(selector, state)]);
  });

  it.each([["@hovered @media (foo: url(foo\\(bar)), print", "media"]])("%s", (selector, state) => {
    expect(warnings(selector, "at-rule-query-list", keyword)).toEqual([queryListWarning(selector, state, undefined, 2)]);
  });

  it.each([
    "@media (min-width: 1px), print",
    "@media (min-width: 1px), speech",
    "@media (min-width: 1px), text",
    '@container style(--mode: dark), style(--mode: "@night")',
    "@container card (min-width: 1px), sidebar (min-width: 2px)",
    "@layer base, theme",
  ])("does not warn on %s, which holds only the at-rule", (selector) => {
    expect(warnings(selector, "at-rule-query-list")).toEqual([]);
    expect(warnings(selector, "at-rule-list")).toEqual([]);
  });

  it.each([
    '@container style(--mode: dark), style(--label: ")@night")',
    "@media (min-width: 1px), (foo: url(x\\)\\)@hovered))",
  ])("does not warn on %s, which holds only the at-rule", (selector) => {
    expect(warnings(selector, "at-rule-query-list", keyword)).toEqual([]);
    expect(warnings(selector, "at-rule-list", keyword)).toEqual([]);
  });

  const allDiagnostics = (selector: string) =>
    (compile(keyed(selector)).diagnostics?.[MAIN] ?? [])
      .filter((d: any) => d.range.start.line === 7)
      .map((d: any) => ({
        code: d.code,
        message: typeof d.message === "string" ? d.message : d.message.value,
      }));

  it.each([
    "@media (min-width: 1px), print @variant(shout)",
    "@media (min-width: 1px), print @speaker(bunny)",
    "@media (min-width: 1px), print @showing(hud)",
  ])("gives %s one warning, the query list's", (selector) => {
    expect(allDiagnostics(selector).map(({ code }) => code)).toEqual(["at-rule-query-list"]);
  });

  it("keeps the warning on a game-wide state written inside a group of a refused query list", () => {
    expect(allDiagnostics("@media (min-width: 1px), print @is(@variant(shout))").map(({ code }) => code).sort()).toEqual([
      "at-rule-query-list",
      "showing-position",
    ]);
  });

  it("warns on a state beside an at-rule in a key with a backslash the block header reads on its own", () => {
    const [warning] = warnings("@hovered @media (min-width: 1px)\\= print", "at-rule-escape");
    expect(warning?.message).toBe(
      "`@media` sits beside a selector or state in a key with a backslash before `=`, which a block header does not read as an escape, so this block never applies.\n> Nest the blocks, as in `(@media …) { (@hovered) { … } }`, or write the key without that backslash",
    );
  });

  it.each([
    "@media (min-width: 1px), (foo: url(x\\)\\)@hovered))",
    "@hovered @media (foo: url(foo\\(bar)), print",
  ])("reads the escaped parentheses in %s as text, not as a group", (selector) => {
    const all = (compile(keyword(selector)).diagnostics?.[MAIN] ?? []).map((d: any) => (typeof d.message === "string" ? d.message : d.message.value));
    expect(all.filter((message: string) => message.includes("Missing ')'"))).toEqual([]);
  });
});

describe("a state written after an at-rule's condition is checked as a state (#2785)", () => {
  const messages = (selector: string) =>
    (compile(keyed(selector)).diagnostics?.[MAIN] ?? []).map((d: any) => ({
      code: d.code,
      message: typeof d.message === "string" ? d.message : d.message.value,
    }));

  it.each([
    ["@media (min-width: 1px) @showing(missing)", "showing-name"],
    ["@supports (display: grid) @showing(missing)", "showing-name"],
    ["@scope (frame) @showing(missing)", "showing-name"],
  ])("%s warns on the name as it does before the condition", (selector, code) => {
    expect(messages(selector).filter((d) => d.code === code)).toHaveLength(1);
    expect(messages(selector.replace(/^(.*?) (@showing\(missing\))$/, "$2 $1")).filter((d) => d.code === code)).toHaveLength(1);
  });

  it("warns on an unknown state after the condition", () => {
    expect(messages("@media (min-width: 1px) @hoverd").filter((d) => d.message.includes("`@hoverd` is not a known state"))).toHaveLength(1);
  });
});

describe("@showing beside an at-rule state is accepted (#2785)", () => {
  it.each(["@showing(hud) @media (min-width: 1px)", "@media (min-width: 1px) @showing(hud)", "@showing(hud) @container_size(sm) @hovered"])(
    "does not warn on %s",
    (selector) => {
      expect(warnings(selector, "showing-position")).toEqual([]);
    },
  );
});
