import { describe, expect, test } from "vitest";
import { formatSource } from "./formatSource";

function expectFormat(source: string, expected: string, tabs = false) {
  const options = tabs ? { insertSpaces: false } : {};
  const formatted = formatSource(source, options);
  expect(formatted).toBe(expected);
  expect(formatSource(formatted, options)).toBe(formatted);
}

describe("formatting the spacing of a brace body", () => {
  test("a class is glued to the name or class before it, and keeps one space after anything else", () => {
    expectFormat(
      `view a {
  column {
    text   .title   .big "a"   .after #w=1   .y
    card("x")   .c
    fill.footer   .f { text }
    button @click={ go() }   .wide
  }
}
`,
      `view a {
  column {
    text.title.big "a" .after #w=1 .y
    card("x") .c
    fill.footer.f { text }
    button @click={ go() } .wide
  }
}
`,
    );
  });

  test("a class is glued to any name the grammar takes, a letter outside ASCII or a final `_` included", () => {
    expectFormat(
      `view a {
  column {
    café   .title
    custom_ .title .big
    ñandú_2 .x
    card() .c
  }
}
`,
      `view a {
  column {
    café.title
    custom_.title.big
    ñandú_2.x
    card() .c
  }
}
`,
    );
  });

  test("a `;` takes no space before it and one after it, except at the end of a line or after a `{`", () => {
    expectFormat(
      `view a {
  column {
    row {  ;  }
    text "a" ;
    text "b";text "c"   ;   text "d"
  }
}
`,
      `view a {
  column {
    row { ; }
    text "a";
    text "b"; text "c"; text "d"
  }
}
`,
    );
  });

  test("a block takes one space before its `{`", () => {
    expectFormat(
      `view a {
  column{
    row{text}
    row   {   text   }
    title{}
    empty   {   }
  }
}
`,
      `view a {
  column {
    row { text }
    row { text }
    title {}
    empty {}
  }
}
`,
    );
  });

  test("a struct block's key keeps its whitespace, which the readers take as written", () => {
    const source = `define style.quote {
  (> :last-child) {
    margin_bottom = 0
  }
  (> text , > image){a = 1}
}
`;
    expectFormat(
      source,
      `define style.quote {
  (> :last-child) {
    margin_bottom = 0
  }
  (> text , > image) { a = 1 }
}
`,
    );
  });

  test("a one-line closure has the same spacing at the root and inside a block", () => {
    expectFormat(
      `view a {
  button @click={ a=1 }
  column {
    button @click={a=1}
  }
}
`,
      `view a {
  button @click={ a = 1 }
  column {
    button @click={ a = 1 }
  }
}
`,
    );
  });
});

describe("formatting the indentation of a brace body", () => {
  test("a comment between an element and its continuation lines lines up with them", () => {
    expectFormat(
      `view a {
  button
-- at the top of the body
        .fancy
  column {
    text
  // inside a block
          "Inventory"
    -- before the next element
    row
  }
}
`,
      `view a {
  button
    -- at the top of the body
    .fancy
  column {
    text
      // inside a block
      "Inventory"
    -- before the next element
    row
  }
}
`,
    );
  });

  test("every comment of a run before a continuation lines up with it, and the next run is decided on its own", () => {
    expectFormat(
      `view a {
  button
-- one
     // two

  -- three
        .fancy
  column {
      -- four
  // five
    row
    text
 -- six

      -- seven
          "x"
  }
}
`,
      `view a {
  button
    -- one
    // two

    -- three
    .fancy
  column {
    -- four
    // five
    row
    text
      -- six

      -- seven
      "x"
  }
}
`,
    );
  });

  test("a multi-line closure's statements indent by their Luau blocks, and a comment in it stays with them", () => {
    expectFormat(
      `view a {
  button
    @click={
  -- reset
          if score > 0 then
  score = 0
              end
        }
}
`,
      `view a {
  button
    @click={
      -- reset
      if score > 0 then
        score = 0
      end
    }
}
`,
    );
  });

  test("tabs indent one per level", () => {
    expectFormat(
      `view a {
  column {
      text
        .title
  row {
 text "a"
      }
  }
}
`,
      `view a {
\tcolumn {
\t\ttext
\t\t\t.title
\t\trow {
\t\t\ttext "a"
\t\t}
\t}
}
`,
      true,
    );
  });
});
