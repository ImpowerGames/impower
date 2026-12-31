import { describe, expect, test } from "vitest";
import { SparkdownDocumentRegistry } from "../../src/compiler/documents/SparkdownDocumentRegistry";
import { LocalBindings } from "../../src/compiler/syntax/localBinding";
import { bodyLocalsOf } from "../../src/compiler/typecheck/bridge/bodyLocals";

const URI = "file:///binding.sd";

function bindingsOf(source: string) {
  const registry = new SparkdownDocumentRegistry(["references"]);
  registry.set({ textDocument: { uri: URI, text: source, version: 1, languageId: "sparkdown" } });
  const bindings = new LocalBindings(
    registry.tree(URI)!,
    (from, to) => source.slice(from, to),
    bodyLocalsOf(registry.tree(URI)!, () => source),
  );
  const offset = (needle: string, occurrence = 1) => {
    let found = -1;
    for (let i = 0; i < occurrence; i++) {
      found = source.indexOf(needle, found + 1);
    }
    if (found < 0) throw new Error(`no occurrence ${occurrence} of ${needle}`);
    return found;
  };
  return {
    offset,
    bindingOf: (needle: string, occurrence = 1) => bindings.bindingOf(offset(needle, occurrence)),
  };
}

describe("LocalBindings · a use's root resolves to the binding in scope (I-1969)", () => {
  test("a parameter binds its name in the function, and declares itself", () => {
    const { bindingOf, offset } = bindingsOf("function show(settings)\n  return settings.score\nend\n");
    expect(bindingOf("settings", 1)).toBe(offset("settings", 1));
    expect(bindingOf("settings", 2)).toBe(offset("settings", 1));
  });

  test("an anonymous function's parameter binds only inside that function", () => {
    const { bindingOf, offset } = bindingsOf(
      "function show()\n  local f = function(settings)\n    return settings.score\n  end\n  return settings.score\nend\n",
    );
    expect(bindingOf("settings", 2)).toBe(offset("settings", 1));
    expect(bindingOf("settings", 3)).toBeNull();
  });

  test("a local binds its name in later statements of its block and of nested functions", () => {
    const { bindingOf, offset } = bindingsOf(
      "function outer()\n  local settings = {score = 2}\n  function inner()\n    return settings.score\n  end\n  return settings.score\nend\n",
    );
    expect(bindingOf("settings", 1)).toBe(offset("settings", 1));
    expect(bindingOf("settings", 2)).toBe(offset("settings", 1));
    expect(bindingOf("settings", 3)).toBe(offset("settings", 1));
  });

  test("a local does not bind its own initializer or statements before it", () => {
    const { bindingOf } = bindingsOf(
      "function show()\n  local result = settings.score\n  local settings = settings\n  return result\nend\n",
    );
    expect(bindingOf("settings", 1)).toBeNull();
    expect(bindingOf("settings", 3)).toBeNull();
  });

  test("a local whose block has ended no longer binds its name", () => {
    const { bindingOf, offset } = bindingsOf(
      "function show()\n  if true then\n    local settings = 1\n    x = settings\n  end\n  return settings.score\nend\n",
    );
    expect(bindingOf("settings", 2)).toBe(offset("settings", 1));
    expect(bindingOf("settings", 3)).toBeNull();
  });

  test("a local in one branch of an if binds later statements of that branch only", () => {
    const { bindingOf, offset } = bindingsOf(
      "function show()\n  if a then\n    local settings = 1\n    x = settings\n  elseif b then\n    local other = 2\n    x = settings.score\n  else\n    y = settings.score + other\n  end\nend\n",
    );
    expect(bindingOf("settings", 2)).toBe(offset("settings", 1));
    expect(bindingOf("settings", 3)).toBeNull();
    expect(bindingOf("settings", 4)).toBeNull();
    expect(bindingOf("other", 2)).toBeNull();
  });

  test("each use resolves to its own binding, and distinct bindings of one name stay distinct", () => {
    const { bindingOf, offset } = bindingsOf(
      "function a(settings)\n  local settings = settings\n  return settings\nend\nfunction b()\n  local settings = 3\n  return settings\nend\n",
    );
    expect(bindingOf("settings", 3)).toBe(offset("settings", 1));
    expect(bindingOf("settings", 4)).toBe(offset("settings", 2));
    expect(bindingOf("settings", 6)).toBe(offset("settings", 5));
  });

  test("a const in a function binds like a local, and a top-level const binds nothing", () => {
    const { bindingOf, offset } = bindingsOf(
      "const settings = 1\nfunction show()\n  const other = 2\n  const function helper()\n    return 1\n  end\n  return settings + other + helper()\nend\n",
    );
    expect(bindingOf("settings", 1)).toBeNull();
    expect(bindingOf("settings", 2)).toBeNull();
    expect(bindingOf("other", 2)).toBe(offset("other", 1));
    expect(bindingOf("helper", 2)).toBe(offset("helper", 1));
  });

  test("calling a parameter resolves the call to it, and calling a global function does not", () => {
    const { bindingOf, offset } = bindingsOf("function show(callback)\n  return callback() + helper()\nend\n");
    expect(bindingOf("callback", 2)).toBe(offset("callback", 1));
    expect(bindingOf("helper", 1)).toBeNull();
  });

  test("a recursive local function resolves its own name inside its body", () => {
    const { bindingOf, offset } = bindingsOf(
      "function outer()\n  local function settings(n)\n    if n > 0 then\n      return settings(n - 1)\n    end\n    return 0\n  end\n  return settings(2)\nend\n",
    );
    expect(bindingOf("settings", 2)).toBe(offset("settings", 1));
    expect(bindingOf("settings", 3)).toBe(offset("settings", 1));
  });

  test("a repeat body's local binds its own until condition and not a later one", () => {
    const { bindingOf, offset } = bindingsOf(
      "function show()\n  repeat\n    local settings = {score = 2}\n  until settings.score > 0\n  repeat\n    x = 1\n  until settings\nend\n",
    );
    expect(bindingOf("settings", 2)).toBe(offset("settings", 1));
    expect(bindingOf("settings", 3)).toBeNull();
  });

  test("a local in one function does not bind the name in another", () => {
    const { bindingOf } = bindingsOf(
      "function show()\n  local settings = 1\n  return settings\nend\nfunction other()\n  return settings.score\nend\n",
    );
    expect(bindingOf("settings", 3)).toBeNull();
  });

  test.each([
    ["a generic for's variable", "function show(t)\n  for settings, v in pairs(t) do\n    x = settings.score\n  end\nend\n"],
    ["a numeric for's variable", "function show()\n  for settings = 1, 3 do\n    x = settings.score\n  end\nend\n"],
  ])("%s is bound where it is declared and in the loop body", (_, source) => {
    const { bindingOf, offset } = bindingsOf(source);
    expect(bindingOf("settings", 1)).toBe(offset("settings", 1));
    expect(bindingOf("settings", 2)).toBe(offset("settings", 1));
  });

  test("a for header with two names and no comma between them binds neither", () => {
    const { bindingOf } = bindingsOf("function show(t)\n  for each settings in t do\n    x = settings.score + each\n  end\nend\n");
    expect(bindingOf("settings", 2)).toBeNull();
    expect(bindingOf("each", 2)).toBeNull();
  });

  test("a for's variable named like a library binds its name in the loop body only", () => {
    const { bindingOf, offset } = bindingsOf(
      "function show(t)\n  for i, table in t do\n    x = table.score\n  end\n  x = table.score\nend\n",
    );
    expect(bindingOf("table", 1)).toBe(offset("table", 1));
    expect(bindingOf("table", 2)).toBe(offset("table", 1));
    expect(bindingOf("table", 3)).toBeNull();
  });

  test("a loop variable does not bind the name after the loop", () => {
    const { bindingOf } = bindingsOf("function show()\n  for settings = 1, 3 do\n  end\n  x = settings.score\nend\n");
    expect(bindingOf("settings", 2)).toBeNull();
  });

  test("a scene's local binds later lines of the scene and its branches, and not another scene", () => {
    const { bindingOf, offset } = bindingsOf(
      "scene show\n  local settings = {score = 2}\n  {settings.score}\n  branch b\n    {settings.score}\n  end\nend\nscene other\n  {settings.score}\nend\n",
    );
    expect(bindingOf("settings", 1)).toBe(offset("settings", 1));
    expect(bindingOf("settings", 2)).toBe(offset("settings", 1));
    expect(bindingOf("settings", 3)).toBe(offset("settings", 1));
    expect(bindingOf("settings", 4)).toBeNull();
  });

  test("a local in a choice's body binds the lines after it", () => {
    const { bindingOf, offset } = bindingsOf(
      "scene s\n  choose\n    * Go\n      local picked = 1\n      {picked}\n  end\nend\n",
    );
    expect(bindingOf("picked", 2)).toBe(offset("picked", 1));
  });

  test("a define method's parameter and const bind inside the method", () => {
    const { bindingOf, offset } = bindingsOf(
      "define Bird {\n  sing(settings)\n    const other = 2\n    return settings.score + other\n  end\n}\n",
    );
    expect(bindingOf("settings", 2)).toBe(offset("settings", 1));
    expect(bindingOf("other", 2)).toBe(offset("other", 1));
  });

  test("a scene's and a branch's parameters bind inside their section and not after it", () => {
    const { bindingOf, offset } = bindingsOf(
      "scene start(settings)\n  {settings.score}\n  branch sub(other)\n    {settings} {other}\n  end\n  {other}\nend\nscene next\n  {settings}\nend\n",
    );
    expect(bindingOf("settings", 1)).toBe(offset("settings", 1));
    expect(bindingOf("settings", 2)).toBe(offset("settings", 1));
    expect(bindingOf("settings", 3)).toBe(offset("settings", 1));
    expect(bindingOf("other", 2)).toBe(offset("other", 1));
    expect(bindingOf("other", 3)).toBeNull();
    expect(bindingOf("settings", 4)).toBeNull();
  });

  test.each([
    ["a story for loop", "scene start\n  for settings = 1, 3 do\n    {settings}\n  end\n  {settings}\nend\n"],
    ["a story for-in loop", "scene start\n  for settings in pairs({1}) do\n    {settings}\n  end\n  {settings}\nend\n"],
    ["an explicit for loop", "scene start\n  & for settings = 1, 3 do print(settings) end\n  {settings}\nend\n"],
  ])("%s binds its variable in its body and not after it", (_, source) => {
    const { bindingOf, offset } = bindingsOf(source);
    expect(bindingOf("settings", 1)).toBe(offset("settings", 1));
    expect(bindingOf("settings", 2)).toBe(offset("settings", 1));
    expect(bindingOf("settings", 3)).toBeNull();
  });

  test("a while condition is not a loop variable", () => {
    const { bindingOf } = bindingsOf("function show()\n  while settings do\n    x = settings\n  end\nend\n");
    expect(bindingOf("settings", 1)).toBeNull();
    expect(bindingOf("settings", 2)).toBeNull();
  });

  test.each(["settings", "settings = 1"])("an explicit while on `%s` binds no loop variable", (condition) => {
    const { bindingOf } = bindingsOf(`scene s\n  & while ${condition} do print(settings) end\nend\n`);
    expect(bindingOf("settings", 1)).toBeNull();
    expect(bindingOf("settings", 2)).toBeNull();
  });

  test("a story repeat body's local binds its until condition", () => {
    const { bindingOf, offset } = bindingsOf("scene start\n  repeat\n    local settings = 1\n  until settings > 0\nend\n");
    expect(bindingOf("settings", 2)).toBe(offset("settings", 1));
  });

  test("a bare local declaration binds a statement after it on the same line", () => {
    const { bindingOf, offset } = bindingsOf("function f()\n  local settings return settings\nend\n");
    expect(bindingOf("settings", 1)).toBe(offset("settings", 1));
    expect(bindingOf("settings", 2)).toBe(offset("settings", 1));
  });

  test("a const in an event handler binds inside the handler", () => {
    const { bindingOf, offset } = bindingsOf(
      'layout sheet {\n  button "Go" @click={ const settings = 1 print(settings) }\n}\n',
    );
    expect(bindingOf("settings", 2)).toBe(offset("settings", 1));
  });

  test("an explicit local and an explicit local function bind later lines of the scene", () => {
    const { bindingOf, offset } = bindingsOf(
      "scene s\n  & local settings = 1\n  & local function helper() return settings end\n  {settings} {helper()}\nend\n",
    );
    expect(bindingOf("settings", 2)).toBe(offset("settings", 1));
    expect(bindingOf("settings", 3)).toBe(offset("settings", 1));
    expect(bindingOf("helper", 2)).toBe(offset("helper", 1));
  });

  test("a layout for loop binds its variable in its body and not after it", () => {
    const { bindingOf, offset } = bindingsOf(
      'layout inventory {\n  column {\n    for settings in bag do\n      row {\n        image #src={settings.icon}\n      }\n    end\n    text "{settings}"\n  }\n}\n',
    );
    expect(bindingOf("settings", 1)).toBe(offset("settings", 1));
    expect(bindingOf("settings", 2)).toBe(offset("settings", 1));
    expect(bindingOf("settings", 3)).toBeNull();
  });

  test("an event handler's implicit event parameter binds inside the handler only", () => {
    const { bindingOf, offset } = bindingsOf(
      'layout sheet {\n  button "Go" @click={ x = event.value }\n  button "Save" @click=print(event)\n}\nscene s\n  {event}\nend\n',
    );
    expect(bindingOf("event", 1)).toBe(offset("{ x = event"));
    expect(bindingOf("event", 2)).not.toBeNull();
    expect(bindingOf("event", 3)).toBeNull();
  });

  test("a component's parameter binds inside the component", () => {
    const { bindingOf, offset } = bindingsOf('component Card(settings) {\n  text "{settings.score}"\n}\n');
    expect(bindingOf("settings", 1)).toBe(offset("settings", 1));
    expect(bindingOf("settings", 2)).toBe(offset("settings", 1));
  });

  test("a choice body's local does not reach a sibling choice", () => {
    const { bindingOf, offset } = bindingsOf(
      "scene s\n  choose\n    * First\n      local settings = {score = 1}\n      {settings.score}\n    * Second\n      {settings.score}\n  end\nend\n",
    );
    expect(bindingOf("settings", 2)).toBe(offset("settings", 1));
    expect(bindingOf("settings", 3)).toBeNull();
  });

  test.each([
    ["an if", "if true then", "      * Horse", "    end"],
    ["a cycle", "cycle", "      | * Horse", "    end"],
  ])("a choice body's local does not reach %s that holds options, nor the text after it", (_, opener, option, end) => {
    const { bindingOf, offset } = bindingsOf(
      `scene s\n  choose\n    * First\n      local settings = {score = 1}\n      {settings.score}\n    ${opener}\n${option}\n        {settings.score}\n${end}\n    {settings.score}\n    * Second\n      {settings.score}\n  end\nend\n`,
    );
    expect(bindingOf("settings", 2)).toBe(offset("settings", 1));
    expect(bindingOf("settings", 3)).toBeNull();
    expect(bindingOf("settings", 4)).toBeNull();
    expect(bindingOf("settings", 5)).toBeNull();
  });

  test("a choice body's local reaches an if without options after it", () => {
    const { bindingOf, offset } = bindingsOf(
      "scene s\n  choose\n    * First\n      local settings = {score = 1}\n      if true then\n        {settings.score}\n      end\n    * Second\n  end\nend\n",
    );
    expect(bindingOf("settings", 2)).toBe(offset("settings", 1));
  });

  test("a local between an if that holds options and the next choice reaches that choice", () => {
    const { bindingOf, offset } = bindingsOf(
      "scene s\n  choose\n    * First\n      {settings.score}\n    if true then\n      * Horse\n        {settings.score}\n    end\n    local settings = {score = 1}\n    * Second\n      {settings.score}\n  end\nend\n",
    );
    expect(bindingOf("settings", 1)).toBeNull();
    expect(bindingOf("settings", 2)).toBeNull();
    expect(bindingOf("settings", 4)).toBe(offset("settings", 3));
  });

  test.each([
    ["the choose preamble", "scene s\n  choose\n    local settings = {score = 1}\n    * Go\n  end\n  {settings.score}\nend\n"],
    ["a choice body", "scene s\n  choose\n    * Go\n      local settings = {score = 1}\n  end\n  {settings.score}\nend\n"],
    ["a then clause", "scene s\n  choose\n    * Go\n  then\n    local settings = {score = 1}\n  end\n  {settings.score}\nend\n"],
  ])("a local declared in %s is still bound after the choose", (_, source) => {
    const { bindingOf, offset } = bindingsOf(source);
    expect(bindingOf("settings", 2)).toBe(offset("settings", 1));
  });

  test("a name in a local's value list is a read, not a declaration", () => {
    const { bindingOf } = bindingsOf("function f()\n  local a, b = 1, settings\n  return settings.score\nend\n");
    expect(bindingOf("settings", 1)).toBeNull();
    expect(bindingOf("settings", 2)).toBeNull();
  });

  test.each([
    ["a typed numeric for", "function f()\n  for settings: number = 1, 3 do\n    x = settings\n  end\nend\n"],
    ["a typed generic for", "function f(t)\n  for settings: number, v in pairs(t) do\n    x = settings\n  end\nend\n"],
  ])("%s binds its variable in the body", (_, source) => {
    const { bindingOf, offset } = bindingsOf(source);
    expect(bindingOf("settings", 2)).toBe(offset("settings", 1));
  });

  test("a layout loop's variable does not reach the loop's else", () => {
    const { bindingOf, offset } = bindingsOf(
      'layout inventory {\n  for settings in bag do\n    text "{settings.score}"\n  else\n    text "{settings.score}"\n  end\n}\n',
    );
    expect(bindingOf("settings", 2)).toBe(offset("settings", 1));
    expect(bindingOf("settings", 3)).toBeNull();
  });

  test("a type function's parameter binds inside the type function", () => {
    const { bindingOf, offset } = bindingsOf("type function Optional(t)\n  return types.unionof(t, types.singleton(nil))\nend\n");
    expect(bindingOf("t,")).toBe(offset("(t)") + 1);
  });

  test("a parameter named like a standard-library constant binds its reads", () => {
    const { bindingOf, offset } = bindingsOf('function f(n: number, lang: string): string\n  if lang == "en" then\n    return "one"\n  end\n  return "other"\nend\n');
    expect(bindingOf("lang", 2)).toBe(offset("lang", 1));
  });

  test.each([
    ["on its own line", "scene s\n  & local settings x = settings\nend\n"],
    ["on the next explicit line", "scene s\n  & local settings\n  & x = settings\nend\n"],
  ])("a bare local in a scene binds a later read %s", (_, source) => {
    const { bindingOf, offset } = bindingsOf(source);
    expect(bindingOf("settings", 2)).toBe(offset("settings", 1));
  });

  test("a top-level use with no local declaration is unbound", () => {
    const { bindingOf } = bindingsOf("scene s\n  {settings.score}\nend\n");
    expect(bindingOf("settings")).toBeNull();
  });
});
