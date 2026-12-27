import { describe, expect, test } from "vitest";
import { askSparkdown } from "./luauCompletions";
import { inScene, livingSession, reports, STRICT } from "./typeReports";
import { compilerOf, lines, MAIN } from "./undeclaredPropertyReports";
import { compileTyped } from "./compiledTypes";

const LIMIT = 240_000;

const KINDS = lines(
  "define item {",
  "  sharpness = 1",
  "}",
  "define item.sword {}",
  "define char {",
  "  age = 1",
  "}",
  "define char.bob {}",
  "define bare {",
  "  a = 1",
  "}",
  "define pair {",
  "  a = 1",
  "}",
  "define pair.p {}",
  "define pair.q {}",
  "define trio {",
  "  a = 1",
  "}",
  "define trio.p {}",
  "define trio.q {}",
  "define trio.r {}",
  "define recipe {",
  "  make = 1",
  "  value = 2",
  "}",
  "define recipe.soup {}",
  "define word {",
  "  x = 1",
  "}",
  "define word.make {}",
  "define word.value {}",
);

const START = lines("scene start", "  A coin.", "end");
const inFunction = (...body: string[]) => lines("function probe(a)", ...body.map((line) => `  ${line}`), "end") + START;

const missing = (value: string, given: string, wanted: string, fields: string) => `${value}: Table type '${given}' not compatible with type '${wanted}' because the former is missing ${fields}`;
const OPEN = "{ [string]: any }";

const messagesOf = async (text: string): Promise<string[]> => {
  const { program } = await compileTyped(compilerOf({ [MAIN]: text }), MAIN);
  return (program.diagnostics?.[MAIN] ?? []).filter(({ code }) => !/Unused$/.test(String(code))).map(({ message }) => (typeof message === "string" ? message : message.value));
};

const fieldsMissing = async (given: string, wanted: string): Promise<string[]> => {
  const [message = "", ...more] = await messagesOf(STRICT + KINDS + inFunction(`local x: ${wanted} = ${given}`, "return x"));
  expect(more).toEqual([]);
  return [/ is missing fields? (.*)$/.exec(message)?.[1] ?? message];
};

const sorted = (list: string) => list.match(/'[^']*'/g)!.sort();

describe("a warning about a table names only fields a script can write (I-4453)", { timeout: LIMIT }, () => {
  test.each<[string, string, string]>([
    ["typeof(item)", "{}", OPEN],
    ["typeof(item)", "{ nope = 1 }", "{ [string]: any, nope: number }"],
    ["typeof(item) | number", "{}", "{  }"],
    ["typeof(item)?", "{}", "{  }"],
  ])("local x: %s = %s lacks the definition alone", async (wanted, value, given) => {
    const expected = [missing(value, given, "typeof(item)", "field 'sword'")];
    expect(await reports(STRICT + KINDS + inFunction(`local x: ${wanted} = ${value}`, "return x"))).toEqual(expected);
    expect(await reports(STRICT + KINDS + inScene(`& local x: ${wanted} = ${value}`))).toEqual(expected);
    expect(await reports(KINDS + inFunction(`local x: ${wanted} = ${value}`, "return x"))).toEqual([]);
  });

  test("an argument, an assigned value, a returned value and a table in a table", async () => {
    const lacks = (value: string) => missing(value, OPEN, "typeof(item)", "field 'sword'");
    const take = lines("function take(x: typeof(item))", "  return x", "end");
    expect(await reports(STRICT + KINDS + take + inFunction("take({})"))).toEqual([lacks("{}")]);
    expect(await reports(STRICT + KINDS + inFunction("local x: typeof(item) = item", "x = {}", "return x"))).toEqual([lacks("{}")]);
    expect(await reports(STRICT + KINDS + inFunction("local f: () -> typeof(item) = function() return {} end", "return f"))).toEqual([lacks("{}")]);
    expect(await reports(STRICT + KINDS + inFunction("local x: { typeof(item) } = { {} }", "return x"))).toEqual([lacks("{}")]);
  });

  test("a table that lacks no definition is not reported", async () => {
    expect(await reports(STRICT + KINDS + inFunction("local x: typeof(item) = { sword = item.sword }", "return x"))).toEqual([]);
    expect(await reports(STRICT + KINDS + inFunction("local x: typeof(bare) = {}", "return x"))).toEqual([]);
    expect(await reports(STRICT + KINDS + inFunction("local x: typeof(item) = { sword = 5 }", "return x"))).toEqual(["5: Expected this to be 'item', but got 'number'"]);
  });

  test("two fields and three are listed in Luau's words", async () => {
    const [two] = await fieldsMissing("{}", "typeof(pair)");
    expect(two).toMatch(/^'[pq]', and '[pq]'$/);
    expect(sorted(two!)).toEqual(["'p'", "'q'"]);
    const [three] = await fieldsMissing("{}", "typeof(trio)");
    expect(three).toMatch(/^'[pqr]', '[pqr]', and '[pqr]'$/);
    expect(sorted(three!)).toEqual(["'p'", "'q'", "'r'"]);
  });

  test("properties and definitions called `make` and `value` are named", async () => {
    expect(sorted((await fieldsMissing("{}", "recipe"))[0]!)).toEqual(["'make'", "'value'"]);
    expect(await fieldsMissing("{ make = 1 }", "recipe")).toEqual(["'value'"]);
    expect(await fieldsMissing("{}", "typeof(recipe)")).toEqual(["'soup'"]);
    expect(sorted((await fieldsMissing("{}", "typeof(word)"))[0]!)).toEqual(["'make'", "'value'"]);
    expect(await fieldsMissing("{ make = word.make }", "typeof(word)")).toEqual(["'value'"]);
    expect(await reports(STRICT + KINDS + inFunction("local x: typeof(word) = { make = word.make, value = word.value }", "return x"))).toEqual([]);
  });
});

