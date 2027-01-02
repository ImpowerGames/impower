const HELPER_FILE = "packages/sparkdown/src/compiler/diagnostics/defineDiagnostics.ts";

export const UPSTREAM_FILES = [
  "packages/sparkdown/src/compiler/documents/annotators/ValidationAnnotator.ts",
  "packages/sparkdown/src/compiler/lint/scriptLints.ts",
  "packages/sparkdown/src/compiler/lower/define/defineProperties.ts",
  "packages/sparkdown/src/compiler/lower/display/alternators.ts",
  "packages/sparkdown/src/compiler/lower/expression/lowerFunction.ts",
  "packages/sparkdown/src/compiler/lower/luau/publishesConst.ts",
  "packages/sparkdown/src/compiler/lower/validation/validateAssignmentValue.ts",
  "packages/sparkdown/src/compiler/story/storyDiagnostics.ts",
  "packages/sparkdown/src/compiler/typecheck/bridge/syntaxErrorReport.ts",
  "packages/sparkdown/src/compiler/typecheck/bridge/unitDiagnostics.ts",
  "packages/sparkdown/src/compiler/validators/opaque/definitionValueTypes.ts",
  "packages/sparkdown/src/compiler/validators/script/openBlocks.ts",
];

export const LUAU_WORDING_FILES = [
  "packages/sparkdown/src/compiler/diagnostics/fastTierDiagnostics.ts",
  "packages/sparkdown/src/compiler/diagnostics/keywordLineDiagnostics.ts",
  "packages/sparkdown/src/compiler/diagnostics/upstreamLines.ts",
  "packages/sparkdown/src/compiler/documents/annotators/validation/ReadingConsultations.ts",
  "packages/sparkdown/src/compiler/documents/annotators/validation/luauControlValidation.ts",
  "packages/sparkdown/src/compiler/documents/annotators/validation/unreadReadingTracker.ts",
  "packages/sparkdown/src/compiler/lower/define/defineProperties.ts",
  "packages/sparkdown/src/compiler/lower/define/defineScalars.ts",
  "packages/sparkdown/src/compiler/lower/luau/luauAst.ts",
  "packages/sparkdown/src/compiler/lower/validation/validateAssignmentValue.ts",
  "packages/sparkdown/src/compiler/typecheck/bridge/LuauParserState.ts",
  "packages/sparkdown/src/compiler/typecheck/bridge/closureReading.ts",
  "packages/sparkdown/src/compiler/typecheck/bridge/keywordLineReading.ts",
  "packages/sparkdown/src/compiler/typecheck/bridge/luauStatementError.ts",
  "packages/sparkdown/src/compiler/typecheck/bridge/luauSyntaxDiagnostics.ts",
  "packages/sparkdown/src/compiler/typecheck/bridge/storeReading.ts",
  "packages/sparkdown/src/compiler/typecheck/bridge/syntaxErrorRange.ts",
  "packages/sparkdown/src/compiler/typecheck/bridge/writtenDivision.ts",
  "packages/sparkdown/src/compiler/validators/opaque/definitionCalls.ts",
];

const MESSAGE_READERS = ["packages/sparkdown/src/**/*.{ts,mts}", "packages/sparkdown-language-server/src/**/*.{ts,mts}"];

const DECLARATION_FIELDS = new Set(["severity", "text", "example", "note"]);

const nameOf = (node) => (node.type === "Identifier" ? node.name : node.type === "Literal" ? String(node.value) : undefined);

const isNamed = (node, name) => nameOf(node) === name || (node.type === "MemberExpression" && nameOf(node.property) === name);

const isString = (node) => node.type === "Literal" && typeof node.value === "string";

const isWritten = (property) => property.type === "Property" && !property.computed && !property.shorthand && !property.method && nameOf(property.key) !== undefined;

const unwritten = (declaration) =>
  declaration.type === "ObjectExpression"
    ? declaration.properties.filter((field) => !isWritten(field) || !DECLARATION_FIELDS.has(nameOf(field.key)) || !isString(field.value))
    : [declaration];

const table = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      place: "Call defineDiagnostics only as the default export of a *.diagnostics.ts file beside the check that reports its entries (docs/compiler/diagnostics.md).",
      literal:
        "Write a diagnostic table as one object literal: each key a code, each entry an object of severity, text, example and note as plain string literals. Put what varies in a {{name}} blank (docs/compiler/diagnostics.md).",
      renamed: "Import defineDiagnostics under its own name.",
    },
  },
  create(context) {
    const isTableFile = /\.diagnostics\.ts$/.test(context.filename);
    return {
      "ImportSpecifier, ExportSpecifier"(node) {
        const [written, own] = node.type === "ImportSpecifier" ? [node.imported, node.local] : [node.local, node.exported];
        if (nameOf(written) === "defineDiagnostics" && nameOf(own) !== "defineDiagnostics") context.report({ node, messageId: "renamed" });
      },
      CallExpression(node) {
        if (!isNamed(node.callee, "defineDiagnostics")) return;
        if (!isTableFile || node.parent.type !== "ExportDefaultDeclaration") return context.report({ node, messageId: "place" });
        const [entries, ...others] = node.arguments;
        if (entries?.type !== "ObjectExpression" || others.length > 0) return context.report({ node, messageId: "literal" });
        for (const entry of entries.properties) {
          for (const part of isWritten(entry) ? unwritten(entry.value) : [entry]) context.report({ node: part, messageId: "literal" });
        }
      },
    };
  },
};

