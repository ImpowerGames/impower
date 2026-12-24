import { readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { afterEach, describe, expect, test, vi } from "vitest";
import { fixedHost } from "../engineUnderTest";
import { scanOf, sourcesUnder } from "../repositoryScan";
import { script, vmOf } from "./storyVmHarness";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "../../../..");

const VM_DIRECTORIES = ["packages/sparkdown/src/ts-vm", "packages/sparkdown/src/program"];

const OUTSIDE_THE_VM = new Set([
  "packages/sparkdown/src/program/processHost.ts",
  "packages/sparkdown/src/program/ProgramResolver.ts",
]);

const ENVIRONMENT = new Set(["console", "Date", "performance"]);

const environmentReads = (repo: string): string[] => {
  const found: string[] = [];
  for (const directory of VM_DIRECTORIES) {
    for (const file of sourcesUnder(join(repo, directory))) {
      const at = relative(repo, file).split("\\").join("/");
      if (OUTSIDE_THE_VM.has(at)) {
        continue;
      }
      const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
      const visit = (node: ts.Node): void => {
        if (ts.isIdentifier(node) && ENVIRONMENT.has(node.text)) {
          const parent = node.parent;
          const named =
            (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
            (ts.isPropertyAssignment(parent) && parent.name === node) ||
            (ts.isPropertyDeclaration(parent) && parent.name === node) ||
            (ts.isMethodDeclaration(parent) && parent.name === node);
          if (!named) {
            const { line } = source.getLineAndCharacterOfPosition(node.getStart());
            found.push(`${at}:${line + 1} ${node.text}`);
          }
        }
        if (
          ts.isPropertyAccessExpression(node) &&
          ts.isIdentifier(node.expression) &&
          node.expression.text === "Math" &&
          node.name.text === "random"
        ) {
          const { line } = source.getLineAndCharacterOfPosition(node.getStart());
          found.push(`${at}:${line + 1} Math.random`);
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
  }
  return found.sort();
};

describe("the VM reaches its environment only through its host", () => {
  test("no file in the VM's directories but the host adapter reads the console, the clock or Math.random", () => {
    expect(environmentReads(REPO)).toEqual([]);
  });

  test("the scan finds each kind of read, and passes the host adapter and a property of the same name", () => {
    const found = scanOf(
      "vm-host-scan-",
      {
        "packages/sparkdown/src/ts-vm/a.ts": "console.log(1);\nconst t = Date.now();\n",
        "packages/sparkdown/src/program/b.ts": "const c = performance.now();\nconst r = Math.random();\n",
        "packages/sparkdown/src/program/c.ts": "const t = new Date(0);\nconst f = story.console;\n",
        "packages/sparkdown/src/program/processHost.ts": "console.log(Date.now(), Math.random());\n",
        "packages/sparkdown/src/ts-vm/d.ts": "const o = { performance: 1 };\nconst n = o.performance;\n",
      },
      environmentReads,
    );
    expect(found).toEqual([
      "packages/sparkdown/src/program/b.ts:1 performance",
      "packages/sparkdown/src/program/b.ts:2 Math.random",
      "packages/sparkdown/src/program/c.ts:1 Date",
      "packages/sparkdown/src/ts-vm/a.ts:1 console",
      "packages/sparkdown/src/ts-vm/a.ts:2 Date",
    ]);
  });

  test("the module-level counters and the execution hook are no longer exported from the runtime", async () => {
    const exported = new Set<string>();
    for (const file of sourcesUnder(join(REPO, "packages/sparkdown/src/ts-vm"))) {
      const module = (await import(/* @vite-ignore */ file)) as Record<string, unknown>;
      Object.keys(module).forEach((name) => exported.add(name));
    }
    expect([...exported].filter((name) => ["ambientReads", "storyDraws", "executionWatch"].includes(name))).toEqual([]);
  });
});

const TABLE_TEXT = script(
  "scene start",
  "  Hello.",
  "end",
  "",
  "function texts()",
  "  local first = {}",
  "  local second = {}",
  "  local keyed = {}",
  "  keyed[first] = 1",
  "  keyed[second] = 2",
  "  local total = 0",
  "  for _, value in pairs(keyed) do",
  "    total = total + value",
  "  end",
  "  return tostring(first), tostring(second), total",
  "end",
);

describe("a table's printed identity", () => {
  test("is the same text in two stories built in one process from the same script", () => {
    const one = vmOf(TABLE_TEXT).vm.call("texts", []);
    const two = vmOf(TABLE_TEXT).vm.call("texts", []);
    expect(one).toMatchObject({ ok: true, values: ["table: 0x00000001", "table: 0x00000002", 3] });
    expect(two).toMatchObject({ ok: true, values: ["table: 0x00000001", "table: 0x00000002", 3] });
  });

  test("is counted as a read of something the story does not hold", () => {
    const called = vmOf(TABLE_TEXT).vm.call("texts", []);
    expect(called).toMatchObject({ ok: true, ambientReads: 2 });
  });
});

const CLOCK = script(
  "scene start",
  "  Hello.",
  "end",
  "",
  "function stamp()",
  '  local fields = os.date("*t")',
  '  return os.date("%Y-%m-%d %H:%M:%S"), os.date("!%H:%M"), os.time(), os.clock(), fields.hour, fields.isdst',
  "end",
  "",
  "function zoned()",
  '  return os.date("%H:%M", 0)',
  "end",
  "",
  "function shout(text)",
  "  print(text)",
  "end",
);

describe("the host's clock, offset and log", () => {
  const zone = process.env["TZ"];
  afterEach(() => {
    if (zone === undefined) {
      delete process.env["TZ"];
    } else {
      process.env["TZ"] = zone;
    }
  });

  const stampIn = (tz: string): unknown => {
    process.env["TZ"] = tz;
    const host = fixedHost({
      unixTime: () => 1_779_287_445.75,
      clock: () => 12.5,
      localOffset: () => 9 * 3600,
    });
    return vmOf(CLOCK, {}, host).vm.call("stamp", []);
  };

  test("os.date, os.time and os.clock read the host, whatever the machine's time zone", () => {
    const expected = {
      ok: true,
      values: ["2026-05-20 23:30:45", "14:30", 1_779_287_445, 12.5, 23, false],
      ambientReads: 7,
    };
    expect(stampIn("America/New_York")).toMatchObject(expected);
    expect(stampIn("Asia/Kolkata")).toMatchObject(expected);
  });

  test("os.date in local time marks daylight saving when the offset is ahead of the year's first day", () => {
    const winter = 3600;
    const host = fixedHost({
      unixTime: () => 1_779_287_445,
      localOffset: (at) => (at < 1_767_225_600 + 90 * 86_400 ? winter : winter + 3600),
    });
    expect(vmOf(CLOCK, {}, host).vm.call("stamp", [])).toMatchObject({
      ok: true,
      values: ["2026-05-20 16:30:45", "14:30", 1_779_287_445, 0, 16, true],
    });
  });

  test("os.date in local time marks daylight saving in a zone whose year starts in daylight saving", () => {
    const standard = 10 * 3600;
    const sydney = (at: number): number =>
      at >= 1_775_318_400 && at < 1_791_043_200 ? standard : standard + 3600;
    const stampAt = (unixTime: number): unknown =>
      vmOf(CLOCK, {}, fixedHost({ unixTime: () => unixTime, localOffset: sydney })).vm.call("stamp", []);
    expect(stampAt(1_768_435_200)).toMatchObject({
      ok: true,
      values: ["2026-01-15 11:00:00", "00:00", 1_768_435_200, 0, 11, true],
    });
    expect(stampAt(1_784_073_600)).toMatchObject({
      ok: true,
      values: ["2026-07-15 10:00:00", "00:00", 1_784_073_600, 0, 10, false],
    });
  });

  test("os.date in local time reports no daylight saving in a zone with one offset all year", () => {
    const host = fixedHost({ unixTime: () => 1_768_435_200, localOffset: () => -3 * 3600 });
    expect(vmOf(CLOCK, {}, host).vm.call("stamp", [])).toMatchObject({
      ok: true,
      values: ["2026-01-14 21:00:00", "00:00", 1_768_435_200, 0, 21, false],
    });
  });

  test("os.date in local time at a given time counts its read of the host's time zone", () => {
    const zoned = (offset: number): unknown =>
      vmOf(CLOCK, {}, fixedHost({ localOffset: () => offset })).vm.call("zoned", []);
    expect(zoned(9 * 3600)).toMatchObject({ ok: true, values: ["09:00"], ambientReads: 1 });
    expect(zoned(-5 * 3600)).toMatchObject({ ok: true, values: ["19:00"], ambientReads: 1 });
  });

  test("print writes to the host", () => {
    const lines: string[] = [];
    const host = fixedHost({ log: (_level, text) => lines.push(text) });
    expect(vmOf(CLOCK, {}, host).vm.call("shout", ["heard"])).toMatchObject({ ok: true });
    expect(lines).toEqual(["heard"]);
  });

  test("listing the stores a save can set reads the VM's host and logs nothing", () => {
    const lines: string[] = [];
    const host = fixedHost({
      log: (_level, text) => lines.push(text),
      unixTime: () => 1_779_287_445,
      localOffset: () => 9 * 3600,
    });
    const printed = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const { vm } = vmOf(
        script('store logged = print("init")', 'store info = { [os.date("%b")] = 1 }', "scene start", "  Hello.", "end"),
        {},
        host,
      );
      expect(lines).toEqual(["init"]);
      expect(vm.applySaveValues([{ key: "store:info.May", value: 2 }]).skipped).toEqual([]);
      expect(vm.global("info")).toEqual({ ok: true, value: { May: 2 } });
      expect(vm.saveValues().values.some((value) => value.key === "store:info.May")).toBe(true);
      expect(lines).toEqual(["init"]);
      expect(printed).not.toHaveBeenCalled();
    } finally {
      printed.mockRestore();
    }
  });

  test("two VMs over one program list the stores their own hosts declare", () => {
    const at = (unixTime: number) => fixedHost({ unixTime: () => unixTime, localOffset: () => 9 * 3600 });
    const { vm: may } = vmOf(script('store info = { [os.date("%b")] = 1 }', "scene start", "  Hello.", "end"), {}, at(1_779_287_445));
    expect(may.saveValues().values.map((value) => value.key)).toContain("store:info.May");
    const created = may.sibling(at(1_767_225_600));
    expect(created.ok).toBe(true);
    const january = created.vm;
    expect(january.applySaveValues([{ key: "store:info.Jan", value: 2 }]).skipped).toEqual([]);
    expect(january.global("info")).toEqual({ ok: true, value: { Jan: 2 } });
    expect(january.saveValues().values.map((value) => value.key)).toContain("store:info.Jan");
    expect(may.saveValues().values.map((value) => value.key)).toContain("store:info.May");
  });

  test("a story with no seed takes its seed from the host's time", () => {
    const roll = script("scene start", "  Hello.", "end", "", "function roll()", "  return math.random(1, 1000000)", "end");
    const rolled = (unixTime: number): unknown =>
      vmOf(roll, {}, fixedHost({ unixTime: () => unixTime })).vm.call("roll", []);
    expect(rolled(5)).toEqual(rolled(5));
    expect(rolled(5)).not.toEqual(rolled(6_000));
  });
});

const WARNED = script(
  "scene start",
  "  Hello.",
  '  & warn("one")',
  "  & check()",
  '  & warn("four")',
  "  Bye.",
  "end",
  "",
  "function check()",
  '  warn("two")',
  '  print("a")',
  '  print("b")',
  '  warn("three")',
  '  print("c")',
  "end",
);

describe("the warnings a printed line carries", () => {
  const listening = () => {
    const logged: [string, string[]][] = [];
    const host = fixedHost({
      log: (_level, text, _at, warnedBefore) => {
        logged.push([text, warnedBefore.map(({ message }) => message)]);
      },
    });
    return { vm: vmOf(WARNED, {}, host).vm, logged };
  };
  const messages = (record: { diagnostics: readonly { message: string }[] }) =>
    record.diagnostics.map(({ message }) => message);

  test("are those a run raised since its last line, and its result lists them all", () => {
    const { vm, logged } = listening();
    vm.run();
    const run = vm.run();
    expect(logged).toEqual([
      ["a", ["one", "two"]],
      ["b", []],
      ["c", ["three"]],
    ]);
    expect(messages(run)).toEqual(["one", "two", "three", "four"]);
  });

  test("start again with each operation", () => {
    const { vm, logged } = listening();
    const calls = [vm.call("check", []), vm.call("check", [])];
    expect(logged).toEqual([
      ["a", ["two"]],
      ["b", []],
      ["c", ["three"]],
      ["a", ["two"]],
      ["b", []],
      ["c", ["three"]],
    ]);
    for (const called of calls) {
      expect(called).toMatchObject({ ok: true });
      expect(messages(called as never)).toEqual(["two", "three"]);
    }
  });
});