describe("the reasons of a mismatch name only fields a script can write (I-4453)", { timeout: LIMIT }, () => {
  const assigned = (wanted: string, given: string, ...before: string[]) => messagesOf(STRICT + KINDS + inFunction(...before, `local x: ${wanted} = ${given}`, "return x"));
  const mismatch = (wanted: string, given: string, reasons: string) => `Expected this to be\n\t'${wanted}'\nbut got\n\t'${given}'${reasons}`;

  test("no reason is left", async () => {
    expect(await assigned("typeof(bare)", "item")).toEqual([mismatch("typeof(bare)", "typeof(item)", "")]);
  });

  test("one reason is left", async () => {
    const reason = "; \nthe indexer result is `any` and property `sword` has type `item`, and `any` is not a subtype of `item`";
    expect(await assigned("typeof(item)", "char")).toEqual([mismatch("typeof(item)", "typeof(char)", reason)]);
  });

  test("several reasons are left, and a definition called `make` is one", async () => {
    const reason = (name: string) => `\n\t * the indexer result is \`any\` and property \`${name}\` has type \`word\`, and \`any\` is not a subtype of \`word\``;
    expect(await assigned("typeof(word)", "item")).toEqual([mismatch("typeof(word)", "typeof(item)", `; \nthis is because ${reason("make")}${reason("value")}`)]);
  });

  test("in the values a function returns", async () => {
    const [message = "", ...more] = await assigned("() -> (typeof(item), number)", "two", "local function two(): (typeof(char), number) return char, 1 end");
    expect(more).toEqual([]);
    expect(message).toMatch(/property `sword` of the 1st return value/);
    expect(message).not.toMatch(/make|value\.|\$default/);
  });
});

