import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { type SparkdownNodeName } from "@impower/sparkdown/src/compiler/types";
import { getStack } from "@impower/textmate-grammar-tree/src/tree/utils/getStack";
import { describe, expect, test } from "vitest";
import { getDeclarationScopes } from "../../src/utils/annotations/getDeclarationScopes";
import { getParentSectionPath } from "../../src/utils/syntax/getParentSectionPath";
import { labelsAt } from "./completionHarness";

const URI = "file:///scope.sd";

function setup(source: string) {
  const documents = new SparkdownDocumentRegistry([
    "characters",
    "declarations",
    "references",
  ]);
  documents.set({
    textDocument: { uri: URI, text: source, version: 1, languageId: "sparkdown" },
  });
  const scriptAnnotations = new Map([[URI, { annotations: documents.annotations(URI), tree: documents.tree(URI), read: (from: number, to: number) => documents.get(URI)!.read(from, to) }]]);
  return { documents, scriptAnnotations };
}

function positionAt(source: string, marker = "|") {
  const idx = source.indexOf(marker);
  const text = source.replace(marker, "");
  const before = source.slice(0, idx);
  const line = before.split("\n").length - 1;
  const character = idx - (before.lastIndexOf("\n") + 1);
  return { text, position: { line, character }, offset: idx };
}

function scopePathAt(source: string) {
  const { text, offset } = positionAt(source);
  const { documents } = setup(text);
  const stack = getStack<SparkdownNodeName>(documents.tree(URI)!, offset, -1);
  return getParentSectionPath(stack, (from, to) =>
    documents.get(URI)!.read(from, to),
  );
}

const completionLabelsAt = (source: string) =>
  labelsAt(source.replace("|", "@0"));

const SCRIPT = `scene intro
  (start)
  Hello.
  branch inner
    (deeper)
    function helper(alpha, beta)
      @@
    end
  end
end

scene elsewhere
  (far)
  function other(gamma)
    ##
  end
end
`;

const dropLine = (script: string, marker: string) =>
  script.replace(new RegExp(`^.*${marker}.*\\n`, "m"), "");
const inHelper = (text: string) => dropLine(SCRIPT, "##").replace("@@", text);
const inOther = (text: string) => dropLine(SCRIPT, "@@").replace("##", text);

const AT_TOP = `function helper(alpha)
  |
end

scene intro
  (start)
  Hello.
end
`;

describe("provider · scope path", () => {
  test("a function body inside a branch resolves to scene.branch", () => {
    expect(scopePathAt(inHelper("|"))).toEqual(["intro", "inner"]);
  });

  test("a function body inside a later scene resolves to that scene", () => {
    expect(scopePathAt(inOther("|"))).toEqual(["elsewhere"]);
  });

  test("a function body at the top of the file resolves to the global scope", () => {
    expect(scopePathAt(AT_TOP)).toEqual([]);
  });

  test("identifier completion inside a function offers its own parameters and the enclosing scene's branches", () => {
    const labels = completionLabelsAt(inHelper("return al|"));
    expect(labels).toContain("alpha");
    expect(labels).toContain("beta");
    expect(labels).toContain("inner");
    expect(labels).not.toContain("gamma");
  });

  test("identifier completion inside a function in another scene does not offer the first scene's names", () => {
    const labels = completionLabelsAt(inOther("return ga|"));
    expect(labels).toContain("gamma");
    expect(labels).not.toContain("alpha");
    expect(labels).not.toContain("inner");
  });
});

const CLOSED_BRANCH = `scene A
  choose
    * Go
      Went.
  then
    label first
    -> |
  end
  branch x
    choose
      * Stay
        Stayed.
    then
      label inside
      -> @@
    end
  end
  choose
    * Again
      Again.
  then
    label after
    After the branch.
  end
end
##
`;

const atMarker = (marker: "|" | "@@" | "##" | "none") =>
  ["|", "@@", "##"].reduce(
    (script, m) => script.replace(m, m === marker ? "|" : ""),
    CLOSED_BRANCH,
  );

