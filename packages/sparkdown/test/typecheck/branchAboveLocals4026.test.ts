import { afterAll, describe, expect, test } from "vitest";
import { disposeAnalyses } from "../analysis-backend/analysisSession";
import { livingSession, reports, STRICT, wrong } from "./typeReports";
import { lines, MAIN } from "./undeclaredPropertyReports";
import { coded } from "../reportText";

const LIMIT = 240_000;

afterAll(disposeAnalyses);

const LOCAL = '  & local item = "sword"';

const scene = (above: string[], below: string[], header = "scene start") =>
  lines(header, ...above, "  branch early", "    Check {string.upper(item)}.", "    ->->", "  end", ...below, "  -> early ->", "  Done.", "end");

describe("a name in a branch above its scene's local of the name (I-4026)", () => {
  test("has the type of the store of the name", { timeout: LIMIT }, async () => {
    expect(await reports(STRICT + lines("store item = 10") + scene([], [LOCAL]))).toEqual([wrong("item", "string", "number")]);
  });

  test("has the type of the scene's parameter", { timeout: LIMIT }, async () => {
    expect(await reports(STRICT + lines("scene start", "  -> shop(10)", "end") + scene([], [LOCAL], "scene shop(item: number)"))).toEqual([wrong("item", "string", "number")]);
  });

  test("is an unknown variable where nothing else has the name", { timeout: LIMIT }, async () => {
    expect(await reports(STRICT + scene([], [LOCAL]))).toEqual([`item: ${coded("unresolved-variable", { name: "item" })}`]);
  });

  test("may hold anything below a local of the name, as before", { timeout: LIMIT }, async () => {
    expect(await reports(STRICT + lines("store item = 10") + scene([LOCAL], []))).toEqual([]);
  });

  test("follows an edit that moves the local across the branch", { timeout: LIMIT }, async () => {
    const session = livingSession({ [MAIN]: STRICT + lines("store item = 10") + scene([LOCAL], ["  Below."]) });
    expect((await session.step()).found).toEqual([]);
    session.edit(MAIN, `${LOCAL}\n`, "");
    session.edit(MAIN, "  Below.", LOCAL);
    expect((await session.step()).found).toEqual([wrong("item", "string", "number")]);
    session.edit(MAIN, LOCAL, "  Below.");
    session.edit(MAIN, "  branch early", `${LOCAL}\n  branch early`);
    expect((await session.step()).found).toEqual([]);
  });
});
