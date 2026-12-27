import { RangeCursor } from "@codemirror/state";
import { SparkdownAnnotation } from "@impower/sparkdown/src/compiler/documents";
import { SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { Reference } from "@impower/sparkdown/src/compiler/documents";
import { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { type Tree } from "@lezer/common";
import {
  DocumentHighlight,
  DocumentHighlightKind,
  Location,
  ReferenceContext,
  type Position,
} from "vscode-languageserver";
import { SparkdownLanguageServerWorkspace } from "../../classes/SparkdownLanguageServerWorkspace";
import { getSymbolContext } from "../annotations/getSymbolContext";
import { referenceBindings } from "../annotations/referenceBindings";
import { referenceIds } from "../annotations/referenceIds";
import { walkReferences } from "../annotations/walkReferences";
import { getSymbol } from "./getSymbol";
import { getSymbolIds } from "./getSymbolIds";

const recursivelyGetKeys = (obj: any, keys: string[] = []): string[] => {
  if (obj && typeof obj === "object") {
    for (const key of Object.keys(obj)) {
      keys.push(key);
      if (typeof obj[key] === "object" && obj[key] !== null) {
        recursivelyGetKeys(obj[key], keys);
      }
    }
  }
  return keys;
};

export const linkedTypes = (
  program: SparkProgram | undefined,
  type: string,
): string[] => recursivelyGetKeys(program?.context?.[type]?.["$default"]?.["$link"]);

export interface ReferenceTarget {
  symbolName: string | undefined;
  symbolIds: string[] | undefined;
  interdependentIds?: string[] | undefined;
  symbolReference?: Reference | undefined;
  symbolFlowPath?: readonly string[] | undefined;
  seedUri?: string | undefined;
  symbolFrom?: number | undefined;
}

export type ReferenceSearchContext = ReferenceContext & {
  searchOtherFiles: boolean;
  excludeUses?: boolean;
  includeInterdependent: boolean;
  includeLinks: boolean;
  addAssetFiles?: boolean;
};

export const collectReferencesForTarget = (
  program: SparkProgram | undefined,
  workspace: SparkdownLanguageServerWorkspace,
  target: ReferenceTarget,
  context: ReferenceSearchContext,
): {
  resolvedSymbolIds: string[];
  references: (Location & DocumentHighlight)[];
} => {
  const {
    symbolName,
    symbolIds,
    interdependentIds,
    symbolReference,
    symbolFlowPath = [],
    seedUri,
    symbolFrom,
  } = target;

  const references: (Location & DocumentHighlight)[] = [];
  const resolvedSymbolIds: string[] = [];

  const foundReferences: Record<string, Set<number>> = {};

  const addAsset = (type: string) => {
    if (!context.addAssetFiles || !symbolName) {
      return;
    }
    const uris =
      type === "font"
        ? workspace.findFontFamilyFiles(symbolName).map(({ uri }) => uri)
        : workspace.findFiles(symbolName, type);
    for (const uri of uris) {
      references.push({
        uri,
        range: {
          start: {
            line: 0,
            character: 0,
          },
          end: {
            line: 0,
            character: 0,
          },
        },
      });
    }
  };

  const addSymbol = (
    uri: string,
    r: RangeCursor<SparkdownAnnotation<Reference>>,
  ) => {
    const from = r.from;
    const to = r.to;
    const kind = getDocumentHighlightKind(r);
    const document = workspace.document(uri);
    if (document) {
      const foundReferencesInDocument = foundReferences[uri];
      if (!foundReferencesInDocument || !foundReferencesInDocument.has(from)) {
        foundReferences[uri] ??= new Set();
        foundReferences[uri].add(from);
        references.push({
          uri,
          range: document.range(from, to),
          kind,
        });
      }
    }
  };

  const getDocumentHighlightKind = (
    r: RangeCursor<SparkdownAnnotation<Reference>>,
  ) => {
    return r.value?.type.kind === "write"
      ? DocumentHighlightKind.Write
      : r.value?.type.kind === "read"
        ? DocumentHighlightKind.Read
        : DocumentHighlightKind.Text;
  };

  const idsOf = referenceIds(workspace, program);
  const targetIds = idsOf(symbolIds, symbolReference, symbolFlowPath);
  const targetInterdependentIds =
    context.includeInterdependent && !context.excludeUses
      ? idsOf(interdependentIds, symbolReference, symbolFlowPath)
      : [];
  resolvedSymbolIds.push(...targetIds, ...targetInterdependentIds);
  const bindingAt = referenceBindings(workspace);
  const targetBinding =
    seedUri && symbolFrom != null
      ? bindingAt(seedUri, symbolFrom, symbolReference)
      : undefined;
  const startsWithTargetName = (uri: string, from: number) =>
    symbolName === undefined ||
    workspace.document(uri)?.read(from, from + symbolName.length) === symbolName;
  const targetPathIsLocal = targetBinding !== undefined && symbolReference?.root != null;

  const addMatchingSymbols = (
    uri: string,
    r: RangeCursor<SparkdownAnnotation<Reference>>,
    refFlowPath: readonly string[],
  ) => {
    const reference = r.value?.type;
    if (!reference || targetPathIsLocal) {
      return;
    }
    if (targetBinding !== undefined) {
      if (
        uri === seedUri &&
        reference.root == null &&
        (context.includeDeclaration || !reference.declaration) &&
        (!context.excludeUses || reference.declaration) &&
        startsWithTargetName(uri, r.from) &&
        bindingAt(uri, r.from, reference) === targetBinding
      ) {
        addSymbol(uri, r);
      }
      return;
    }
    let sameBinding: boolean | undefined;
    const add = () => {
      sameBinding ??= bindingAt(uri, r.from, reference) === undefined;
      if (sameBinding) {
        addSymbol(uri, r);
      }
      return sameBinding;
    };
    for (const refId of idsOf(reference.symbolIds, reference, refFlowPath)) {
      for (const resolvedSymbolId of targetIds) {
        if (reference.linkable && context.includeLinks && resolvedSymbolId.includes(".")) {
          const [type, name] = resolvedSymbolId.split(".");
          if (type) {
            for (const linkedType of linkedTypes(program, type)) {
              if (refId === linkedType + "." + name) {
                add();
              }
            }
          }
        }
        if (
          refId === resolvedSymbolId &&
          (context.includeDeclaration || !reference.declaration)
        ) {
          if (resolvedSymbolId === `image.${symbolName}`) {
            addAsset("image");
          }
          if (resolvedSymbolId === `audio.${symbolName}`) {
            addAsset("audio");
          }
          if (resolvedSymbolId === `video.${symbolName}`) {
            addAsset("video");
          }
          if (resolvedSymbolId === `font.${symbolName}`) {
            addAsset("font");
          }
          if ((!context.excludeUses || reference.declaration) && add() && reference.firstMatchOnly) {
            break;
          }
        }
      }
      for (const resolvedSymbolId of targetInterdependentIds) {
        if (refId === resolvedSymbolId) {
          add();
        }
      }
    }
  };

  const searchUris = context.searchOtherFiles
    ? workspace.uris()
    : seedUri
      ? [seedUri]
      : [];

  for (const uri of searchUris) {
    walkReferences(workspace, uri, (r, refFlowPath) => {
      addMatchingSymbols(uri, r, refFlowPath);
    });
  }

  return { references, resolvedSymbolIds };
};

export const getReferences = (
  document: SparkdownDocument | undefined,
  tree: Tree | undefined,
  program: SparkProgram | undefined,
  workspace: SparkdownLanguageServerWorkspace,
  position: Position,
  context: ReferenceSearchContext,
): {
  resolvedSymbolIds?: string[];
  references?: (Location & DocumentHighlight)[];
} => {
  if (!document) {
    console.warn("no document available");
    return {};
  }
  if (!tree) {
    console.warn("no tree available");
    return {};
  }
  const { symbol, nameRange } = getSymbol(document, tree, position);
  if (!symbol) {
    return {};
  }

  const symbolName = document?.getText(nameRange);

  const { symbolIds, interdependentIds } = getSymbolIds(
    workspace.annotations(document.uri),
    symbol,
  );
  if (!symbolIds && !interdependentIds) {
    return {
      references: [
        {
          uri: document.uri,
          range: document.range(symbol.from, symbol.to),
          kind: DocumentHighlightKind.Text,
        },
      ],
    };
  }

  const { flowPath: symbolFlowPath, reference: symbolReference } =
    getSymbolContext(workspace, document.uri, symbol.from);

  return collectReferencesForTarget(
    program,
    workspace,
    {
      symbolName,
      symbolIds,
      interdependentIds,
      symbolReference,
      symbolFlowPath,
      seedUri: document.uri,
      symbolFrom: symbol.from,
    },
    context,
  );
};
