import { SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { type Reference } from "@impower/sparkdown/src/compiler/documents";
import { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { CHARACTER_ALIAS_ID, innermostNodeAt } from "@impower/sparkdown/src/compiler/syntax";
import { runOperandNameSpan } from "@impower/sparkdown/src/compiler/story";
import { type SyntaxNode, type Tree } from "@lezer/common";
import {
  AnnotatedTextEdit,
  ErrorCodes,
  ResponseError,
  type Location,
  type CreateFile,
  type DeleteFile,
  type Position,
  type RenameFile,
  type TextDocumentEdit,
  type WorkspaceEdit,
} from "vscode-languageserver";
import {
  Range,
  type DocumentUri,
  type TextEdit,
} from "vscode-languageserver-textdocument";
import { SparkdownLanguageServerWorkspace } from "../../classes/SparkdownLanguageServerWorkspace";
import { SparkdownConfiguration } from "../../types/SparkdownConfiguration";
import { getReferences, linkedTypes } from "./getReferences";
import { getRenameRefusal, type StoryTextSlot } from "./getRenameRefusal";
import { getSymbol } from "./getSymbol";

const RUN_FILE_NAME =
  /^[^\s./\\"'\p{C}\p{Zl}\p{Zp}](?:[^./\\"'\p{C}\p{Zl}\p{Zp}]*[^\s./\\"'\p{C}\p{Zl}\p{Zp}])?$/u;

const isCharacterNameText = (reference: Reference): boolean =>
  reference.declaration === "speakername" ||
  !!reference.symbolIds?.some((id) => id.startsWith(CHARACTER_ALIAS_ID));

const characterNameQuotes = (
  workspace: SparkdownLanguageServerWorkspace,
  references: readonly Location[] | undefined,
): Set<string> | undefined => {
  if (!references?.length) {
    return undefined;
  }
  const quotes = new Set<string>();
  for (const { uri, range } of references) {
    const document = workspace.document(uri);
    if (!document) {
      return undefined;
    }
    const from = document.offsetAt(range.start);
    const to = document.offsetAt(range.end);
    let found = false;
    const r = workspace.annotations(uri)?.references.iter(from);
    while (r?.value && r.from <= from) {
      if (r.from === from && r.to === to && isCharacterNameText(r.value.type)) {
        found = true;
        break;
      }
      r.next();
    }
    if (!found) {
      return undefined;
    }
    const before = document.read(from - 1, from);
    if (before === `"` || before === "'") {
      quotes.add(before);
    }
  }
  return quotes;
};

const characterNameStoryTexts = (
  workspace: SparkdownLanguageServerWorkspace,
  references: readonly Location[] | undefined,
): StoryTextSlot[] =>
  (references ?? []).flatMap(({ uri, range }) => {
    const document = workspace.document(uri);
    const tree = workspace.tree(uri);
    if (!document || !tree) {
      return [];
    }
    const from = document.offsetAt(range.start);
    const to = document.offsetAt(range.end);
    for (let node: SyntaxNode | null = innermostNodeAt(tree, from); node; node = node.parent) {
      if (node.name === "LuauStoryTextLiteral") {
        return [{ before: document.read(node.from, from), after: document.read(to, node.to) }];
      }
    }
    return [];
  });

const anyInDefine = (
  workspace: SparkdownLanguageServerWorkspace,
  references: readonly Location[] | undefined,
): boolean =>
  (references ?? []).some(({ uri, range }) => {
    const document = workspace.document(uri);
    const tree = workspace.tree(uri);
    if (!document || !tree) {
      return false;
    }
    for (let node: SyntaxNode | null = innermostNodeAt(tree, document.offsetAt(range.start)); node; node = node.parent) {
      if (node.name === "LuauDefine") {
        return true;
      }
    }
    return false;
  });

const anyInChoiceCue = (
  workspace: SparkdownLanguageServerWorkspace,
  references: readonly Location[] | undefined,
): boolean =>
  (references ?? []).some(({ uri, range }) => {
    const document = workspace.document(uri);
    const tree = workspace.tree(uri);
    if (!document || !tree) {
      return false;
    }
    for (
      let node: SyntaxNode | null = innermostNodeAt(tree, document.offsetAt(range.start));
      node;
      node = node.parent
    ) {
      if (node.name === "ChoiceCue") {
        return true;
      }
    }
    return false;
  });

const hasWorkspaceDeclaration = (
  workspace: SparkdownLanguageServerWorkspace,
  references: readonly Location[] | undefined,
): boolean =>
  (references ?? []).some(({ uri, range }) => {
    const document = workspace.document(uri);
    if (!document) {
      return false;
    }
    const from = document.offsetAt(range.start);
    const to = document.offsetAt(range.end);
    const r = workspace.annotations(uri)?.references.iter(from);
    while (r?.value && r.from <= from) {
      if (r.from === from && r.to === to && r.value.type.declaration) {
        return true;
      }
      r.next();
    }
    return false;
  });

export const getRenameEdits = (
  settings: SparkdownConfiguration | undefined,
  document: SparkdownDocument | undefined,
  tree: Tree | undefined,
  program: SparkProgram | undefined,
  workspace: SparkdownLanguageServerWorkspace,
  newName: string,
  position: Position,
): WorkspaceEdit | null | undefined => {
  if (!document || !tree) {
    return undefined;
  }

  const changes: {
    [uri: DocumentUri]: (TextEdit | AnnotatedTextEdit)[];
  } = {};
  const documentChanges: (
    | TextDocumentEdit
    | CreateFile
    | RenameFile
    | DeleteFile
  )[] = [];

  const { references, resolvedSymbolIds } = getReferences(
    document,
    tree,
    program,
    workspace,
    position,
    {
      searchOtherFiles: true,
      includeDeclaration: true,
      includeInterdependent: false,
      includeLinks: true,
    },
  );

  const { symbol, nameRange } = getSymbol(document, tree, position);
  if (!symbol) {
    return null;
  }
  if (!nameRange) {
    return null;
  }

  const currentName = document?.getText(nameRange) || "";

  if (symbol.name !== "RunContent") {
    const refusal = getRenameRefusal(
      workspace,
      program,
      currentName,
      newName,
      resolvedSymbolIds,
      characterNameQuotes(workspace, references),
      anyInChoiceCue(workspace, references),
      characterNameStoryTexts(workspace, references),
      anyInDefine(workspace, references),
      hasWorkspaceDeclaration(workspace, references),
    );
    if (refusal) {
      throw new ResponseError(ErrorCodes.InvalidRequest, refusal);
    }
  }

  const renameSymbol = (uri: string, range: Range) => {
    changes[uri] ??= [];
    changes[uri].push({
      range,
      newText: newName,
    });
  };

  const renameFile = (oldUri: string, newUri: string) => {
    documentChanges.push({
      kind: "rename",
      oldUri,
      newUri,
    });
  };

  const renameFileByType = (type: string) => {
    const files =
      type === "font"
        ? workspace.findFontFamilyFiles(currentName)
        : workspace.findFiles(currentName, type).map((uri) => ({ uri, suffix: "" }));
    for (const { uri, suffix } of files) {
      renameFile(uri, workspace.getRenamedUri(uri, newName + suffix));
    }
  };

  if (references) {
    for (const reference of references) {
      renameSymbol(reference.uri, reference.range);
    }
  }

  if (settings?.editor?.autoRenameFiles) {
    const types = new Set<string>();
    for (const id of resolvedSymbolIds ?? []) {
      const dot = id.indexOf(".");
      if (dot > 0 && id.slice(dot + 1) === currentName) {
        const type = id.slice(0, dot);
        types.add(type);
        linkedTypes(program, type).forEach((linked) => types.add(linked));
      }
    }
    for (const type of ["image", "audio", "video", "font"]) {
      if (types.has(type)) {
        renameFileByType(type);
      }
    }
  }

  if (symbol.name === "RunContent") {
    const operand = document.read(symbol.from, symbol.to);
    const oldUri = workspace.resolveRun(document.uri, operand);
    for (const uri of Object.keys(changes)) {
      delete changes[uri];
    }
    if (oldUri) {
      const folder = oldUri.slice(0, oldUri.lastIndexOf("/") + 1);
      const file = oldUri.slice(folder.length);
      const newUri = folder + newName + file.slice(file.indexOf("."));
      const refuse = (reason: string) =>
        new ResponseError(ErrorCodes.InvalidRequest, reason);
      const invalid = `${newName || "An empty name"} is not a valid script name.`;
      if (!RUN_FILE_NAME.test(newName)) {
        throw refuse(invalid);
      }
      if (
        newUri !== oldUri &&
        (workspace.hasFile(newUri) ||
          workspace.runNameTaken(document.uri, newName, oldUri))
      ) {
        throw refuse(`${newName} is already a script in this story.`);
      }
      for (const uri of workspace.uris()) {
        const script = workspace.document(uri);
        const links = workspace.annotations(uri)?.links.iter();
        while (script && links?.value) {
          const text = script.read(links.from, links.to);
          if (workspace.resolveRun(uri, text) === oldUri) {
            const [start, end] = runOperandNameSpan(text);
            renameSymbol(uri, script.range(links.from + start, links.from + end));
          }
          links.next();
        }
      }
      renameFile(oldUri, newUri);
    }
  }

  for (const [uri, edits] of Object.entries(changes)) {
    const document = workspace.document(uri);
    if (document) {
      documentChanges.push({
        textDocument: {
          uri,
          version: document.version,
        },
        edits,
      });
    }
  }

  const result = {
    changes,
    documentChanges,
  };
  return result;
};
