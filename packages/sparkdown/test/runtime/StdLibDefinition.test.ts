import { describe, expect, it } from "vitest";
import { METHOD_DISPATCH } from "../../src/ts-vm/MethodDispatch";
import {
  STDLIB,
  STDLIB_IMPLEMENTATIONS,
  joinStdLib,
} from "../../src/ts-vm/StdLib";
import { NativeFunctionCall } from "../../src/ts-vm/NativeFunctionCall";
import { NATIVE_FUNCTION_ARITIES } from "../../src/program/stdlib/nativeFunctions";
import { STDLIB_CONSTANTS } from "../../src/program/stdlib/stdLibConstants";
import {
  STDLIB_CONSTANT_NAMES,
  STDLIB_METHOD_NAMES,
  STDLIB_SIGNATURES,
  VARIADIC_ARITY,
  lookupStdLibBuiltin,
  lookupStdLibSignature,
  type StdLibSignature,
} from "../../src/program/stdlib/StdLibSignatures";

const sorted = (names: Iterable<string>) => [...names].sort();

describe("the standard library definition file", () => {
  it("declares exactly the functions StdLib.ts implements", () => {
    expect(sorted(STDLIB_SIGNATURES.keys())).toEqual(
      sorted(Object.keys(STDLIB_IMPLEMENTATIONS)),
    );
    expect(STDLIB.size).toBe(STDLIB_SIGNATURES.size);
  });

  it("names exactly the constants stdLibConstants.ts defines", () => {
    expect(sorted(STDLIB_CONSTANT_NAMES)).toEqual(
      sorted(Object.keys(STDLIB_CONSTANTS)),
    );
  });

  it("names exactly the methods MethodDispatch.ts dispatches", () => {
    expect(sorted(STDLIB_METHOD_NAMES)).toEqual(
      sorted(Object.keys(METHOD_DISPATCH)),
    );
  });

  it("gives the compiler the native functions the VM registers, each with the arity the VM calls it with", () => {
    NativeFunctionCall.GenerateNativeFunctionsIfNecessary();
    const registered = [...NativeFunctionCall._nativeFunctions!].map(
      ([name, native]) => [name, native.numberOfParameters],
    );
    expect(Object.fromEntries(NATIVE_FUNCTION_ARITIES)).toEqual(
      Object.fromEntries(registered),
    );
  });

  it("refuses a function declared in the file with no implementation", () => {
    const signatures = new Map<string, StdLibSignature>([
      ["math.abs", { arity: 1, pure: true }],
      ["math.cbrt", { arity: 1, pure: true }],
    ]);
    expect(() =>
      joinStdLib(signatures, { "math.abs": (_, [v]) => Math.abs(v) }),
    ).toThrow("declared in sparkdown.stdlib.yaml with no implementation: math.cbrt");
  });

  it("refuses an implementation the file does not declare", () => {
    const signatures = new Map<string, StdLibSignature>([
      ["math.abs", { arity: 1, pure: true }],
    ]);
    expect(() =>
      joinStdLib(signatures, {
        "math.abs": (_, [v]) => Math.abs(v),
        "math.cbrt": (_, [v]) => Math.cbrt(v),
      }),
    ).toThrow("implemented with no declaration in sparkdown.stdlib.yaml: math.cbrt");
  });

  it("reads the signature marks the compiler emits from", () => {
    expect(lookupStdLibSignature("math.abs")).toEqual({
      arity: 1,
      pure: true,
      params: ["number"],
    });
    expect(lookupStdLibSignature("math.max")).toEqual({
      arity: VARIADIC_ARITY,
      minArgs: 1,
      pure: true,
      params: ["number"],
    });
    expect(lookupStdLibSignature("math.atan2")?.deprecated).toMatch(
      /math\.atan\(y, x\)/,
    );
  });

  it("resolves the ink aliases by argument count", () => {
    expect(lookupStdLibBuiltin("count", "turns", 1)).toBe("TURNS_SINCE");
    expect(lookupStdLibBuiltin("count", "turns", 0)).toBe("count.turns");
    expect(lookupStdLibBuiltin("count", "visits", 1)).toBe("READ_COUNT");
    expect(lookupStdLibBuiltin("count", "visited", 0)).toBe("READ_COUNT");
  });
});
