import { expect, test } from "vitest";
import { tokenChange } from "./tokenChanges";

const fn = (body: string) => `function f(s, t)\n${body}\nend\n`;

test("whitespace changes between tokens are no token change", () => {
  expect(tokenChange(fn("  local  x =1\n\n\n"), fn("  local x = 1"))).toBeUndefined();
  expect(tokenChange(fn("  f( s,t )"), fn("  f(s, t)"))).toBeUndefined();
  expect(tokenChange("A-->B\n", "A- -> B\n")).toBeUndefined();
  expect(tokenChange("HERO: Don't  go [[  show x  ]]\n", "HERO: Don't go [[show x]]\n")).toBeUndefined();
});

test("whitespace in an interpolation's code is no token change", () => {
  expect(tokenChange(fn("  return `a {s .. t } b`"), fn("  return `a {s .. t} b`"))).toBeUndefined();
});

test("the formatter's own rewrites are no token change", () => {
  expect(tokenChange(fn("  local s = 'it\\'s'"), fn('  local s = "it\'s"'))).toBeUndefined();
  expect(tokenChange(fn("  local t = {\n    1\n  }"), fn("  local t = {\n    1,\n  }"))).toBeUndefined();
  expect(tokenChange(fn("  local t = { 1, }"), fn("  local t = { 1 }"))).toBeUndefined();
  expect(
    tokenChange(
      fn("  if s then\n  else\n    if t then\n    end\n  end"),
      fn("  if s then\n  elseif t then\n  end"),
    ),
  ).toBeUndefined();
  expect(tokenChange(fn("  local x = 1   -- note   "), fn("  local x = 1 -- note"))).toBeUndefined();
});

test("a block's lines written apart are no token change, and a line of text is", () => {
  const scene = (...lines: string[]) => `scene main\n${lines.map((line) => `  ${line}\n`).join("")}end\n`;
  expect(tokenChange(scene("match n", "  | 1 => One.", "    Two.", "end"), scene("match n", "  | 1 =>", "    One.", "    Two.", "end"))).toBeUndefined();
  expect(tokenChange(scene("if x then", "  & n = 1 end"), scene("if x then", "  & n = 1", "end"))).toBeUndefined();
  expect(tokenChange("layout hud { row {\n  text \"A\" } }\n", "layout hud {\n  row {\n    text \"A\"\n  }\n}\n")).toBeUndefined();
  expect(tokenChange(scene("match n", "  | 1 => One. Two.", "end"), scene("match n", "  | 1 => One.", "    Two.", "end"))).toMatch(/broken/);
});

test("re-indenting a comment's later lines is no token change", () => {
  expect(tokenChange(fn("  local x = 1 --[[a\nb]]"), fn("  local x = 1 --[[a\n  b]]"))).toBeUndefined();
});

test.each(["  local x --[[a\nb]]", "  local x\n  --[[a\nb]]", "  --[[a\nb]]"])(
  "a space between %j and the code after it is no token change",
  (comment) => {
    const glued = fn(`${comment}s = 1`);
    expect(tokenChange(glued, fn(`${comment} s = 1`))).toBeUndefined();
    expect(tokenChange(glued, fn(`${comment.replace("b]]", "c]]")} s = 1`))).toMatch(/changed/);
    expect(tokenChange(glued, fn(`${comment} t = 1`))).toMatch(/changed/);
    expect(tokenChange(glued, fn(`${comment}] s = 1`))).toMatch(/changed/);
  },
);

test("text joined onto a line comment is a token change", () => {
  expect(tokenChange(fn("  if s -- note\n  then\n  end"), fn("  if s -- note then\n  end"))).toMatch(
    /changed/,
  );
});

test("two words written together are a token change", () => {
  expect(
    tokenChange(
      "scene main\n  if -> one == -> two then\n  end\nend\n",
      "scene main\n  if -> one == -> twothen\n  end\nend\n",
    ),
  ).toMatch(/joined/);
  expect(tokenChange(fn("  local v = s print(3)"), fn("  local v = sprint(3)"))).toMatch(/joined/);
  expect(tokenChange(fn('  local v = "s" print(3)'), fn('  local v = "s"print(3)'))).toMatch(/joined/);
});

test("two characters that read as one longer token are a token change", () => {
  expect(tokenChange(fn("  local x = - -s"), fn("  local x = --s"))).toMatch(/joined|changed/);
  expect(tokenChange(fn("  local x = s .. t"), fn("  local x = s..t"))).toBeUndefined();
  expect(tokenChange(fn("  local x = s . .t"), fn("  local x = s..t"))).toMatch(/joined/);
});

test("two Luau brackets that close together are no token change", () => {
  const scene = (line: string) => `store t: any = {}\nscene main\n  ${line}\nend\n`;
  expect(tokenChange(fn("  t[ s[1] ] = 4"), fn("  t[ s[1]] = 4"))).toBeUndefined();
  expect(tokenChange(fn("  t[ [[x]] ] = 4"), fn("  t[ [[x]]] = 4"))).toBeUndefined();
  expect(tokenChange(fn("  local x = { [ s[1] ] = 1 }"), fn("  local x = { [ s[1]] = 1 }"))).toBeUndefined();
  expect(tokenChange(scene("& t[ t[1] ] = 4"), scene("& t[ t[1]] = 4"))).toBeUndefined();
  expect(tokenChange(scene("Got {t[ t[1] ]}."), scene("Got {t[ t[1]]}."))).toBeUndefined();
});

