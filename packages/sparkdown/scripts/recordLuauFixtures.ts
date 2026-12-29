import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { loadOfficialLuauVm } from "../test/luau-conformance/officialLuauVm.ts";
import {
  formatNumberCases,
  formatTableCases,
  NUMBER_TEXT,
  numbersToRecord,
  parseTableCases,
  playedTable,
  TABLE_RULES,
  tableCasesToRecord,
  writtenNumbers,
} from "../test/rust-vm/luauFixtures.ts";

const CHECK = "--check";

const [mode, ...rest] = process.argv.slice(2);
if (rest.length > 0 || (mode !== undefined && mode !== CHECK)) {
  throw new Error(`Usage: node packages/sparkdown/scripts/recordLuauFixtures.ts [${CHECK}]`);
}

const vm = await loadOfficialLuauVm();

const held = existsSync(TABLE_RULES) ? parseTableCases(readFileSync(TABLE_RULES, "utf8")) : [];
const tables = formatTableCases(
  tableCasesToRecord(held).map((each) => ({ ...each, outputs: playedTable(vm, each.ops) })),
);
const bits = numbersToRecord();
const texts = writtenNumbers(vm, bits);
const numbers = formatNumberCases(bits.map((each, at) => ({ bits: each, text: texts[at] ?? "" })));

const files: readonly (readonly [URL, string])[] = [
  [TABLE_RULES, tables],
  [NUMBER_TEXT, numbers],
];

if (mode === CHECK) {
  const stale = files.filter(([file, text]) => !existsSync(file) || readFileSync(file, "utf8") !== text);
  for (const [file] of stale) {
    console.error(`${file.pathname} is not what the official Luau VM records; run this script without ${CHECK}.`);
  }
  process.exitCode = stale.length === 0 ? 0 : 1;
} else {
  for (const [file, text] of files) {
    writeFileSync(file, text);
  }
}
