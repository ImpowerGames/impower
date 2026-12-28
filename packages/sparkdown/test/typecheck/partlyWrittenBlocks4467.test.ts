import { describe, expect, test, vi } from "vitest";
import { inScene, reports, STRICT, wrong } from "./typeReports";
import { lines } from "./undeclaredPropertyReports";

vi.setConfig({ testTimeout: 60000 });

const ITEM = lines("define item {", "  stats {", "    strength = 3", "    luck = 5", "    deep { one = 1 }", "  }", "}", "define item.axe { stats { strength = 4 } }");

describe("the type of a field that a block leaves to the kind is the kind's", () => {
  test.each<[string, string]>([
    ["in a definition's block", "item.axe.stats.luck"],
    ["in a block of the kind's block", "item.axe.stats.deep.one"],
  ])("%s", async (_name, path) => {
    const text = (type: string) => STRICT + ITEM + inScene(`& local shown: ${type} = ${path}`, "Shown {shown}.");
    expect(await reports(text("number"))).toEqual([]);
    expect(await reports(text("string"))).toEqual([wrong(path, "string", "number")]);
  });
});
