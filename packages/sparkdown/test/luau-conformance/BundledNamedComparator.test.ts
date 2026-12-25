import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { bundleRuntimeHarness, type BundledRuntimeHarness } from "../runtime/bundledRuntimeHarness";
import { loadOfficialLuauVm, type LuauVm } from "./officialLuauVm";

let vm: LuauVm;
let bundle: BundledRuntimeHarness;

beforeAll(async () => {
  vm = await loadOfficialLuauVm();
  bundle = await bundleRuntimeHarness();
}, 120_000);

afterAll(() => {
  bundle?.remove();
});

const SCRIPT = `function greater(a, b)
  return a > b
end
function sorted()
  local items = { 3, 1, 2 }
  table.sort(items, greater)
  return type(greater) .. " " .. table.concat(items, ",")
end
`;

describe("a top-level function passed by name in the bundled runtime", () => {
  test("I-1128 is the comparator table.sort calls, as in Luau", () => {
    expect(bundle.text).toMatch(/class _SymbolValue\b/);
    const luau = vm(`${SCRIPT}print(sorted())\n`);
    expect(luau).toMatchObject({ status: "ok", error: null });
    const { story, errorMessages } = bundle.harness.makeRuntimeStoryFromSource(
      `${SCRIPT}scene start\n  {sorted()}\nend\n`,
    );
    const errors: string[] = [];
    story.onError = (message: string) => errors.push(message);
    const text = story.ContinueMaximally();
    expect([...errorMessages, ...errors]).toEqual([]);
    expect(text.trim()).toBe(luau.prints.join("\n"));
  });
});
