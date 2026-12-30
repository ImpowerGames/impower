import { beforeAll, describe, expect, test } from "vitest";
import { loadOfficialLuauVm, type LuauVm } from "../luau-conformance/officialLuauVm";
import {
  heldLibraryCases,
  heldListCases,
  heldNumberCases,
  heldOperatorCases,
  heldReadCases,
  heldTableCases,
  libraryToRecord,
  listsToRecord,
  numbersToRecord,
  operatorsToRecord,
  playedLibrary,
  playedLists,
  playedOperators,
  playedTable,
  readNumbers,
  tableCasesToRecord,
  textsToRead,
  writtenNumbers,
} from "./luauFixtures";

let vm: LuauVm;

beforeAll(async () => {
  vm = await loadOfficialLuauVm();
});

describe("the cases the Rust VM's tables, number text, operators and library functions are held to, read as crates/spark-vm/tests/luau.rs and crates/spark-stdlib/tests/luau.rs play them", () => {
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

  test("each number read case holds what the official Luau VM's tonumber reads its text as", () => {
    const held = heldReadCases();

    expect(readNumbers(vm, held.map(({ text }) => text))).toEqual(held.map(({ read }) => read));
  });

  test("the number read cases are the texts the recorder draws", () => {
    const held = heldReadCases();

    expect(held.length).toBeGreaterThan(900);
    expect(held.map(({ text }) => text)).toEqual(textsToRead());
  });

  test("each operator rule case holds what the official Luau VM gives or raises for the operator", () => {
    const held = heldOperatorCases();

    expect(playedOperators(vm, held)).toEqual(held.map(({ result }) => result));
  });

  test("the operator rule cases are the operators and operands the recorder draws", () => {
    const held = heldOperatorCases();

    expect(held.length).toBeGreaterThan(4400);
    expect(held.map(({ op, operands }) => ({ op, operands }))).toEqual(operatorsToRecord());
  });

  test("each library rule case holds what the official Luau VM returns or raises for the call", () => {
    const held = heldLibraryCases();

    expect(playedLibrary(vm, held)).toEqual(held.map(({ result }) => result));
  });

  test("the library rule cases are the functions and arguments the recorder draws", () => {
    const held = heldLibraryCases();

    expect(held.length).toBeGreaterThan(2300);
    expect(held.map(({ op, operands }) => ({ op, operands }))).toEqual(libraryToRecord());
  });

  test("each list rule case holds what the official Luau VM returns or raises for the call, what its lists then hold and which calls it made", () => {
    const held = heldListCases();

    expect(playedLists(vm, held)).toEqual(held.map(({ result }) => result));
  });

  test("the list rule cases are the functions and lists the recorder draws", () => {
    const held = heldListCases();

    expect(held.length).toBeGreaterThan(800);
    expect(held.map(({ op, operands }) => ({ op, operands }))).toEqual(listsToRecord());
  });
});
