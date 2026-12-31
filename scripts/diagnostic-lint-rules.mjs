const HELPER_FILE = "packages/sparkdown/src/compiler/diagnostics/defineDiagnostics.ts";

const UPSTREAM_FILES = [
  "packages/sparkdown/src/analysis-backend/**",
  "packages/sparkdown/src/inkjs/**",
  "packages/sparkdown/src/compiler/typecheck/{bridge,luau}/**",
  "packages/sparkdown/src/compiler/lint/**",
  "packages/sparkdown/src/compiler/documents/annotators/validation/luauControlValidation.ts",
  "packages/sparkdown/src/compiler/lower/define/defineProperties.ts",
  "packages/sparkdown/src/compiler/lower/display/alternators.ts",
  "packages/sparkdown/src/compiler/lower/expression/lowerFunction.ts",
  "packages/sparkdown/src/compiler/lower/luau/publishesConst.ts",
  "packages/sparkdown/src/compiler/lower/validation/validateAssignmentValue.ts",
  "packages/sparkdown/src/compiler/validators/opaque/{definitionValueTypes,typeCheck}.ts",
  "packages/sparkdown/src/compiler/validators/script/openBlocks.ts",
  "packages/sparkdown/src/compiler/validators/syntax/storeSyntax.ts",
];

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

export const diagnosticTableConfigs = (files) => [
  {
    files,
    ignores: [HELPER_FILE, "**/test/**"],
    plugins: { diagnostics: { rules: { table, upstream } } },
    rules: { "diagnostics/table": "error", "diagnostics/upstream": "error" },
  },
  { files: UPSTREAM_FILES, rules: { "diagnostics/upstream": "off" } },
];