const upstream = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      listed:
        "reportUpstream passes on Luau's and ink's own wording, only in the files scripts/diagnostic-lint-rules.mjs lists. Declare Sparkdown's own text in a *.diagnostics.ts table and report it with report (docs/compiler/diagnostics.md).",
    },
  },
  create(context) {
    const refuse = (node) => context.report({ node, messageId: "listed" });
    return {
      "ImportSpecifier, ExportSpecifier"(node) {
        if (nameOf(node.type === "ImportSpecifier" ? node.imported : node.local) === "reportUpstream") refuse(node);
      },
      MemberExpression(node) {
        if (nameOf(node.property) === "reportUpstream") refuse(node);
      },
    };
  },
};

const WRAPPERS = new Set(["ChainExpression", "TSNonNullExpression", "TSAsExpression", "TSSatisfiesExpression", "TSTypeAssertion"]);

const unwrapped = (node) => {
  while (node && WRAPPERS.has(node.type)) node = node.expression;
  return node;
};

const memberName = (node) => (node?.type === "MemberExpression" ? (node.computed && node.property.type === "Identifier" ? undefined : nameOf(node.property)) : undefined);

const isFunction = (node) => node?.type === "ArrowFunctionExpression" || node?.type === "FunctionExpression" || node?.type === "FunctionDeclaration";

const returnedBy = (fn) =>
  fn.body.type === "BlockStatement" ? fn.body.body.flatMap((statement) => (statement.type === "ReturnStatement" && statement.argument ? [statement.argument] : [])) : [fn.body];

const isTakenFromMessage = (pattern, name) =>
  pattern.type === "ObjectPattern" &&
  pattern.properties.some((property) => {
    if (property.type !== "Property" || property.computed) return false;
    const taken = property.value.type === "AssignmentPattern" ? property.value.left : property.value;
    if (taken.type === "Identifier") return taken.name === name && nameOf(property.key) === "message";
    return isTakenFromMessage(taken, name) || (nameOf(property.key) === "message" && taken.type === "ObjectPattern" && bindsValue(taken, name));
  });

const bindsValue = (pattern, name) => pattern.properties.some((property) => property.type === "Property" && nameOf(property.key) === "value" && nameOf(property.value) === name);

const TEXT_TESTS = new Set(["startsWith", "endsWith", "includes", "indexOf", "lastIndexOf", "search", "match", "matchAll", "localeCompare", "replace", "replaceAll", "split"]);
const PATTERN_TESTS = new Set(["test", "exec", "has", "includes", "indexOf"]);
const COMPARISONS = new Set(["===", "!==", "==", "!="]);

const isAbsence = (node) => (node.type === "Literal" && node.value === null) || (node.type === "Identifier" && node.name === "undefined");

const message = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      read: "Choose by a diagnostic's code and data.values, never by the words of its message. Only the files scripts/diagnostic-lint-rules.mjs lists read Luau's own wording (docs/compiler/diagnostics.md).",
    },
  },
  create(context) {
    const definitionOf = (node) => {
      for (let scope = context.sourceCode.getScope(node); scope; scope = scope.upper) {
        const variable = scope.set.get(node.name);
        if (variable) return variable.defs[0];
      }
      return undefined;
    };
    const isMessage = (written, seen = new Set()) => {
      const node = unwrapped(written);
      if (!node || seen.has(node)) return false;
      seen.add(node);
      switch (node.type) {
        case "MemberExpression": {
          const name = memberName(node);
          return name === "message" || (name === "value" && isMessage(node.object, seen));
        }
        case "ConditionalExpression":
          return isMessage(node.consequent, seen) || isMessage(node.alternate, seen);
        case "LogicalExpression":
          return isMessage(node.left, seen) || isMessage(node.right, seen);
        case "CallExpression": {
          const callee = unwrapped(node.callee);
          const definition = callee.type === "Identifier" ? definitionOf(callee) : undefined;
          const fn = definition?.type === "FunctionName" ? definition.node : definition?.node.init;
          return isFunction(fn) && returnedBy(fn).some((returned) => isMessage(returned, seen));
        }
        case "Identifier": {
          const definition = definitionOf(node);
          if (definition?.type === "Variable") {
            const { id, init } = definition.node;
            return id.type === "Identifier" ? isMessage(init, seen) : isTakenFromMessage(id, node.name);
          }
          if (definition?.type !== "Parameter") return false;
          return node.name === "message" || definition.node.params.some((param) => isTakenFromMessage(param.type === "AssignmentPattern" ? param.left : param, node.name));
        }
        default:
          return false;
      }
    };
    const refuse = (node) => context.report({ node, messageId: "read" });
    return {
      BinaryExpression(node) {
        if (!COMPARISONS.has(node.operator) || isAbsence(node.left) || isAbsence(node.right)) return;
        if (isMessage(node.left) || isMessage(node.right)) refuse(node);
      },
      CallExpression(node) {
        const callee = unwrapped(node.callee);
        const name = memberName(callee);
        if (TEXT_TESTS.has(name) && isMessage(callee.object)) return refuse(node);
        if (PATTERN_TESTS.has(name) && node.arguments.some((argument) => isMessage(argument))) refuse(node);
      },
      SwitchStatement(node) {
        if (isMessage(node.discriminant)) refuse(node);
      },
    };
  },
};

const plugins = { diagnostics: { rules: { table, upstream, message } } };

export const diagnosticTableConfigs = (files) => [
  {
    files,
    ignores: [HELPER_FILE, "**/test/**"],
    plugins,
    rules: { "diagnostics/table": "error", "diagnostics/upstream": "error" },
  },
  { files: UPSTREAM_FILES, rules: { "diagnostics/upstream": "off" } },
  { files: MESSAGE_READERS, plugins, ignores: LUAU_WORDING_FILES, rules: { "diagnostics/message": "error" } },
];
