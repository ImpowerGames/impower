import { describe, expect } from "vitest";
import { upstreamCase } from "./completionHarness";
import { inBothPlaces } from "./typedCompletionHarness";

describe("autocomplete · type annotations", () => {
  upstreamCase("local_types_builtin", "a local's annotation offers the built-in types", async () => {
    await inBothPlaces(
      `
      local a: n@1
      local b: string = "don't trip"
      `,
      async (at) => {
        const list = await at("1");
        expect(list.context).toBe("type");
        expect(list.labels).toEqual(expect.arrayContaining(["nil", "number"]));
      },
    );
  });

  upstreamCase("private_types", "a type declared in a block is offered in that block only", async () => {
    await inBothPlaces(
      `
      do
          type num = number
          local a: n@1u
          local b: nu@2m
      end
      local a: nu@3
      `,
      async (at) => {
        for (const marker of ["1", "2"]) {
          const list = await at(marker);
          expect(list.labels).toEqual(expect.arrayContaining(["num", "number"]));
        }
        {
          const list = await at("3");
          expect(list.labels).toContain("number");
          expect(list.labels).not.toContain("num");
        }
      },
    );
  });

  upstreamCase("type_scoping_easy", "the innermost type of a name is the one offered", async () => {
    await inBothPlaces(
      `
      type Table = { a: number, b: number }
      do
          type Table = { x: string, y: string }
          local a: T@1
      end
      `,
      async (at) => {
        const list = await at("1");
        expect(list.labels).toContain("Table");
      },
    );
  });

  upstreamCase("argument_types", "a parameter's annotation offers the built-in types", async () => {
    await inBothPlaces(
      `
      local function f(a: n@1
      local b: string = "don't trip"
      `,
      async (at) => {
        const list = await at("1");
        expect(list.context).toBe("type");
        expect(list.labels).toEqual(expect.arrayContaining(["nil", "number"]));
      },
    );
  });

  upstreamCase("return_types", "a return annotation offers the built-in types", async () => {
    await inBothPlaces(
      `
      local function f(a: number): n@1
      local b: string = "don't trip"
      `,
      async (at) => {
        const list = await at("1");
        expect(list.context).toBe("type");
        expect(list.labels).toEqual(expect.arrayContaining(["nil", "number"]));
      },
    );
  });

  upstreamCase("as_types", "a cast offers the built-in types", async () => {
    await inBothPlaces(
      `
      local a: any = 5
      local b: number = (a :: n@1
      `,
      async (at) => {
        const list = await at("1");
        expect(list.context).toBe("type");
        expect(list.labels).toEqual(expect.arrayContaining(["nil", "number"]));
      },
    );
  });

  upstreamCase("function_type_types", "every part of a function type offers the built-in types", async () => {
    await inBothPlaces(
      `
      local a: (n@1
      local b: (number, (n@2
      local c: (number, (number) -> n@3
      local d: (number, (number) -> (number, n@4
      local e: (n: n@5
      `,
      async (at) => {
        for (const marker of ["1", "2", "3", "4", "5"]) {
          const list = await at(marker);
          expect(list.labels).toEqual(expect.arrayContaining(["nil", "number"]));
        }
      },
    );
  });

  upstreamCase("generic_types", "a function's own type parameters are offered in its signature", async () => {
    await inBothPlaces(
      `
      function f<Tee, Use>(a: T@1
      local b: string = "don't trip"
      `,
      async (at) => {
        const list = await at("1");
        expect(list.context).toBe("type");
        expect(list.labels).toContain("Tee");
      },
    );
  });

  upstreamCase("type_correct_local_type_suggestion", "a local's annotation lists the type of its value first", async () => {
    await inBothPlaces(
      `
      local b: s@1 = "str"
      `,
      async (at) => {
        const list = await at("1");
        expect(list.ranks("string")).toEqual({ string: "matches" });
      },
    );
    await inBothPlaces(
      `
      local function f() return "str" end
      local b: s@1 = f()
      `,
      async (at) => {
        const list = await at("1");
        expect(list.ranks("string")).toEqual({ string: "matches" });
      },
    );
    await inBothPlaces(
      `
      local b: s@1, c: n@2 = "str", 2
      `,
      async (at) => {
        {
          const list = await at("1");
          expect(list.ranks("string")).toEqual({ string: "matches" });
        }
        {
          const list = await at("2");
          expect(list.ranks("number")).toEqual({ number: "matches" });
        }
      },
    );
    await inBothPlaces(
      `
      local function f() return 1, "str", 3 end
      local a: b@1, b: n@2, c: s@3, d: n@4 = false, f()
      `,
      async (at) => {
        {
          const list = await at("1");
          expect(list.ranks("boolean")).toEqual({ boolean: "matches" });
        }
        for (const marker of ["2", "4"]) {
          const list = await at(marker);
          expect(list.ranks("number")).toEqual({ number: "matches" });
        }
        {
          const list = await at("3");
          expect(list.ranks("string")).toEqual({ string: "matches" });
        }
      },
    );
    await inBothPlaces(
      `
      local function f(): ...number return 1, 2, 3 end
      local a: boolean, b: n@1 = false, f()
      `,
      async (at) => {
        const list = await at("1");
        expect(list.ranks("number")).toEqual({ number: "matches" });
      },
    );
  });

  upstreamCase("type_correct_function_type_suggestion", "each part of a function type lists the type the assigned function has there first", async () => {
    await inBothPlaces(
      `
      local b: (n@1) -> number = function(a: number, b: string) return a + #b end
      `,
      async (at) => {
        const list = await at("1");
        expect(list.ranks("number")).toEqual({ number: "matches" });
      },
    );
    await inBothPlaces(
      `
      local b: (number, s@1 = function(a: number, b: string) return a + #b end
      `,
      async (at) => {
        const list = await at("1");
        expect(list.ranks("string")).toEqual({ string: "matches" });
      },
    );
    await inBothPlaces(
      `
      local b: (number, string) -> b@1 = function(a: number, b: string): boolean return a + #b == 0 end
      `,
      async (at) => {
        const list = await at("1");
        expect(list.ranks("boolean")).toEqual({ boolean: "matches" });
      },
    );
    await inBothPlaces(
      `
      local b: (number, ...s@1) = function(a: number, ...: string) return a end
      `,
      async (at) => {
        const list = await at("1");
        expect(list.ranks("string")).toEqual({ string: "matches" });
      },
    );
    await inBothPlaces(
      `
      local b: (number) -> ...s@1 = function(a: number): ...string return "a", "b", "c" end
      `,
      async (at) => {
        const list = await at("1");
        expect(list.ranks("string")).toEqual({ string: "matches" });
      },
    );
  });

  upstreamCase("type_correct_full_type_suggestion", "an empty annotation offers the whole type of the value", async () => {
    await inBothPlaces(
      `
      local b:@1 @2= "str"
      `,
      async (at) => {
        for (const marker of ["1", "2"]) {
          const list = await at(marker);
          expect(list.ranks("string")).toEqual({ string: "matches" });
        }
      },
    );
    await inBothPlaces(
      `
      local b: @1= function(a: number) return -a end
      `,
      async (at) => {
        const list = await at("1");
        expect(list.ranks("(number) -> number")).toEqual({ "(number) -> number": "matches" });
      },
    );
  });

  upstreamCase("type_correct_argument_type_suggestion", "a parameter's annotation lists the type its uses need first", async () => {
    await inBothPlaces(
      `
      local function target(a: number, b: string) return a + #b end

      local function d(a: n@1, b)
          return target(a, b)
      end
      `,
      async (at) => {
        const list = await at("1");
        expect(list.ranks("number")).toEqual({ number: "matches" });
      },
    );
    await inBothPlaces(
      `
      local function target(a: number, b: string) return a + #b end

      local function d(a, b: s@1)
          return target(a, b)
      end
      `,
      async (at) => {
        const list = await at("1");
        expect(list.ranks("string")).toEqual({ string: "matches" });
      },
    );
    await inBothPlaces(
      `
      local function target(a: number, b: string) return a + #b end

      local function d(a:@1 @2, b)
          return target(a, b)
      end
      `,
      async (at) => {
        for (const marker of ["1", "2"]) {
          const list = await at(marker);
          expect(list.ranks("number")).toEqual({ number: "matches" });
        }
      },
    );
    await inBothPlaces(
      `
      local function target(a: number, b: string) return a + #b end

      local function d(a, b: @1)@2: number
          return target(a, b)
      end
      `,
      async (at) => {
        {
          const list = await at("1");
          expect(list.ranks("string")).toEqual({ string: "matches" });
        }
        {
          const list = await at("2");
          expect(list.ranks("string")).toEqual({ string: "ordinary" });
        }
      },
    );
  });

  upstreamCase("type_correct_expected_argument_type_suggestion", "a callback's parameter lists the type the callee passes first", async () => {
    await inBothPlaces(
      `
      local function target(callback: (a: number, b: string) -> number) return callback(4, "hello") end

      local x = target(function(a: @1
      `,
      async (at) => {
        const list = await at("1");
        expect(list.ranks("number")).toEqual({ number: "matches" });
      },
    );
    await inBothPlaces(
      `
      local function target(callback: (a: number, b: string) -> number) return callback(4, "hello") end

      local x = target(function(a: n@1
      `,
      async (at) => {
        const list = await at("1");
        expect(list.ranks("number")).toEqual({ number: "matches" });
      },
    );
    await inBothPlaces(
      `
      local function target(callback: (a: number, b: string) -> number) return callback(4, "hello") end

      local x = target(function(a: n@1, b: @2)
          return a + #b
      end)
      `,
      async (at) => {
        {
          const list = await at("1");
          expect(list.ranks("number")).toEqual({ number: "matches" });
        }
        {
          const list = await at("2");
          expect(list.ranks("string")).toEqual({ string: "matches" });
        }
      },
    );
    await inBothPlaces(
      `
      local function target(callback: (...number) -> number) return callback(1, 2, 3) end

      local x = target(function(a: n@1)
          return a
      end
      `,
      async (at) => {
        const list = await at("1");
        expect(list.ranks("number")).toEqual({ number: "matches" });
      },
    );
  });

  upstreamCase("type_correct_expected_argument_type_pack_suggestion", "a callback's variadic parameter lists the type the callee passes first", async () => {
    await inBothPlaces(
      `
      local function target(callback: (...number) -> number) return callback(1, 2, 3) end

      local x = target(function(...:n@1)
          return a
      end
      `,
      async (at) => {
        const list = await at("1");
        expect(list.ranks("number")).toEqual({ number: "matches" });
      },
    );
    await inBothPlaces(
      `
      local function target(callback: (...number) -> number) return callback(1, 2, 3) end

      local x = target(function(a:number, b:number, ...:@1)
          return a + b
      end
      `,
      async (at) => {
        const list = await at("1");
        expect(list.ranks("number")).toEqual({ number: "matches" });
      },
    );
  });

  upstreamCase("type_correct_expected_return_type_suggestion", "a callback's return annotation lists the type the callee expects first", async () => {
    await inBothPlaces(
      `
      local function target(callback: () -> number) return callback() end

      local x = target(function(): n@1
          return 1
      end
      `,
      async (at) => {
        const list = await at("1");
        expect(list.ranks("number")).toEqual({ number: "matches" });
      },
    );
    await inBothPlaces(
      `
      local function target(callback: () -> (number, number)) return callback() end

      local x = target(function(): (number, n@1
          return 1, 2
      end
      `,
      async (at) => {
        const list = await at("1");
        expect(list.ranks("number")).toEqual({ number: "matches" });
      },
    );
  });

  upstreamCase("type_correct_expected_return_type_pack_suggestion", "a callback's variadic return lists the type the callee expects first", async () => {
    await inBothPlaces(
      `
      local function target(callback: () -> ...number) return callback() end

      local x = target(function(): ...n@1
          return 1, 2, 3
      end
      `,
      async (at) => {
        const list = await at("1");
        expect(list.ranks("number")).toEqual({ number: "matches" });
      },
    );
    await inBothPlaces(
      `
      local function target(callback: () -> ...number) return callback() end

      local x = target(function(): (number, number, ...n@1
          return 1, 2, 3
      end
      `,
      async (at) => {
        const list = await at("1");
        expect(list.ranks("number")).toEqual({ number: "matches" });
      },
    );
  });

  upstreamCase("type_correct_expected_argument_type_suggestion_optional", "an optional callback's parameter lists the type the callee passes first", async () => {
    await inBothPlaces(
      `
      local function target(callback: nil | (a: number, b: string) -> number) return callback(4, "hello") end

      local x = target(function(a: @1
      `,
      async (at) => {
        const list = await at("1");
        expect(list.ranks("number")).toEqual({ number: "matches" });
      },
    );
  });

  upstreamCase("type_correct_expected_argument_type_suggestion_self", "a callback passed to a method lists the types the method passes first", async () => {
    await inBothPlaces(
      `
      local t = {}
      t.x = 5
      function t:target(callback: (a: number, b: string) -> number) return callback(self.x, "hello") end

      local x = t:target(function(a: @1, b:@2 ) end)
      local y = t.target(t, function(a: number, b: @3) end)
      `,
      async (at) => {
        {
          const list = await at("1");
          expect(list.ranks("number")).toEqual({ number: "matches" });
        }
        for (const marker of ["2", "3"]) {
          const list = await at(marker);
          expect(list.ranks("string")).toEqual({ string: "matches" });
        }
      },
    );
  });

  upstreamCase("do_not_suggest_synthetic_table_name", "a table type named only after its variable is not offered", async () => {
    await inBothPlaces(
      `
      local foo = { a = 1, b = 2 }
      local bar: @1= foo
      `,
      async (at) => {
        const list = await at("1");
        expect(list.labels).not.toContain("foo");
      },
    );
  });

  upstreamCase("type_correct_sealed_table", "an empty annotation offers a function's type with its table parameter", async () => {
    await inBothPlaces(
      `
      local function f(a: { x: number, y: number }) return a.x + a.y end
      local fp: @1= f
      `,
      async (at) => {
        const list = await at("1");
        expect(list.labels).toContain("({ x: number, y: number }) -> number");
      },
    );
  });

  upstreamCase("autocomplete_explicit_type_pack", "an explicit type pack offers the built-in types", async () => {
    await inBothPlaces(
      `
      type A<T...> = () -> T...
      local a: A<(number, s@1>
      `,
      async (at) => {
        const list = await at("1");
        expect(list.context).toBe("type");
        expect(list.labels).toEqual(expect.arrayContaining(["number", "string"]));
      },
    );
  });

  upstreamCase("autocomplete_default_type_parameters", "a type parameter's default offers the built-in types", async () => {
    await inBothPlaces(
      `
      type A<T = @1> = () -> T
      `,
      async (at) => {
        const list = await at("1");
        expect(list.context).toBe("type");
        expect(list.labels).toEqual(expect.arrayContaining(["number", "string"]));
      },
    );
  });

  upstreamCase("autocomplete_default_type_pack_parameters", "a type pack's default offers the built-in types", async () => {
    await inBothPlaces(
      `
      type A<T... = ...@1> = () -> T
      `,
      async (at) => {
        const list = await at("1");
        expect(list.context).toBe("type");
        expect(list.labels).toEqual(expect.arrayContaining(["number", "string"]));
      },
    );
  });

  upstreamCase("suggest_exported_types", "an exported type is offered in the file that declares it", async () => {
    await inBothPlaces(
      `
      export type Type = {a: number}
      local a: T@1
      `,
      async (at) => {
        const list = await at("1");
        expect(list.context).toBe("type");
        expect(list.labels).toContain("Type");
      },
    );
  });

  upstreamCase("type_function_has_types_definitions", "a type function's body is offered the types library", async () => {
    await inBothPlaces(
      `
      type function foo()
          types.@1
      end
      `,
      async (at) => {
        const list = await at("1");
        expect(list.labels).toContain("singleton");
      },
    );
  });

  upstreamCase("type_function_private_scope", "a type function sees other type functions, and the code around them does not", async () => {
    await inBothPlaces(
      `
      local function thisShouldNotBeThere() end

      type function thisShouldBeThere() end

      type function foo()
          this@1
      end

      this@2
      `,
      async (at) => {
        {
          const list = await at("1");
          expect(list.labels).toContain("thisShouldBeThere");
          expect(list.labels).not.toContain("thisShouldNotBeThere");
          expect(list.labels).not.toContain("thisAlsoShouldNotBeThere");
        }
        {
          const list = await at("2");
          expect(list.labels).toContain("thisShouldNotBeThere");
          expect(list.labels).not.toContain("thisShouldBeThere");
        }
      },
    );
  });
});