test("two brackets that open together are a token change", () => {
  expect(tokenChange(fn("  return t[ [s] ]"), fn("  return t[[s] ]"))).toMatch(/joined|changed/);
  expect(tokenChange(fn("  return t[ [[x]] ]"), fn("  return t[[[x]] ]"))).toMatch(/joined|changed/);
});

test("story brackets that close together are a token change, since they end an image command", () => {
  expect(tokenChange("scene main\n  [[show x] ]\nend\n", "scene main\n  [[show x]]\nend\n")).toMatch(/joined/);
});

test("a token written apart is a token change", () => {
  expect(tokenChange(fn("  local x = 12"), fn("  local x = 1 2"))).toMatch(/split/);
  expect(tokenChange(fn("  if ready then\n  end"), fn("  if rea dy then\n  end"))).toMatch(/split/);
  expect(tokenChange(fn("  return s == t"), fn("  return s = = t"))).toMatch(/split/);
  expect(tokenChange(fn("  return s .. t"), fn("  return s . . t"))).toMatch(/split/);
  expect(tokenChange(fn("  s => t"), fn("  s = > t"))).toMatch(/split/);
  expect(tokenChange(fn("  return 1.5"), fn("  return 1 .5"))).toMatch(/split/);
  expect(tokenChange(fn("  return 1 .5"), fn("  return 1.5"))).toMatch(/joined/);
});

test("joining a Luau header or compacting an empty body is no token change", () => {
  expect(tokenChange(fn("  if t\n    [2] then\n  end"), fn("  if t[2] then\n  end"))).toBeUndefined();
  expect(tokenChange("function f()\n\nend\n", "function f() end\n")).toBeUndefined();
});

test("two story lines written as one are a token change", () => {
  expect(
    tokenChange("scene main\n  Hello\n  world\n  done\nend\n", "scene main\n  Hello world\n  done\nend\n"),
  ).toMatch(/line joined/);
});

test("a comment in an interpolation leaves the rest of the string compared exactly", () => {
  expect(
    tokenChange(fn("  return `a {s --[[ note ]]} b  c`"), fn("  return `a {s --[[ note ]]} b c`")),
  ).toMatch(/changed/);
});

test("a string or a comment changed inside is a token change", () => {
  expect(tokenChange(fn('  if s == "a . b" then\n  end'), fn('  if s == "a.b" then\n  end'))).toMatch(
    /changed/,
  );
  expect(tokenChange(fn("  local x = [[a\n  b]]"), fn("  local x = [[a\n    b]]"))).toMatch(/changed/);
  expect(tokenChange(fn("  local x = 1 --[[ a  b ]]"), fn("  local x = 1 --[[a b]]"))).toMatch(/changed/);
  expect(tokenChange(fn('  local s = "a,}"'), fn('  local s = "a}"'))).toMatch(/changed/);
});

test("lost, added, moved or changed text is a token change", () => {
  expect(tokenChange(fn("  print(1)"), fn("  print(1"))).toMatch(/changed/);
  expect(tokenChange(fn("  local s = 'abc"), fn('  local s = "abc"'))).toMatch(/changed/);
  expect(tokenChange(fn("  local x = 1"), fn("  local x = 2"))).toMatch(/changed/);
  expect(
    tokenChange(fn("  if s then\n  end\n  print(1)"), fn("  if s then\n    print(1)\n  end")),
  ).toMatch(/changed/);
});

test("an end the formatter drops without folding an else-if is a token change", () => {
  expect(tokenChange(fn("  if s then\n  end"), fn("  if s then\n"))).toMatch(/changed/);
});

test("folding an else that holds more than its if is a token change", () => {
  expect(
    tokenChange(
      fn("  if s then\n  else\n    if t then\n      s = 1\n    end\n    s = 2\n  end"),
      fn("  if s then\n  elseif t then\n      s = 1\n    s = 2\n  end"),
    ),
  ).toMatch(/joined|changed/);
});

test("a comma before a brace in story text is not a table's trailing comma", () => {
  expect(tokenChange("Hello,}\n", "Hello}\n")).toMatch(/changed/);
});

test("a regex literal is compared exactly", () => {
  expect(tokenChange(fn("  return @/a  b/"), fn("  return @/a b/"))).toMatch(/changed/);
});

test("a run path is compared exactly, and is not unescaped as a Luau string is", () => {
  expect(tokenChange("run 'a\\'b'\n", "run \"a'b\"\n")).toMatch(/changed/);
  expect(tokenChange("run a  b\n", "run a b\n")).toMatch(/changed/);
});

test("a comma added to an empty table is a token change", () => {
  expect(tokenChange(fn("  return {}"), fn("  return {,}"))).toMatch(/changed/);
});
