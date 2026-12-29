import { beforeAll, describe, expect, test } from "vitest";
import { loadOfficialLuauVm, type LuauVm } from "../luau-conformance/officialLuauVm";
import {
  heldNumberCases,
  heldTableCases,
  numbersToRecord,
  playedTable,
  tableCasesToRecord,
  writtenNumbers,
} from "./luauFixtures";

let vm: LuauVm;

beforeAll(async () => {
  vm = await loadOfficialLuauVm();
});

describe("the cases the Rust VM's tables and number text are held to, read as crates/spark-vm/tests/luau.rs plays them", () => {
  test("each table rule case holds what the official Luau VM prints for its operations", () => {
    const held = heldTableCases();

    for (const { title, ops, outputs } of held) {
      expect(playedTable(vm, ops), title).toEqual(outputs);
    }
  });

  test("the table rule cases are the written ones and every case the recorder draws", () => {
    const held = heldTableCases();

    const drawn = tableCasesToRecord(held);

    expect(drawn.length).toBeGreaterThan(240);
    expect(held.map(({ title, ops }) => ({ title, ops }))).toEqual(drawn.map(({ title, ops }) => ({ title, ops })));
  });

  test("each number text case holds the text the official Luau VM writes for the number", () => {
    const held = heldNumberCases();

    expect(writtenNumbers(vm, held.map(({ bits }) => bits))).toEqual(held.map(({ text }) => text));
  });

  test("the number text cases are the numbers the recorder draws", () => {
    const held = heldNumberCases();

    expect(held.length).toBeGreaterThan(4000);
    expect(held.map(({ bits }) => bits)).toEqual(numbersToRecord());
  });
});
