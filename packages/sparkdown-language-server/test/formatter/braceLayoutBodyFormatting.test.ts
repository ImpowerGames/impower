import { describe, expect, test } from "vitest";
import { formatSource } from "./formatSource";

describe("formatting a layout body written with brace blocks", () => {
  test("well-formed source round-trips unchanged", () => {
    const source = `component tile(title) {
  column.sheet {
    text.heading_text "{title}"
    slot
  }
}

layout inventory {
  column.panel #child_gap=8 {
    text.heading_text "Inventory"
    for entry in player.bag do
      row.entry {
        image #src={entry.icon}
        text "{entry.name}"
        button "Use" @click=use_item(entry)
      }
    else
      text.empty "Your bag is empty."
    end
    choice.0 { text }
    content #kind=title { stroke; text }
    row { text "a" #width=5; text "b" }
    tile("Inventory") { text "body" }
  }
  playfield {
    mask.shadow_1
  }
}
`;
    expect(formatSource(source)).toBe(source);
  });

  test("an element whose parts go on over later lines round-trips unchanged", () => {
    const source = `layout popup {
  button
    .fancy
    #bg_color=green
    "Okay"
    @click={
      score = 0
      combo = 0
    }
  {
    text "Confirm"
  }
  column {
    text
      .heading_text
      "Inventory"
    button "Go" @click={
      score = score + 1
    }
  }
}
`;
    expect(formatSource(source)).toBe(source);
  });

  test("a handler that spans lines is formatted as the Luau code it is", () => {
    const source = `layout popup {
  button
    .fancy
    @click={
      score=score+1
      combo=combo*2
    }
  column {
    button "Go" @click={
      score=0
    } "Done"
  }
}
`;
    expect(formatSource(source)).toBe(`layout popup {
  button
    .fancy
    @click={
      score = score + 1
      combo = combo * 2
    }
  column {
    button "Go" @click={
      score = 0
    } "Done"
  }
}
`);
  });

  test("lines inside a block indent by its braces, and the lines after it keep their level", () => {
    const source = `layout hud {
      column.panel {
text.heading_text "Inventory"
          row.entry {
   text "a"
        }
  }
    playfield {
      mask.shadow_1
    }
}
`;
    expect(formatSource(source)).toBe(`layout hud {
  column.panel {
    text.heading_text "Inventory"
    row.entry {
      text "a"
    }
  }
  playfield {
    mask.shadow_1
  }
}
`);
  });
});
