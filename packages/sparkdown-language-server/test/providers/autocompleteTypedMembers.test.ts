import { describe, expect } from "vitest";
import { upstreamCase } from "./completionHarness";
import { inBothPlaces } from "./typedCompletionHarness";

const LUAU_STRING_METHODS = ["byte", "char", "find", "format", "gmatch", "gsub", "len", "lower", "match", "pack", "packsize", "rep", "reverse", "split", "sub", "unpack", "upper"];
const SPARKDOWN_STRING_METHODS = ["at", "contains", "endswith", "padend", "padstart", "startswith", "trim", "trimend", "trimstart"];

describe("autocomplete · members read from types", () => {
  upstreamCase("table_union", "a union offers the fields every option has", async () => {
    await inBothPlaces(
      `
      type t1 = { a1 : string, b2 : number }
      type t2 = { b2 : string, c3 : string }
      function func(abc : t1 | t2)
          abc.  @1
      end
      `,
      async (at) => {
        const list = await at("1");
        expect(list.context).toBe("property");
        expect([...list.labels].sort()).toEqual(["b2"]);
      },
    );
  });

  upstreamCase("table_intersection", "an intersection offers the fields of every part", async () => {
    await inBothPlaces(
      `
      type t1 = { a1 : string, b2 : number }
      type t2 = { b2 : number, c3 : string }
      function func(abc : t1 & t2)
          abc.  @1
      end
      `,
      async (at) => {
        const list = await at("1");
        expect(list.context).toBe("property");
        expect([...list.labels].sort()).toEqual(["a1", "b2", "c3"]);
      },
    );
  });

  upstreamCase("get_string_completions", "a string literal offers the string methods", async () => {
    await inBothPlaces(
      `
      local a = ("foo"):@1
      `,
      async (at) => {
        const list = await at("1");
        expect(list.context).toBe("property");
        expect([...list.labels].sort()).toEqual([...LUAU_STRING_METHODS, ...SPARKDOWN_STRING_METHODS].sort());
      },
    );
  });

  upstreamCase("optional_members", "an optional table offers its fields", async () => {
    await inBothPlaces(
      `
      local a = { x = 2, y = 3 }
      type A = typeof(a)
      local b: A? = a
      return b.@1
      `,
      async (at) => {
        const list = await at("1");
        expect([...list.labels].sort()).toEqual(["x", "y"]);
      },
    );
    await inBothPlaces(
      `
      local a = { x = 2, y = 3 }
      type A = typeof(a)
      local b: nil | A = a
      return b.@1
      `,
      async (at) => {
        const list = await at("1");
        expect([...list.labels].sort()).toEqual(["x", "y"]);
      },
    );
    await inBothPlaces(
      `
      local b: nil | nil
      return b.@1
      `,
      async (at) => {
        const list = await at("1");
        expect(list.labels).toEqual([]);
      },
    );
  });

  upstreamCase("suggest_table_keys", "a table offers the keys its declared type has left, and none without a declared type", async () => {
    await inBothPlaces(
      `
      type Test = { first: number, second: number }
      local t: Test = { f@1 }
      `,
      async (at) => {
        const list = await at("1");
        expect(list.context).toBe("property");
        expect(list.labels).toEqual(expect.arrayContaining(["first", "second"]));
      },
    );
    await inBothPlaces(
      `
      type Test = { first: number } & { second: number }
      local t: Test = { f@1 }
      `,
      async (at) => {
        const list = await at("1");
        expect(list.context).toBe("property");
        expect(list.labels).toEqual(expect.arrayContaining(["first", "second"]));
      },
    );
    await inBothPlaces(
      `
      type Test = { first: number, second: number } | { second: number, third: number }
      local t: Test = { s@1 }
      `,
      async (at) => {
        const list = await at("1");
        expect(list.context).toBe("property");
        expect(list.labels).toContain("second");
        expect(list.labels).not.toContain("first");
        expect(list.labels).not.toContain("third");
      },
    );
    await inBothPlaces(
      `
      type Test = { first: (number) -> number, second: number }
      local t: Test = { f@1 }
      `,
      async (at) => {
        const list = await at("1");
        expect(list.context).toBe("property");
        expect(list.labels).toContain("first");
        expect(list.accept("first")).toContain("first¦");
      },
    );
    await inBothPlaces(
      `
      type Test = { first: number, second: number }
      local t: Test = { f@1 = 2 }
      `,
      async (at) => {
        const list = await at("1");
        expect(list.context).toBe("property");
        expect(list.labels).toEqual(expect.arrayContaining(["first", "second"]));
      },
    );
    await inBothPlaces(
      `
      type Test = { first: number, second: number }
      local t: Test = { ["f@1"] }
      `,
      async (at) => {
        const list = await at("1");
        expect(list.context).toBe("property");
        expect(list.labels).toEqual(expect.arrayContaining(["first", "second"]));
      },
    );
    await inBothPlaces(
      `
      type Test = { first: number, second: number }
      local t: Test = { "f@1" }
      `,
      async (at) => {
        const list = await at("1");
        expect(list.context).toBe("string");
        expect(list.labels).not.toContain("first");
        expect(list.labels).not.toContain("second");
      },
    );
    await inBothPlaces(
      `
      type Test = { first: number, second: number }
      local t: Test = { first = 2, s@1 }
      `,
      async (at) => {
        const list = await at("1");
        expect(list.context).toBe("property");
        expect(list.labels).toContain("second");
        expect(list.labels).not.toContain("first");
      },
    );
    await inBothPlaces(
      `
      type Test = { first: number, second: number }
      local t: Test = { first@1 }
      `,
      async (at) => {
        const list = await at("1");
        expect(list.context).toBe("property");
        expect(list.labels).toEqual(expect.arrayContaining(["first", "second"]));
      },
    );
    await inBothPlaces(
      `
      local t = {
          { first = 5, second = 10 },
          { f@1 }
      }
      `,
      async (at) => {
        const list = await at("1");
        expect(list.labels).not.toContain("first");
        expect(list.labels).not.toContain("second");
      },
    );
    await inBothPlaces(
      `
      local t = {
          [2] = { first = 5, second = 10 },
          [5] = { f@1 }
      }
      `,
      async (at) => {
        const list = await at("1");
        expect(list.labels).not.toContain("first");
        expect(list.labels).not.toContain("second");
      },
    );
  });

  upstreamCase("suggest_table_keys_no_initial_character", "an empty table offers the keys of its declared type", async () => {
    await inBothPlaces(
      `
      type Test = { first: number, second: number }
      local t: Test = { @1 }
      `,
      async (at) => {
        const list = await at("1");
        expect(list.context).toBe("property");
        expect(list.labels).toEqual(expect.arrayContaining(["first", "second"]));
      },
    );
  });

  upstreamCase("suggest_table_keys_no_initial_character_2", "a key the table already has is not offered again", async () => {
    await inBothPlaces(
      `
      type Test = { first: number, second: number }
      local t: Test = { first = 1, @1 }
      `,
      async (at) => {
        const list = await at("1");
        expect(list.context).toBe("property");
        expect(list.labels).toContain("second");
        expect(list.labels).not.toContain("first");
      },
    );
  });

  upstreamCase("suggest_table_keys_no_initial_character_3", "a table argument offers the keys of the parameter's type", async () => {
    await inBothPlaces(
      `
      type Properties = { TextScaled: boolean, Text: string }
      local function create(props: Properties) end

      create({ @1 })
      `,
      async (at) => {
        const list = await at("1");
        expect(list.context).toBe("property");
        expect(list.labels).toEqual(expect.arrayContaining(["TextScaled", "Text"]));
      },
    );
  });

  upstreamCase("autocomplete_oop_implicit_self", "an instance offers the methods of its class", async () => {
    await inBothPlaces(
      `
      --!strict
      local Class = {}
      Class.__index = Class
      type Class = typeof(setmetatable({} :: { x: number }, Class))
      function Class.new(x: number): Class
          return setmetatable({x = x}, Class)
      end
      function Class.getx(self: Class)
          return self.x
      end
      function test()
          local c = Class.new(42)
          local n = c:@1
          print(n)
      end
      `,
      async (at) => {
        const list = await at("1");
        expect(list.labels).toContain("getx");
      },
    );
  });

  upstreamCase("no_incompatible_self_calls_2", "a colon lists an overloaded function that takes no table last", async () => {
    await inBothPlaces(
      `
      local f: (() -> number) & ((number) -> number) = function(x: number?) return 2 end
      local t = {}
      t.f = f
      t:@1
      `,
      async (at) => {
        const list = await at("1");
        expect(list.ranks("f")).toEqual({ f: "wrongOperator" });
      },
    );
  });

  upstreamCase("do_wrong_compatible_self_calls", "a colon offers a function whose first parameter is the table", async () => {
    await inBothPlaces(
      `
      local t = {}
      function t.m(x: typeof(t)) end
      t:@1
      `,
      async (at) => {
        const list = await at("1");
        expect(list.ranks("m")).toEqual({ m: "ordinary" });
      },
    );
  });

  upstreamCase("no_wrong_compatible_self_calls_with_generics", "a colon lists a function with a generic first parameter last", async () => {
    await inBothPlaces(
      `
      local t = {}
      function t.m<T>(a: T) end
      t:@1
      `,
      async (at) => {
        const list = await at("1");
        expect(list.ranks("m")).toEqual({ m: "wrongOperator" });
      },
    );
  });

  upstreamCase("string_prim_self_calls_are_fine", "a colon after a string lists its methods before the plain functions", async () => {
    await inBothPlaces(
      `
      local s = "hello"
      s:@1
      `,
      async (at) => {
        const list = await at("1");
        expect(list.ranks("byte", "char", "sub")).toEqual({ byte: "ordinary", char: "wrongOperator", sub: "ordinary" });
      },
    );
  });

  upstreamCase("library_self_calls_are_invalid", "a colon after the string library lists the functions that take no string last", async () => {
    await inBothPlaces(
      `
      string:@1
      `,
      async (at) => {
        const list = await at("1");
        expect(list.ranks("byte", "char", "sub")).toEqual({ byte: "wrongOperator", char: "wrongOperator", sub: "ordinary" });
      },
    );
  });

  upstreamCase("strict_mode_force", "a nonstrict file offers the fields of an annotated table", async () => {
    await inBothPlaces(
      `
      --!nonstrict
      local a: {x: number} = {x=1}
      local b = a
      local c = b.@1
      `,
      async (at) => {
        const list = await at("1");
        expect([...list.labels].sort()).toEqual(["x"]);
      },
    );
  });

  upstreamCase("type_function_eval_in_autocomplete", "a type function's result offers its fields", async () => {
    await inBothPlaces(
      `
      type function foo(x)
          local tbl = types.newtable(nil, nil, nil)
          tbl:setproperty(types.singleton("boolean"), x)
          tbl:setproperty(types.singleton("number"), types.number)
          return tbl
      end

      local function test(a: foo<string>)
          return a.@1
      end
      `,
      async (at) => {
        const list = await at("1");
        expect(list.labels).toEqual(expect.arrayContaining(["boolean", "number"]));
      },
    );
  });

  upstreamCase("autocomplete_in_local_table", "a table in an assignment offers the keys of its declared type", async () => {
    await inBothPlaces(
      `
      type Entry = { field: number, prop: string }
      local x : {Entry} = {}
      x[1] = {
         f@1,
         p@2,
      }

      local t : { key1: boolean, thing2: CFrame, aaa3: vector } = {
          k@3,
          th@4,
      }
      `,
      async (at) => {
        {
          const list = await at("1");
          expect(list.labels).toContain("field");
        }
        {
          const list = await at("2");
          expect(list.labels).toContain("prop");
        }
        {
          const list = await at("3");
          expect(list.labels).toContain("key1");
        }
        {
          const list = await at("4");
          expect(list.labels).toContain("thing2");
        }
      },
    );
  });

  upstreamCase("autocomplete_in_type_assertion", "a table under a cast offers the keys of the cast's type", async () => {
    await inBothPlaces(
      `
      type Entry = { field: number, prop: string }
      return ( { f@1, p@2 } :: Entry )
      `,
      async (at) => {
        {
          const list = await at("1");
          expect(list.labels).toContain("field");
        }
        {
          const list = await at("2");
          expect(list.labels).toContain("prop");
        }
      },
    );
  });

  upstreamCase("autocomplete_implicit_named_index_index_expr", "a quoted index offers the keys of the declared type", async () => {
    await inBothPlaces(
      `
      type Constraint = "A" | "B" | "C"
      local foo : { [Constraint]: string } = {
          A = "Value for A",
          B = "Value for B",
          C = "Value for C",
      }
      foo["@1"]
      `,
      async (at) => {
        const list = await at("1");
        expect(list.labels).toEqual(expect.arrayContaining(["A", "B", "C"]));
      },
    );
  });

  upstreamCase("autocomplete_via_bidirectional_self", "a method's self offers the fields of the annotated instance type", async () => {
    await inBothPlaces(
      `
      type IAccount = {
          __index: IAccount,
          new : (string, number) -> Account,
          report: (self: Account) -> (),
      }

      export type Account = setmetatable<{
          name: string,
          balance: number
      }, IAccount>;

      local Account = {} :: IAccount
      Account.__index = Account

      function Account.new(name, balance): Account
          local self = {}
          self.name = name
          self.balance = balance
          return setmetatable(self, Account)
      end

      function Account:report()
          print("My balance is: " .. self.@1)
      end
      `,
      async (at) => {
        const list = await at("1");
        expect(list.labels).toEqual(expect.arrayContaining(["name", "balance"]));
      },
    );
  });

  upstreamCase("autocomplete_using_indexer_with_singleton_keys", "a table indexed by known strings offers them as fields", async () => {
    await inBothPlaces(
      `
      type List = "Val1" | "Val2" | "Val3"
      local Table: { [List]: boolean }
      local _ = Table.@1
      `,
      async (at) => {
        const list = await at("1");
        expect(list.labels).toEqual(expect.arrayContaining(["Val1", "Val2", "Val3"]));
      },
    );
  });

  upstreamCase("autocomplete_metatable_fill_writeonly_prop_no_crash", "a metatable whose __index can only be written offers nothing", async () => {
    await inBothPlaces(
      `
      local t0 = { thing = 5 }

      type function evil(x)
          local tbl = types.newtable(nil, nil, nil)
          tbl:setwriteproperty(types.singleton("__index"), types.any)
          return tbl
      end

      type BadMTType = evil<{ thing : number}>
      local function foo(t : BadMTType)
              local t2 = setmetatable({}, t)
              return t2
      end

      local x = foo(nil :: any)
      x.@1
      `,
      async (at) => {
        const list = await at("1");
        expect(list.labels).toEqual([]);
      },
    );
  });

  upstreamCase("autocomplete_table_insert", "an inserted table offers the keys of the list's item type", async () => {
    await inBothPlaces(
      `
      local function addToTable(t: {{ foobar: number }})
          table.insert(t, { f@1 })
      end
      `,
      async (at) => {
        const list = await at("1");
        expect(list.labels).toContain("foobar");
      },
    );
  });

  upstreamCase("autocomplete_react", "a generic function's table argument offers the keys an earlier argument decides", async () => {
    await inBothPlaces(
      `
      type React_Node = any
      type ReactElement<P, T> = any

      type React_StatelessFunctionalComponent<Props> = (props: Props, context: any) -> React_Node
      type React_Component<Props, State = nil> = {}
      type createElementFn = <P, T>(
          type_:
            | React_StatelessFunctionalComponent<P>
            | React_Component<P>
            | string,
          props: P?,
          ...(React_Node | (...any) -> React_Node)
      ) -> ReactElement<P, T>

      local createElement: createElementFn = nil :: any

      local function MyComponent(props: { foobar: string, barbaz: { bazquxx: string } })
          return nil
      end

      createElement(MyComponent, { f@1 })
      createElement(MyComponent, { barbaz = { b@2 } })
      createElement(MyComponent, { foobar = {}, b@3 })
      `,
      async (at) => {
        {
          const list = await at("1");
          expect(list.labels).toContain("foobar");
        }
        {
          const list = await at("2");
          expect(list.labels).toContain("bazquxx");
        }
        {
          const list = await at("3");
          expect(list.labels).toContain("barbaz");
        }
      },
    );
  });

  upstreamCase("autocompleteProp_index_function_metamethod_is_variadic", "an __index function's first result offers its fields", async () => {
    await inBothPlaces(
      `
      type Foo = {x: number}
      local t = {}
      setmetatable(t, {
          __index = function(index: string): ...Foo
              return {x = 1}, {x = 2}
          end
      })

      local a = t.@1
      `,
      async (at) => {
        expect((await at("1")).labels).toEqual(["x"]);
      },
    );
  });

  upstreamCase("do_wrong_compatible_nonself_calls", "a method after a dot is inserted with a colon", async () => {
    await inBothPlaces(
      `
      local t = {}
      function t:m(x: string) end
      t.@1
      `,
      async (at) => {
        const list = await at("1");
        expect(list.ranks("m")).toEqual({ m: "ordinary" });
        expect(list.accept("m")).toBe("t:m(¦)");
      },
    );
  });

  upstreamCase("string_prim_non_self_calls_are_avoided", "a string method after a dot is inserted with a colon, a plain function with its dot", async () => {
    await inBothPlaces(
      `
      local s = "hello"
      s.@1
      `,
      async (at) => {
        const list = await at("1");
        expect(list.accept("char")).toBe("s.char(¦)");
        expect(list.accept("sub")).toBe("s:sub(¦)");
      },
    );
  });

  upstreamCase("ac_dont_overflow_on_recursive_union", "a value read from an untyped table offers the fields of the list it is inserted into", async () => {
    await inBothPlaces(
      `
      type ChildClass = { BaseMethod: (ChildClass) -> (), Method: (ChildClass) -> () }
      local table1: {ChildClass} = {}
      local table2 = {}
      for index, value in table2[1] do
          table.insert(table1, value)
          value.@1
      end
      `,
      async (at) => {
        expect((await at("1")).labels).toEqual(expect.arrayContaining(["BaseMethod", "Method"]));
      },
    );
  });
});
