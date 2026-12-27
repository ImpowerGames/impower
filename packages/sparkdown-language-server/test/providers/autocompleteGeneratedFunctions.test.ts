import { describe, expect } from "vitest";
import { upstreamCase } from "./completionHarness";
import { inBothPlaces, inFunction, inLuauFile } from "./typedCompletionHarness";

describe("autocomplete · a new function for a callback", () => {
  upstreamCase("anonymous_autofilled_empty", "a callback without parameters", async () => {
    await inBothPlaces(
      `
      local function foo(a: () -> ())
          a()
      end

      foo(@1)
      `,
      async (at) => {
        expect((await at("1")).acceptNewFunction()).toBe("foo(function() ¦ end)");
      },
    );
  });

  upstreamCase("anonymous_autofilled_args", "unnamed parameters are numbered", async () => {
    await inBothPlaces(
      `
      local function foo(a: (number, string) -> ())
          a()
      end

      foo(@1)
      `,
      async (at) => {
        expect((await at("1")).acceptNewFunction()).toBe("foo(function(a0: number, a1: string) ¦ end)");
      },
    );
  });

  upstreamCase("anonymous_autofilled_args_single_return", "a single return type", async () => {
    await inBothPlaces(
      `
      local function foo(a: (number, string) -> (string))
          a()
      end

      foo(@1)
      `,
      async (at) => {
        expect((await at("1")).acceptNewFunction()).toBe("foo(function(a0: number, a1: string): string ¦ end)");
      },
    );
  });

  upstreamCase("anonymous_autofilled_args_multi_return", "several return types", async () => {
    await inBothPlaces(
      `
      local function foo(a: (number, string) -> (string, number))
          a()
      end

      foo(@1)
      `,
      async (at) => {
        expect((await at("1")).acceptNewFunction()).toBe("foo(function(a0: number, a1: string): (string, number) ¦ end)");
      },
    );
  });

  upstreamCase("anonymous_autofilled__noargs_multi_return", "several return types without parameters", async () => {
    await inBothPlaces(
      `
      local function foo(a: () -> (string, number))
          a()
      end

      foo(@1)
      `,
      async (at) => {
        expect((await at("1")).acceptNewFunction()).toBe("foo(function(): (string, number) ¦ end)");
      },
    );
  });

  upstreamCase("anonymous_autofilled__varargs_multi_return", "variadic parameters", async () => {
    await inBothPlaces(
      `
      local function foo(a: (...number) -> (string, number))
          a()
      end

      foo(@1)
      `,
      async (at) => {
        expect((await at("1")).acceptNewFunction()).toBe("foo(function(...: number): (string, number) ¦ end)");
      },
    );
  });

  upstreamCase("anonymous_autofilled_multi_varargs_multi_return", "a parameter before variadic parameters", async () => {
    await inBothPlaces(
      `
      local function foo(a: (string, ...number) -> (string, number))
          a()
      end

      foo(@1)
      `,
      async (at) => {
        expect((await at("1")).acceptNewFunction()).toBe("foo(function(a0: string, ...: number): (string, number) ¦ end)");
      },
    );
  });

  upstreamCase("anonymous_autofilled_multi_varargs_varargs_return", "a variadic return", async () => {
    await inBothPlaces(
      `
      local function foo(a: (string, ...number) -> ...number)
          a()
      end

      foo(@1)
      `,
      async (at) => {
        expect((await at("1")).acceptNewFunction()).toBe("foo(function(a0: string, ...: number): ...number ¦ end)");
      },
    );
  });

  upstreamCase("anonymous_autofilled_multi_varargs_multi_varargs_return", "a return type before a variadic return", async () => {
    await inBothPlaces(
      `
      local function foo(a: (string, ...number) -> (boolean, ...number))
          a()
      end

      foo(@1)
      `,
      async (at) => {
        expect((await at("1")).acceptNewFunction()).toBe("foo(function(a0: string, ...: number): (boolean, ...number) ¦ end)");
      },
    );
  });

  upstreamCase("anonymous_autofilled_named_args", "named parameters keep their names", async () => {
    await inBothPlaces(
      `
      local function foo(a: (foo: number, bar: string) -> (string, number))
          a()
      end

      foo(@1)
      `,
      async (at) => {
        expect((await at("1")).acceptNewFunction()).toBe("foo(function(foo: number, bar: string): (string, number) ¦ end)");
      },
    );
  });

  upstreamCase("anonymous_autofilled_partially_args", "an unnamed parameter before a named one", async () => {
    await inBothPlaces(
      `
      local function foo(a: (number, bar: string) -> (string, number))
          a()
      end

      foo(@1)
      `,
      async (at) => {
        expect((await at("1")).acceptNewFunction()).toBe("foo(function(a0: number, bar: string): (string, number) ¦ end)");
      },
    );
  });

  upstreamCase("anonymous_autofilled_partially_args_last", "an unnamed parameter after a named one", async () => {
    await inBothPlaces(
      `
      local function foo(a: (foo: number, string) -> (string, number))
          a()
      end

      foo(@1)
      `,
      async (at) => {
        expect((await at("1")).acceptNewFunction()).toBe("foo(function(foo: number, a1: string): (string, number) ¦ end)");
      },
    );
  });

  upstreamCase("anonymous_autofilled_table_literal_args", "a parameter with a written table type", async () => {
    await inBothPlaces(
      `
      local function foo(a: (tbl: { x: number, y: number }) -> number) return a({x=2, y = 3}) end
      foo(@1)
      `,
      async (at) => {
        expect((await at("1")).acceptNewFunction()).toBe("foo(function(tbl: { x: number, y: number }): number ¦ end)");
      },
    );
  });

  upstreamCase("anonymous_autofilled_table_literal_args#2", "a return with a written table type", async () => {
    await inBothPlaces(
      `
      local function foo(a: () -> { x: number, y: number }) return {x=2, y = 3} end
      foo(@1)
      `,
      async (at) => {
        expect((await at("1")).acceptNewFunction()).toBe("foo(function(): { x: number, y: number } ¦ end)");
      },
    );
  });

  upstreamCase("anonymous_autofilled_generic_type_pack_vararg", "a generic type pack leaves the variadic parameter without a type", async () => {
    await inBothPlaces(
      `
      local function foo<A>(a: (...A) -> number, ...: A)
          return a(...)
      end

      foo(@1)
      `,
      async (at) => {
        expect((await at("1")).acceptNewFunction()).toBe("foo(function(...): number ¦ end)");
      },
    );
  });

  upstreamCase("anonymous_autofilled_generic_named_arg", "a generic parameter is left without a type", async () => {
    await inBothPlaces(
      `
      local function foo<A>(f: (a: A) -> number, a: A)
          return f(a)
      end

      foo(@1)
      `,
      async (at) => {
        expect((await at("1")).acceptNewFunction()).toBe("foo(function(a): number ¦ end)");
      },
    );
  });

  upstreamCase("anonymous_autofilled_generic_return_type", "a generic return type is left out", async () => {
    await inBothPlaces(
      `
      local function foo<A>(f: () -> A)
          return f()
      end

      foo(@1)
      `,
      async (at) => {
        expect((await at("1")).acceptNewFunction()).toBe("foo(function() ¦ end)");
      },
    );
  });

  upstreamCase("anonymous_autofilled_generic_on_argument_type_pack_vararg", "a callback with its own type pack takes the type its call passes", async () => {
    await inBothPlaces(
      `
      local function foo(a: <T...>(...: T...) -> number)
          return a(4, 5, 6)
      end

      foo(@1)
      `,
      async (at) => {
        expect((await at("1")).acceptNewFunction()).toBe("foo(function(...: number): number ¦ end)");
      },
    );
  });

  upstreamCase("anonymous_autofilled_typeof_args", "a parameter typed by a file's own table has no type, and by a function's local has the table written out", async () => {
    const source = `
      local t = { a = 1, b = 2 }
      local function foo(a: (foo: typeof(t)) -> ())
          a()
      end

      foo(@1)
      `;
    const file = await (await inLuauFile(source)).at("1");
    expect(file.acceptNewFunction()).toBe("foo(function(foo) ¦ end)");
    const inside = await (await inFunction(source)).at("1");
    expect(inside.acceptNewFunction()).toBe("foo(function(foo: { a: number, b: number }) ¦ end)");
  });

  upstreamCase("anonymous_autofilled_typeof_returns", "a return typed by a file's own table is left out, and by a function's local has the table written out", async () => {
    const source = `
      local t = { a = 1, b = 2 }
      local function foo(a: () -> typeof(t))
          a()
      end

      foo(@1)
      `;
    const file = await (await inLuauFile(source)).at("1");
    expect(file.acceptNewFunction()).toBe("foo(function() ¦ end)");
    const inside = await (await inFunction(source)).at("1");
    expect(inside.acceptNewFunction()).toBe("foo(function(): { a: number, b: number } ¦ end)");
  });

  upstreamCase("anonymous_autofilled_typeof_vararg", "variadic parameters typed by a file's own table have no type, and by a function's local have the table written out", async () => {
    const source = `
      local t = { a = 1, b = 2 }
      local function foo(a: (...typeof(t)) -> ())
          a()
      end

      foo(@1)
      `;
    const file = await (await inLuauFile(source)).at("1");
    expect(file.acceptNewFunction()).toBe("foo(function(...) ¦ end)");
    const inside = await (await inFunction(source)).at("1");
    expect(inside.acceptNewFunction()).toBe("foo(function(...: { a: number, b: number }) ¦ end)");
  });
});
