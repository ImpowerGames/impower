import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";
import { main, ROOT } from "../../scripts/diagnostics.mjs";

const HELPER = pathToFileURL(path.join(ROOT, "packages/sparkdown/src/compiler/diagnostics/defineDiagnostics.ts")).href;

const scratch = [];
after(() => scratch.forEach((root) => rmSync(root, { recursive: true, force: true })));

function project(files) {
  const root = mkdtempSync(path.join(os.tmpdir(), "check-diagnostics-"));
  scratch.push(root);
  for (const [file, content] of Object.entries(files)) {
    const target = path.join(root, file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  return root;
}

const table = (entries) => `import { defineDiagnostics } from ${JSON.stringify(HELPER)};\n\nexport default defineDiagnostics(${JSON.stringify(entries)});\n`;

const TAG = { severity: "warning", text: "Unknown tag `<{{tag}}>`. The player removes it from the text." };
const TABLE = "packages/a/src/tags.diagnostics.ts";
const OTHER = "packages/a/src/marks/marks.diagnostics.ts";
const TEST = "packages/a/test/tags.test.ts";

async function run(args, files) {
  const lines = [];
  const print = (line) => lines.push(...line.split("\n"));
  const status = await main(args, { root: project(files), print, printError: print });
  return { status, lines };
}

const check = async (files, ...args) => {
  const { status, lines } = await run(["check", ...args], files);
  return { status, problems: status === 1 ? lines.slice(0, lines.indexOf("")) : lines };
};

const refuses = async (files, expected, ...args) => {
  const { status, problems } = await check(files, ...args);
  assert.equal(status, 1, problems.join("\n"));
  assert.equal(problems.length, expected.length, problems.join("\n"));
  expected.forEach((pattern, i) => assert.match(problems[i], pattern));
};

const passes = async (files, ...args) => {
  const { status, problems } = await check(files, ...args);
  assert.equal(status, 0, problems.join("\n"));
};

test("tables that follow the rules pass, and a table in a test folder is not read", async () => {
  await passes({
    [TABLE]: table({ "unknown-tag": TAG }),
    [OTHER]: table({ "unknown-mark": { severity: "warning", text: "Unknown mark." }, "known-mark": { severity: "error", text: "Unknown mark." } }),
    "packages/a/test/scratch.diagnostics.ts": table({ "unknown-tag": TAG }),
  });
});

test("a code declared twice is refused and names both files", async () => {
  await refuses({ [TABLE]: table({ "unknown-tag": TAG }), [OTHER]: table({ "unknown-tag": { severity: "error", text: "Another text." } }) }, [
    /`unknown-tag` is declared 2 times: packages\/a\/src\/marks\/marks\.diagnostics\.ts, packages\/a\/src\/tags\.diagnostics\.ts/,
  ]);
});

test("two entries with one severity, text and note are refused", async () => {
  await refuses({ [TABLE]: table({ "unknown-tag": TAG }), [OTHER]: table({ "stray-tag": TAG }) }, [
    /`stray-tag` in .*marks\.diagnostics\.ts and `unknown-tag` in .*tags\.diagnostics\.ts have the same severity, text and note/,
  ]);
});

test("two entries that differ only in their note pass", async () => {
  await passes({ [TABLE]: table({ "unknown-tag": TAG, "stray-tag": { ...TAG, note: "The tag opens here." } }) });
});

test("a blank name in another form is refused in the text, the example and the note", async () => {
  const entry = {
    severity: "error",
    text: "`{{tagName}}` and `{{tag-name}}` and `{{ tag }}` and `{{line_first}}`.",
    example: "{{Tag}}",
    note: "`{{tag_}}` is here.",
  };
  await refuses(
    { [TABLE]: table({ "unknown-tag": entry }) },
    ["{{tagName}}", "{{tag-name}}", "{{ tag }}", "{{Tag}}", "{{tag_}}"].map((blank) => new RegExp(`the blank \`${blank}\` is not lower-case words`)),
  );
});

const TAG_TABLE = { [TABLE]: table({ "unknown-tag": TAG, "stray-tag": { severity: "error", text: "`{{tag}}` is stray.", note: "The tag before this one opens here." } }) };

test("a test that quotes a table's text is refused with the test, its line and the code", async () => {
  for (const [quote, code] of [
    ['expect(message).toBe("Unknown tag `<b2>`. The player removes it from the text.");', "unknown-tag"],
    ["expect(message).toBe(`Unknown tag \\`<${tag}>\\`. The player removes it from the text.`);", "unknown-tag"],
    ['expect(message).toContain("The player removes it");', "unknown-tag"],
    ["expect(message).toMatch(/removes it from the text/);", "unknown-tag"],
    ['expect(message).toBe("Unknown tag `<b2>`. The player " + "removes it from the text.");', "unknown-tag"],
    ['expect(message).toBe("`<b2>` is stray.");', "stray-tag"],
    ['expect(lines).toEqual(["1: `<b2>` is stray."]);', "stray-tag"],
    ["expect(note).toBe('The tag before this one opens here.');", "stray-tag"],
  ]) {
    await refuses({ ...TAG_TABLE, [TEST]: `import { x } from "./x";\n${quote}\n` }, [
      new RegExp(`packages/a/test/tags\\.test\\.ts:2 quotes the text of \`${code}\` in packages/a/src/tags\\.diagnostics\\.ts`),
    ]);
  }
});

test("a fixture that quotes a table's text is refused, inside nested JSON too", async () => {
  for (const [code, message] of [
    ["unknown-tag", "Unknown tag `<b2>`. The player removes it from the text."],
    ["stray-tag", "`<b2>` is stray."],
  ]) {
    for (const [file, content] of [
      ["packages/a/test/fixtures/tags.json", JSON.stringify({ at: 1, diagnostics: [JSON.stringify({ value: message })] }, null, 1)],
      ["packages/a/test/__snapshots__/tags.test.ts.snap", `exports[\`tags 1\`] = \`\n"${message.replaceAll("`", "\\`")}"\n\`;\n`],
      ["packages/a/src/tags.test.ts", `const message = ${JSON.stringify(message)};\n`],
    ]) {
      await refuses({ ...TAG_TABLE, [file]: content }, [new RegExp(`quotes the text of \`${code}\``)]);
    }
  }
});

test("a piece of a text inside another message is no quote, and beside a value alone it is one", async () => {
  const files = { [TABLE]: table({ "text-after-end": { severity: "error", text: "Nobody may follow `{{keyword}}` on this street. Send {{text}} home by a quieter road." } }) };
  await passes({ ...files, [TEST]: 'expect(message).toBe("`shop` is a very noisy place: call `Bye.` home by a quieter road.");\n' });
  await refuses({ ...files, [TEST]: 'expect(message).toContain("Send `Bye.` home by a quieter road.");\n' }, [/quotes the text of `text-after-end`/]);
  await refuses({ ...files, [TEST]: 'expect(message).toContain("`Bye.` home by a quieter road.");\n' }, [/quotes the text of `text-after-end`/]);
  await refuses({ ...files, [TEST]: 'expect(message).toBe("Nobody may follow `fin` on this street. Send `Bye.` home by a quieter road.");\n' }, [/quotes the text of `text-after-end`/]);
});

test("a whole text is a quote whatever the length of the value in its blank", async () => {
  const files = {
    [TABLE]: table({
      "failed-start": { severity: "error", text: "This shop raised an alarm: {{raised}}" },
      "lost-parcel": { severity: "error", text: "Nobody can deliver {{parcel}} to the blue door." },
      "late-guest": { severity: "error", text: "`{{guest}}` arrives after the last song." },
      "long-list": { severity: "error", text: "{{names}} are missing from the list." },
    }),
  };
  for (const [quote, code] of [
    ["This shop raised an alarm: attempt to index nil with 'price'", "failed-start"],
    ["3: This shop raised an alarm: attempt to index nil with 'price'", "failed-start"],
    ["Nobody can deliver one very heavy wooden box. It broke. to the blue door.", "lost-parcel"],
    ['Nobody can deliver one very heavy old "oak" box from far away to the blue door.', "lost-parcel"],
    ["Anna, Bert, Carla, Dora and Emil are missing from the list.", "long-list"],
  ]) {
    const refusal = [new RegExp(`quotes the text of \`${code}\``)];
    await refuses({ ...files, [TEST]: `expect(message).toBe(${JSON.stringify(quote)});\n` }, refusal);
    await refuses({ ...files, "packages/a/test/tags.json": JSON.stringify([{ code: "b2", message: quote }]) }, refusal);
  }
  for (const other of [
    "The market closes early today because Nobody can deliver bread.",
    "Whoever sells flowers near `shop` arrives after the last song.",
    "Nobody can deliver flowers while heavy rain keeps falling.",
    "The baker told everyone that This shop raised an alarm: `fire`",
  ]) {
    await passes({ ...files, [TEST]: `expect(message).toBe(${JSON.stringify(other)});\n` });
  }
  const twoMessages = ["Nobody can deliver flowers while heavy rain keeps falling.", "Every cart rolls slowly downhill to the blue door."];
  await passes({ ...files, "packages/a/test/tags.json": JSON.stringify(twoMessages) });
});

const STREETS = {
  [TABLE]: table({
    "lost-street": { severity: "error", text: "Nobody knows a street called `{{path}}`. Perhaps you want one near {{places}}?" },
    "stray-tag": { severity: "error", text: "`<{{tag}}>` is stray." },
  }),
};

test("a regex whose wildcard stands for a value in backticks is a quote", async () => {
  for (const [quote, code] of [
    [String.raw`/Nobody knows a street called .+\. Perhaps you want one near/`, "lost-street"],
    [String.raw`/Nobody knows a street called \w+\. Perhaps you want one near/`, "lost-street"],
    [String.raw`/^Nobody knows a street called .*$/`, "lost-street"],
    [String.raw`/knows a street called .+? here/`, "lost-street"],
    [String.raw`/knows a street called [^.]{1,9}\./`, "lost-street"],
    [String.raw`/knows a street called (?<path>\S+)/`, "lost-street"],
    ["/knows a street called (`.+`)/", "lost-street"],
    ["/knows a street called `?.+`?/", "lost-street"],
    [String.raw`new RegExp("knows a street called \\w+")`, "lost-street"],
    [String.raw`/^.+ is stray\.$/`, "stray-tag"],
  ]) {
    await refuses({ ...STREETS, [TEST]: `expect(message).toMatch(${quote});\n` }, [new RegExp(`tags\\.test\\.ts:1 quotes the text of \`${code}\``)]);
  }
});

test("a regex with a wildcard that matches another message is no quote", async () => {
  for (const pattern of [
    String.raw`/The market gets very noisy after .+\. Perhaps you want one near/`,
    String.raw`/street called .+ near/`,
    String.raw`/it is stray\./`,
    String.raw`/knows a street\.+called/`,
  ]) {
    await passes({ ...STREETS, [TEST]: `expect(message).toMatch(${pattern});\n` });
  }
});

test("a name joined by `_` is one word, and a ported Luau case quotes Luau", async () => {
  const files = { [TABLE]: table({ "removed-size": { severity: "warning", text: "`config.root_text_size` is gone. Set the size of a style instead." } }) };
  await passes({ ...files, [TEST]: 'expect(marked).toEqual(["root_text_size"]);\n' });
  const quote = 'expect(message).toContain("the size of a style");\n';
  await passes({ ...files, "packages/sparkdown/test/luau-conformance/typecheck/TypeInfer.test.ts": quote });
  await refuses({ ...files, "packages/sparkdown/test/luau-conformance/Lint.test.ts": quote }, [/quotes the text of `removed-size`/]);
});

test("a test's own words, its script text and a source file are not quotes", async () => {
  await passes({
    ...TAG_TABLE,
    [OTHER]: table({ "open-list": { severity: "error", text: "Write `define a list {{name}}` here." } }),
    [TEST]: [
      'describe("the player removes it from the text", () => {});',
      'test.each([["b2"]])("the player removes it from the text", () => {});',
      'expect(d).toMatchObject({ code: "unknown-tag", data: { values: { tag: "b2" } } });',
      'compile("define a list");',
      'expect(message).toBe("Unknown tag");',
    ].join("\n"),
    "packages/a/src/tags.ts": 'export const text = "The player removes it from the text.";\n',
  });
});

const LABEL = "The player removes it";

test("a string that only names a test's case is not a quote", async () => {
  for (const source of [
    `test.each([["${LABEL}", 1]])("%s", (_label, n) => { expect(n).toBe(1); });`,
    `test.each([[1, "${LABEL}"]])("%s: %s", (n) => { expect(n).toBe(1); });`,
    `test.each([["${LABEL}", 1]] as const)("%s", (label, n) => { expect(n, label).toBe(1); });`,
    `test.each([{ name: "${LABEL}", n: 1 }])("$name", ({ n }) => { expect(n).toBe(1); });`,
    `test.each([{ name: "${LABEL}", n: 1 }])("$name", (row) => { expect(row.n).toBe(1); });`,
    `test.each(["${LABEL}"])("%s", () => { expect(1).toBe(1); });`,
    `test.for([["${LABEL}", 1]] as const)("%s", ([_label, n], context) => { expect(n).toBe(1); });`,
    `const CASES = [["${LABEL}", 1]];\ndescribe.each(CASES)("%s", (_, n) => { test("runs", () => expect(n).toBe(1)); });`,
    `const CASES = { "${LABEL}": { n: 1 } };\ntest.each(Object.entries(CASES))("%s", (_, { n }) => { expect(n).toBe(1); });`,
    `const CASES = { "${LABEL}": 1 };\nfor (const name of Object.keys(CASES)) test(name, () => {});`,
    `for (const [name, n] of [["${LABEL}", 1]]) test(\`\${name} twice\`, () => { expect(n).toBe(1); });`,
    `for (const { name, n } of [{ name: "${LABEL}", n: 1 }]) expect(n, "at " + name).toBe(1);`,
    `test.each([["${LABEL}", 1]])("%s", (label, n) => { expect.soft(n, label).toBe(1); });`,
    `const label = "${LABEL}";\ntest(label, () => {});`,
    `const name = "${LABEL}";\ntest.each([{ name, n: 1 }])("$name", ({ n }) => { expect(n).toBe(1); });`,
    `describe.each([["${LABEL}", 1]])("%s", (_, n) => { test.each([["b2", 2]])("%s", (_, m) => { expect(n + m).toBe(3); }); });`,
    `test.each([["${LABEL}", [1, 2]]])("%s", (_, items) => { expect(items.map((_, i) => i)).toEqual([0, 1]); });`,
    `test("a", () => { const CASES = [["${LABEL}", 1]]; for (const [name, n] of CASES) expect(n, name).toBe(1); });\ntest("b", () => { const CASES = [1]; expect(CASES).toEqual([1]); });`,
    `const CASES = [["${LABEL}", 1]];\ntest.each(CASES.map(([name, n]) => ({ name, n })))("$name", ({ n }) => { expect(n).toBe(1); });`,
    `const CASES = [["${LABEL}", 1]];\ntest.each(CASES.map((row) => row))("%s", (_, n) => { expect(n).toBe(1); });`,
    `const CASES = [{ name: "${LABEL}", n: 1 }];\ntest.each(CASES.map(function (row) { return [row.name, row.n]; }))("%s", (_, n) => { expect(n).toBe(1); });`,
    `const CASES = [["${LABEL}", 1]];\ntest.each(CASES.flatMap(([name, n]) => [[name, n], [name, n + 1]]))("%s", (_, n) => { expect(n).toBe(1); });`,
    `const CASES = ["${LABEL}"];\ntest.each(CASES.flatMap((name) => name))("%s", () => { expect(1).toBe(1); });`,
    `const CASES = [["${LABEL}", 1]];\nconst OTHERS = [[2]];\ntest.each(CASES.flatMap(([name, n]) => OTHERS.map(([m]) => ({ name, n, m }))))("$name $m", ({ n, m }) => { expect(n + m).toBe(3); });`,
    `const CASES = [["${LABEL}", 1]];\nconst ROWS = CASES.filter(([, n]) => n > 0).map(([name, n], i) => [name, n + i]);\ntest.each(ROWS)("%s", (_, n) => { expect(n).toBe(1); });`,
    `const CASES = { "${LABEL}": 1 };\ntest.each(Object.entries(CASES).map(([name, n]) => ({ name, n })))("$name", ({ n }) => { expect(n).toBe(1); });`,
    `[["${LABEL}", 1]].forEach(([name, n]) => test(name, () => { expect(n, name).toBe(1); }));`,
  ]) {
    await passes({ ...TAG_TABLE, [TEST]: source });
  }
});

test("a snapshot's name is not a quote, and its value on the same line is", async () => {
  const quote = "The tag before this one opens here.";
  const snapshot = (name, value) => ({ ...TAG_TABLE, "packages/a/test/__snapshots__/tags.test.ts.snap": `exports[\`${name} 1\`] = \`"${value}"\`;\n` });
  await passes(snapshot(quote, "b2"));
  await refuses(snapshot("b2", quote), [/tags\.test\.ts\.snap:1 quotes the text of `stray-tag`/]);
});

test("a case's string that the test reads is a quote", async () => {
  for (const source of [
    `test.each([["b2", "${LABEL}"]])("%s", (_label, text) => { expect(message).toContain(text); });`,
    `test.each([["${LABEL}", 1]])("%s", (label, n) => { expect(messages[n]).toContain(label); });`,
    `test.for([["${LABEL}", 1]])("%s", ([label, n]) => { expect(messages[n]).toContain(label); });`,
    `test.each([["${LABEL}", 1]])("%s", (...row) => { expect(message).toContain(row[0]); });`,
    `test.each([["${LABEL}", 1]])("%s", check);`,
    `test.each([{ text: "${LABEL}" }])("$text", ({ text }) => { expect(message).toContain(text); });`,
    `test.each([{ text: "${LABEL}" }])("$text", (row) => { expect(message).toContain(row.text); });`,
    `test.each([{ text: "${LABEL}" }])("$text", ({ ...row }) => { expect(message).toContain(row.text); });`,
    `test.each([["b2", ["${LABEL}"]]])("%s", (_label, texts) => { expect(messages).toEqual(texts); });`,
    `const CASES = [["${LABEL}", 1]];\ntest.each(CASES)("%s", (_, n) => {});\ntest("all", () => { expect(messages).toEqual(CASES.map(([text]) => text)); });`,
    `export const CASES = [["${LABEL}", 1]];\ntest.each(CASES)("%s", (_, n) => {});`,
    `const CASES = [["${LABEL}", 1]];\ntest.each(CASES)("%s", (_, n) => {});\nexport { CASES };`,
    `const text = "${LABEL}";\ntest(text, () => { expect(diagnostic).toMatchObject({ text }); });`,
    `test.each([["${LABEL}", 1]])("%s", (text, n) => { expect(diagnostics[n]).toMatchObject({ text }); });`,
    `test.each([{ text: "${LABEL}" }])("$text", ({ [KEY]: text }) => { expect(message).toContain(text); });`,
    `test.each([["${LABEL}", 1]])("%s", function () { expect(message).toContain(arguments[0]); });`,
    `const CASES = { "${LABEL}": 1 };\ntest.each(Object.entries(CASES))("%s", (text) => { expect(message).toContain(text); });`,
    `for (const text of ["${LABEL}"]) test(text, () => { expect(message).toContain(text); });`,
    `const text = "${LABEL}";\ntest("b2", () => { expect(message).toBe(text); });`,
    `expect(message, "b2").toBe("${LABEL}");`,
    `const CASES = [["${LABEL}", 1]];\ntest.each(CASES.map(([text, n]) => ({ text, n })))("$text", ({ text, n }) => { expect(messages[n]).toContain(text); });`,
    `const CASES = [["${LABEL}", 1]];\ntest.each(CASES.map((row) => row))("%s", (text, n) => { expect(messages[n]).toContain(text); });`,
    `const CASES = [["${LABEL}", 1]];\ntest.each(CASES.flatMap(([text, n]) => [[n, text]]))("%s", (n, text) => { expect(messages[n]).toContain(text); });`,
    `const CASES = ["${LABEL}"];\ntest.each(CASES.flatMap((text) => text))("%s", (text) => { expect(message).toContain(text); });`,
    `const CASES = [["${LABEL}", 1]];\nconst OTHERS = [[2]];\ntest.each(CASES.flatMap(([text]) => OTHERS.map(([m]) => ({ text, m }))))("$text", ({ text, m }) => { expect(messages[m]).toContain(text); });`,
    `const CASES = [["${LABEL}", 1]];\ntest.each(CASES.map(([text, n]) => ({ name: n, found: messages[n].includes(text) })))("$name", ({ found }) => { expect(found).toBe(true); });`,
    `const CASES = [["${LABEL}", 1]];\ntest.each(CASES.filter(([text]) => text === message))("%s", (_, n) => { expect(n).toBe(1); });`,
    `const CASES = [["${LABEL}", 1]];\ntest.each(CASES.filter(([, n]) => n > 0))("%s", (text, n) => { expect(messages[n]).toContain(text); });`,
    `const CASES = [["${LABEL}", 1]];\ntest.each(CASES.map((_row, i, rows) => [i, rows[i][0]]))("%s", (i, text) => { expect(messages[i]).toContain(text); });`,
    `const CASES = [["${LABEL}", 1]];\ntest.each(CASES.map((...args) => args[0]))("%s", (text, n) => { expect(messages[n]).toContain(text); });`,
    `const CASES = [["b2", "${LABEL}"]];\ntest.each(CASES.map((row) => row.map((cell) => cell)))("%s", (_, text) => { expect(message).toContain(text); });`,
    `test.each([Object.values({ a: "b2", b: "${LABEL}" })])("%s", (_, text) => { expect(message).toContain(text); });`,
    `const CASES = [["${LABEL}", 1]];\ntest.each(CASES.map(toCase))("%s", (_, n) => { expect(n).toBe(1); });`,
    `[["${LABEL}", 1]].forEach(([text, n]) => test(text, () => { expect(messages[n]).toContain(text); }));`,
  ]) {
    await refuses({ ...TAG_TABLE, [TEST]: source }, [/tags\.test\.ts:1 quotes the text of `unknown-tag`/]);
  }
});

const worded = (entry) => ({ [TABLE]: table({ "unknown-tag": { severity: "error", ...entry } }) });

test("the wording switch refuses a text that breaks rule 1, 2, 3 or 4, and the check without it does not", async () => {
  for (const [entry, problem] of [
    [{ text: "unknown tag." }, /`unknown-tag` in .* starts with neither a capital letter nor a code span/],
    [{ text: "Unknown tag" }, /has a sentence that ends without a full stop/],
    [{ text: "Unknown tag.\nThe player removes it" }, /has a sentence that ends without a full stop/],
    [{ text: 'Unknown tag "{{tag}}".' }, /quotes script text with quotation marks/],
    [{ text: "Unknown tag '{{tag}}'." }, /quotes script text with quotation marks/],
    [{ text: "Unknown tag. Write a known one, e.g. `<b>`." }, /holds an example outside `example`/],
    [{ text: "Unknown tag.\n> `<b>` is known." }, /holds an example outside `example`/],
    [{ text: "Unknown tag.", example: "<b>\n<i>" }, /holds an example outside `example`, or more than one/],
  ]) {
    await refuses(worded(entry), [problem], "--wording");
    await passes(worded(entry));
  }
  await passes(worded({ text: "`<{{tag}}>` isn't known. The player's text loses it, and `\"x\"` stays.", example: "<b>" }), "--wording");
});

test("the wording switch reads the tables of one folder", async () => {
  const files = { [TABLE]: table({ "unknown-tag": { severity: "error", text: "unknown tag" } }), [OTHER]: table({ "unknown-mark": { severity: "error", text: "Unknown mark." } }) };
  await passes(files, "--wording", "packages/a/src/marks");
  await refuses(files, [/`unknown-tag`.*capital letter/, /`unknown-tag`.*full stop/], "--wording", "packages/a/src");
  const { status, problems } = await check(files, "--wording", "packages/b");
  assert.equal(status, 2);
  assert.match(problems[0], /No \*\.diagnostics\.ts table under packages\/b/);
});

test("list prints a row for each entry and the files that call reportUpstream", async () => {
  const { status, lines } = await run(["list"], {
    [TABLE]: table({ "unknown-tag": { ...TAG, example: "a | b", note: "The tag." } }),
    "packages/a/src/luau.ts": 'export const found = reportUpstream("SyntaxError", "error", message);\n',
    "packages/a/test/luau.test.ts": 'export const found = reportUpstream("SyntaxError", "error", message);\n',
  });
  assert.equal(status, 0);
  assert.deepEqual(lines, [
    "| Code | Severity | Text | Example | Note | File |",
    "| --- | --- | --- | --- | --- | --- |",
    `| \`unknown-tag\` | warning | ${TAG.text} | a \\| b | The tag. | ${TABLE} |`,
    "",
    "Files that call `reportUpstream`:",
    "- packages/a/src/luau.ts",
  ]);
});

test("another argument prints the usage", async () => {
  for (const args of [[], ["lists"], ["list", "x"], ["check", "packages/a"], ["check", "--words"], ["check", "--wording", "a", "b"]]) {
    const { status, lines } = await run(args, {});
    assert.equal(status, 2, args.join(" "));
    assert.equal(lines[0], "Usage:");
  }
});