describe("provider · scope after a closed branch", () => {
  test("the scope map files a label after a branch's end under the scene", () => {
    const { scriptAnnotations } = setup(atMarker("none"));
    const scopes = getDeclarationScopes(scriptAnnotations, { uri: URI, offset: 0 });
    expect(scopes["A"]?.label).toEqual(["first", "after"]);
    expect(scopes["A.x"]?.label).toEqual(["inside"]);
  });

  test("an end that closes a block or function inside the scene does not close the scene", () => {
    const { scriptAnnotations } = setup(`scene A
  if true then
    Yes.
  end
  function helper()
    return 1
  end
  choose
    * Go
      Went.
  then
    label later
    Later.
  end
end
`);
    expect(getDeclarationScopes(scriptAnnotations, { uri: URI, offset: 0 })["A"]?.label).toEqual([
      "later",
    ]);
    expect(
      scopePathAt(`scene A
  if true then
    Yes.
  end
  function helper()
    return 1
  end
  Later.|
end
`),
    ).toEqual(["A"]);
  });

  test("a cursor after a branch's end resolves to the scene", () => {
    const script = atMarker("none").replace(
      "After the branch.",
      "After the branch.|",
    );
    expect(scopePathAt(script)).toEqual(["A"]);
  });

  test("a cursor after a scene's end resolves to the global scope", () => {
    expect(scopePathAt(atMarker("##"))).toEqual([]);
  });

  test("divert completion after a scene's end does not offer the scene's labels", () => {
    const labels = completionLabelsAt(atMarker("##").replace("|", "-> |"));
    expect(labels).toContain("A");
    expect(labels).not.toContain("first");
    expect(labels).not.toContain("after");
    expect(labels).not.toContain("inside");
  });

  test("divert completion in the scene offers its labels on both sides of the branch", () => {
    const labels = completionLabelsAt(atMarker("|"));
    expect(labels).toContain("first");
    expect(labels).toContain("after");
    expect(labels).not.toContain("inside");
  });

  test("divert completion offers an option's label from its mark's line and from under it", () => {
    const labels = completionLabelsAt("scene start\n  choose\n    * label sore\n      Ask\n    * Wait\n      label under\n  end\n  -> |\nend\n");
    expect(labels).toContain("sore");
    expect(labels).toContain("under");
  });

  test("divert completion inside the branch offers its own label and the scene's", () => {
    const labels = completionLabelsAt(atMarker("@@"));
    expect(labels).toContain("inside");
    expect(labels).toContain("first");
    expect(labels).toContain("after");
  });

  test("a scope left open by one script does not reach into the next", () => {
    const documents = new SparkdownDocumentRegistry(["declarations"]);
    const scripts = new Map(
      Object.entries({
        "file:///unclosed.sd": "scene B\n  branch y\n    Why.\n",
        "file:///next.sd": `choose
  * Go
    Went.
then
  label toplabel
  Top.
end
scene C
end
`,
      }).map(([uri, text]) => {
        documents.set({
          textDocument: { uri, text, version: 1, languageId: "sparkdown" },
        });
        return [
          uri,
          {
            annotations: documents.annotations(uri),
            tree: documents.tree(uri),
            read: (from: number, to: number) =>
              documents.get(uri)!.read(from, to),
          },
        ];
      }),
    );
    expect(getDeclarationScopes(scripts, { uri: "file:///next.sd", offset: 0 })[""]?.label).toEqual(["toplabel"]);
  });

  test("a scene left without its end is not reopened after a later scene closes", () => {
    expect(
      scopePathAt("scene A\n  Hi.\nscene B\n  Bye.\nend\n|\n"),
    ).toEqual([]);
  });

  test("a branch left without its end is not reopened after a later branch closes", () => {
    expect(
      scopePathAt(
        "scene A\n  branch x\n    X.\n  branch y\n    Y.\n  end\n  |\nend\n",
      ),
    ).toEqual(["A"]);
  });

  test("a parameter is not offered in a branch whose name its branch prefixes", () => {
    const labels = completionLabelsAt(`scene A
  branch x
    function f(alpha)
      return alpha
    end
  end
  branch xy
    function g(beta)
      return al|
    end
  end
end
`);
    expect(labels).toContain("beta");
    expect(labels).not.toContain("alpha");
  });

  test("a branch's labels are not offered in a branch whose name it prefixes", () => {
    const labels = completionLabelsAt(`scene A
  branch x
    choose
      * Stay
        Stayed.
    then
      label inx
      In x.
    end
  end
  branch xy
    choose
      * Stay
        Stayed.
    then
      label inxy
      -> |
    end
  end
end
`);
    expect(labels).toContain("inxy");
    expect(labels).not.toContain("inx");
  });
});

