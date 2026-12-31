import { expect, test } from "vitest";
import { formatSource } from "./formatSource";

function expectFormatsTo(source: string, expected: string) {
  expect(formatSource(source)).toBe(expected);
  expect(formatSource(expected)).toBe(expected);
}

test("formatting keeps the space between a number and the next statement", () => {
  const source = `function f()
  local v = 5 print(3)
  return v
end
`;
  expectFormatsTo(source, source);
});

test("formatting keeps the space between a name and the next statement", () => {
  const source = `function f()
  local v = x print(3)
  return v
end
`;
  expectFormatsTo(source, source);
});

test("formatting keeps the space after a block comment that spans lines", () => {
  const source = `function f()
  local t: number --[[a
  ]] print(1)
  return t
end
`;
  expectFormatsTo(source, source);
});

test("formatting collapses the space between two statements to one", () => {
  expectFormatsTo(
    `function f()
  local v = 5    print(3)
  return v
end
`,
    `function f()
  local v = 5 print(3)
  return v
end
`,
  );
});

test("formatting keeps a number ending in a point apart from the next statement", () => {
  const source = `function f()
  local v = 1. print(3)
  return v
end
`;
  expectFormatsTo(source, source);
});

test("formatting a concatenation after a number writes one space", () => {
  const expected = `function f(x)
  local v = 5 .. x
  return v
end
`;
  for (const space of [" ", "  ", "\t", " \t "]) {
    expectFormatsTo(
      `function f(x)
  local v = 5${space}.. x
  return v
end
`,
      expected,
    );
  }
});

test("formatting still glues a class to a name that ends in a digit", () => {
  expectFormatsTo(
    `layout a {
  column {
    text2 .heading_text
    text .level2 .big
  }
}
`,
    `layout a {
  column {
    text2.heading_text
    text.level2.big
  }
}
`,
  );
});

test("formatting keeps a match alternator's word apart from the next word", () => {
  const expected = `function f()
  local v = match match("x")|x=>"mage" end|mage=>"yes" end
  return v
end
`;
  expectFormatsTo(
    `function f()
  local v = match match("x") | x => "mage" end | mage => "yes" end
  return v
end
`,
    expected,
  );
  expectFormatsTo(
    `function f()
  local v = match match("x") | x => "mage" end| mage => "yes" end
  return v
end
`,
    expected,
  );
});

test("formatting keeps a cycle alternator's word apart from the next word", () => {
  const expected = `store s = cycle match("x")|x=>"a" end|"b" end
`;
  expectFormatsTo(
    `store s = cycle match("x") | x => "a" end | "b" end
`,
    expected,
  );
  expectFormatsTo(
    `store s = cycle match("x") | x => "a" end| "b" end
`,
    expected,
  );
});

test("formatting keeps nested alternator words apart in an interpolation", () => {
  expectFormatsTo(
    `{cycle cycle match("x") | x => "a" end | "b" end}
`,
    `{cycle cycle match("x")|x=>"a" end|"b" end}
`,
  );
});

test("formatting keeps a divert target apart from then", () => {
  const source = `function f()
  if to_one == -> two then
    return 1
  end
end
`;
  expectFormatsTo(source, source);
});

test("formatting keeps a divert target outside the BMP apart from then", () => {
  const source = `function f()
  if to_one == -> 𐐀 then
    return 1
  end
end
`;
  expectFormatsTo(source, source);
});

test("formatting glues a class to an underscored or long name ending in a digit", () => {
  const long = "text" + "1".repeat(65);
  expectFormatsTo(
    `layout a {
  column {
    text_2 .heading_text
    text.level_2 .heading_text
    ${long} .heading_text
  }
}
`,
    `layout a {
  column {
    text_2.heading_text
    text.level_2.heading_text
    ${long}.heading_text
  }
}
`,
  );
});