describe("a script's type function meets only the names a script can write (I-4453)", { timeout: LIMIT }, () => {
  const USES = lines(
    "type function keys(t)",
    "  local all = nil",
    "  for key in t:properties() do",
    "    all = if all then types.unionof(all, key) else key",
    "  end",
    "  return all",
    "end",
    "type function flags(t)",
    "  local made = types.newtable()",
    "  for key in t:properties() do",
    "    made:setproperty(key, types.boolean)",
    "  end",
    "  return made",
    "end",
    "type function same(t)",
    "  return t",
    "end",
    "type function say(t)",
    "  for key in t:properties() do",
    "    print(key:value())",
    "  end",
    "  return types.number",
    "end",
    "type function fail(t)",
    "  local names = {}",
    "  for key in t:properties() do",
    "    table.insert(names, key:value())",
    "  end",
    "  error(table.concat(names, ','))",
    "end",
  );
  const given = (type: string, value: string) => messagesOf(STRICT + KINDS + USES + inFunction(`local x: ${type} = ${value}`, "return x"));

  test("a type made from the names holds no other", async () => {
    expect(await given("keys<typeof(item)>", "5")).toEqual(["Expected this to be '\"sword\"', but got 'number'"]);
    expect(await given("keys<typeof(word)>", "5")).toEqual(["Expected this to be '\"make\" | \"value\"', but got 'number'"]);
    expect(await given("flags<typeof(item)>", "{ sword = true }")).toEqual([]);
    expect(await given("flags<typeof(word)>", "{ make = true, value = false }")).toEqual([]);
    expect(await given("flags<typeof(word)>", "{ make = true }")).toEqual([missing("", "{ make: boolean }", "{ make: boolean, value: boolean }", "field 'value'").slice(2)]);
  });

  test("a type given back prints no other", async () => {
    expect(await given("same<typeof(item)>", "5")).toEqual(["Expected this to be '{ [string]: any, read sword: { sharpness: number }, write sword: any }', but got 'number'"]);
  });

  test("what it prints and the error it raises hold no other", async () => {
    expect(await given("say<typeof(item)>", "5")).toEqual(["sword"]);
    const failed = (await given("fail<typeof(item)>", "5")).join("\n");
    expect(failed).toMatch(/errored at runtime: .*: sword$/m);
    expect(failed).not.toMatch(/make|value/);
  });
});

test("an edit in a living session gives what a new checker gives (I-4453)", { timeout: LIMIT }, async () => {
  const session = livingSession({ [MAIN]: STRICT + KINDS + inFunction("local x: typeof(item) = {}", "return x") });
  const lacks = (fields: string) => [missing("{}", OPEN, "typeof(item)", fields)];
  expect((await session.step()).found).toEqual(lacks("field 'sword'"));
  session.edit(MAIN, "define item.sword {}", "define item.make {}");
  expect((await session.step()).found).toEqual(lacks("field 'make'"));
  session.edit(MAIN, "define item.make {}\n", "");
  expect((await session.step()).found).toEqual([]);
});

describe("the completions of a kind's keys are the ones a script can write (I-4453)", { timeout: LIMIT }, () => {
  const keysAt = async (header: string, body: string) => {
    const answer = await askSparkdown(header + KINDS + body);
    if (answer.status !== "ok") throw new Error(JSON.stringify(answer));
    return answer.entries.filter(({ kind }) => kind === "string" || kind === "property").map(({ name, kind, type }) => [name, kind, type]);
  };
  const places = (form: string) => [lines("function probe(a)", `  return ${form}`, "end"), inScene(`& local k = ${form}`)];

  test.each<[string, [string, string, string][]]>([
    ['item["¦', [['"sword"', "string", '"sword" | string']]],
    ["item['¦", [['"sword"', "string", '"sword" | string']]],
    ["item[¦]", [['"sword"', "string", '"sword" | string']]],
    ['item["¦"]', [["sword", "property", "item"]]],
    ["item['¦']", [["sword", "property", "item"]]],
    ["item[¦", []],
    ['word["¦"]', [["make", "property", "word"], ["value", "property", "word"]]],
    ["word[¦]", [['"make"', "string", '"make" | "value" | string'], ['"value"', "string", '"make" | "value" | string']]],
    ['bare["¦"]', []],
    ["bare[¦]", []],
    ['recipe.soup["¦"]', [["make", "property", "number"], ["value", "property", "number"]]],
  ])("%s", async (form, expected) => {
    for (const header of ["", STRICT]) for (const body of places(form)) expect(await keysAt(header, body)).toEqual(expected);
  });

  test("the keys of a table that has the kind's type", async () => {
    expect(await keysAt(STRICT, inFunction('local x: typeof(item) = { ["¦"] = 1 }', "return x"))).toEqual([["sword", "property", "item"]]);
  });
});
