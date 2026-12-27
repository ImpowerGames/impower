import { describe, expect } from "vitest";
import { upstreamCase } from "./completionHarness";
import { inBothPlaces } from "./typedCompletionHarness";

describe("autocomplete · values that fit a type", () => {
  upstreamCase("type_correct_suggestion_in_argument", "an argument lists the names and fields of the parameter's type first", async () => {
    await inBothPlaces(
      `
      local function target(a: number, b: string) return a + #b end

      local one = 4
      local two = "hello"
      return target(o@1
      `,
      async (at) => {
        const list = await at("1");
        expect(list.ranks("one", "two")).toEqual({ one: "matches", two: "ordinary" });
      },
    );
    await inBothPlaces(
      `
      local function target(a: number, b: string) return a + #b end

      local one = 4
      local two = "hello"
      return target(one, t@1
      `,
      async (at) => {
        const list = await at("1");
        expect(list.ranks("two", "one")).toEqual({ two: "matches", one: "ordinary" });
      },
    );
    await inBothPlaces(
      `
      local function target(a: number, b: string) return a + #b end

      local a = { one = 4, two = "hello" }
      return target(a.@1
      `,
      async (at) => {
        const list = await at("1");
        expect(list.ranks("one", "two")).toEqual({ one: "matches", two: "ordinary" });
      },
    );
    await inBothPlaces(
      `
      local function target(a: number, b: string) return a + #b end

      local a = { one = 4, two = "hello" }
      return target(a.one, a.@1
      `,
      async (at) => {
        const list = await at("1");
        expect(list.ranks("two", "one")).toEqual({ two: "matches", one: "ordinary" });
      },
    );
    await inBothPlaces(
      `
      local function target(a: string?) return #b end

      local a = { one = 4, two = "hello" }
      return target(a.@1
      `,
      async (at) => {
        const list = await at("1");
        expect(list.ranks("two", "one")).toEqual({ two: "matches", one: "ordinary" });
      },
    );
  });

  upstreamCase("type_correct_suggestion_in_table", "a field's value lists the fields of the declared type first", async () => {
    await inBothPlaces(
      `
      type Foo = { a: number, b: string }
      local a = { one = 4, two = "hello" }
      local b: Foo = { a = a.@1
      `,
      async (at) => {
        const list = await at("1");
        expect(list.context).toBe("property");
        expect(list.ranks("one", "two")).toEqual({ one: "matches", two: "ordinary" });
      },
    );
    await inBothPlaces(
      `
      type Foo = { a: number, b: string }
      local a = { one = 4, two = "hello" }
      local b: Foo = { b = a.@1
      `,
      async (at) => {
        const list = await at("1");
        expect(list.context).toBe("property");
        expect(list.ranks("two", "one")).toEqual({ two: "matches", one: "ordinary" });
      },
    );
  });

  upstreamCase("type_correct_function_return_types", "an argument lists the functions that return the parameter's type before the others", async () => {
    await inBothPlaces(
      `
      local function target(a: number, b: string) return a + #b end
      local function bar1(a: number) return -a end
      local function bar2(a: string) return a .. 'x' end

      return target(b@1
      `,
      async (at) => {
        const list = await at("1");
        expect(list.ranks("bar1", "bar2")).toEqual({ bar1: "returnsMatch", bar2: "ordinary" });
      },
    );
    await inBothPlaces(
      `
      local function target(a: number, b: string) return a + #b end
      local function bar1(a: number) return -a end
      local function bar2(a: string) return a .. 'x' end

      return target(bar1, b@1
      `,
      async (at) => {
        const list = await at("1");
        expect(list.ranks("bar2", "bar1")).toEqual({ bar2: "returnsMatch", bar1: "ordinary" });
      },
    );
    await inBothPlaces(
      `
      local function target(a: number, b: string) return a + #b end
      local function bar1(a: number): (...number) return -a, a end
      local function bar2(a: string) return a .. 'x' end

      return target(b@1
      `,
      async (at) => {
        const list = await at("1");
        expect(list.ranks("bar1", "bar2")).toEqual({ bar1: "returnsMatch", bar2: "ordinary" });
      },
    );
  });

  upstreamCase("type_correct_function_no_parenthesis", "a function that fits as an argument is inserted without a call", async () => {
    await inBothPlaces(
      `
      local function target(a: (number) -> number) return a(4) end
      local function bar1(a: number) return -a end
      local function bar2(a: string) return a .. 'x' end

      return target(b@1
      `,
      async (at) => {
        const list = await at("1");
        expect(list.ranks("bar1", "bar2")).toEqual({ bar1: "matches", bar2: "ordinary" });
        expect(list.accept("bar1")).toContain("bar1¦");
      },
    );
  });

  upstreamCase("function_in_assignment_has_parentheses", "a function in a value is inserted with the cursor between its parentheses", async () => {
    await inBothPlaces(
      `
      local function bar(a: number) return -a end
      local abc = b@1
      `,
      async (at) => {
        const list = await at("1");
        expect(list.labels).toContain("bar");
        expect(list.accept("bar")).toContain("bar(¦)");
      },
    );
  });

  upstreamCase("function_result_passed_to_function_has_parentheses", "a function without parameters is inserted with the cursor after its call", async () => {
    await inBothPlaces(
      `
      local function foo() return 1 end
      local function bar(a: number) return -a end
      local abc = bar(@1)
      `,
      async (at) => {
        const list = await at("1");
        expect(list.labels).toContain("foo");
        expect(list.accept("foo")).toContain("foo()¦");
      },
    );
  });

  upstreamCase("type_correct_keywords", "an argument lists the keywords that fit its type first", async () => {
    await inBothPlaces(
      `
      local function a(x: boolean) end
      local function b(x: number?) end
      local function c(x: (number) -> string) end
      local function d(x: ((number) -> string)?) end
      local function e(x: ((number) -> string) & ((boolean) -> number)) end

      local tru = {}
      local ni = false

      local ac = a(t@1)
      local bc = b(n@2)
      local cc = c(f@3)
      local dc = d(f@4)
      local ec = e(f@5)
      `,
      async (at) => {
        {
          const list = await at("1");
          expect(list.ranks("tru", "true", "false")).toEqual({ tru: "ordinary", true: "matches", false: "matches" });
        }
        {
          const list = await at("2");
          expect(list.ranks("ni", "nil")).toEqual({ ni: "ordinary", nil: "matches" });
        }
        {
          const list = await at("3");
          expect(list.ranks("false", "function")).toEqual({ false: "ordinary", function: "matches" });
        }
        for (const marker of ["4", "5"]) {
          const list = await at(marker);
          expect(list.ranks("function")).toEqual({ function: "matches" });
        }
      },
    );
  });

  upstreamCase("autocomplete_first_function_arg_expected_type", "a first argument lists the functions that return its type first", async () => {
    await inBothPlaces(
      `
      local function foo1() return 1 end
      local function foo2() return "1" end

      local function bar0() return "got" .. a end
      local function bar1(a: number) return "got " .. a end
      local function bar2(a: number, b: string) return "got " .. a .. b end

      local t = {}
      function t:bar1(a: number) return "got " .. a end

      local r1 = bar0(@1)
      local r2 = bar1(@2)
      local r3 = bar2(@3)
      local r4 = t:bar1(@4)
      `,
      async (at) => {
        {
          const list = await at("1");
          expect(list.ranks("foo1", "foo2")).toEqual({ foo1: "ordinary", foo2: "ordinary" });
        }
        for (const marker of ["2", "3", "4"]) {
          const list = await at(marker);
          expect(list.ranks("foo1", "foo2")).toEqual({ foo1: "returnsMatch", foo2: "ordinary" });
        }
      },
    );
  });

  upstreamCase("autocomplete_boolean_singleton", "an argument that must be true lists true first", async () => {
    await inBothPlaces(
      `
      local function f(x: true) end
      f(@1)
      `,
      async (at) => {
        const list = await at("1");
        expect(list.context).toBe("expression");
        expect(list.ranks("true", "false")).toEqual({ true: "matches", false: "ordinary" });
      },
    );
  });

  upstreamCase("function_in_assignment_has_parentheses_2", "an overloaded function is inserted with the cursor between its parentheses", async () => {
    await inBothPlaces(
      `
      local bar: ((number) -> number) & (number, number) -> number)
      local abc = b@1
      `,
      async (at) => {
        const list = await at("1");
        expect(list.labels).toContain("bar");
        expect(list.accept("bar")).toContain("bar(¦)");
      },
    );
  });

  upstreamCase("type_correct_suggestion_for_overloads", "an overloaded function's argument lists a match first only where one overload is left", async () => {
    for (const overload of ["(string) -> number", "(number) -> number"]) {
      await inBothPlaces(
        `
        local target: ((number) -> string) & (${overload}))
        local one = 4
        local two = "hello"
        return target(o@1)
        `,
        async (at) => {
          expect((await at("1")).ranks("one", "two")).toEqual({ one: "ordinary", two: "ordinary" });
        },
      );
    }
    await inBothPlaces(
      `
      local target: ((number, number) -> string) & ((string) -> number))
      local one = 4
      local two = "hello"
      return target(1, o@1)
      `,
      async (at) => {
        expect((await at("1")).ranks("one", "two")).toEqual({ one: "matches", two: "ordinary" });
      },
    );
  });

  upstreamCase("autocomplete_response_perf1", "a function with a hundred overloads does not keep the list from being typed", async () => {
    const parts = Array.from({ length: 100 }, (_, index) => index);
    const overloads = parts.map((index) => `(('s${index}', extra: Instance?) -> T${index})`);
    await inBothPlaces(
      [
        ...parts.map((index) => `type T${index} = { f${index}: number }`),
        `type Instance = { new: ${overloads.join(" & ")} }`,
        "local Instance: Instance = {} :: any",
        "local function c(): boolean return t@1 end",
      ].join("\n"),
      async (at) => {
        expect((await at("1")).ranks("true", "Instance")).toEqual({ true: "matches", Instance: "ordinary" });
      },
    );
  });

  upstreamCase("autocomplete_subtyping_recursion_limit", "a type nested a hundred levels deep still offers the names in scope", async () => {
    const parts = Array.from({ length: 100 }, (_, index) => index);
    const nested = `${parts.map((index) => `(nil|({a${index}:number}&`).join("")}(nil|{a100:number})${"))".repeat(100)}`;
    await inBothPlaces(`local x1 : ${nested}\nlocal y : {a1:number} = x@1`, async (at) => {
      expect((await at("1")).labels).toEqual(expect.arrayContaining(["true", "x1"]));
    });
  });
});
