import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { describe, expect, it } from "vitest";
import { getHover } from "../../src/utils/providers/getHover";
import { compileProject } from "./completionHarness";

const URI = "file:///proj/main.sd";

const SCENE = `
define character.bunny {
  name = "BUNNY"
}

scene start
  BUNNY [left]: Hi.
end
`;

const DUEL = `layout duel {
  stream {
    template #kind=dialogue #variant=left { text }
    template #kind=dialogue #variant=right { text }
  }
}
`;

const PHONE = `layout phone {
  thread {
    stream {
      template.bubble.incoming #kind=dialogue #variant=receive { text }
      template.bubble.outgoing #kind=dialogue #variant=send { text }
    }
  }
}
`;

const warningsIn = (script: string) => {
  const program = compileProject(script);
  return (program.diagnostics?.[URI] ?? [])
    .filter((d) => d.code === "variant-layouts")
    .map((d) => {
      const { start, end } = d.range;
      const line = script.split("\n")[start.line]!;
      return {
        marked: line.slice(start.character, end.character),
        message: typeof d.message === "string" ? d.message : d.message.value,
      };
    });
};

const hoverAt = async (text: string, needle: string) => {
  const program = compileProject(text);
  const documents = new SparkdownDocumentRegistry(["references"]);
  documents.set({ textDocument: { uri: URI, text, version: 1, languageId: "sparkdown" } });
  const document = documents.get(URI)!;
  const hover = await getHover(
    document,
    documents.tree(URI),
    documents.annotations(URI),
    program,
    undefined,
    document.positionAt(text.indexOf(needle) + 2),
  );
  return hover
    ? {
        value: (hover.contents as { value: string }).value,
        marked: document.getText(hover.range),
      }
    : null;
};

describe("two layouts that limit one kind to one variant (I-2744)", { timeout: 60000 }, () => {
  it("warns on each of the author's props, naming both layouts", () => {
    const message =
      "`left` dialogue lines could open `duel` or `bout`. Limit only one layout's elements to a variant.";
    const rightMessage = message.replaceAll("left", "right");
    const bout = DUEL.replace("layout duel", "layout bout");
    expect(warningsIn(`${DUEL}${bout}${SCENE}`)).toEqual([
      { marked: "#variant=left", message },
      { marked: "#variant=left", message },
      { marked: "#variant=right", message: rightMessage },
      { marked: "#variant=right", message: rightMessage },
    ]);
  });

  it("does not warn when the other layout is a built-in one, which gives way (I-3604)", () => {
    expect(warningsIn(`${DUEL}${SCENE}`)).toEqual([]);
  });

  it("warns in a component that two layouts use, where the element is written", () => {
    expect(
      warningsIn(`component incoming {
  content #kind=dialogue #variant=receive { text }
}

layout phone {
  incoming
}

layout radio {
  incoming
}
${SCENE}`),
    ).toEqual([
      {
        marked: "#variant=receive",
        message:
          "`receive` dialogue lines could open `phone` or `radio`. Limit only one layout's elements to a variant.",
      },
    ]);
  });

  it("does not count an element given to a component with no slot, which is never shown", () => {
    expect(
      warningsIn(`component frame {
  decoration
}

layout phone {
  frame {
    content #kind=dialogue #variant=receive { text }
  }
}

layout radio {
  content #kind=dialogue #variant=receive { text }
}
${SCENE}`),
    ).toEqual([]);
  });

  it("warns where the element is written when a component's slot places it in two layouts", () => {
    expect(
      warningsIn(`component frame {
  box { slot }
}

layout phone {
  frame {
    content #kind=dialogue #variant=receive { text }
  }
}

layout radio {
  frame {
    content.dial #kind=dialogue #variant=receive { text }
  }
}
${SCENE}`),
    ).toEqual([
      {
        marked: "#variant=receive",
        message:
          "`receive` dialogue lines could open `phone` or `radio`. Limit only one layout's elements to a variant.",
      },
      {
        marked: "#variant=receive",
        message:
          "`receive` dialogue lines could open `phone` or `radio`. Limit only one layout's elements to a variant.",
      },
    ]);
  });

  it("does not count a #variant on an element nested inside a stream template, which limits nothing", () => {
    expect(
      warningsIn(`layout duel {
  stream {
    template.bubble {
      content #kind=dialogue #variant=left { text }
    }
  }
}
${SCENE}`),
    ).toEqual([]);
  });

  it("does not warn for a component only one layout uses", () => {
    expect(
      warningsIn(`component incoming {
  content #kind=dialogue #variant=receive { text }
}

layout phone {
  incoming
}
${SCENE}`),
    ).toEqual([]);
  });

  it("does not warn for variants no other layout limits", () => {
    expect(warningsIn(`${PHONE}${SCENE}`)).toEqual([]);
  });

  it("does not warn for elements in main, which never opens by itself", () => {
    expect(
      warningsIn(`layout main {
  box {
    speakername #variant=left #clear { text }
    content #kind=dialogue #variant=left #clear { text }
  }
}
${SCENE}`),
    ).toEqual([]);
  });

  it("does not warn for two layouts that limit only their names to the same variant", () => {
    expect(
      warningsIn(`layout names {
  speakername #variant=left { text }
}
${SCENE}`),
    ).toEqual([]);
  });
});

describe("hover on #variant= in a layout (I-2744)", { timeout: 60000 }, () => {
  it("says which lines the element takes and that its layout opens for them", async () => {
    const hover = await hoverAt(`${PHONE}${SCENE}`, "#variant=receive");
    expect(hover?.marked).toBe("#variant=receive");
    expect(hover?.value).toContain("limits this template to lines labelled `receive`");
    expect(hover?.value).toContain("makes its entry from this template ahead of a template with no `#variant`");
    expect(hover?.value).toContain(
      "`phone` opens by itself for a `receive` line written to `bubble`, `incoming` or `dialogue`",
    );
  });

  it("names a kind the element takes through a class, as routing does", async () => {
    const hover = await hoverAt(
      `layout phone {
  stream {
    template.bubble #kind=dialogue #variant=receive { text }
  }
}
${SCENE}`,
      "#variant=receive",
    );
    expect(hover?.value).toContain("`phone` opens by itself for a `receive` line written to `bubble` or `dialogue`");
  });

  it("does not claim a layout opens when only its names are limited", async () => {
    const hover = await hoverAt(
      `layout names {
  speakername #variant=left { text }
}
${SCENE}`,
      "#variant=left",
    );
    expect(hover?.value).toContain("limits this element to lines labelled `left`");
    expect(hover?.value).not.toContain("template");
    expect(hover?.value).not.toContain("opens by itself");
  });
});
