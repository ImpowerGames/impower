import { expect, test } from "vitest";
import { compileScript, describeRoot, errorsOf } from "./programHarness";

const SCRIPT = `store coins = 9 // 1
const fee = 9 // 2 + 7 // 3
define hero {
  power = 9
  shares = { 9 // 2, 7 // 2 }
  half()
    return self.power // 2
  end
}
layout hud {
  column #child_gap={coins // 2} {
    if coins // 2 > 1 then
      text "{coins // 3}"
    end
    button "Pay" @click={coins //= 2}
  }
}
function half(n)
  local t = { n // 2, x = n // 3 ^ 2 }
  t.x //= 2
  n //= 1
  while n // 2 > 1 do n //= 2 end
  return if n // 2 > 0 then t[1] // 1 else -n // t.x
end
scene start
  & coins //= 2
  coins //= 1
  if coins // 2 > 1 then
    You have *{coins // 2}* tickets and {half(7)}.
  end
  choose
    * Pay {coins // 2} [of {coins//1}]
      Paid.
  end
end
`;

const SOURCE_PRINTS = /(?<=^|[ @])-?\d+,-?\d+(?=#|,-?\d+,-?\d+ rows)/g;

const programOf = (text: string) => {
  const { program } = compileScript(text);
  expect(errorsOf(program)).toEqual([]);
  return { chunks: describeRoot(program.chunks!).map((line) => line.replace(SOURCE_PRINTS, "")), context: program.context, sparkle: program.sparkle };
};

const inSlashes = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (_, held) => (typeof held === "string" ? held.replaceAll("\\= ", "//=").replaceAll("\\ ", "//") : held)));

test("a script that divides with `\\` and `\\=` compiles to the program it compiles to with `//` and `//=` (I-4659)", () => {
  const slashes = programOf(SCRIPT);
  const backslashes = programOf(SCRIPT.replaceAll("//=", "\\= ").replaceAll("//", "\\ "));
  expect(backslashes.chunks).toEqual(slashes.chunks);
  expect(inSlashes(backslashes.context)).toEqual(inSlashes(slashes.context));
  expect(inSlashes(backslashes.sparkle)).toEqual(inSlashes(slashes.sparkle));
});
