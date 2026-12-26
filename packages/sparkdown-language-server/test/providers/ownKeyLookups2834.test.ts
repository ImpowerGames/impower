import { buildSVGAttributeVocabulary } from "@impower/sparkdown/src/attributes";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { afterEach, describe, expect, test } from "vitest";
import { getDeclarationScopes } from "../../src/utils/annotations/getDeclarationScopes";
import { getRenameRefusal } from "../../src/utils/providers/getRenameRefusal";
import { getSemanticTokens } from "../../src/utils/providers/getSemanticTokens";
import { labelsAt } from "./completionHarness";

const URI = "file:///proj/main.sd";
const NAMES = ["constructor", "toString", "valueOf", "__proto__"];

const objectMembers = Object.getOwnPropertyNames(Object).sort();
const prototypeMembers = Object.getOwnPropertyNames(Object.prototype).sort();

afterEach(() => {
  expect(Object.getOwnPropertyNames(Object).sort()).toEqual(objectMembers);
  expect(Object.getOwnPropertyNames(Object.prototype).sort()).toEqual(prototypeMembers);
});

const table = <T>(name: string, value: T): Record<string, T> => Object.fromEntries([[name, value]]);

const open = (text: string) => {
  const documents = new SparkdownDocumentRegistry(["semantics", "declarations", "references"]);
  documents.set({ textDocument: { uri: URI, text, version: 1, languageId: "sparkdown" } });
  return documents;
};

describe.each(NAMES)("the name %s in the language server (I-2834)", (name) => {
  test("a jump to it is colored only when the project has that scene", () => {
    const documents = open(`scene start\n  -> ${name}\nend\n`);
    const colored = (program: any) => {
      const { data } = getSemanticTokens(documents.get(URI), documents.annotations(URI), program);
      const lengths: number[] = [];
      let line = 0;
      for (let i = 0; i < data.length; i += 5) {
        line += data[i]!;
        if (line === 1) lengths.push(data[i + 2]!);
      }
      return lengths.includes(name.length);
    };
    expect(colored({ sceneLocations: {}, functionLocations: {} })).toBe(false);
    expect(colored({ sceneLocations: table(name, [0, 0, 0, 0, 0]) })).toBe(true);
  });

  test("a rename to it is refused only when the kind has that name", () => {
    const workspace: any = { uris: () => [], findFiles: () => [] };
    const refusal = (character: Record<string, unknown>) =>
      getRenameRefusal(workspace, { context: { character } } as any, "bunny", name, ["character.bunny"]);
    expect(refusal({ bunny: {} })).toBeNull();
    expect(refusal({ bunny: {}, ...table(name, {}) })).toBe(`${name} is already a name in this story.`);
  });

  test("the parameters of a scene of that name are listed under it", () => {
    const documents = open(`scene ${name}(hp)\n  Hi.\nend\n`);
    const scopes = getDeclarationScopes(
      new Map([
        [URI, {
          annotations: documents.annotations(URI),
          tree: documents.tree(URI),
          read: (from: number, to: number) => documents.get(URI)!.read(from, to),
        }],
      ]),
      { uri: URI, offset: documents.get(URI)!.getText().indexOf("end") },
    );
    const declared = Object.getOwnPropertyDescriptor(scopes, name)?.value;
    expect(declared).toBeTypeOf("object");
    expect(Object.values(declared).flat()).toContain("hp");
  });

  test("a picture of that name offers its looks only when it is defined", () => {
    const attribute_vocabulary = buildSVGAttributeVocabulary(
      `<svg xmlns="http://www.w3.org/2000/svg"><g data-name="lids eyes.open default" id="a"/><g data-name="lids eyes.squint" id="b"/></svg>`,
    );
    const image = { $type: "image", $name: name, uri: "file:///a.svg", attribute_vocabulary };
    const offered = (images: Record<string, unknown>) =>
      labelsAt(`scene start\n  [[show backdrop ${name}:@1]]\nend\n`, {
        program: { context: { image: images, layeredimage: {}, filteredimage: {} } } as any,
      });
    expect(offered(table(name, image))).toContain("eyes");
    expect(offered({})).not.toContain("eyes");
  });
});
