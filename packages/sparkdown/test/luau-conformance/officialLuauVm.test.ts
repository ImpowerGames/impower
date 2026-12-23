import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { beforeAll, describe, expect, test } from "vitest";
import {
  loadOfficialLuauVm,
  OFFICIAL_VM_DIR,
  OFFICIAL_VM_FILES,
  verifyOfficialLuauVm,
  type LuauVm,
} from "./officialLuauVm";

let vm: LuauVm;

beforeAll(async () => {
  vm = await loadOfficialLuauVm();
});

describe("the official Luau VM oracle", () => {
  test("is built from the conformance pin, with the hashes its build record names", () => {
    expect(() => verifyOfficialLuauVm()).not.toThrow();
  });

  test("returns what a snippet printed and what it returned", () => {
    expect(vm('print("a", 1, nil, 2.5, 1e308 * 10)\nprint()\nreturn "OK", 3')).toEqual({
      status: "ok",
      output: "a\t1\tnil\t2.5\tinf\n\n",
      prints: ["a\t1\tnil\t2.5\tinf", ""],
      returned: "OK\t3",
      error: null,
    });
  });

  test("returns a runtime error with the chunk's name and line, and what was printed before it", () => {
    expect(vm('print("before")\nlocal t = nil\nreturn t.x', { chunkname: "=case" })).toEqual({
      status: "runtime-error",
      output: "before\n",
      prints: ["before"],
      returned: "",
      error: "case:3: attempt to index nil with 'x'",
    });
  });

  test("names an error object that is not a string", () => {
    expect(vm("error({})").error).toBe("(error object is a table value)");
  });

  test("runs with the Luau flags the command-line tools enable", () => {
    expect(vm("const x = 1\nreturn x")).toMatchObject({ status: "ok", returned: "1" });
  });

  test("returns each print's text apart, a line feed inside one included", () => {
    expect(vm('print("a\\nb")\nprint()\nprint("c", 1)').prints).toEqual(["a\nb", "", "c\t1"]);
  });

  test("returns a runtime error from formatting a returned value, with nothing returned", () => {
    const run = vm('return 1, setmetatable({}, { __tostring = function() error("boom") end })');
    expect(run.status).toBe("runtime-error");
    expect(run.returned).toBe("");
    expect(run.error).toBe("main:1: boom");
  });

  test("keeps nothing of a print that fails while formatting its values", () => {
    const failing = 'print("ok", setmetatable({}, { __tostring = function() error("boom") end }))';
    expect(vm(`pcall(function() ${failing} end)\nprint("next")`)).toMatchObject({
      status: "ok",
      output: "next\n",
      prints: ["next"],
    });
    expect(vm(failing)).toMatchObject({ status: "runtime-error", output: "", prints: [] });
  });

  test("returns a compile error without running anything", () => {
    const run = vm('print("never")\nlocal = 1');
    expect(run.status).toBe("compile-error");
    expect(run.output).toBe("");
    expect(run.error).toMatch(/^main:2: /);
  });

  test("prints Luau's own formatting of numbers, tables and sorting", () => {
    const run = vm(
      [
        "print(0.1 + 0.2, 100 // 7, -0.0, 2^53, 1/0, -(0/0) ~= -(0/0))",
        'print(string.format("%5.2f|%q|%x", math.pi, "a\\nb", 255))',
        "local t = {3, 1, 2} table.sort(t, function(a, b) return a > b end) print(table.concat(t, ','))",
        "print(tostring(nil), tostring(true), #\"\\xff\\xfe\")",
      ].join("\n"),
    );
    expect(run.error).toBeNull();
    expect(run.output).toBe(
      ["0.30000000000000004\t14\t-0\t9007199254740992\tinf\ttrue", " 3.14|\"a\\\nb\"|ff", "3,2,1", "nil\ttrue\t2", ""].join(
        "\n",
      ),
    );
  });

  test("gives each snippet a fresh state", () => {
    vm("leaked = 1");
    expect(vm("return leaked").returned).toBe("nil");
  });

  test("stops a snippet that never ends", () => {
    expect(vm("while true do end", { interruptLimit: 1000 }).error).toBe("oracle interrupt limit exceeded");
  });

  test("passes source bytes through unchanged", () => {
    expect(vm(new Uint8Array([...Buffer.from('return #"'), 0xe9, ...Buffer.from('"')])).returned).toBe("1");
  });
});

const rebuildSource = process.env["LUAU_ORACLE_SOURCE"];
const rebuildable = Boolean(rebuildSource && process.env["EMSDK"]);

describe("rebuilding the official Luau VM oracle", () => {
  test.skipIf(!rebuildable)(
    "from a clean checkout of the pin reproduces the checked-in bytes (set LUAU_ORACLE_SOURCE and EMSDK to run)",
    () => {
      const output = mkdtempSync(join(tmpdir(), "luau-vm-rebuild-"));
      try {
        execFileSync(
          process.execPath,
          [fileURLToPath(new URL("../../scripts/buildOfficialVm.mjs", import.meta.url)), rebuildSource!, output],
          { stdio: "inherit" },
        );
        const rebuilt = pathToFileURL(output + "/");
        for (const file of OFFICIAL_VM_FILES.filter((name) => name !== "bridge.cpp")) {
          expect(readFileSync(new URL(file, rebuilt)).equals(readFileSync(new URL(file, OFFICIAL_VM_DIR))), file).toBe(true);
        }
        expect(readFileSync(new URL("build.json", rebuilt), "utf8")).toBe(
          readFileSync(new URL("build.json", OFFICIAL_VM_DIR), "utf8"),
        );
      } finally {
        rmSync(output, { recursive: true, force: true });
      }
    },
    1_800_000,
  );
});
