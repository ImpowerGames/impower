import { expect, test } from "vitest";
import { formatSource } from "./formatSource";
import { tokenChange } from "./tokenChanges";

function expectSettlesTo(source: string, expected: string) {
  const once = formatSource(source);
  expect(once).toBe(expected);
  expect(tokenChange(source, once)).toBeUndefined();
  const twice = formatSource(once);
  expect(twice).toBe(once);
  expect(formatSource(twice)).toBe(once);
}

const inFunction = (body: string) => `function f(a, b, s, x)
${body}
end
`;

const expectBody = (body: string, expected = body) => expectSettlesTo(inFunction(body), inFunction(expected));

const inScene = (body: string) => `scene start
${body}
end
`;

const expectScene = (body: string, expected = body) => expectSettlesTo(inScene(body), inScene(expected));

test("a spaced `..` in a one-line match subject without brackets keeps its spaces (I-3329)", () => {
  expectScene(`  local mood = "happy"
  local n = 2
  local player = { mood = "happy" }
  match mood .. "_day" | happy = A. | other = B. end
  After.`);
});

test("a tight `..` in a one-line match subject is spaced once (I-3329)", () => {
  expectScene(
    `  match mood.."_day" | happy = A. | other = B. end`,
    `  match mood .. "_day" | happy = A. | other = B. end`,
  );
});

test("a keyword before a bracket in a one-line match subject keeps its space (I-3329)", () => {
  expectScene(`  match not (x) | a = A. | other = B. end
  match x and (y) | a = A. | other = B. end`);
});

test("text Luau does not read keeps the spaces beside it (I-3330)", () => {
  expectBody(`  local p = a && b
  local q = a != b
  local r = a   &&   b
  local t = a && (b)
  x = { a ? b }
  if a then @ end
  if a then  @  b end
  return p`);
});

test("text Luau does not read gets no spaces where it has none (I-3330)", () => {
  expectBody(`  local p = a&&b
  if a] then
  end
  return p`);
});

test("an operator beside text Luau does not read keeps its spaces (I-3330)", () => {
  expectBody(`  x = a @ .. b
  x = a .. @ b`);
});

test("text Luau does not read keeps its spaces inside a compact value set (I-3330)", () => {
  expectBody(
    `  local v = match x | a => b && s | other => 2 end`,
    `  local v = match x|a=>b && s|other=>2 end`,
  );
});

test("a minus that opens a continued if condition stays tight (I-3376)", () => {
  expectBody(
    `  if
    -b < 0 then
    return 1
  end
  return 2`,
    `  if -b < 0 then
    return 1
  end
  return 2`,
  );
});

test("a minus that opens any continued value stays tight, also after a comment (I-3376)", () => {
  expectBody(
    `  while
    -b < 0 do
  end
  if --[[ note ]]
    -b < 0 then
  end
  for i =
    -b, 3 do
  end
  for i = 1,
    -b do
  end`,
    `  while -b < 0 do
  end
  if --[[ note ]] -b < 0 then
  end
  for i = -b, 3 do
  end
  for i = 1, -b do
  end`,
  );
  expectBody(`  repeat
  until
    -b < 0
  local p =
    -b
  x = -- note
    -b
  x +=
    -b
  local q = if
    -b < 0 then 1 else 2
  return
    -b`);
});

test("a minus that opens an arm's value stays tight (I-3376)", () => {
  expectBody(
    `  local v = match a | 1 => - b
    | 2 =>
      - b
    | other => a - b
  end`,
    `  local v = match a | 1 => -b
    | 2 =>
          -b
    | other => a - b
  end`,
  );
});

test("a minus that continues the previous line's value keeps a space (I-3376)", () => {
  expectBody(`  local p = a
    - b
  local p = f(1)
    - b
  local p = "s"
    - b
  local p = a -- note
    - b
  local p = if a then b else a
    - b
  repeat
  until a
    - b < 0
  return a
    - b`);
  expectBody(
    `  if a
    - b < 0 then
  end`,
    `  if a - b < 0 then
  end`,
  );
});

test("the first bar of a set written over several lines keeps its space (I-4206)", () => {
  for (const head of ["match x", "match (x)", "plural x", "cycle"]) {
    const key = head === "cycle" ? "" : "a => ";
    expectBody(`  local v = ${head} | ${key}1
    | 2
  end
  return v`);
  }
  expectBody(`  match x | a => print(1)
    | b => print(2)
  end`);
  expectBody(
    `  local v = match(x)   | a => 1
    | b => 2
  end`,
    `  local v = match (x) | a => 1
    | b => 2
  end`,
  );
});

test("the bars of a one-line statement set keep their spaces (I-4372)", () => {
  expectBody(`  match (s) | 0 => return 5 | 1 => return 6 end`);
  expectBody(`  match s | 0 => return 5 | 1 => return 6 end`);
  expectBody(`  match (s) | 0 => x = 5 | 1 => x = 6 end
  match (s) | 0 => print(5) | 1 => print(6) end
  queue | return 5 | return 6 end`);
});

test("a break and a continue inside a one-line value set are tight against the next bar (I-4303)", () => {
  expectBody(
    `  while x do
    local v = cycle | break | continue | 2 end
  end`,
    `  while x do
    local v = cycle|break|continue|2 end
  end`,
  );
});

test("a return inside a one-line value set is tight against the next bar, with or without a value (I-4599)", () => {
  expectBody(`  local v = cycle | return | return 5 | 2 end`, `  local v = cycle|return|return 5|2 end`);
  expectBody(
    `  local v = match x | a => function() match (s) | 0 => return 5 | 1 => return 6 end end | b => 2 end`,
    `  local v = match x|a=>function () match(s)|0=>return 5|1=>return 6 end end|b=>2 end`,
  );
});

test("a bar that touches the arm before it formats as the spaced one does (I-4206, I-4372)", () => {
  expectBody(
    `  match (s)| 0 => x = 5| 1 => x = 6 end
  queue|x = 5|x = 6 end
  match x|a => print(1)
    | b => print(2)|c => print(3) --[[ note ]]| d => print(4)
  end
  local w = cycle| 1
    | 2
  end`,
    `  match (s) | 0 => x = 5 | 1 => x = 6 end
  queue | x = 5 | x = 6 end
  match x | a => print(1)
    | b => print(2) | c => print(3) --[[ note ]] | d => print(4)
  end
  local w = cycle | 1
    | 2
  end`,
  );
  expectScene(`  match (x)| a = Hi.| b = Yo. end
  queue| Hi.| Yo. end`);
});

test("a one-line value set stays compact (I-4372)", () => {
  expectBody(`  local v = match x|a=>1|b=>2 end
  return v`);
  expectBody(
    `  local v = match x | a => 1 | b => 2 end
  local w = cycle | 1 | 2 end
  print(plural x | one => 1 | other => 2 end)`,
    `  local v = match x|a=>1|b=>2 end
  local w = cycle|1|2 end
  print(plural x|one=>1|other=>2 end)`,
  );
});

test("a space before a comment that opens a one-line table is not doubled (I-4594)", () => {
  expectBody(`  local v = { --[[ c ]] x }
  local v = { x --[[ c ]] }
  local v = { x }`);
  expectBody(`  local v = {--[[ c ]] x }`, `  local v = { --[[ c ]] x }`);
  expectSettlesTo(`type T = { --[[ c ]] x: number }
`, `type T = { --[[ c ]] x: number }
`);
});
