import { describe, expect } from "vitest";
import { upstreamCase } from "./completionHarness";
import { inBothPlaces } from "./typedCompletionHarness";

describe("autocomplete · strings a type allows", () => {
  upstreamCase("autocomplete_interpolated_string_as_singleton", "a backtick string offers the allowed strings until it holds a value", async () => {
    await inBothPlaces(
      `
      --!strict
      local function f(a: "cat" | "dog") end

      f(\`@1\`)
      f(\`uhhh{'try'}@2\`)
      `,
      async (at) => {
        {
          const list = await at("1");
          expect(list.context).toBe("string");
          expect(list.labels).toContain("cat");
        }
        {
          const list = await at("2");
          expect(list.context).toBe("string");
          expect(list.labels).toEqual([]);
        }
      },
    );
  });

  upstreamCase("autocomplete_on_string_singletons", "a value with allowed strings offers the string methods", async () => {
    await inBothPlaces(
      `
      --!strict
      local foo: "hello" | "bye" = "hello"
      foo:@1
      `,
      async (at) => {
        const list = await at("1");
        expect(list.labels).toContain("format");
      },
    );
  });

  upstreamCase("autocomplete_string_singletons", "an argument and a local offer the allowed strings, with quotes only outside a string", async () => {
    await inBothPlaces(
      `
      type tag = "cat" | "dog"
      local function f(a: tag) end
      f("@1")
      f(@2)
      local x: tag = "@3"
      `,
      async (at) => {
        for (const marker of ["1", "3"]) {
          const list = await at(marker);
          expect(list.context).toBe("string");
          expect(list.labels).toEqual(expect.arrayContaining(["cat", "dog"]));
        }
        {
          const list = await at("2");
          expect(list.context).toBe("expression");
          expect(list.labels).toEqual(expect.arrayContaining(["\"cat\"", "\"dog\""]));
        }
      },
    );
  });

  upstreamCase("string_singleton_as_table_key_iso", "a quoted table key offers the allowed strings", async () => {
    await inBothPlaces(
      `
      type Direction = "up" | "down"
      local b: {[Direction]: boolean} = {["@2"] = true}
      `,
      async (at) => {
        const list = await at("2");
        expect(list.labels).toEqual(expect.arrayContaining(["up", "down"]));
      },
    );
  });

  upstreamCase("string_singleton_as_table_key", "every way to write a table key offers the allowed strings", async () => {
    await inBothPlaces(
      `
      type Direction = "up" | "down"

      local a: {[Direction]: boolean} = {[@1] = true}
      local b: {[Direction]: boolean} = {["@2"] = true}
      local c: {[Direction]: boolean} = {u@3 = true}
      local d: {[Direction]: boolean} = {[u@4] = true}

      local e: {[Direction]: boolean} = {[@5]}
      local f: {[Direction]: boolean} = {["@6"]}
      local g: {[Direction]: boolean} = {u@7}
      local h: {[Direction]: boolean} = {[u@8]}
      `,
      async (at) => {
        for (const marker of ["1", "5"]) {
          const list = await at(marker);
          expect(list.labels).toEqual(expect.arrayContaining(["\"up\"", "\"down\""]));
        }
        for (const marker of ["2", "3", "6", "7"]) {
          const list = await at(marker);
          expect(list.labels).toEqual(expect.arrayContaining(["up", "down"]));
        }
        for (const marker of ["4", "8"]) {
          const list = await at(marker);
          expect(list.labels).toEqual(expect.arrayContaining(["\"up\"", "\"down\""]));
          expect(list.labels).not.toContain("up");
          expect(list.labels).not.toContain("down");
        }
      },
    );
  });

  upstreamCase("string_singleton_in_if_statement", "a comparison and a table key offer the allowed strings inside the quotes only", async () => {
    await inBothPlaces(
      `
      --!strict

      type Direction = "left" | "right"

      local dir: Direction = "left"

      if dir == @1"@2"@3 then end
      local a: {[Direction]: boolean} = {[@4"@5"@6]}

      if dir == @7\`@8\`@9 then end
      local a: {[Direction]: boolean} = {[@A\`@B\`@C]}
      `,
      async (at) => {
        for (const marker of ["1", "3", "4", "6", "7", "9", "A", "C"]) {
          const list = await at(marker);
          expect(list.labels).not.toContain("left");
          expect(list.labels).not.toContain("right");
        }
        for (const marker of ["2", "5", "8", "B"]) {
          const list = await at(marker);
          expect(list.labels).toEqual(expect.arrayContaining(["left", "right"]));
        }
      },
    );
  });

  upstreamCase("string_singleton_in_if_statement2", "a comparison offers only the string an assignment left possible", async () => {
    await inBothPlaces(
      `
      --!strict

      type Direction = "left" | "right"

      local dir: Direction
      -- typestate here means dir is actually typed as \`"left"\`
      dir = "left"

      if dir == @1"@2"@3 then end
      local a: {[Direction]: boolean} = {[@4"@5"@6]}

      if dir == @7\`@8\`@9 then end
      local a: {[Direction]: boolean} = {[@A\`@B\`@C]}
      `,
      async (at) => {
        for (const marker of ["1", "3", "4", "6", "7", "9", "A", "C"]) {
          const list = await at(marker);
          expect(list.labels).not.toContain("left");
          expect(list.labels).not.toContain("right");
        }
        for (const marker of ["2", "8"]) {
          const list = await at(marker);
          expect(list.labels).toContain("left");
          expect(list.labels).not.toContain("right");
        }
        for (const marker of ["5", "B"]) {
          const list = await at(marker);
          expect(list.labels).toEqual(expect.arrayContaining(["left", "right"]));
        }
      },
    );
  });

  upstreamCase("autocomplete_string_singleton_equality", "a comparison with a tag offers every tag on either side", async () => {
    await inBothPlaces(
      `
      type tagged = {tag:"cat", fieldx:number} | {tag:"dog", fieldy:number}
      local x: tagged = {tag="cat", fieldx=2}
      if x.tag == "@1" or "@2" ~= x.tag then end
      `,
      async (at) => {
        for (const marker of ["1", "2"]) {
          const list = await at(marker);
          expect(list.labels).toEqual(expect.arrayContaining(["cat", "dog"]));
        }
      },
    );
  });

  upstreamCase("autocomplete_string_singleton_escape", "an allowed string is inserted with its escapes", async () => {
    await inBothPlaces(
      `
      type tag = "strange\\t\\"cat\\"" | 'nice\\t"dog"'
      local function f(x: tag) end
      f(@1)
      f("@2")
      `,
      async (at) => {
        {
          const list = await at("1");
          expect(list.labels).toEqual(expect.arrayContaining(["\"strange\\t\\\"cat\\\"\"", "\"nice\\t\\\"dog\\\"\""]));
        }
        {
          const list = await at("2");
          expect(list.labels).toEqual(expect.arrayContaining(["strange\\t\\\"cat\\\"", "nice\\t\\\"dog\\\""]));
        }
      },
    );
  });

  upstreamCase("autocomplete_for_assignment", "an assignment to a field offers the strings the field allows", async () => {
    await inBothPlaces(
      `
      local function foobar(tbl: { tag: "left" | "right" })
          tbl.tag = "@1"
      end
      `,
      async (at) => {
        const list = await at("1");
        expect(list.labels).toEqual(expect.arrayContaining(["left", "right"]));
      },
    );
  });

  upstreamCase("bidirectional_autocomplete_in_function_call", "a field of a table argument offers the strings the parameter allows", async () => {
    await inBothPlaces(
      `
      local function take(_: { choice: "left" | "right" }) end

      take({ choice = "@1" })
      `,
      async (at) => {
        const list = await at("1");
        expect(list.labels).toEqual(expect.arrayContaining(["left", "right"]));
      },
    );
  });

  upstreamCase("autocomplete_using_function_with_singleton_arg", "a variadic argument offers its one allowed string", async () => {
    await inBothPlaces(
      `
      local function foo(...: "Val1") end
      foo(@1)
      `,
      async (at) => {
        const list = await at("1");
        expect(list.labels).toContain("\"Val1\"");
      },
    );
  });

  upstreamCase("autocomplete_using_function_with_singleton_union_arg", "a variadic argument offers each allowed string", async () => {
    await inBothPlaces(
      `
      local function foo(...: "Val1" | "Val2") end
      foo(@1)
      `,
      async (at) => {
        const list = await at("1");
        expect(list.labels).toEqual(expect.arrayContaining(["\"Val1\"", "\"Val2\""]));
      },
    );
  });

  upstreamCase("autocomplete_using_function_with_singleton_intersection_arg", "an argument with an intersection of one string offers it", async () => {
    await inBothPlaces(
      `
      local function foo(_: "Val1"&"Val1") end
      foo(@1)
      `,
      async (at) => {
        const list = await at("1");
        expect(list.labels).toContain("\"Val1\"");
      },
    );
  });

  upstreamCase("autocomplete_string_singleton_intersection_variable", "a local with an intersection of one string offers it", async () => {
    await inBothPlaces(
      `
      local _: "cat"&"cat" = "@1"
      `,
      async (at) => {
        const list = await at("1");
        expect(list.context).toBe("string");
        expect(list.labels).toContain("cat");
      },
    );
  });

  upstreamCase("autocomplete_string_singleton_intersection_multiple", "an intersection of one string is offered in and outside quotes", async () => {
    await inBothPlaces(
      `
      local function C(_: "Example"&"Example") end
      C("@1")
      C(@2)
      local x: "Example"&"Example" = "@3"
      `,
      async (at) => {
        for (const marker of ["1", "3"]) {
          const list = await at(marker);
          expect(list.context).toBe("string");
          expect(list.labels).toContain("Example");
        }
        {
          const list = await at("2");
          expect(list.context).toBe("expression");
          expect(list.labels).toContain("\"Example\"");
        }
      },
    );
  });

  upstreamCase("autocomplete_string_singletons_in_intersection", "a local with an intersection of two strings offers both", async () => {
    await inBothPlaces(
      `
      local _: "foo"&"baz" = "@1"
      `,
      async (at) => {
        const list = await at("1");
        expect(list.context).toBe("string");
        expect(list.labels).toEqual(expect.arrayContaining(["foo", "baz"]));
      },
    );
  });

  upstreamCase("autocomplete_string_singleton_disjoint_intersection_arg", "an argument with an intersection of two strings offers both", async () => {
    await inBothPlaces(
      `
      local function f(_: "foo"&"baz") end
      f("@1")
      f(@2)
      `,
      async (at) => {
        {
          const list = await at("1");
          expect(list.context).toBe("string");
          expect(list.labels).toEqual(expect.arrayContaining(["foo", "baz"]));
        }
        {
          const list = await at("2");
          expect(list.context).toBe("expression");
          expect(list.labels).toEqual(expect.arrayContaining(["\"foo\"", "\"baz\""]));
        }
      },
    );
  });

  upstreamCase("autocomplete_string_singleton_keyof_intersection", "a keyof intersected with a type parameter offers the keys", async () => {
    await inBothPlaces(
      `
      local foo = {
          Element1 = "Value1",
          Element2 = "Value2",
      }
      local function bar<T>(key: keyof<typeof(foo)>&T) end
      bar("@1")
      `,
      async (at) => {
        const list = await at("1");
        expect(list.context).toBe("string");
        expect(list.labels).toEqual(expect.arrayContaining(["Element1", "Element2"]));
      },
    );
  });

  upstreamCase("cli_197197_autocomplete_generic_keyof", "a keyof of a type parameter offers the keys of the argument", async () => {
    await inBothPlaces(
      `
      local function ToggleButton<T>(Table: T, Key: keyof<T>)
          -- don't need to do anything here.
      end

      local tbl: { Changed: bool, RemoveTag: bool } = nil :: any

      ToggleButton(tbl, "@1")
      `,
      async (at) => {
        const list = await at("1");
        expect(list.labels).toEqual(expect.arrayContaining(["Changed", "RemoveTag"]));
      },
    );
  });

  upstreamCase("autocomplete_string_singletons_in_literal", "a table's field offers its allowed strings unless the table's type is a union", async () => {
    await inBothPlaces(
      `
      type tagged = {tag:"cat" | "dog", fieldx:number}
      local x: tagged = {tag="@1"}
      `,
      async (at) => {
        const list = await at("1");
        expect(list.context).toBe("string");
        expect(list.ranks("cat", "dog")).toEqual({ cat: "matches", dog: "matches" });
      },
    );
    await inBothPlaces(
      `
      type tagged = {tag:"cat", fieldx:number} | {tag:"dog", fieldy:number}
      local x: tagged = {tag="@1"}
      `,
      async (at) => {
        const list = await at("1");
        expect(list.context).toBe("string");
        expect(list.labels).toEqual([]);
      },
    );
  });
});