describe("provider · scope after a type that ends its line", () => {
  const namesAt = (source: string, type: "var" | "param") => {
    const { text, offset } = positionAt(source, "@@");
    const { scriptAnnotations } = setup(text);
    return getDeclarationScopes(scriptAnnotations, { uri: URI, offset })[""]?.[type] ?? [];
  };

  test.each([
    ["a typed local", "function f()\n  local x: number\n@@\n  print(x)\nend\n", "var", "x"],
    ["a typed local whose union goes on to the next line", "function f()\n  local x: number\n    | string\n@@\n  print(x)\nend\n", "var", "x"],
    ["a parameter of a function with a return type", "function f(p): number\n@@\n  return p\nend\n", "param", "p"],
  ] as const)("%s is in scope on the blank line after it", (_name, source, type, name) => {
    expect(namesAt(source, type)).toContain(name);
  });

  test.each([
    ["with no body statement", "function f(p): typeof(p@@) end\n"],
    ["with a body statement", "function f(p): typeof(p@@)\n  return p\nend\n"],
  ])("a parameter is not in scope in its function's return type %s", (_name, source) => {
    expect(namesAt(source, "param")).not.toContain("p");
  });

  test("a local is not in scope in the value of a union line that continues its type", () => {
    const source = "function f()\n  local v: number\n  -- note\n  | string = @@\n  return v\nend\n";
    expect(namesAt(source, "var")).not.toContain("v");
    expect(namesAt(source.replace("= @@\n  return v", "= 5\n  return @@"), "var")).toContain("v");
  });

  test("a local is not in scope after the `=` on its own line", () => {
    expect(namesAt("function f()\n  local a = @@\nend\n", "var")).not.toContain("a");
  });

  test("locals are not in scope in a function value in their own initializer", () => {
    const names = namesAt(
      "function f()\n  local a, g = 1, function()\n    return @@\n  end\n  print(a)\nend\n",
      "var",
    );
    expect(names).not.toContain("a");
    expect(names).not.toContain("g");
  });
});

describe("the scope map files each name under the scene and branch that hold it (I-4472)", () => {
  test.each([
    [
      "a branch header without a name",
      ["scene kitchen(guest)", "  Evening.", "  branch ", "    The kettle sings.", "  end", "  You sit down.", "  label seated", "  Night.", "end"],
      { "": { scene: ["kitchen"] }, kitchen: { param: ["guest"], label: ["seated"] } },
    ],
    [
      "a scene header without a name between two named scenes",
      ["scene a", "  A.", "scene ", "  label mid", "  branch tea", "    label cup", "  end", "end", "scene c", "  label low", "end"],
      { "": { scene: ["a", "c"], label: ["mid"], branch: ["tea"] }, tea: { label: ["cup"] }, c: { label: ["low"] } },
    ],
    [
      "a scene closed by the next `scene` header",
      ["scene a", "  A.", "scene b", "  label low", "end"],
      { "": { scene: ["a", "b"] }, b: { label: ["low"] } },
    ],
    [
      "a branch closed by the next `branch` header",
      ["scene a", "  branch x(cup)", "    X.", "  branch y", "    label deep", "  end", "  label shallow", "end"],
      { "": { scene: ["a"] }, a: { branch: ["x", "y"], label: ["shallow"] }, "a.x": { param: ["cup"] }, "a.y": { label: ["deep"] } },
    ],
    [
      "a stray `end` after a closed scene",
      ["scene a", "  A.", "end", "end", "scene b", "  label low", "end"],
      { "": { scene: ["a", "b"] }, b: { label: ["low"] } },
    ],
    [
      "a branch outside every scene",
      ["branch x", "  label in_x", "end", "scene a", "  label in_a", "end"],
      { "": { branch: ["x"], scene: ["a"] }, x: { label: ["in_x"] }, a: { label: ["in_a"] } },
    ],
  ])("%s", (_what, written, scopes) => {
    const source = written.join("\n");
    expect({ ...getDeclarationScopes(setup(source).scriptAnnotations, { uri: URI, offset: source.length }) }).toEqual(scopes);
  });
});
