import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";
import { LUAU_WORDING_FILES } from "../scripts/diagnostic-lint-rules.mjs";
import {
  baselineErrors,
  baselineWarnings,
  measureBaselineFiles,
  measureOverLimit,
  readBaseline,
  tightenBaseline,
  uncoveredCounts,
  warningLine,
} from "../scripts/size-limits.mjs";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PROBE = 'import { Dialog } from "@radix-ui/react-dialog";\nexport const probe = Dialog;\n';
const SCRIPT = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;

const eslint = () => new ESLint({ cwd: ROOT, allowInlineConfig: false });

const lint = async (relativePath, code = PROBE) => {
  const [result] = await eslint().lintText(code, { filePath: path.join(ROOT, relativePath) });
  return result.messages.map((m) => `${m.ruleId}: ${m.message}`);
};

const assertRefused = async (relativePath, code, ruleId) => {
  const messages = await lint(relativePath, code);
  assert.equal(messages.length, 1, `${relativePath}: ${messages.join("; ")}`);
  assert.ok(messages[0].startsWith(`${ruleId}: `), messages[0]);
  assert.match(messages[0], /packages\/impower-ui/);
};

test("a @radix-ui import outside packages/impower-ui fails with a message naming the package", async () => {
  for (const file of [
    "impower-dev/src/probe.ts",
    "impower-dev/src/probe.tsx",
    "impower-dev/src/build/probe.ts",
    "impower-dev/test/build/probe.test.ts",
    "packages/spark-web-player/src/probe.ts",
  ]) {
    await assertRefused(file, PROBE, "no-restricted-syntax");
  }
});

test("a @radix-ui re-export, type import, import-equals and deep subpath outside the package also fail", async () => {
  for (const code of [
    'export { Root } from "@radix-ui/react-tabs";\n',
    'import dialog = require("@radix-ui/react-dialog");\nexport const probe = dialog;\n',
    'import type { DialogProps } from "@radix-ui/react-dialog";\nexport type P = DialogProps;\n',
    'import "@radix-ui/react-slot/dist/index.mjs";\n',
  ]) {
    await assertRefused("impower-dev/src/probe.ts", code, "no-restricted-syntax");
  }
});

test("a dynamic import, require or import type of @radix-ui outside the package fails", async () => {
  for (const code of [
    'export const load = () => import("@radix-ui/react-dialog");\n',
    "export const load = () => import(`@radix-ui/react-dialog`);\n",
    'const dialog = require("@radix-ui/react-dialog");\nmodule.exports = dialog;\n',
    'export type Dialog = typeof import("@radix-ui/react-dialog");\n',
  ]) {
    await assertRefused("impower-dev/src/probe.ts", code, "no-restricted-syntax");
  }
});

test("the same imports inside packages/impower-ui pass", async () => {
  assert.deepEqual(await lint("packages/impower-ui/src/probe.ts"), []);
  assert.deepEqual(await lint("packages/impower-ui/src/components/dialog/Dialog.tsx"), []);
  assert.deepEqual(
    await lint("packages/impower-ui/src/probe.ts", 'export const load = () => import("@radix-ui/react-dialog");\n'),
    [],
  );
});

test("an unrelated package whose name starts with @radix-ui passes", async () => {
  assert.deepEqual(
    await lint("impower-dev/src/probe.ts", 'export const load = () => import("@radix-uix/thing");\n'),
    [],
  );
});

test("an inline disable comment cannot lift the boundary", async () => {
  await assertRefused("impower-dev/src/probe.ts", `// eslint-disable-next-line no-restricted-syntax\n${PROBE}`, "no-restricted-syntax");
});

test("no tracked script file is ignored by the lint", async () => {
  const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024 })
    .split("\0")
    .filter((file) => SCRIPT.test(file));
  assert.ok(tracked.length > 1000, `only ${tracked.length} tracked script files`);
  const linter = eslint();
  const ignored = [];
  for (const file of tracked) {
    if (await linter.isPathIgnored(path.join(ROOT, file))) {
      ignored.push(file);
    }
  }
  assert.deepEqual(ignored, []);
});

test("no directive in the React trees names a rule the root config does not define", async () => {
  const results = await new ESLint({ cwd: ROOT }).lintFiles([
    "impower-dev/src/modules/spark-editor/components",
    "packages/impower-ui/src/components/router",
    "packages/sparkdown-document-views/src/modules/script-editor",
  ]);
  const undefinedRules = results.flatMap((result) =>
    result.messages
      .filter((m) => /^Definition for rule '.+' was not found/.test(m.message))
      .map((m) => `${path.relative(ROOT, result.filePath)}:${m.line}: ${m.message}`),
  );
  assert.deepEqual(undefinedRules, []);
});

const ADAPTER_PROBE = "packages/spark-debug-adapter/src/probe.ts";

const assertHostRefused = async (code, ruleId) => {
  const messages = await lint(ADAPTER_PROBE, code);
  assert.equal(messages.length, 1, `${code}: ${messages.join("; ")}`);
  assert.ok(messages[0].startsWith(`${ruleId}: `), messages[0]);
  assert.match(messages[0], /packages\/spark-debug-adapter runs in a browser page/);
};

test("a vscode or Node built-in import under packages/spark-debug-adapter fails", async () => {
  for (const code of [
    'import * as vscode from "vscode";\nexport const probe = vscode;\n',
    'import type { Uri } from "vscode";\nexport type U = Uri;\n',
    'import { readFile } from "fs";\nexport const probe = readFile;\n',
    'import { readFile } from "node:fs";\nexport const probe = readFile;\n',
    'import { readFile } from "fs/promises";\nexport const probe = readFile;\n',
    'import path from "path";\nexport const probe = path;\n',
    'export { spawn } from "child_process";\n',
    'import process from "process";\nexport const probe = process;\n',
  ]) {
    await assertHostRefused(code, "no-restricted-syntax");
  }
});

test("a dynamic import, require or import type of vscode or a Node built-in under the package fails", async () => {
  for (const code of [
    'export const load = () => import("vscode");\n',
    'export const load = () => import("node:path");\n',
    "export const load = () => import(`os`);\n",
    'const fs = require("fs");\nmodule.exports = fs;\n',
    'const fs = require("fs/promises");\nmodule.exports = fs;\n',
    'export type Fs = typeof import("node:fs");\n',
    'export type Vscode = typeof import("vscode");\n',
  ]) {
    await assertHostRefused(code, "no-restricted-syntax");
  }
});

test("the debug adapter's own dependencies and look-alike names pass under the package", async () => {
  for (const code of [
    'import { LoggingDebugSession } from "@vscode/debugadapter";\nexport const probe = LoggingDebugSession;\n',
    'import type { DebugProtocol } from "@vscode/debugprotocol";\nexport type P = DebugProtocol.Request;\n',
    'import { Connection } from "@impower/spark-engine/src/game/core/classes/Connection";\nexport const probe = Connection;\n',
    'import { RequestType } from "vscode-jsonrpc";\nexport const probe = RequestType;\n',
    'export const load = () => import("./fsHelpers");\n',
  ]) {
    assert.deepEqual(await lint(ADAPTER_PROBE, code), [], code);
  }
});

test("vscode and Node built-ins stay allowed outside packages/spark-debug-adapter", async () => {
  for (const file of ["vscode-sparkdown/src/debugger/probe.ts", "packages/spark-engine/src/probe.ts"]) {
    assert.deepEqual(await lint(file, 'import * as vscode from "vscode";\nimport fs from "node:fs";\nexport const probe = [vscode, fs];\n'), []);
  }
});

test("the Radix boundary still holds under packages/spark-debug-adapter", async () => {
  await assertRefused(ADAPTER_PROBE, PROBE, "no-restricted-syntax");
  await assertRefused(ADAPTER_PROBE, 'export const load = () => import("@radix-ui/react-dialog");\n', "no-restricted-syntax");
});

test("an inline disable comment cannot lift the debug adapter boundary", async () => {
  await assertHostRefused('// eslint-disable-next-line no-restricted-syntax\nimport fs from "fs";\nexport const probe = fs;\n', "no-restricted-syntax");
});

const FORM_PROBE = (element) => `export const Probe = () => ${element};\n`;

test("a bare input, select or textarea in impower-dev fails with a message naming the package", async () => {
  for (const element of [
    "<input />",
    '<input type="text" value="a" />',
    '<input type="checkbox" role="switch" />',
    "<select><option>a</option></select>",
    "<textarea />",
  ]) {
    await assertRefused("impower-dev/src/modules/spark-editor/components/probe/Probe.tsx", FORM_PROBE(element), "no-restricted-syntax");
  }
});

test("a hidden file picker, the package's own controls and components with the same names pass", async () => {
  for (const element of ['<input type="file" hidden />', "<TextField />", "<Select options={[]} />", "<Switch />"]) {
    assert.deepEqual(await lint("impower-dev/src/modules/spark-editor/components/probe/Probe.tsx", FORM_PROBE(element)), []);
  }
  assert.deepEqual(await lint("packages/impower-ui/src/components/probe/Probe.tsx", FORM_PROBE("<input />")), []);
});

const BUTTON_DIALOG_FILES = [
  "impower-dev/src/modules/spark-editor/components/probe/Probe.tsx",
  "impower-dev/test/components/probePage.tsx",
];

test("a bare button or a hand-written dialog or menu role in impower-dev fails with a message naming the package", async () => {
  for (const file of BUTTON_DIALOG_FILES) {
    for (const element of [
      "<button />",
      '<button type="button" onClick={() => {}}>Go</button>',
      '<section role="dialog" aria-label="Add" />',
      '<div role="menu" />',
      '<div role="menuitem">Open</div>',
      '<div role={"dialog"} />',
      "<div role={`menu`} />",
    ]) {
      await assertRefused(file, FORM_PROBE(element), "no-restricted-syntax");
    }
  }
});

test("impower-ui's Button and Dialog, other roles, role selectors in strings and the package's own button pass", async () => {
  for (const file of BUTTON_DIALOG_FILES) {
    for (const element of [
      '<Button variant="bare">Go</Button>',
      "<Dialog open onOpenChange={() => {}} />",
      "<DockedDialog open onOpenChange={() => {}} />",
      '<div role="status" />',
      '<div role="group" />',
      '<div role="menubar" />',
      '<div role="menuitemradio" />',
      '<div data-role="dialog" />',
    ]) {
      assert.deepEqual(await lint(file, FORM_PROBE(element)), []);
    }
    assert.deepEqual(
      await lint(
        file,
        "export const surface = (target: Element) =>\n  target.closest('[role=\"menu\"], [role=\"dialog\"], [role=\"alertdialog\"]');\n",
      ),
      [],
    );
  }
  assert.deepEqual(await lint("packages/impower-ui/src/components/probe/Probe.tsx", FORM_PROBE("<button />")), []);
  assert.deepEqual(
    await lint("packages/impower-ui/src/components/probe/Probe.tsx", FORM_PROBE('<section role="dialog" />')),
    [],
  );
});

test("no tracked impower-dev TSX file has a bare button or a hand-written dialog or menu role", async () => {
  const results = await eslint().lintFiles(["impower-dev/src/**/*.tsx", "impower-dev/test/**/*.tsx"]);
  const refused = results.flatMap((result) =>
    result.messages
      .filter((m) => m.message.startsWith("Render buttons, dialogs and menus only inside packages/impower-ui"))
      .map((m) => `${path.relative(ROOT, result.filePath)}:${m.line}`),
  );
  assert.ok(results.length > 100, `only ${results.length} impower-dev TSX files linted`);
  assert.deepEqual(refused, []);
});

test("the Radix boundary still holds in impower-dev's TSX files", async () => {
  await assertRefused(
    "impower-dev/src/modules/spark-editor/components/probe/Probe.tsx",
    'export const load = () => import("@radix-ui/react-dialog");\n',
    "no-restricted-syntax",
  );
});

const SRC_PROBE = "impower-dev/src/modules/spark-editor/components/probe/Probe.tsx";
const assertImpowerUiSrcRefused = async (code, ruleId) => {
  const messages = await lint(SRC_PROBE, code);
  assert.equal(messages.length, 1, `${code}: ${messages.join("; ")}`);
  assert.ok(messages[0].startsWith(`${ruleId}: `), messages[0]);
  assert.match(messages[0], /@impower\/impower-ui/);
};

test("a relative import into packages/impower-ui/src from impower-dev/src fails", async () => {
  for (const code of [
    'import { cn } from "../../../../../../packages/impower-ui/src/utils/cn";\nexport const probe = cn;\n',
    'export { cn } from "../../../../../../packages/impower-ui/src/utils/cn";\n',
    'import type { ButtonProps } from "../../../../../../packages/impower-ui/src/components/button/Button";\nexport type P = ButtonProps;\n',
    'import "../../../../../../packages/impower-ui/src/style.css";\n',
  ]) {
    await assertImpowerUiSrcRefused(code, "no-restricted-syntax");
  }
  for (const code of [
    'export const load = () => import("../../../../../../packages/impower-ui/src/utils/cn");\n',
    'export type B = typeof import("../../../../../../packages/impower-ui/src/components/button/Button");\n',
    "export const load = () => import(`../../../../../../packages/impower-ui/src/utils/cn`);\n",
    'const cn = require("../../../../../../packages/impower-ui/src/utils/cn");\nmodule.exports = cn;\n',
    "const cn = require(`../../../../../../packages/impower-ui/src/utils/cn`);\nmodule.exports = cn;\n",
  ]) {
    await assertImpowerUiSrcRefused(code, "no-restricted-syntax");
  }
});

test("impower-dev/src imports impower-ui through its package entries", async () => {
  assert.deepEqual(
    await lint(SRC_PROBE, 'import { Button, cn } from "@impower/impower-ui/components";\nexport const probe = [Button, cn];\n'),
    [],
  );
  await assertRefused(SRC_PROBE, PROBE, "no-restricted-syntax");
});

test("no tracked impower-dev/src file reaches into packages/impower-ui/src", async () => {
  const { readFileSync } = await import("node:fs");
  const offenders = execFileSync("git", ["ls-files", "-z", "impower-dev/src"], { cwd: ROOT, encoding: "utf8", windowsHide: true })
    .split("\0")
    .filter((file) => SCRIPT.test(file))
    .filter((file) => /packages\/impower-ui\/src/.test(readFileSync(path.join(ROOT, file), "utf8")));
  assert.deepEqual(offenders, []);
});

const IMPORT_FORMS = (spec) => [
  `import probe from "${spec}";\nexport { probe };\n`,
  `import type { P } from "${spec}";\nexport type Q = P;\n`,
  `import "${spec}";\n`,
  `export { probe } from "${spec}";\n`,
  `export * from "${spec}";\n`,
  `import probe = require("${spec}");\nexport const p = probe;\n`,
  `export const load = () => import("${spec}");\n`,
  `export const load = () => import(\`${spec}\`);\n`,
  `const probe = require("${spec}");\nmodule.exports = probe;\n`,
  `const probe = require(\`${spec}\`);\nmodule.exports = probe;\n`,
  `export type T = typeof import("${spec}");\n`,
];

const BOUNDARIES = [
  { name: "Radix", file: "impower-dev/src/probe.ts", spec: "@radix-ui/react-dialog", message: /use the @impower\/impower-ui component/ },
  { name: "host-free", file: ADAPTER_PROBE, spec: "node:fs", message: /packages\/spark-debug-adapter runs in a browser page/ },
  { name: "impower-ui source", file: SRC_PROBE, spec: "../../../../../../packages/impower-ui/src/utils/cn", message: /never by relative path into packages\/impower-ui\/src/ },
  {
    name: "interpreter collaborator",
    file: "packages/spark-engine/src/game/modules/interpreter/parse/probe.ts",
    spec: "../classes/InterpreterModule",
    message: /packages\/spark-engine\/src\/game\/modules\/interpreter\/\{context,queue,parse,timeline\}/,
  },
  {
    name: "interpreter facade reverse",
    file: "packages/spark-engine/src/game/modules/interpreter/classes/InterpreterModule.ts",
    spec: "@impower/sparkdown/src/display/displayStyle",
    message: /InterpreterModule\.ts is a thin coordinator facade/,
  },
];

for (const boundary of BOUNDARIES) {
  test(`the ${boundary.name} boundary refuses every import form`, async () => {
    for (const code of IMPORT_FORMS(boundary.spec)) {
      const messages = await lint(boundary.file, code);
      assert.equal(messages.length, 1, `${code}: ${messages.join("; ")}`);
      assert.ok(messages[0].startsWith("no-restricted-syntax: "), `${code}: ${messages[0]}`);
      assert.match(messages[0], boundary.message, code);
    }
  });
}

const VALIDATOR_PROBE = "packages/sparkdown/src/compiler/validators/probe.ts";

const assertValidatorRefused = async (code, file = VALIDATOR_PROBE) => {
  const messages = await lint(file, code);
  assert.equal(messages.length, 1, `${code}: ${messages.join("; ")}`);
  assert.ok(messages[0].startsWith("no-restricted-syntax: "), messages[0]);
  assert.match(messages[0], /reaches the project only through the ProjectReadView/);
};

test("a file under the validators directory that imports SparkProgram, SparkdownCompiler, the document registry or @lezer/common fails", async () => {
  for (const code of [
    'import type { SparkProgram } from "../types/programTypes";\nexport type P = SparkProgram;\n',
    'import type { SparkProgram as Program } from "../types/programTypes";\nexport type P = Program;\n',
    'import type { SparkProgram } from "../types";\nexport type P = SparkProgram;\n',
    'import type { SparkProgram } from "../types/.";\nexport type P = SparkProgram;\n',
    'import type { SparkProgram } from "../types/index";\nexport type P = SparkProgram;\n',
    'import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";\nexport type P = SparkProgram;\n',
    'import * as types from "../types/programTypes";\nexport type P = typeof types;\n',
    'import * as types from "../types";\nexport type P = typeof types;\n',
    'export type { SparkProgram } from "../types/programTypes";\n',
    'export * from "../types/programTypes";\n',
    'export * from "../types";\n',
    'export type P = import("../types/programTypes").SparkProgram;\n',
    'export type P = import("../types").SparkProgram;\n',
    'export type P = typeof import("../types/programTypes");\n',
    'export type P = (typeof import("../types"))["SparkProgram"];\n',
    'export const load = () => import("../types/programTypes");\n',
    'import type { SparkdownDocumentRegistry } from "../documents/SparkdownDocumentRegistry";\nexport type R = SparkdownDocumentRegistry;\n',
    'import type { SparkdownDocumentRegistry } from "../documents";\nexport type R = SparkdownDocumentRegistry;\n',
    'import type { SparkdownDocumentRegistry } from "../documents/.";\nexport type R = SparkdownDocumentRegistry;\n',
    'import type { SparkdownDocumentRegistry } from "../documents/index";\nexport type R = SparkdownDocumentRegistry;\n',
    'import type { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";\nexport type R = SparkdownDocumentRegistry;\n',
    'import * as docs from "../documents";\nexport type D = typeof docs;\n',
    'export * from "../documents";\n',
    'export type R = import("../documents").SparkdownDocumentRegistry;\n',
    'export type R = typeof import("../documents").SparkdownDocumentRegistry.prototype;\n',
    'import { SparkdownCompiler } from "../SparkdownCompiler";\nexport const probe = SparkdownCompiler;\n',
    'import { SparkdownCompiler } from "..";\nexport const probe = SparkdownCompiler;\n',
    'import { SparkdownCompiler } from "../";\nexport const probe = SparkdownCompiler;\n',
    'import type { SparkProgram } from "../.";\nexport type P = SparkProgram;\n',
    'import { SparkdownCompiler } from "../index";\nexport const probe = SparkdownCompiler;\n',
    'import { SparkdownCompiler } from "../../compiler";\nexport const probe = SparkdownCompiler;\n',
    'import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";\nexport const probe = SparkdownCompiler;\n',
    'import { SparkdownCompiler } from "@impower/sparkdown/src/compiler/.";\nexport const probe = SparkdownCompiler;\n',
    'import { getCompiledPrelude } from "../compiledPrelude";\nexport const p = getCompiledPrelude;\n',
    'import type { SyntaxNode } from "@lezer/common";\nexport type N = SyntaxNode;\n',
    'export type Tree = import("@lezer/common").Tree;\n',
    'export const load = () => import("../SparkdownCompiler");\n',
    'export { SparkdownCompiler } from "../SparkdownCompiler.ts";\n',
  ]) {
    await assertValidatorRefused(code);
  }
  await assertValidatorRefused('import type { SparkProgram } from "../../types/programTypes";\nexport type P = SparkProgram;\n', "packages/sparkdown/src/compiler/validators/tables/probe.ts");
  await assertValidatorRefused('import type { SparkProgram } from "../../types";\nexport type P = SparkProgram;\n', "packages/sparkdown/src/compiler/validators/tables/probe.ts");
  await assertValidatorRefused('import type { SparkdownDocumentRegistry } from "../../documents";\nexport type R = SparkdownDocumentRegistry;\n', "packages/sparkdown/src/compiler/validators/tables/probe.ts");
  await assertValidatorRefused('import { SparkdownCompiler } from "../../";\nexport const c = SparkdownCompiler;\n', "packages/sparkdown/src/compiler/validators/tables/probe.ts");
  assert.deepEqual(
    await lint("packages/sparkdown/src/compiler/validators/tables/probe.ts", 'import { resolveSelector } from "..";\nexport const r = resolveSelector;\n'),
    [],
  );
});

test("an inline disable comment cannot lift the validators boundary", async () => {
  await assertValidatorRefused('// eslint-disable-next-line no-restricted-syntax\nimport type { SparkProgram } from "../types/programTypes";\nexport type P = SparkProgram;\n');
});

test("the OpaquePass file, the view's own contracts and the same imports outside the validators directory pass", async () => {
  const program = 'import type { SparkProgram } from "../types/programTypes";\nexport type P = SparkProgram;\n';
  assert.deepEqual(await lint("packages/sparkdown/src/compiler/validators/OpaquePass.ts", program), []);
  assert.deepEqual(await lint("packages/sparkdown/src/compiler/validators/ProjectValidationRunner.ts", program), []);
  assert.deepEqual(await lint(VALIDATOR_PROBE, 'import type { ProjectReadView } from "./contracts";\nexport type V = ProjectReadView;\n'), []);
  assert.deepEqual(await lint(VALIDATOR_PROBE, 'import type { SparkProgramLike, SparkDeclaration } from "../types/programTypes";\nexport type P = [SparkProgramLike, SparkDeclaration];\n'), []);
  assert.deepEqual(await lint(VALIDATOR_PROBE, 'import type { SparkSelector } from "../types";\nexport type S = SparkSelector;\n'), []);
  assert.deepEqual(await lint(VALIDATOR_PROBE, 'import type { Reference } from "../documents/annotators/ReferenceAnnotator";\nexport type R = Reference;\n'), []);
  assert.deepEqual(await lint("packages/sparkdown/src/compiler/documents/probe.ts", program), []);
});

const COMPILER_FILE = "packages/sparkdown/src/compiler/SparkdownCompiler.ts";

test("SparkdownCompiler that declares a validate* method or property fails, also with an inline disable comment", async () => {
  for (const member of [
    "validateThings(program: unknown) {\n    return program;\n  }",
    "protected validateThings(): void {}",
    "static validateThings() {}",
    "validateThings = () => {};",
    "// eslint-disable-next-line no-restricted-syntax\n  validateThings() {}",
  ]) {
    const messages = await lint(COMPILER_FILE, `export class SparkdownCompiler {\n  ${member}\n}\n`);
    assert.equal(messages.length, 1, `${member}: ${messages.join("; ")}`);
    assert.ok(messages[0].startsWith("no-restricted-syntax: "), messages[0]);
    assert.match(messages[0], /SparkdownCompiler declares no validate\* member/);
  }
});

test("SparkdownCompiler's other members, and a validate* method on another class or in another file, pass", async () => {
  assert.deepEqual(await lint(COMPILER_FILE, "export class SparkdownCompiler {\n  compile() {}\n  revalidate() {}\n}\n"), []);
  assert.deepEqual(await lint(COMPILER_FILE, "export class SparkdownCompiler {}\nexport class Other {\n  validateThings() {}\n}\n"), []);
  assert.deepEqual(await lint("packages/sparkdown/src/compiler/documents/probe.ts", "export class SparkdownCompiler {\n  validateThings() {}\n}\n"), []);
});

test("the OpaquePass files under validators/opaque may import the program and the document registry", async () => {
  const program = 'import type { SparkProgram } from "../../types/programTypes";\nexport type P = SparkProgram;\n';
  assert.deepEqual(await lint("packages/sparkdown/src/compiler/validators/opaque/probe.ts", program), []);
});

const CONTEXT_BUILDER_PROBE = "packages/sparkdown/src/compiler/context/probe.ts";

const assertContextBuilderRefused = async (code) => {
  const messages = await lint(CONTEXT_BUILDER_PROBE, code);
  assert.equal(messages.length, 1, `${code}: ${messages.join("; ")}`);
  assert.ok(messages[0].startsWith("no-restricted-syntax: "), messages[0]);
  assert.match(messages[0], /builds the context from the sources it is handed/);
};

test("a file under the context builder directory that imports SparkdownCompiler, the document registry, documents, lower, lint, typecheck, messages, @lezer/common or Ink's Story fails in every import form", async () => {
  for (const spec of [
    "../SparkdownCompiler",
    "../SparkdownCompiler.ts",
    "../compiledPrelude",
    "..",
    "../index",
    "../../compiler",
    "@impower/sparkdown/src/compiler",
    "../documents/SparkdownDocumentRegistry",
    "../documents/SparkdownDocument",
    "../messages/compilationMessages",
    "../lower/statementMemo",
    "../lint/collectLuauLints",
    "../typecheck/SparkdownTypechecker",
    "@lezer/common",
    "../../inkjs/engine/Story",
    "../../inkjs/compiler/Parser/ParsedHierarchy/Story",
  ]) {
    for (const code of IMPORT_FORMS(spec)) await assertContextBuilderRefused(code);
  }
  await assertContextBuilderRefused('// eslint-disable-next-line no-restricted-syntax\nimport { SparkdownCompiler } from "../SparkdownCompiler";\nexport const c = SparkdownCompiler;\n');
});

test("the context builder's own imports, and the same forbidden imports outside its directory, pass", async () => {
  assert.deepEqual(await lint(CONTEXT_BUILDER_PROBE, 'import { sameContextEntry } from "../syntax/contextEntries";\nexport const same = sameContextEntry;\n'), []);
  assert.deepEqual(await lint(CONTEXT_BUILDER_PROBE, 'import type { File } from "../types/programTypes";\nexport type F = File;\n'), []);
  assert.deepEqual(await lint("packages/sparkdown/src/compiler/documents/probe.ts", 'import type { SyntaxNode } from "@lezer/common";\nexport type N = SyntaxNode;\n'), []);
});

const INSPECTOR_PROBE = "packages/sparkdown/src/compiler/inspector/probe.ts";

const assertInspectorRefused = async (code, file = INSPECTOR_PROBE) => {
  const messages = await lint(file, code);
  assert.equal(messages.length, 1, `${code}: ${messages.join("; ")}`);
  assert.ok(messages[0].startsWith("no-restricted-syntax: "), messages[0]);
  assert.match(messages[0], /inspects definitions from the host and programs it is handed/);
};

test("a file under the inspector directory that imports SparkdownCompiler, ProgramResolver, ChunkStore or compiler/validators fails in every import form", async () => {
  for (const spec of [
    "../SparkdownCompiler",
    "../SparkdownCompiler.ts",
    "../../program/ProgramResolver",
    "../../program/ChunkStore",
    "../validators/registry",
    "../validators/opaque/synthFields",
  ]) {
    for (const code of IMPORT_FORMS(spec)) await assertInspectorRefused(code);
  }
  await assertInspectorRefused(
    'import { SparkdownCompiler } from "../../SparkdownCompiler";\nexport const c = SparkdownCompiler;\n',
    "packages/sparkdown/src/compiler/inspector/sub/probe.ts",
  );
  await assertInspectorRefused(
    '// eslint-disable-next-line no-restricted-syntax\nimport { SparkdownCompiler } from "../SparkdownCompiler";\nexport const c = SparkdownCompiler;\n',
  );
  await assertRefused(INSPECTOR_PROBE, PROBE, "no-restricted-syntax");
});

test("the inspector's own imports, and the same forbidden imports outside its directory, pass", async () => {
  assert.deepEqual(await lint(INSPECTOR_PROBE, 'import { synthBinding } from "./synthInspection";\nexport const b = synthBinding;\n'), []);
  assert.deepEqual(await lint(INSPECTOR_PROBE, 'import type { SparkdownDocumentRegistry } from "../documents/SparkdownDocumentRegistry";\nexport type R = SparkdownDocumentRegistry;\n'), []);
  assert.deepEqual(await lint(INSPECTOR_PROBE, 'import type { SparkProgram } from "../types/programTypes";\nexport type P = SparkProgram;\n'), []);
  assert.deepEqual(await lint("packages/sparkdown/src/compiler/probe.ts", 'import { SparkdownCompiler } from "./SparkdownCompiler";\nexport const c = SparkdownCompiler;\n'), []);
  const results = await eslint().lintFiles(["packages/sparkdown/src/compiler/inspector/**/*.ts"]);
  const violations = results.flatMap((result) =>
    result.messages.map((m) => `${path.relative(ROOT, result.filePath)}:${m.line}: ${m.ruleId}: ${m.message}`),
  );
  assert.ok(results.length >= 1, `only ${results.length} inspector files linted`);
  assert.deepEqual(violations, []);
});

const WORKSPACE_PROBE = "packages/sparkdown/src/compiler/workspace/probe.ts";
const STORY_PROBE = "packages/sparkdown/src/compiler/story/probe.ts";
const MATERIALIZE_PROBE = "packages/sparkdown/src/compiler/materialize/probe.ts";
const VALIDATOR_OPAQUE_PROBE = "packages/sparkdown/src/compiler/validators/opaque/probe.ts";

test("compiler/workspace refuses SparkdownCompiler, sibling stages, inkjs, lowering, morph, lint, typecheck, ProgramResolver and ChunkStore in every import form", async () => {
  for (const spec of [
    "../SparkdownCompiler",
    "../SparkdownCompiler.ts",
    "../CompileSessionTracker",
    "../story/StoryAssembler",
    "../context/IncrementalContextBuilder",
    "../materialize/ProgramMaterializer",
    "../validators/ProjectValidationRunner",
    "../validators/registry",
    "../validators/ProgramValidationStage",
    "../inspector/DefinitionInspectorService",
    "../../program/ProgramResolver",
    "../../program/ChunkStore",
    "../../inkjs/compiler/Parser/ParsedHierarchy/Story",
    "../lower/statementMemo",
    "../morph/collectMorphDiagnostics",
    "../../morph/channel",
    "../lint/collectLuauLints",
    "../typecheck/SparkdownTypechecker",
  ]) {
    for (const code of IMPORT_FORMS(spec)) {
      const messages = await lint(WORKSPACE_PROBE, code);
      assert.equal(messages.length, 1, `${spec} (${code}): ${messages.join("; ")}`);
      assert.ok(messages[0].startsWith("no-restricted-syntax: "), messages[0]);
      assert.match(messages[0], /packages\/sparkdown\/src\/compiler\/workspace/);
    }
  }
  const disabled = await lint(
    WORKSPACE_PROBE,
    '// eslint-disable-next-line no-restricted-syntax\nimport { SparkdownCompiler } from "../SparkdownCompiler";\nexport const c = SparkdownCompiler;\n',
  );
  assert.equal(disabled.length, 1, disabled.join("; "));
  await assertRefused(WORKSPACE_PROBE, PROBE, "no-restricted-syntax");
  assert.deepEqual(
    await lint(
      WORKSPACE_PROBE,
      'import type { Tree } from "@lezer/common";\nimport { SparkdownDocumentRegistry } from "../documents/SparkdownDocumentRegistry";\nexport type T = Tree;\nexport const r = SparkdownDocumentRegistry;\n',
    ),
    [],
  );
});

test("compiler/story refuses SparkdownCompiler, sibling stages, morph, lint and typecheck in every import form", async () => {
  for (const spec of [
    "../SparkdownCompiler",
    "../SparkdownCompiler.ts",
    "../CompileSessionTracker",
    "../workspace/CompilerWorkspace",
    "../context/IncrementalContextBuilder",
    "../materialize/ProgramMaterializer",
    "../validators/ProjectValidationRunner",
    "../validators/registry",
    "../validators/ProgramValidationStage",
    "../inspector/DefinitionInspectorService",
    "../morph/collectMorphDiagnostics",
    "../../morph/channel",
    "../lint/collectLuauLints",
    "../typecheck/SparkdownTypechecker",
  ]) {
    for (const code of IMPORT_FORMS(spec)) {
      const messages = await lint(STORY_PROBE, code);
      assert.equal(messages.length, 1, `${spec} (${code}): ${messages.join("; ")}`);
      assert.ok(messages[0].startsWith("no-restricted-syntax: "), messages[0]);
      assert.match(messages[0], /packages\/sparkdown\/src\/compiler\/story/);
    }
  }
  const disabled = await lint(
    STORY_PROBE,
    '// eslint-disable-next-line no-restricted-syntax\nimport { SparkdownCompiler } from "../SparkdownCompiler";\nexport const c = SparkdownCompiler;\n',
  );
  assert.equal(disabled.length, 1, disabled.join("; "));
  await assertRefused(STORY_PROBE, PROBE, "no-restricted-syntax");
  assert.deepEqual(
    await lint(
      STORY_PROBE,
      'import { Story } from "../../inkjs/compiler/Parser/ParsedHierarchy/Story";\nimport { ChunkStore } from "../../program/ChunkStore";\nimport { ProgramResolver } from "../../program/ProgramResolver";\nexport const probe = [Story, ChunkStore, ProgramResolver];\n',
    ),
    [],
  );
  assert.deepEqual(await lint(STORY_PROBE, 'import table from "../validators/script/builtinGlobalNames.diagnostics.ts";\nexport const t = table;\n'), []);
});

test("compiler/materialize refuses SparkdownCompiler, workspace, story, inspector, non-port validators, inkjs, lower, lint, typecheck, ProgramResolver and ChunkStore while permitting context and narrow validator ports", async () => {
  for (const spec of [
    "../SparkdownCompiler",
    "../SparkdownCompiler.ts",
    "../CompileSessionTracker",
    "../compiledPrelude",
    "..",
    "./..",
    "../index",
    "../../compiler",
    "@impower/sparkdown/src/compiler",
    "../workspace/CompilerWorkspace",
    "../workspace/ScriptDeclarationIndex",
    "../story/StoryAssembler",
    "../inspector/DefinitionInspectorService",
    "../validators",
    "../validators/index",
    "../validators/ProjectValidationRunner",
    "../validators/ProgramValidationStage",
    "../validators/registry",
    "../validators/referenceValidator",
    "../validators/validationSession",
    "../validators/opaque/typeCheck",
    "../../program/ProgramResolver",
    "../../program/ChunkStore",
    "../../inkjs/compiler/Parser/ParsedHierarchy/Story",
    "../lower/statementMemo",
    "../lint/collectLuauLints",
    "../typecheck/SparkdownTypechecker",
  ]) {
    for (const code of IMPORT_FORMS(spec)) {
      const messages = await lint(MATERIALIZE_PROBE, code);
      assert.equal(messages.length, 1, `${spec} (${code}): ${messages.join("; ")}`);
      assert.ok(messages[0].startsWith("no-restricted-syntax: "), messages[0]);
      assert.match(messages[0], /packages\/sparkdown\/src\/compiler\/materialize/);
    }
  }
  const disabled = await lint(
    MATERIALIZE_PROBE,
    '// eslint-disable-next-line no-restricted-syntax\nimport { StoryAssembler } from "../story/StoryAssembler";\nexport const s = StoryAssembler;\n',
  );
  assert.equal(disabled.length, 1, disabled.join("; "));
  await assertRefused(MATERIALIZE_PROBE, PROBE, "no-restricted-syntax");
  assert.deepEqual(
    await lint(
      MATERIALIZE_PROBE,
      'import type { IncrementalContextBuilder } from "../context/IncrementalContextBuilder";\nimport type { ProjectReadView } from "../validators/contracts";\nimport { morphTables } from "../validators/tables/morphs";\nimport { playRefusalIn } from "../validators/statement/startScene";\nexport type T = [IncrementalContextBuilder, ProjectReadView];\nexport const m = [morphTables, playRefusalIn];\n',
    ),
    [],
  );
});

test("CompileSessionTracker refuses SparkdownCompiler, compiler stages, @lezer/common, inkjs, lower, morph, lint, typecheck and root barrel", async () => {
  const SESSION_TRACKER_FILE = "packages/sparkdown/src/compiler/CompileSessionTracker.ts";
  for (const spec of [
    "./SparkdownCompiler",
    "./SparkdownCompiler.ts",
    "./compiledPrelude",
    ".",
    "./",
    "./.",
    "./index",
    "././index",
    "../compiler",
    "../compiler/",
    "../compiler/.",
    "../../src/compiler",
    "@impower/sparkdown/src/compiler",
    "@impower/sparkdown/src/compiler/",
    "@impower/sparkdown/src/compiler/.",
    "./types/..",
    "./diagnostics/..",
    "./workspace/CompilerWorkspace",
    "./story/StoryAssembler",
    "./context/IncrementalContextBuilder",
    "./materialize/ProgramMaterializer",
    "./validators/ProjectValidationRunner",
    "./inspector/DefinitionInspectorService",
    "@lezer/common",
    "@impower/textmate-grammar-tree/src/tree/utils/getNodeText",
    "../inkjs/compiler/Parser/ParsedHierarchy/Story",
    "./lower/statementMemo",
    "./morph/collectMorphDiagnostics",
    "./lint/collectLuauLints",
    "./typecheck/SparkdownTypechecker",
  ]) {
    for (const code of IMPORT_FORMS(spec)) {
      const messages = await lint(SESSION_TRACKER_FILE, code);
      assert.equal(messages.length, 1, `${spec} (${code}): ${messages.join("; ")}`);
      assert.ok(messages[0].startsWith("no-restricted-syntax: "), messages[0]);
      assert.match(messages[0], /CompileSessionTracker\.ts/);
    }
  }
  const disabled = await lint(
    SESSION_TRACKER_FILE,
    '// eslint-disable-next-line no-restricted-syntax\nimport { SparkdownCompiler } from "./SparkdownCompiler";\nexport const c = SparkdownCompiler;\n',
  );
  assert.equal(disabled.length, 1, disabled.join("; "));
  await assertRefused(SESSION_TRACKER_FILE, PROBE, "no-restricted-syntax");
  assert.deepEqual(
    await lint(
      SESSION_TRACKER_FILE,
      'import { ChunkStore } from "../program/ChunkStore";\nimport { profile } from "./diagnostics/profile";\nimport type { SparkProgram } from "./types/programTypes";\nexport type P = SparkProgram;\nexport const probe = [ChunkStore, profile];\n',
    ),
    [],
  );
});

test("cross-stage imports across workspace, story, context, materialize, validators (including opaque) and inspector are refused", async () => {
  for (const [file, specs] of [
    [
      WORKSPACE_PROBE,
      [
        "..",
        "./..",
        "../index",
        "../../compiler",
        "@impower/sparkdown/src/compiler",
        "../compiledPrelude",
        "../materialize/ProgramMaterializer",
      ],
    ],
    [
      STORY_PROBE,
      [
        "..",
        "./..",
        "../index",
        "../../compiler",
        "@impower/sparkdown/src/compiler",
        "../compiledPrelude",
        "../materialize/ProgramMaterializer",
      ],
    ],
    [
      CONTEXT_BUILDER_PROBE,
      [
        "../workspace/CompilerWorkspace",
        "../story/StoryAssembler",
        "../materialize/ProgramMaterializer",
        "../validators/registry",
        "../inspector/DefinitionInspectorService",
        "../validators/ProjectValidationRunner",
        "../../program/ProgramResolver",
        "../../program/ChunkStore",
      ],
    ],
    [
      VALIDATOR_PROBE,
      [
        "../workspace/CompilerWorkspace",
        "../story/StoryAssembler",
        "../context/IncrementalContextBuilder",
        "../materialize/ProgramMaterializer",
        "../inspector/DefinitionInspectorService",
        "../../program/ProgramResolver",
        "../../program/ChunkStore",
        "../../inkjs/compiler/Parser/ParsedHierarchy/Story",
        "..",
        "../index",
        "../../compiler",
        "@impower/sparkdown/src/compiler",
        "../compiledPrelude",
      ],
    ],
    [
      VALIDATOR_OPAQUE_PROBE,
      [
        "../../SparkdownCompiler",
        "../../compiledPrelude",
        "../..",
        "../../index",
        "../../../compiler",
        "@impower/sparkdown/src/compiler",
        "../../workspace/CompilerWorkspace",
        "../../story/StoryAssembler",
        "../../context/IncrementalContextBuilder",
        "../../materialize/ProgramMaterializer",
        "../../inspector/DefinitionInspectorService",
        "../../../program/ProgramResolver",
        "../../../program/ChunkStore",
        "../../../inkjs/compiler/Parser/ParsedHierarchy/Story",
      ],
    ],
    [
      INSPECTOR_PROBE,
      [
        "..",
        "./..",
        "../index",
        "../../compiler",
        "@impower/sparkdown/src/compiler",
        "../compiledPrelude",
        "../workspace/CompilerWorkspace",
        "../story/StoryAssembler",
        "../context/IncrementalContextBuilder",
        "../materialize/ProgramMaterializer",
        "../validators/ProjectValidationRunner",
        "../../inkjs/compiler/Parser/ParsedHierarchy/Story",
      ],
    ],
  ]) {
    for (const spec of specs) {
      for (const code of IMPORT_FORMS(spec)) {
        const messages = await lint(file, code);
        assert.equal(messages.length, 1, `${file} (${spec}): ${messages.join("; ")}`);
        assert.ok(messages[0].startsWith("no-restricted-syntax: "), messages[0]);
      }
    }
  }
});

test("SparkdownCompiler.ts reverse boundary refuses syntax-tree, Ink-AST, lowering, morph, lint and typechecker imports and enforces max-lines 250 on SparkdownCompiler.ts alone", async () => {
  for (const spec of [
    "@lezer/common",
    "@lezer/common/dist/index",
    "@impower/textmate-grammar-tree",
    "@impower/textmate-grammar-tree/src/tree/utils/getDescendent",
    "../inkjs/compiler/Parser/ParsedHierarchy/Story",
    "./lower/statementMemo",
    "@impower/sparkdown/src/compiler/lower/statementMemo",
    "./morph/collectMorphDiagnostics",
    "../morph/channel",
    "./lint/collectLuauLints",
    "@impower/sparkdown/src/compiler/lint/collectLuauLints",
    "./typecheck/SparkdownTypechecker",
    "@impower/sparkdown/src/compiler/typecheck/SparkdownTypechecker",
  ]) {
    for (const code of IMPORT_FORMS(spec)) {
      const messages = await lint(COMPILER_FILE, code);
      assert.equal(messages.length, 1, `${spec} (${code}): ${messages.join("; ")}`);
      assert.ok(messages[0].startsWith("no-restricted-syntax: "), messages[0]);
      assert.match(messages[0], /SparkdownCompiler\.ts is a thin coordinator facade/);
    }
  }
  const disabledImport = await lint(
    COMPILER_FILE,
    '// eslint-disable-next-line no-restricted-syntax\nimport type { Tree } from "@lezer/common";\nexport type T = Tree;\n',
  );
  assert.equal(disabledImport.length, 1, disabledImport.join("; "));
  await assertRefused(COMPILER_FILE, PROBE, "no-restricted-syntax");

  const atLimit = `${Array.from({ length: 250 }, (_, i) => `export const v${i} = ${i};`).join("\n")}\n\n// comment line\n`;
  assert.deepEqual(await lint(COMPILER_FILE, atLimit), []);

  const overLimit = `${Array.from({ length: 251 }, (_, i) => `export const v${i} = ${i};`).join("\n")}\n`;
  const overMessages = await lint(COMPILER_FILE, overLimit);
  assert.equal(overMessages.length, 1, overMessages.join("; "));
  assert.ok(overMessages[0].startsWith("max-lines: "), overMessages[0]);

  const disabledMaxLines = await lint(COMPILER_FILE, `// eslint-disable max-lines\n${overLimit}`);
  assert.equal(disabledMaxLines.length, 1, disabledMaxLines.join("; "));
  assert.ok(disabledMaxLines[0].startsWith("max-lines: "), disabledMaxLines[0]);

  for (const stageProbe of [WORKSPACE_PROBE, STORY_PROBE, CONTEXT_BUILDER_PROBE, MATERIALIZE_PROBE, VALIDATOR_PROBE, VALIDATOR_OPAQUE_PROBE, INSPECTOR_PROBE]) {
    assert.deepEqual(await lint(stageProbe, overLimit), [], `${stageProbe} should allow 251 lines`);
  }

  const results = await eslint().lintFiles([
    COMPILER_FILE,
    "packages/sparkdown/src/compiler/CompileSessionTracker.ts",
    "packages/sparkdown/src/compiler/workspace/**/*.ts",
    "packages/sparkdown/src/compiler/story/**/*.ts",
    "packages/sparkdown/src/compiler/context/**/*.ts",
    "packages/sparkdown/src/compiler/materialize/**/*.ts",
    "packages/sparkdown/src/compiler/validators/**/*.ts",
    "packages/sparkdown/src/compiler/inspector/**/*.ts",
  ]);
  const violations = results.flatMap((result) =>
    result.messages.map((m) => `${path.relative(ROOT, result.filePath)}:${m.line}: ${m.ruleId}: ${m.message}`),
  );
  assert.ok(results.length >= 10, `only ${results.length} compiler files linted`);
  assert.deepEqual(violations, []);
});

const INTERPRETER_COLLABORATOR_DIRS = ["context", "queue", "parse", "timeline"];
const INTERPRETER_FACADE = "packages/spark-engine/src/game/modules/interpreter/classes/InterpreterModule.ts";

test("interpreter collaborators cannot import InterpreterModule, Game, Module, Connection or AssetModule", async () => {
  const forbiddenSpecs = [
    "../classes/InterpreterModule",
    "../classes/InterpreterModule.ts",
    "../../../../core/classes/Game",
    "../../../../core/classes/Module",
    "../../../../core/classes/Connection",
    "../../assets/classes/AssetModule",
    "../../audio/classes/AudioModule",
    "../../ui/classes/UIModule",
    "../../audio/classes/helpers/SynthBuffer",
    "../../audio/classes/helpers/ToneSampleCache",
    "../../../../core/classes/messages/GameStartedMessage",
  ];
  for (const dir of INTERPRETER_COLLABORATOR_DIRS) {
    const file = `packages/spark-engine/src/game/modules/interpreter/${dir}/probe.ts`;
    for (const spec of forbiddenSpecs) {
      const messages = await lint(file, `import type { X } from "${spec}";\nexport type Y = X;\n`);
      assert.equal(messages.length, 1, `${file} (${spec}): ${messages.join("; ")}`);
      assert.ok(messages[0].startsWith("no-restricted-syntax: "), messages[0]);
      assert.match(messages[0], /packages\/spark-engine\/src\/game\/modules\/interpreter\/\{context,queue,parse,timeline\}/);
    }
    await assertRefused(file, PROBE, "no-restricted-syntax");
    assert.deepEqual(
      await lint(
        file,
        [
          'import { Matcher } from "../classes/helpers/Matcher";',
          'import { scanned } from "@impower/sparkdown/src/display/displayStyle";',
          'import { readDirective, readCue } from "@impower/sparkdown/src/compiler/syntax";',
          'import type { GameContext } from "../../../../core/types/GameContext";',
          "export const probe = [Matcher, scanned, readDirective, readCue];",
          "export type C = GameContext;",
          "",
        ].join("\n"),
      ),
      [],
    );
  }
});

test("InterpreterModule.ts reverse boundary forbids direct display/*, readDirective and readCue imports", async () => {
  for (const spec of [
    "@impower/sparkdown/src/display/displayStyle",
    "@impower/sparkdown/src/display/storyTags",
    "@impower/sparkdown/src/display/shorthandTags",
    "../../../../../sparkdown/src/display/displayStyle",
  ]) {
    const messages = await lint(INTERPRETER_FACADE, `import { x } from "${spec}";\nexport const probe = x;\n`);
    assert.equal(messages.length, 1, `${spec}: ${messages.join("; ")}`);
    assert.ok(messages[0].startsWith("no-restricted-syntax: "), messages[0]);
    assert.match(messages[0], /InterpreterModule\.ts is a thin coordinator facade/);
  }
  for (const code of [
    'import { readDirective } from "@impower/sparkdown/src/compiler/syntax";\nexport const probe = readDirective;\n',
    'import { readCue } from "@impower/sparkdown/src/compiler/syntax";\nexport const probe = readCue;\n',
    'import { "readDirective" as rd } from "@impower/sparkdown/src/compiler/syntax";\nexport const probe = rd;\n',
    'import * as syntax from "@impower/sparkdown/src/compiler/syntax";\nexport const probe = syntax;\n',
    'export { readDirective } from "@impower/sparkdown/src/compiler/syntax";\n',
    'export * from "@impower/sparkdown/src/compiler/syntax";\n',
    'export const load = () => import("@impower/sparkdown/src/compiler/syntax");\n',
    'const { readDirective } = require("@impower/sparkdown/src/compiler/syntax");\nexport const probe = readDirective;\n',
    'export type RD = (typeof import("@impower/sparkdown/src/compiler/syntax"))["readDirective"];\n',
  ]) {
    const messages = await lint(INTERPRETER_FACADE, code);
    assert.equal(messages.length, 1, `${code}: ${messages.join("; ")}`);
    assert.ok(messages[0].startsWith("no-restricted-syntax: "), messages[0]);
    assert.match(messages[0], /InterpreterModule\.ts is a thin coordinator facade/);
  }
  for (const spec of [
    "@impower/sparkdown/src/compiler/utils/readDirective",
    "@impower/sparkdown/src/compiler/utils/readCue",
    "../../../../../sparkdown/src/compiler/utils/readDirective.ts",
    "../../../../../sparkdown/src/compiler/utils/readCue.ts",
  ]) {
    const messages = await lint(INTERPRETER_FACADE, `import { x } from "${spec}";\nexport const probe = x;\n`);
    assert.ok(messages.length >= 1, `${spec}: ${messages.join("; ")}`);
    assert.ok(messages.some((m) => /InterpreterModule\.ts is a thin coordinator facade/.test(m)), messages.join("; "));
  }
  await assertRefused(INTERPRETER_FACADE, PROBE, "no-restricted-syntax");
  assert.deepEqual(
    await lint(
      INTERPRETER_FACADE,
      [
        'import { getCharacterIdentifier } from "@impower/sparkdown/src/compiler/syntax";',
        'import type { Value } from "@impower/sparkdown/src/vm";',
        'import { Module } from "../../../core/classes/Module";',
        "export const probe = [getCharacterIdentifier, Module];",
        "export type V = Value;",
        "",
      ].join("\n"),
    ),
    [],
  );
});

test("interpreter files enforce max-lines, max-lines-per-function, complexity and max-params with no inline override", async () => {
  const probeFile = "packages/spark-engine/src/game/modules/interpreter/parse/probe.ts";
  const overMaxLines = `${Array.from({ length: 901 }, (_, i) => `export const v${i} = ${i};`).join("\n")}\n`;
  const overFnLines = `export function big(): number {\n${Array.from({ length: 100 }, (_, i) => `  const x${i} = ${i};`).join("\n")}\n  return x0;\n}\n`;
  const overComplexity = `export function branchy(n: number): number {\n${Array.from({ length: 26 }, (_, i) => `  if (n === ${i}) return ${i};`).join("\n")}\n  return -1;\n}\n`;
  const overParams = "export const many = (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => a + b + c + d + e + f + g + h;\n";

  for (const [code, ruleId] of [
    [overMaxLines, "max-lines"],
    [overFnLines, "max-lines-per-function"],
    [overComplexity, "complexity"],
    [overParams, "max-params"],
    [`// eslint-disable-next-line max-params\n${overParams}`, "max-params"],
  ]) {
    const messages = await lint(probeFile, code);
    assert.equal(messages.length, 1, `${ruleId}: ${messages.join("; ")}`);
    assert.ok(messages[0].startsWith(`${ruleId}: `), messages[0]);
  }

  const results = await eslint().lintFiles(["packages/spark-engine/src/game/modules/interpreter/**/*.ts"]);
  const violations = results.flatMap((result) =>
    result.messages.map((m) => `${path.relative(ROOT, result.filePath)}:${m.line}: ${m.ruleId}: ${m.message}`),
  );
  assert.ok(results.length >= 20, `only ${results.length} interpreter files linted`);
  assert.deepEqual(violations, []);
});

const ASSET_COLLABORATOR_PROBES = [
  "packages/spark-engine/src/game/modules/assets/resolve/probe.ts",
  "packages/spark-engine/src/game/modules/assets/predict/probe.ts",
  "packages/spark-engine/src/game/modules/assets/pins/probe.ts",
];

const ASSET_PURE_PROBES = [
  "packages/spark-engine/src/game/modules/assets/resolve/probe.ts",
  "packages/spark-engine/src/game/modules/assets/predict/probe.ts",
];

const ASSET_MODULE_FILE = "packages/spark-engine/src/game/modules/assets/classes/AssetModule.ts";

test("asset collaborators cannot import AssetModule, Game, UIModule, AudioModule or WorldModule", async () => {
  for (const file of ASSET_COLLABORATOR_PROBES) {
    for (const spec of [
      "../classes/AssetModule",
      "../../../core/classes/Game",
      "../../ui/classes/UIModule",
      "../../audio/classes/AudioModule",
      "../../world/classes/WorldModule",
      "../classes/AssetModule.ts",
    ]) {
      for (const code of IMPORT_FORMS(spec)) {
        const messages = await lint(file, code);
        assert.equal(messages.length, 1, `${file} ${code}: ${messages.join("; ")}`);
        assert.ok(messages[0].startsWith("no-restricted-syntax: "), messages[0]);
      }
    }
    const disabled = await lint(
      file,
      '// eslint-disable-next-line no-restricted-syntax\nimport type { Game } from "../../../core/classes/Game";\nexport type G = Game;\n',
    );
    assert.equal(disabled.length, 1, `${file}: ${disabled.join("; ")}`);
  }
});

test("pure asset collaborators cannot import Connection, Module or runtime message classes except type-only DrawAheadPicture", async () => {
  for (const file of ASSET_PURE_PROBES) {
    for (const spec of [
      "../../../core/classes/Connection",
      "../../../core/classes/Module",
      "@impower/jsonrpc/src/common/types/NotificationMessage",
      "../classes/messages/LoadAssetsMessage",
      "../classes/messages/PrefetchAssetsMessage",
      "../classes/messages/ReleaseAssetsMessage",
      "../classes/messages/ConfigureAssetsMessage",
      "../classes/messages/AssetsProgressMessage",
      "../../ui/classes/messages/WriteImageMessage",
    ]) {
      for (const code of IMPORT_FORMS(spec)) {
        const messages = await lint(file, code);
        assert.equal(messages.length, 1, `${file} ${code}: ${messages.join("; ")}`);
        assert.ok(messages[0].startsWith("no-restricted-syntax: "), messages[0]);
      }
    }
    for (const badDrawAhead of [
      'import { DrawAheadMessage } from "../classes/messages/DrawAheadMessage";\nexport const m = DrawAheadMessage;\n',
      'import type { DrawAheadMessage } from "../classes/messages/DrawAheadMessage";\nexport type M = DrawAheadMessage;\n',
      'import { DrawAheadPicture } from "../classes/messages/DrawAheadMessage";\nexport const p = DrawAheadPicture;\n',
      'import type { DrawAheadPicture, DrawAheadParams } from "../classes/messages/DrawAheadMessage";\nexport type P = [DrawAheadPicture, DrawAheadParams];\n',
      'import "../classes/messages/DrawAheadMessage";\n',
      'export type { DrawAheadPicture } from "../classes/messages/DrawAheadMessage";\n',
      'export * from "../classes/messages/DrawAheadMessage";\n',
      'export const load = () => import("../classes/messages/DrawAheadMessage");\n',
      'export type T = typeof import("../classes/messages/DrawAheadMessage");\n',
      '// eslint-disable-next-line no-restricted-syntax\nimport { DrawAheadMessage } from "../classes/messages/DrawAheadMessage";\nexport const m = DrawAheadMessage;\n',
    ]) {
      const messages = await lint(file, badDrawAhead);
      assert.ok(messages.length >= 1, `${file} should refuse: ${badDrawAhead}`);
      assert.ok(messages.every((m) => m.startsWith("no-restricted-syntax: ")), messages.join("; "));
    }
    for (const allowedDrawAhead of [
      'import type { DrawAheadPicture } from "../classes/messages/DrawAheadMessage";\nexport type P = DrawAheadPicture;\n',
      'import { type DrawAheadPicture } from "../classes/messages/DrawAheadMessage";\nexport type P = DrawAheadPicture;\n',
      'export type P = import("../classes/messages/DrawAheadMessage").DrawAheadPicture;\n',
    ]) {
      assert.deepEqual(await lint(file, allowedDrawAhead), [], `${file}: ${allowedDrawAhead}`);
    }
  }
  assert.deepEqual(
    await lint(
      "packages/spark-engine/src/game/modules/assets/pins/probe.ts",
      'import { LoadAssetsMessage } from "../classes/messages/LoadAssetsMessage";\nexport const m = LoadAssetsMessage;\n',
    ),
    [],
  );
});

test("AssetModule.ts reverse boundary forbids direct loadingBeats, pictureRuns and predictedBeats imports", async () => {
  for (const spec of [
    "../utils/loadingBeats",
    "../utils/pictureRuns",
    "../utils/predictedBeats",
    "../utils/loadingBeats.ts",
  ]) {
    for (const code of IMPORT_FORMS(spec)) {
      const messages = await lint(ASSET_MODULE_FILE, code);
      assert.equal(messages.length, 1, `${code}: ${messages.join("; ")}`);
      assert.ok(messages[0].startsWith("no-restricted-syntax: "), messages[0]);
    }
  }
  const disabled = await lint(
    ASSET_MODULE_FILE,
    '// eslint-disable-next-line no-restricted-syntax\nimport { loadingBeats } from "../utils/loadingBeats";\nexport const b = loadingBeats;\n',
  );
  assert.equal(disabled.length, 1, disabled.join("; "));
  assert.deepEqual(
    await lint(
      ASSET_MODULE_FILE,
      'import { AssetItemResolver } from "../resolve/AssetItemResolver";\nimport { SceneAssetPredictor } from "../predict/SceneAssetPredictor";\nimport { AssetPinCoordinator } from "../pins/AssetPinCoordinator";\nexport const c = [AssetItemResolver, SceneAssetPredictor, AssetPinCoordinator];\n',
    ),
    [],
  );
});

test("modules/assets enforces max-lines 900, max-lines-per-function 100, complexity 25 and max-params 7 across all files", async () => {
  const probe = "packages/spark-engine/src/game/modules/assets/resolve/probe.ts";
  const tooLongFile = Array.from({ length: 905 }, (_, i) => `export const v${i} = ${i};`).join("\n") + "\n";
  assert.ok((await lint(probe, tooLongFile)).some((m) => m.startsWith("max-lines: ")));

  const tooLongFn = ["export function big() {", ...Array.from({ length: 102 }, (_, i) => `  const x${i} = ${i};`), "  return x0;", "}"].join("\n") + "\n";
  assert.ok((await lint(probe, tooLongFn)).some((m) => m.startsWith("max-lines-per-function: ")));

  const tooComplex = [
    "export function branchy(n: number) {",
    ...Array.from({ length: 26 }, (_, i) => `  if (n === ${i}) return ${i};`),
    "  return -1;",
    "}",
  ].join("\n") + "\n";
  assert.ok((await lint(probe, tooComplex)).some((m) => m.startsWith("complexity: ")));

  const tooManyParams = "export const many = (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => a + b + c + d + e + f + g + h;\n";
  assert.ok((await lint(probe, `// eslint-disable-next-line max-params\n${tooManyParams}`)).some((m) => m.startsWith("max-params: ")));

  const results = await eslint().lintFiles(["packages/spark-engine/src/game/modules/assets/**/*.ts"]);
  const violations = results.flatMap((result) =>
    result.messages.map((m) => `${path.relative(ROOT, result.filePath)}:${m.line}: ${m.ruleId}: ${m.message}`),
  );
  assert.ok(results.length >= 16, `only ${results.length} assets TypeScript files linted`);
  assert.deepEqual(violations, []);
});

const UI_FOUNDATION_PROBES = ["state", "inspect", "tree", "media", "reactive", "compose", "channels", "navigation"].map(
  (folder) => `packages/spark-engine/src/game/modules/ui/${folder}/probe.ts`,
);

const UI_RECORD_FILES = [
  "packages/spark-engine/src/game/modules/ui/state/UIStateStore.ts",
  "packages/spark-engine/src/game/modules/ui/inspect/LayoutCatalog.ts",
  "packages/spark-engine/src/game/modules/ui/channels/CastRecorder.ts",
  "packages/spark-engine/src/game/modules/ui/channels/StreamRecorder.ts",
];

test("UI foundation collaborators cannot import UIModule, sibling Modules, Game or the story VM's own modules", async () => {
  for (const file of [...UI_FOUNDATION_PROBES, ...UI_RECORD_FILES]) {
    for (const spec of [
      "../classes/UIModule",
      "../classes/UIModule.ts",
      "@impower/spark-engine/src/game/modules/ui/classes/UIModule",
      "../../assets/classes/AssetModule",
      "../../../core/classes/Module",
      "../../../core/classes/Game",
      "@impower/sparkdown/src/ts-vm/ProgramStory",
      "@impower/sparkdown/src/program/ProgramVmBackend",
      "../../../../../../sparkdown/src/ts-vm/ProgramStory",
    ]) {
      for (const code of IMPORT_FORMS(spec)) {
        const messages = await lint(file, code);
        assert.equal(messages.length, 1, `${file} (${spec}): ${messages.join("; ")}`);
        assert.ok(messages[0].startsWith("no-restricted-syntax: "), messages[0]);
      }
    }
    assert.deepEqual(
      await lint(file, 'import type { Vm } from "@impower/sparkdown/src/vm";\nexport type V = Vm;\n'),
      [],
    );
  }
});

const UI_VM_RUNTIME_FILE = "packages/spark-engine/src/game/modules/ui/reactive/VmBindingRuntime.ts";

const UI_MODULE_FILE = "packages/spark-engine/src/game/modules/ui/classes/UIModule.ts";

const UI_NAVIGATOR_FILE = "packages/spark-engine/src/game/modules/ui/navigation/LayoutNavigator.ts";

const UI_WIRING_FILES = [
  "packages/spark-engine/src/game/modules/ui/wiring/UICollaborators.ts",
  "packages/spark-engine/src/game/modules/ui/wiring/probe.ts",
];

const UI_OTHER_FILES = [
  UI_MODULE_FILE,
  UI_NAVIGATOR_FILE,
  ...UI_WIRING_FILES,
  ...["classes/helpers", "constructors", "types", "utils"].map(
    (folder) => `packages/spark-engine/src/game/modules/ui/${folder}/probe.ts`,
  ),
];

const TYPE_ONLY_FORMS = (spec) => [
  `import type { P } from "${spec}";\nexport type Q = P;\n`,
  `import type * as P from "${spec}";\nexport type Q = P.Vm;\n`,
  `import { type P } from "${spec}";\nexport type Q = P;\n`,
  `export type { P } from "${spec}";\n`,
  `export type * from "${spec}";\n`,
  `import type P = require("${spec}");\nexport type Q = P;\n`,
  `export type T = typeof import("${spec}");\n`,
];

const RUN_TIME_FORMS = (spec) => [
  ...IMPORT_FORMS(spec).filter((code) => !/^(import|export) type /.test(code)),
  `import { probe } from "${spec}";\nexport { probe };\n`,
  `import { type P, probe } from "${spec}";\nexport type Q = P;\nexport { probe };\n`,
  `import * as probe from "${spec}";\nexport { probe };\n`,
  `export * as probe from "${spec}";\n`,
];

test("only VmBindingRuntime.ts imports the story VM's surface at run time under modules/ui", async () => {
  for (const spec of [
    "@impower/sparkdown/src/vm",
    "@impower/sparkdown/src/vm/Vm",
    "../../../../../../sparkdown/src/vm",
  ]) {
    assert.equal(RUN_TIME_FORMS(spec).length, 13);
    for (const file of [...UI_FOUNDATION_PROBES, ...UI_RECORD_FILES, ...UI_OTHER_FILES]) {
      for (const code of RUN_TIME_FORMS(spec)) {
        const messages = await lint(file, code);
        assert.equal(messages.length, 1, `${file}: ${code}: ${messages.join("; ")}`);
        assert.match(messages[0], /^no-restricted-syntax: .*only reactive\/VmBindingRuntime\.ts imports/);
      }
      for (const code of TYPE_ONLY_FORMS(spec)) {
        assert.deepEqual(await lint(file, code), [], `${file}: ${code}`);
      }
    }
    for (const code of [...RUN_TIME_FORMS(spec), ...TYPE_ONLY_FORMS(spec)]) {
      assert.deepEqual(await lint(UI_VM_RUNTIME_FILE, code), [], code);
    }
  }
  for (const spec of ["../classes/UIModule", "@impower/sparkdown/src/ts-vm/ProgramStory"]) {
    for (const code of IMPORT_FORMS(spec)) {
      const messages = await lint(UI_VM_RUNTIME_FILE, code);
      assert.equal(messages.length, 1, `${spec}: ${messages.join("; ")}`);
      assert.ok(messages[0].startsWith("no-restricted-syntax: "), messages[0]);
    }
  }
});

const UPWARD_SPECS = [
  "../classes/UIModule",
  "../classes/UIModule.ts",
  "@impower/spark-engine/src/game/modules/ui/classes/UIModule",
  "../../audio/classes/AudioModule",
  "../../interpreter/classes/InterpreterModule",
  "../../../core/classes/Coordinator",
  "../../../core/classes/Module",
  "@impower/sparkdown/src/ts-vm/ProgramStory",
  "@impower/sparkdown/src/program/ProgramVmBackend",
];

const assertTypesOnly = async (file, spec, message) => {
  for (const code of RUN_TIME_FORMS(spec)) {
    const messages = await lint(file, code);
    assert.equal(messages.length, 1, `${file}: ${code}: ${messages.join("; ")}`);
    assert.match(messages[0], message);
  }
  for (const code of TYPE_ONLY_FORMS(spec)) {
    assert.deepEqual(await lint(file, code), [], `${file}: ${code}`);
  }
};

const assertForbidden = async (file, spec, message) => {
  for (const code of IMPORT_FORMS(spec)) {
    const messages = await lint(file, code);
    assert.equal(messages.length, 1, `${file} (${spec}): ${messages.join("; ")}`);
    assert.match(messages[0], message);
  }
};

test("LayoutNavigator.ts stays below UIModule and takes only the type of AssetModule", async () => {
  for (const spec of [...UPWARD_SPECS, "../../../core/classes/Game"]) {
    await assertForbidden(UI_NAVIGATOR_FILE, spec, /^no-restricted-syntax: Collaborators under .* stand below UIModule/);
  }
  await assertTypesOnly(UI_NAVIGATOR_FILE, "../../assets/classes/AssetModule", /^no-restricted-syntax: LayoutNavigator\.ts names AssetModule/);
});

test("the files that build the UI's collaborators cannot import UIModule and take only the type of Game", async () => {
  for (const file of UI_WIRING_FILES) {
    for (const spec of [...UPWARD_SPECS, "../../assets/classes/AssetModule"]) {
      await assertForbidden(file, spec, /^no-restricted-syntax: Files under .*modules\/ui\/wiring build the collaborators/);
    }
    await assertTypesOnly(file, "../../../core/classes/Game", /^no-restricted-syntax: Files under .*modules\/ui\/wiring reach the game through UIHost/);
  }
  const results = await eslint().lintFiles(["packages/spark-engine/src/game/modules/ui/{navigation,wiring}/**/*.ts"]);
  assert.ok(results.length >= 17, `only ${results.length} files linted`);
  assert.deepEqual(results.flatMap((result) => result.messages.map((m) => `${result.filePath}:${m.line}: ${m.message}`)), []);
});

test("UIModule.ts leaves morph baking, style subjects and the layout nodes to its collaborators", async () => {
  const message = /^no-restricted-syntax: UIModule\.ts coordinates the collaborators/;
  for (const spec of [
    "../media/MorphBakeService",
    "@impower/spark-web-player/src/app/morph/MorphBakeService.ts",
    "../utils/styleSubjects",
    "../utils/styleSubjects.ts",
    "@impower/spark-engine/src/game/modules/ui/utils/styleSubjects",
  ]) {
    await assertForbidden(UI_MODULE_FILE, spec, message);
  }
  const types = "@impower/sparkdown/src/compiler/types";
  for (const node of ["SparkleNode", "BodyNode", "LayoutNode", "ComponentNode", "ElementNode", "StreamNode", "IfNode", "ForNode", "MatchNode", "SlotNode", "FillNode"]) {
    for (const code of [
      `import type { ${node} } from "${types}";\nexport type N = ${node};\n`,
      `export type { ${node} } from "${types}";\n`,
      `export type N = import("${types}").${node};\n`,
    ]) {
      const messages = await lint(UI_MODULE_FILE, code);
      assert.equal(messages.length, 1, `${code}: ${messages.join("; ")}`);
      assert.match(messages[0], message);
    }
  }
  assert.deepEqual(await lint(UI_MODULE_FILE, `import type { SparkProgram } from "${types}";\nexport type P = SparkProgram;\n`), []);
});

test("UIModule.ts passes the size limits without a baseline entry", async () => {
  const [result] = await eslint().lintFiles([UI_MODULE_FILE]);
  assert.deepEqual(result.messages, []);
  assert.equal(readBaseline()[UI_MODULE_FILE], undefined);
});

test("UIStateStore.ts, LayoutCatalog.ts, CastRecorder.ts and StreamRecorder.ts cannot import Connection, message classes, Element or ElementTree", async () => {
  for (const file of UI_RECORD_FILES) {
    for (const spec of [
      "../../../core/classes/Connection",
      "../../../core/classes/messages/SetStartingDisplayModeMessage",
      "../classes/messages/WriteImageMessage",
      "../classes/helpers/Element",
      "../tree/ElementTree",
      "../tree/ElementTree.ts",
      "@impower/spark-engine/src/game/modules/ui/classes/messages/WriteTextMessage.ts",
      "@impower/jsonrpc/src/common/types/IMessage",
    ]) {
      for (const code of IMPORT_FORMS(spec)) {
        const messages = await lint(file, code);
        assert.equal(messages.length, 1, `${file} (${spec}): ${messages.join("; ")}`);
        assert.ok(messages[0].startsWith("no-restricted-syntax: "), messages[0]);
      }
    }
  }
});

test("UIStateStore.ts, LayoutCatalog.ts, CastRecorder.ts and StreamRecorder.ts take only types from the channels", async () => {
  for (const file of UI_RECORD_FILES) {
    for (const spec of [
      "./PageChannel",
      "./TargetPatchChannels.ts",
      "./HeldRooms",
      "./StreamEntryViews.ts",
      "@impower/spark-engine/src/game/modules/ui/channels/ImageChannel",
    ]) {
      for (const code of RUN_TIME_FORMS(spec)) {
        const messages = await lint(file, code);
        assert.equal(messages.length, 1, `${file}: ${code}: ${messages.join("; ")}`);
        assert.match(messages[0], /^no-restricted-syntax: .*the channels load message classes/);
      }
      for (const code of TYPE_ONLY_FORMS(spec)) {
        assert.deepEqual(await lint(file, code), [], `${file}: ${code}`);
      }
    }
  }
});

test("UI foundation collaborators stay inside the size limits with no baseline entry", async () => {
  const probe = UI_FOUNDATION_PROBES[0];
  const long = Array.from({ length: 905 }, (_, i) => `export const v${i} = ${i};`).join("\n") + "\n";
  assert.ok((await lint(probe, long)).some((m) => m.startsWith("max-lines: ")));
  const many = "export const many = (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => a + b + c + d + e + f + g + h;\n";
  assert.ok((await lint(probe, `// eslint-disable-next-line max-params\n${many}`)).some((m) => m.startsWith("max-params: ")));
  const results = await eslint().lintFiles(["packages/spark-engine/src/game/modules/ui/{state,inspect,tree,media,reactive,compose,channels,navigation}/**/*.ts"]);
  const violations = results.flatMap((result) =>
    result.messages.map((m) => `${path.relative(ROOT, result.filePath)}:${m.line}: ${m.ruleId}: ${m.message}`),
  );
  assert.deepEqual(violations, []);
});

const UI_EXTRACTED_FILES = [
  "packages/spark-engine/src/game/modules/ui/reactive/SparkleDomRenderer.ts",
  "packages/spark-engine/src/game/modules/ui/reactive/PropResolver.ts",
  "packages/spark-engine/src/game/modules/ui/reactive/ReactiveTreeReconciler.ts",
  "packages/spark-engine/src/game/modules/ui/reactive/ReactiveTreePort.ts",
  "packages/spark-engine/src/game/modules/ui/reactive/ControlFlow.ts",
  "packages/spark-engine/src/game/modules/ui/reactive/reactiveRegions.ts",
  "packages/spark-engine/src/game/modules/ui/media/StyleImageController.ts",
  "packages/spark-engine/src/game/modules/ui/compose/BeatComposer.ts",
  "packages/spark-engine/src/game/modules/ui/compose/BeatMotions.ts",
  "packages/spark-engine/src/game/modules/ui/compose/PresenceTimeline.ts",
  "packages/spark-engine/src/game/modules/ui/compose/SettledPictures.ts",
  "packages/spark-engine/src/game/modules/ui/channels/TextChannel.ts",
  "packages/spark-engine/src/game/modules/ui/channels/TextPort.ts",
  "packages/spark-engine/src/game/modules/ui/channels/ImageChannel.ts",
  "packages/spark-engine/src/game/modules/ui/channels/ImagePort.ts",
  "packages/spark-engine/src/game/modules/ui/channels/SentPictures.ts",
  "packages/spark-engine/src/game/modules/ui/channels/TargetPatchChannels.ts",
  "packages/spark-engine/src/game/modules/ui/channels/PageChannel.ts",
  "packages/spark-engine/src/game/modules/ui/channels/CastRecorder.ts",
  "packages/spark-engine/src/game/modules/ui/channels/CastChannel.ts",
  "packages/spark-engine/src/game/modules/ui/channels/StreamRecorder.ts",
  "packages/spark-engine/src/game/modules/ui/channels/StreamChannel.ts",
  "packages/spark-engine/src/game/modules/ui/channels/StreamEntryViews.ts",
  "packages/spark-engine/src/game/modules/ui/channels/HeldRooms.ts",
];

test("the files moved out of UIModule.ts cannot import UIModule or the story VM's own modules", async () => {
  for (const file of UI_EXTRACTED_FILES) {
    for (const spec of [
      "../classes/UIModule",
      "../classes/UIModule.ts",
      "@impower/spark-engine/src/game/modules/ui/classes/UIModule",
      "@impower/sparkdown/src/ts-vm/ProgramStory",
      "../../../../../../sparkdown/src/ts-vm/ProgramStory",
    ]) {
      for (const code of IMPORT_FORMS(spec)) {
        const messages = await lint(file, code);
        assert.equal(messages.length, 1, `${file} (${spec}): ${messages.join("; ")}`);
        assert.ok(messages[0].startsWith("no-restricted-syntax: "), messages[0]);
      }
    }
    const [result] = await eslint().lintFiles([file]);
    assert.deepEqual(result.messages, []);
    assert.equal(readBaseline()[file], undefined);
  }
});

const AUDIO_COLLABORATOR_PROBES = [
  "packages/spark-engine/src/game/modules/audio/catalog/probe.ts",
  "packages/spark-engine/src/game/modules/audio/plan/probe.ts",
  "packages/spark-engine/src/game/modules/audio/transport/probe.ts",
];

const AUDIO_PURE_PROBES = [
  "packages/spark-engine/src/game/modules/audio/catalog/probe.ts",
  "packages/spark-engine/src/game/modules/audio/plan/probe.ts",
];

const AUDIO_MODULE_FILE = "packages/spark-engine/src/game/modules/audio/classes/AudioModule.ts";

test("audio collaborators cannot import AudioModule, sibling Modules or Game in any import form", async () => {
  for (const file of AUDIO_COLLABORATOR_PROBES) {
    for (const spec of [
      "../classes/AudioModule",
      "../classes/AudioModule.ts",
      "../../../../core/classes/Game",
      "@impower/spark-engine/src/game/modules/audio/classes/AudioModule",
      "@impower/spark-engine/src/game/core/classes/Game",
      "../../ui/classes/UIModule",
      "../../interpreter/classes/InterpreterModule",
      "../../assets/classes/AssetModule",
    ]) {
      for (const code of IMPORT_FORMS(spec)) {
        const messages = await lint(file, code);
        assert.equal(messages.length, 1, `${file} (${spec}): ${messages.join("; ")}`);
        assert.ok(messages[0].startsWith("no-restricted-syntax: "), messages[0]);
      }
    }
    const disabled = '// eslint-disable-next-line no-restricted-syntax\nimport type { AudioModule } from "../classes/AudioModule";\nexport type A = AudioModule;\n';
    const disabledMessages = await lint(file, disabled);
    assert.equal(disabledMessages.length, 1, `${file}: ${disabledMessages.join("; ")}`);
    await assertRefused(file, PROBE, "no-restricted-syntax");
  }
});

test("pure audio catalog and planner collaborators cannot import transport, Connection, Module, SynthBuffer, ToneSampleCache or message classes, and catalog cannot import plan", async () => {
  for (const file of AUDIO_PURE_PROBES) {
    for (const spec of [
      "../transport/AudioPlaybackTransport",
      "../transport/AudioPlaybackTransport.ts",
      "@impower/spark-engine/src/game/modules/audio/transport/AudioPlaybackTransport",
      "../../../../core/classes/Connection",
      "../../../../core/classes/Module",
      "../../../../core/classes/Clock",
      "node:timers",
      "timers",
      "timers/promises",
      "../classes/helpers/SynthBuffer",
      "../classes/helpers/ToneSampleCache",
      "../classes/messages/LoadAudioPlayerMessage",
      "../classes/messages/BatchAudioPlayersMessage",
      "../classes/messages/AudioClockMessage",
      "@impower/jsonrpc/src/common/types/RequestMessage",
      "@impower/jsonrpc/src/common/types/NotificationMessage",
    ]) {
      for (const code of IMPORT_FORMS(spec)) {
        const messages = await lint(file, code);
        assert.equal(messages.length, 1, `${file} (${spec}): ${messages.join("; ")}`);
        assert.ok(messages[0].startsWith("no-restricted-syntax: "), messages[0]);
      }
    }
  }
  for (const spec of [
    "../plan/AudioChannelPlanner",
    "../plan/AudioChannelPlanner.ts",
    "@impower/spark-engine/src/game/modules/audio/plan/AudioChannelPlanner",
  ]) {
    for (const code of IMPORT_FORMS(spec)) {
      const messages = await lint("packages/spark-engine/src/game/modules/audio/catalog/probe.ts", code);
      assert.equal(messages.length, 1, `catalog (${spec}): ${messages.join("; ")}`);
      assert.ok(messages[0].startsWith("no-restricted-syntax: "), messages[0]);
    }
  }
  assert.deepEqual(
    await lint(
      "packages/spark-engine/src/game/modules/audio/plan/probe.ts",
      'import type { AudioCatalogPort } from "../catalog/AudioAssetCatalog";\nexport type P = AudioCatalogPort;\n',
    ),
    [],
  );
  assert.deepEqual(
    await lint(
      "packages/spark-engine/src/game/modules/audio/transport/probe.ts",
      'import { SynthBuffer } from "../classes/helpers/SynthBuffer";\nimport { LoadAudioPlayerMessage } from "../classes/messages/LoadAudioPlayerMessage";\nimport type { AudioChannelPlanner } from "../plan/AudioChannelPlanner";\nexport const probe = [SynthBuffer, LoadAudioPlayerMessage];\nexport type P = AudioChannelPlanner;\n',
    ),
    [],
  );
  assert.deepEqual(
    await lint(
      "packages/spark-engine/src/game/modules/audio/catalog/probe.ts",
      'import type { GameContext } from "../../../../core/types/GameContext";\nimport { parseTones } from "../utils/parseTones";\nexport const probe = parseTones;\nexport type C = GameContext;\n',
    ),
    [],
  );
});

test("AudioModule.ts reverse boundary refuses direct SynthBuffer, ToneSampleCache or parseTones imports", async () => {
  for (const spec of [
    "./helpers/SynthBuffer",
    "./helpers/ToneSampleCache",
    "./helpers/SynthBuffer.ts",
    "../utils/parseTones",
    "../utils/parseTones.ts",
    "../utils/synthesizeSound",
    "@impower/spark-engine/src/game/modules/audio/classes/helpers/SynthBuffer",
    "@impower/spark-engine/src/game/modules/audio/utils/parseTones",
  ]) {
    for (const code of IMPORT_FORMS(spec)) {
      const messages = await lint(AUDIO_MODULE_FILE, code);
      assert.equal(messages.length, 1, `${spec}: ${messages.join("; ")}`);
      assert.ok(messages[0].startsWith("no-restricted-syntax: "), messages[0]);
    }
  }
  const disabled = '// eslint-disable-next-line no-restricted-syntax\nimport { SynthBuffer } from "./helpers/SynthBuffer";\nexport const probe = SynthBuffer;\n';
  const disabledMessages = await lint(AUDIO_MODULE_FILE, disabled);
  assert.equal(disabledMessages.length, 1, disabledMessages.join("; "));
  await assertRefused(AUDIO_MODULE_FILE, PROBE, "no-restricted-syntax");
});

test("audio classes, catalog, plan and transport enforce max-lines, max-lines-per-function, complexity and max-params", async () => {
  const probeFile = "packages/spark-engine/src/game/modules/audio/plan/probe.ts";
  const tooManyLines = Array.from({ length: 905 }, (_, i) => `export const v${i} = ${i};`).join("\n") + "\n";
  const lineMessages = await lint(probeFile, tooManyLines);
  assert.ok(lineMessages.some((m) => m.startsWith("max-lines:")), lineMessages.join("; "));

  const tooLongFn =
    "export function big() {\n" +
    Array.from({ length: 102 }, (_, i) => `  const s${i} = ${i};`).join("\n") +
    "\n  return s0;\n}\n";
  const fnMessages = await lint(probeFile, tooLongFn);
  assert.ok(fnMessages.some((m) => m.startsWith("max-lines-per-function:")), fnMessages.join("; "));

  const tooComplex =
    "export function branchy(x: number) {\n" +
    Array.from({ length: 26 }, (_, i) => `  if (x === ${i}) return ${i};`).join("\n") +
    "\n  return -1;\n}\n";
  const complexMessages = await lint(probeFile, tooComplex);
  assert.ok(complexMessages.some((m) => m.startsWith("complexity:")), complexMessages.join("; "));

  const tooManyParams = "export function wide(a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) {\n  return a + b + c + d + e + f + g + h;\n}\n";
  const paramMessages = await lint(probeFile, tooManyParams);
  assert.ok(paramMessages.some((m) => m.startsWith("max-params:")), paramMessages.join("; "));

  const disableAttempt = `// eslint-disable max-params\n${tooManyParams}`;
  const disabledParamMessages = await lint(probeFile, disableAttempt);
  assert.ok(disabledParamMessages.some((m) => m.startsWith("max-params:")), disabledParamMessages.join("; "));

  const untouchedResults = await eslint().lintFiles([
    "packages/spark-engine/src/game/modules/audio/utils/synthesizeSound.ts",
    "packages/spark-engine/src/game/modules/audio/constants/MIDI_POLYPHONIC_OSCILLATORS.ts",
  ]);
  assert.deepEqual(
    untouchedResults.flatMap((r) => r.messages.map((m) => `${path.relative(ROOT, r.filePath)}:${m.line}: ${m.ruleId}`)),
    [],
  );

  const audioResults = await eslint().lintFiles([
    "packages/spark-engine/src/game/modules/audio/{classes,catalog,plan,transport}/**/*.ts",
  ]);
  assert.deepEqual(
    audioResults.flatMap((r) => r.messages.map((m) => `${path.relative(ROOT, r.filePath)}:${m.line}: ${m.ruleId}: ${m.message}`)),
    [],
  );
});

test("packages/sparkdown/src/route enforces compiler isolation while permitting data-only compiler/types/programAddress", async () => {
  for (const probeFile of [
    "packages/sparkdown/src/route/probe.ts",
    "packages/sparkdown/src/route/probe.mts",
    "packages/sparkdown/src/route/probe.mjs",
  ]) {
    for (const spec of [
      "../compiler/SparkdownCompiler",
      "./../compiler/SparkdownCompiler",
      "../../src/compiler/SparkdownCompiler",
      "../inkjs/compiler/Compiler",
      "../compiler/workspace/CompilerWorkspace",
      "../compiler/syntax/directives",
      "../compiler/types/programTypes",
      "../compiler/types",
      "../compiler",
      "../compiler/",
      "@impower/sparkdown/src/compiler/SparkdownCompiler",
    ]) {
      for (const code of IMPORT_FORMS(spec)) {
        const messages = await lint(probeFile, code);
        assert.equal(messages.length, 1, `${probeFile} ${spec}: ${messages.join("; ")}`);
        assert.ok(messages[0].startsWith("no-restricted-syntax: "), messages[0]);
        assert.match(messages[0], /packages\/sparkdown\/src\/route stays independent of the compiler/);
      }
    }
  }
  const probeFile = "packages/sparkdown/src/route/probe.ts";
  for (const code of [
    'import { chunkOfAddress, type ProgramAddress } from "../compiler/types/programAddress";\nexport const p = chunkOfAddress;\nexport type A = ProgramAddress;\n',
    'import type { ScriptStructure } from "../compiler/types/programAddress";\nexport type S = ScriptStructure;\n',
    'export type { ScriptStructure } from "../compiler/types/programAddress";\n',
  ]) {
    assert.deepEqual(await lint(probeFile, code), [], code);
  }
});

test("packages/sparkdown/src/compiler refuses runtime imports from src/route while permitting type-only SimulationError and SimulationFailure in compiler messages", async () => {
  for (const [file, rel] of [
    ["packages/sparkdown/src/compiler/probe.ts", "../route"],
    ["packages/sparkdown/src/compiler/workspace/probe.ts", "../../route"],
    ["packages/sparkdown/src/compiler/story/probe.ts", "../../route"],
    ["packages/sparkdown/src/compiler/syntax/probe.ts", "../../route"],
    ["packages/sparkdown/src/compiler/SparkdownCompiler.ts", "../route"],
  ]) {
    for (const spec of [
      rel,
      `${rel}/`,
      `./${rel}`,
      `../${rel}/../src/route`,
      `${rel}/planRoute`,
      "@impower/sparkdown/src/route",
      "@impower/sparkdown/src/route/",
    ]) {
      for (const code of IMPORT_FORMS(spec)) {
        const messages = await lint(file, code);
        assert.equal(messages.length, 1, `${file} ${spec}: ${messages.join("; ")}`);
        assert.match(messages[0], /packages\/sparkdown\/src\/compiler must not import from packages\/sparkdown\/src\/route/);
      }
    }
  }

  const msgFile = "packages/sparkdown/src/compiler/messages/probe.ts";
  assert.deepEqual(
    await lint(msgFile, 'import type { SimulationError, SimulationFailure } from "../../route";\nexport type E = SimulationError | SimulationFailure;\n'),
    [],
  );
  for (const code of [
    'import { planRoute } from "../../route";\nexport const p = planRoute;\n',
    'import { planRoute } from "../../route/";\nexport const p = planRoute;\n',
    'import { planRoute } from "@impower/sparkdown/src/route/";\nexport const p = planRoute;\n',
    'import { planRoute } from "../../../src/route";\nexport const p = planRoute;\n',
    'import { planRoute } from "./../../route";\nexport const p = planRoute;\n',
    'import type { RoutePlan } from "../../route";\nexport type R = RoutePlan;\n',
    'import type { SimulationError } from "../../route/routeTypes";\nexport type E = SimulationError;\n',
    'export const load = () => import("../../route");\n',
  ]) {
    const messages = await lint(msgFile, code);
    assert.ok(messages.length >= 1, `${code}: ${messages.join("; ")}`);
    for (const message of messages) {
      assert.match(message, /packages\/sparkdown\/src\/compiler must not import from packages\/sparkdown\/src\/route/);
    }
  }
});

test("sibling packages cannot relative-import or deep-import past @impower/sparkdown/src/route", async () => {
  for (const file of [
    "packages/spark-engine/src/game/core/classes/probe.ts",
    "packages/spark-web-player/src/probe.ts",
    "packages/impower-ui/src/probe.ts",
    "impower-dev/src/probe.ts",
    "scripts/bench/probe.ts",
  ]) {
    assert.deepEqual(
      await lint(file, 'import { planRoute } from "@impower/sparkdown/src/route";\nexport const p = planRoute;\n'),
      [],
      file,
    );
    for (const spec of [
      "@impower/sparkdown/src/route/",
      "@impower/sparkdown/src/route/planRoute",
      "@impower/sparkdown/src/route/index",
      "@impower/sparkdown/src/compiler/../route/planRoute",
      "../sparkdown/src/route",
      "../../packages/sparkdown/src/route",
      "../../packages/sparkdown/src/route/routePins",
    ]) {
      for (const code of IMPORT_FORMS(spec)) {
        const messages = await lint(file, code);
        assert.ok(messages.length >= 1, `${file} ${spec}: ${messages.join("; ")}`);
        assert.ok(
          messages.some((m) => /Import Sparkdown route planning through its public barrel/.test(m)),
          `${file} ${spec}: ${messages.join("; ")}`,
        );
      }
    }
  }
});

test("packages/sparkdown/src/route enforces max-lines, max-lines-per-function, complexity and max-params across all files", async () => {
  for (const probeFile of [
    "packages/sparkdown/src/route/probe.ts",
    "packages/sparkdown/src/route/probe.mts",
  ]) {
    const tooManyLines = Array.from({ length: 905 }, (_, i) => `export const v${i} = ${i};`).join("\n") + "\n";
    assert.ok((await lint(probeFile, tooManyLines)).some((m) => m.startsWith("max-lines:")));

    const tooLongFn =
      "export function big() {\n" +
      Array.from({ length: 102 }, (_, i) => `  const s${i} = ${i};`).join("\n") +
      "\n  return s0;\n}\n";
    assert.ok((await lint(probeFile, tooLongFn)).some((m) => m.startsWith("max-lines-per-function:")));

    const tooComplex =
      "export function branchy(x: number) {\n" +
      Array.from({ length: 26 }, (_, i) => `  if (x === ${i}) return ${i};`).join("\n") +
      "\n  return -1;\n}\n";
    assert.ok((await lint(probeFile, tooComplex)).some((m) => m.startsWith("complexity:")));

    const tooManyParams = "export function wide(a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) {\n  return a + b + c + d + e + f + g + h;\n}\n";
    assert.ok((await lint(probeFile, tooManyParams)).some((m) => m.startsWith("max-params:")));
  }

  const routeResults = await eslint().lintFiles(["packages/sparkdown/src/route/**/*.{ts,mts,cts,js,mjs,cjs}"]);
  assert.ok(routeResults.length >= 10, `expected decomposed route files, got ${routeResults.length}`);
  assert.deepEqual(
    routeResults.flatMap((r) => r.messages.map((m) => `${path.relative(ROOT, r.filePath)}:${m.line}: ${m.ruleId}: ${m.message}`)),
    [],
  );
});

test("compiler leaf domains types, messages, builtins, syntax and diagnostics refuse upward imports in every import form", async () => {
  const leafCases = [
    {
      file: "packages/sparkdown/src/compiler/types/probe.ts",
      pattern: /compiler\/types is the compiler leaf type layer/,
      forbidden: [
        "../messages/compilationMessages",
        "../builtins/builtinsPrelude",
        "../syntax/directives",
        "../diagnostics/compilerDiagnostics",
        "../documents/SparkdownDocument",
        "../lower/LoweredScript",
        "../morph/morphSchema",
        "./../morph/validateMorph",
        "../../morph/validateMorph",
        "../lint/scriptLints",
        "../typecheck/SparkdownTypechecker",
        "../workspace/CompilerWorkspace",
        "../story/StoryAssembler",
        "../context/IncrementalContextBuilder",
        "../materialize/ProgramMaterializer",
        "../validators/registry",
        "../inspector/DefinitionInspectorService",
        "../SparkdownCompiler",
        "../compiledPrelude",
        "..",
        "../",
        "./..",
        "./../",
        "../.",
        "../index",
        "./../index",
        "../..",
        "../../",
        "../../compiler/.",
        "@impower/sparkdown/src/compiler",
        "@impower/sparkdown/src/compiler/.",
        "@impower/sparkdown/src/morph/channel",
        "../../../src/morph/channel",
        "../../inkjs/engine/Story",
      ],
      allowed: [
        'import type { ProgramRoot } from "../../program/ProgramRoot";\nimport type { MorphRef } from "../../morph/types";\nexport type T = [ProgramRoot, MorphRef];\n',
      ],
    },
    {
      file: "packages/sparkdown/src/compiler/messages/probe.ts",
      pattern: /compiler\/messages defines compiler protocol contracts/,
      forbidden: [
        "../builtins/builtinsPrelude",
        "../syntax/directives",
        "../diagnostics/compilerDiagnostics",
        "../documents/SparkdownDocument",
        "../workspace/CompilerWorkspace",
        "../story/StoryAssembler",
        "../context/IncrementalContextBuilder",
        "../materialize/ProgramMaterializer",
        "../validators/registry",
        "../inspector/DefinitionInspectorService",
        "../SparkdownCompiler",
        "..",
        "../../inkjs/engine/Story",
      ],
      allowed: [
        'import type { SparkProgram } from "../types/programTypes";\nimport type { SimulationError } from "../../route";\nexport type T = [SparkProgram, SimulationError];\n',
      ],
    },
    {
      file: "packages/sparkdown/src/compiler/builtins/probe.ts",
      pattern: /compiler\/builtins is a compiler leaf layer/,
      forbidden: [
        "../messages/compilationMessages",
        "../syntax/directives",
        "../diagnostics/compilerDiagnostics",
        "../documents/SparkdownDocument",
        "../workspace/CompilerWorkspace",
        "../story/StoryAssembler",
        "../context/IncrementalContextBuilder",
        "../materialize/ProgramMaterializer",
        "../validators/registry",
        "../inspector/DefinitionInspectorService",
        "../SparkdownCompiler",
        "..",
        "../../inkjs/engine/Story",
      ],
      allowed: [
        'import type { SparkProgram } from "../types/programTypes";\nimport type { ProgramRoot } from "../../program/ProgramRoot";\nexport type T = [SparkProgram, ProgramRoot];\n',
      ],
    },
    {
      file: "packages/sparkdown/src/compiler/syntax/probe.ts",
      pattern: /compiler\/syntax is a pure syntax and parser layer/,
      forbidden: [
        "../messages/compilationMessages",
        "../builtins/builtinsPrelude",
        "../diagnostics",
        "../diagnostics/compilerDiagnostics",
        "../documents/SparkdownDocument",
        "../lower/LoweredScript",
        "../morph/collectMorphDiagnostics",
        "../morph",
        "../../morph",
        "../../morph/validateMorph",
        "../lint/scriptLints",
        "../typecheck/SparkdownTypechecker",
        "../workspace/CompilerWorkspace",
        "../story/StoryAssembler",
        "../context/IncrementalContextBuilder",
        "../materialize/ProgramMaterializer",
        "../validators/registry",
        "../inspector/DefinitionInspectorService",
        "../SparkdownCompiler",
        "../compiledPrelude",
        "..",
        "../../compiler",
        "../../compiler/index",
        "@impower/sparkdown/src/compiler",
        "../../inkjs/engine/Story",
      ],
      allowed: [
        'import type { SparkProgram } from "../types/programTypes";\nimport { hashText } from "../../morph/hash";\nimport type { PictureLook } from "../../morph/look";\nexport const h = hashText;\nexport type P = [SparkProgram, PictureLook];\n',
        'import { report } from "../diagnostics/defineDiagnostics.ts";\nexport const r = report;\n',
      ],
    },
    {
      file: "packages/sparkdown/src/compiler/syntax/sub/probe.ts",
      pattern: /compiler\/syntax is a pure syntax and parser layer/,
      forbidden: [
        "../../morph",
        "../../morph/validateMorph",
        "@impower/sparkdown/src/morph/bake",
        "../../compiler",
        "../../compiler/.",
        "../../compiler/index",
        "../..",
        "../../",
        "../../compiledPrelude",
      ],
      allowed: [
        'import { hashText } from "../../../morph/hash";\nimport { parseLiteral } from "..";\nexport const h = [hashText, parseLiteral];\n',
      ],
    },
    {
      file: "packages/sparkdown/src/compiler/diagnostics/probe.ts",
      pattern: /compiler\/diagnostics sits directly above compiler\/types and compiler\/syntax/,
      forbidden: [
        "../messages/compilationMessages",
        "../builtins/builtinsPrelude",
        "../documents/SparkdownDocument",
        "../lower/LoweredScript",
        "../lower/define/structSource",
        "../morph/collectMorphDiagnostics",
        "../lint/scriptLints",
        "../typecheck/SparkdownTypechecker",
        "../workspace/CompilerWorkspace",
        "../story/StoryAssembler",
        "../context/IncrementalContextBuilder",
        "../materialize/ProgramMaterializer",
        "../validators/registry",
        "../inspector/DefinitionInspectorService",
        "../SparkdownCompiler",
        "..",
        "../../inkjs/engine/Story",
      ],
      allowed: [
        'import type { SparkDiagnostic } from "../types/diagnosticTypes";\nimport { parseLiteral } from "../syntax/literals";\nexport const p = parseLiteral;\nexport type D = SparkDiagnostic;\n',
        'import table from "../validators/statement/startScene.diagnostics.ts";\nexport const t = table;\n',
        'import table from "../lower/define/structSource.diagnostics.ts";\nexport const t = table;\n',
      ],
    },
  ];

  for (const { file, pattern, forbidden, allowed } of leafCases) {
    for (const spec of forbidden) {
      for (const code of IMPORT_FORMS(spec)) {
        const messages = await lint(file, code);
        assert.equal(messages.length, 1, `${file} (${spec}): ${messages.join("; ")}`);
        assert.ok(messages[0].startsWith("no-restricted-syntax: "), messages[0]);
        assert.match(messages[0], pattern);
      }
    }
    const disabled = await lint(
      file,
      '// eslint-disable-next-line no-restricted-syntax\nimport { SparkdownCompiler } from "../SparkdownCompiler";\nexport const c = SparkdownCompiler;\n',
    );
    assert.equal(disabled.length, 1, `${file}: ${disabled.join("; ")}`);
    await assertRefused(file, PROBE, "no-restricted-syntax");
    for (const code of allowed) {
      assert.deepEqual(await lint(file, code), [], `${file}: ${code}`);
    }
  }
});

test("sibling packages cannot relative-import or deep-import past public Sparkdown compiler domain barrels", async () => {
  for (const file of [
    "packages/spark-engine/src/game/core/classes/probe.ts",
    "packages/spark-web-player/src/probe.ts",
    "packages/sparkdown-language-server/src/probe.ts",
    "packages/impower-ui/src/probe.ts",
    "impower-dev/src/probe.ts",
    "scripts/bench/probe.ts",
  ]) {
    for (const allowedSpec of [
      "@impower/sparkdown/src/compiler",
      "@impower/sparkdown/src/compiler/types",
      "@impower/sparkdown/src/compiler/messages",
      "@impower/sparkdown/src/compiler/builtins",
      "@impower/sparkdown/src/compiler/syntax",
      "@impower/sparkdown/src/compiler/diagnostics",
      "@impower/sparkdown/src/compiler/documents",
      "@impower/sparkdown/src/compiler/workspace",
      "@impower/sparkdown/src/compiler/inspector",
      "@impower/sparkdown/src/compiler/context",
      "@impower/sparkdown/src/compiler/story",
      "@impower/sparkdown/src/compiler/lower",
      "@impower/sparkdown/src/compiler/morph",
      "@impower/sparkdown/src/compiler/validators",
      "@impower/sparkdown/src/compiler/typecheck",
      "@impower/sparkdown/src/compiler/diagnostics/defineDiagnostics.ts",
    ]) {
      assert.deepEqual(
        await lint(file, `import { probe } from "${allowedSpec}";\nexport const p = probe;\n`),
        [],
        `${file} (${allowedSpec})`,
      );
    }
    for (const forbiddenSpec of [
      "@impower/sparkdown/src/compiler/",
      "@impower/sparkdown/src/compiler/index",
      "@impower/sparkdown/src/compiler/syntax/",
      "@impower/sparkdown/src/compiler/syntax/directives",
      "@impower/sparkdown/src/compiler/diagnostics/defineDiagnostics",
      "@impower/sparkdown/src/compiler/diagnostics/wordedDiagnostics.ts",
      "@impower/sparkdown/src/compiler/types/programTypes",
      "@impower/sparkdown/src/compiler/classes/SparkdownCompiler",
      "@impower/sparkdown/src/compiler/constants/STYLE_PROPS",
      "@impower/sparkdown/src/compiler/utils/readDirective",
      "@impower/sparkdown/src/compiler/lint",
      "@impower/sparkdown/src/route/../compiler/syntax",
      "@impower/sparkdown/src/program/sub/../../compiler/syntax",
      "@impower/sparkdown/src/inkjs/../compiler/syntax/directives",
      "@impower/sparkdown/src/compiler/compiledPrelude",
      "@impower/sparkdown/src/compiler/./SparkdownCompiler",
      "../sparkdown/src/compiler",
      "../sparkdown/src/compiler/syntax",
      "../../sparkdown/src/./compiler/syntax",
      "../../packages/sparkdown/src/compiler/types/programTypes",
    ]) {
      for (const code of IMPORT_FORMS(forbiddenSpec)) {
        const messages = await lint(file, code);
        assert.ok(messages.length >= 1, `${file} (${forbiddenSpec}): ${messages.join("; ")}`);
        assert.ok(
          messages.some((m) => /Import Sparkdown compiler APIs through @impower\/sparkdown\/src\/compiler/.test(m)),
          `${file} (${forbiddenSpec}): ${messages.join("; ")}`,
        );
      }
    }
  }
});

test("blanket compiler size, function-length, complexity and max-params rules cover all compiler files except ported typecheck/luau", async () => {
  const domains = [
    "types",
    "messages",
    "builtins",
    "syntax",
    "diagnostics",
    "documents",
    "lower",
    "lint",
    "morph",
    "typecheck/bridge",
    "inspector",
    "context",
    "workspace",
    "story",
    "materialize",
    "validators",
  ];
  const tooManyLines = Array.from({ length: 905 }, (_, i) => `export const v${i} = ${i};`).join("\n") + "\n";
  const tooLongFn =
    "export function big() {\n" +
    Array.from({ length: 102 }, (_, i) => `  const s${i} = ${i};`).join("\n") +
    "\n  return s0;\n}\n";
  const tooComplex =
    "export function branchy(x: number) {\n" +
    Array.from({ length: 26 }, (_, i) => `  if (x === ${i}) return ${i};`).join("\n") +
    "\n  return -1;\n}\n";
  const tooManyParams =
    "export function wide(a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) {\n  return a + b + c + d + e + f + g + h;\n}\n";

  for (const domain of domains) {
    const probeFile = `packages/sparkdown/src/compiler/${domain}/probe.ts`;
    assert.ok((await lint(probeFile, tooManyLines)).some((m) => m.startsWith("max-lines:")), domain);
    assert.ok((await lint(probeFile, tooLongFn)).some((m) => m.startsWith("max-lines-per-function:")), domain);
    assert.ok((await lint(probeFile, tooComplex)).some((m) => m.startsWith("complexity:")), domain);
    assert.ok((await lint(probeFile, `// eslint-disable-next-line max-params\n${tooManyParams}`)).some((m) => m.startsWith("max-params:")), domain);
  }

  for (const topFile of [
    "packages/sparkdown/src/compiler/SparkdownCompiler.ts",
    "packages/sparkdown/src/compiler/CompileSessionTracker.ts",
    "packages/sparkdown/src/compiler/typecheck/index.ts",
    "packages/sparkdown/src/compiler/futureSubdir/probe.ts",
  ]) {
    assert.ok((await lint(topFile, tooLongFn)).some((m) => m.startsWith("max-lines-per-function:")), topFile);
    assert.ok((await lint(topFile, tooComplex)).some((m) => m.startsWith("complexity:")), topFile);
    assert.ok((await lint(topFile, `// eslint-disable-next-line max-params\n${tooManyParams}`)).some((m) => m.startsWith("max-params:")), topFile);
  }

  const luauProbe = "packages/sparkdown/src/compiler/typecheck/luau/probe.ts";
  assert.deepEqual(await lint(luauProbe, tooManyLines), []);
  assert.deepEqual(await lint(luauProbe, tooLongFn), []);
  assert.deepEqual(await lint(luauProbe, tooComplex), []);
  assert.deepEqual(await lint(luauProbe, tooManyParams), []);

  const compilerResults = await eslint().lintFiles([
    "packages/sparkdown/src/compiler/**/*.{ts,mts,cts,js,mjs,cjs}",
  ]);
  assert.ok(compilerResults.length >= 150, `expected compiler files, got ${compilerResults.length}`);
  assert.deepEqual(
    compilerResults.flatMap((r) => r.messages.map((m) => `${path.relative(ROOT, r.filePath)}:${m.line}: ${m.ruleId}: ${m.message}`)),
    [],
  );
});

test("compiler/documents refuses SparkdownCompiler, upper pipeline stages, ProjectValidationRunner, ProgramValidationStage, ProgramResolver, ChunkStore and compiler root barrel in every import form", async () => {
  const DOCUMENTS_PROBE = "packages/sparkdown/src/compiler/documents/probe.ts";
  const DOCUMENTS_DEEP_PROBE = "packages/sparkdown/src/compiler/documents/annotators/probe.ts";
  for (const spec of [
    "../SparkdownCompiler",
    "../SparkdownCompiler.ts",
    "../CompileSessionTracker",
    "../compiledPrelude",
    "..",
    "./..",
    "../index",
    "../../compiler",
    "@impower/sparkdown/src/compiler",
    "../workspace/CompilerWorkspace",
    "../story/StoryAssembler",
    "../story/runWrapper",
    "../context/IncrementalContextBuilder",
    "../materialize/ProgramMaterializer",
    "../inspector/DefinitionInspectorService",
    "../validators/ProjectValidationRunner",
    "../validators/ProgramValidationStage",
    "../../program/ProgramResolver",
    "../../program/ChunkStore",
  ]) {
    for (const code of IMPORT_FORMS(spec)) {
      const messages = await lint(DOCUMENTS_PROBE, code);
      assert.equal(messages.length, 1, `${spec} (${code}): ${messages.join("; ")}`);
      assert.ok(messages[0].startsWith("no-restricted-syntax: "), messages[0]);
      assert.match(messages[0], /packages\/sparkdown\/src\/compiler\/documents/);
    }
  }
  for (const spec of [
    "../..",
    "../../index",
    "../../SparkdownCompiler",
    "../../workspace/CompilerWorkspace",
    "../../story/StoryAssembler",
    "../../context/IncrementalContextBuilder",
    "../../materialize/ProgramMaterializer",
    "../../inspector/DefinitionInspectorService",
    "../../validators/ProjectValidationRunner",
    "../../validators/ProgramValidationStage",
    "../../../program/ProgramResolver",
    "../../../program/ChunkStore",
  ]) {
    const messages = await lint(DOCUMENTS_DEEP_PROBE, `import { probe } from "${spec}";\nexport const p = probe;\n`);
    assert.equal(messages.length, 1, `${spec}: ${messages.join("; ")}`);
    assert.match(messages[0], /packages\/sparkdown\/src\/compiler\/documents/);
  }
  const disabled = await lint(
    DOCUMENTS_PROBE,
    '// eslint-disable-next-line no-restricted-syntax\nimport { SparkdownCompiler } from "../SparkdownCompiler";\nexport const c = SparkdownCompiler;\n',
  );
  assert.equal(disabled.length, 1, disabled.join("; "));
  await assertRefused(DOCUMENTS_PROBE, PROBE, "no-restricted-syntax");
  assert.deepEqual(
    await lint(
      DOCUMENTS_PROBE,
      'import type { SyntaxNode } from "@lezer/common";\nimport { LOCAL_SYNTAX_RULES } from "../validators/registry";\nimport { ScriptRuleHost } from "../validators/ScriptRuleHost";\nimport type { LocalSyntaxRule } from "../validators/contracts";\nimport { readSourceDirective } from "../syntax/directives";\nexport type T = [SyntaxNode, LocalSyntaxRule];\nexport const probe = [LOCAL_SYNTAX_RULES, ScriptRuleHost, readSourceDirective];\n',
    ),
    [],
  );
  assert.deepEqual(
    await lint(
      DOCUMENTS_DEEP_PROBE,
      'import { SparkdownAnnotator } from "..";\nimport type { LowerContext } from "../../lower/context";\nexport type C = LowerContext;\nexport const a = SparkdownAnnotator;\n',
    ),
    [],
  );
  const DOCUMENTS_DEPTH3_PROBE = "packages/sparkdown/src/compiler/documents/annotators/references/probe.ts";
  for (const spec of [
    "../../..",
    "../../../index",
    "../../../SparkdownCompiler",
    "../../../workspace/CompilerWorkspace",
    "../../../story/StoryAssembler",
    "../../../context/IncrementalContextBuilder",
    "../../../materialize/ProgramMaterializer",
    "../../../inspector/DefinitionInspectorService",
    "../../../validators/ProjectValidationRunner",
    "../../../validators/ProgramValidationStage",
    "../../../../program/ProgramResolver",
    "../../../../program/ChunkStore",
    "@impower/sparkdown/src/compiler",
  ]) {
    const messages = await lint(DOCUMENTS_DEPTH3_PROBE, `import { probe } from "${spec}";\nexport const p = probe;\n`);
    assert.equal(messages.length, 1, `${spec}: ${messages.join("; ")}`);
    assert.match(messages[0], /packages\/sparkdown\/src\/compiler\/documents/);
  }
  assert.deepEqual(
    await lint(
      DOCUMENTS_DEPTH3_PROBE,
      'import { SparkdownAnnotator } from "../..";\nimport type { Reference } from "../ReferenceAnnotator";\nimport type { LowerContext } from "../../../lower/context";\nexport type T = [Reference, LowerContext];\nexport const a = SparkdownAnnotator;\n',
    ),
    [],
  );
});

test("compiler/lower refuses SparkdownCompiler, documents, upper stages, morph, lint, non-port typecheck and compiler root barrel while permitting lower/context and the narrow typecheck AST/reader port", async () => {
  const LOWER_PROBE = "packages/sparkdown/src/compiler/lower/probe.ts";
  const LOWER_DEEP_PROBE = "packages/sparkdown/src/compiler/lower/memo/probe.ts";
  const LOWER_DEPTH3_PROBE = "packages/sparkdown/src/compiler/lower/memo/sub/probe.ts";

  for (const spec of [
    "../SparkdownCompiler",
    "../SparkdownCompiler.ts",
    "../CompileSessionTracker",
    "../compiledPrelude",
    "../../program/ProgramResolver",
    "../../program/ChunkStore",
    "..",
    "./..",
    "./memo/../..",
    "../syntax/..",
    "../index",
    "../../compiler",
    "@impower/sparkdown/src/compiler",
    "../messages/compilationMessages",
    "../builtins/builtinsPrelude",
    "../documents/annotators/CompilationAnnotator",
    "../documents/SparkdownDocumentRegistry",
    "../documents/LoweredScript",
    "../documents/DefineTypeNameIndex",
    "../workspace/CompilerWorkspace",
    "../story/StoryAssembler",
    "../story/storyAssembly",
    "../context",
    "../context/",
    "./memo/../../context",
    "../syntax/../context",
    "../context/IncrementalContextBuilder",
    "@impower/sparkdown/src/compiler/context",
    "../materialize/ProgramMaterializer",
    "../validators/registry",
    "../validators/contracts",
    "../inspector/DefinitionInspectorService",
    "../morph/morphSchema",
    "../morph/readMorphBody",
    "../../morph/channel",
    "../lint/collectLuauLints",
    "../typecheck",
    "../typecheck/",
    "../typecheck/index",
    "../typecheck/Ast",
    "../typecheck/bridge/SparkdownTypechecker",
    "../typecheck/bridge/LuauDocumentChecker",
    "../typecheck/luau/ConstraintGenerator",
    "../typecheck/luau/ConstraintSolver",
    "../typecheck/luau/TypeChecker2",
    "../typecheck/luau/Ast/sub",
  ]) {
    for (const code of IMPORT_FORMS(spec)) {
      const messages = await lint(LOWER_PROBE, code);
      assert.equal(messages.length, 1, `${spec} (${code}): ${messages.join("; ")}`);
      assert.ok(messages[0].startsWith("no-restricted-syntax: "), messages[0]);
      assert.match(messages[0], /packages\/sparkdown\/src\/compiler\/lower/);
    }
  }

  for (const spec of [
    "../..",
    "../../index",
    "../display/../..",
    "../../syntax/..",
    "./sub/../../..",
    "../../SparkdownCompiler",
    "../../../program/ProgramResolver",
    "../../../program/ChunkStore",
    "../../documents/annotators/CompilationAnnotator",
    "../../workspace/CompilerWorkspace",
    "../../story/StoryAssembler",
    "../../context",
    "../../syntax/../context",
    "../display/../../context",
    "./sub/../../../context",
    "../../context/IncrementalContextBuilder",
    "../context/IncrementalContextBuilder",
    "../../materialize/ProgramMaterializer",
    "../../validators/registry",
    "../../inspector/DefinitionInspectorService",
    "../../morph/readMorphBody",
    "../../lint/collectLuauLints",
    "../../typecheck",
    "../../typecheck/SparkdownTypechecker",
    "../../typecheck/ConstraintGenerator",
    "@impower/sparkdown/src/compiler",
  ]) {
    const messages = await lint(LOWER_DEEP_PROBE, `import { probe } from "${spec}";\nexport const p = probe;\n`);
    assert.equal(messages.length, 1, `${spec}: ${messages.join("; ")}`);
    assert.match(messages[0], /packages\/sparkdown\/src\/compiler\/lower/);
  }

  for (const spec of [
    "../../..",
    "../../../index",
    "../../memo/../..",
    "../sub/../../..",
    "./sub/../../../..",
    "../../../SparkdownCompiler",
    "../../../../program/ProgramResolver",
    "../../../../program/ChunkStore",
    "../../../documents/annotators/CompilationAnnotator",
    "../../../context",
    "../../../syntax/../context",
    "../../memo/../../context",
    "../../memo/../../../context",
    "../sub/../../../context",
    "./sub/../../../../context",
    "../../../context/IncrementalContextBuilder",
    "../../../typecheck/SparkdownTypechecker",
    "@impower/sparkdown/src/compiler",
  ]) {
    const messages = await lint(LOWER_DEPTH3_PROBE, `import { probe } from "${spec}";\nexport const p = probe;\n`);
    assert.equal(messages.length, 1, `${spec}: ${messages.join("; ")}`);
    assert.match(messages[0], /packages\/sparkdown\/src\/compiler\/lower/);
  }

  const disabled = await lint(
    LOWER_PROBE,
    '// eslint-disable-next-line no-restricted-syntax\nimport { SparkdownCompiler } from "../SparkdownCompiler";\nexport const c = SparkdownCompiler;\n',
  );
  assert.equal(disabled.length, 1, disabled.join("; "));
  await assertRefused(LOWER_PROBE, PROBE, "no-restricted-syntax");

  assert.deepEqual(
    await lint(
      LOWER_PROBE,
      'import type { LowerContext } from "./context";\nimport type { CompiledBlock } from "./types";\nimport { AstStatIf } from "../typecheck/luau/Ast";\nimport { Location } from "../typecheck/luau/Location";\nimport { readLuauBlock } from "../typecheck/bridge/readLuauAst";\nimport { LuauDocumentCache } from "../typecheck/bridge/luauDocumentCache";\nimport { isReadLuau } from "../typecheck/bridge/LuauUnitNodes";\nimport { closureReadingErrors } from "../typecheck/bridge/closureReading";\nimport { luauStatementErrors } from "../typecheck/bridge/luauStatementError";\nimport { syntaxErrorEnd } from "../typecheck/bridge/syntaxErrorRange";\nimport { readDirective } from "../syntax/directives";\nimport { withMessageLines } from "../diagnostics/compilerDiagnostics";\nexport type T = [LowerContext, CompiledBlock];\nexport const probe = [AstStatIf, Location, readLuauBlock, LuauDocumentCache, isReadLuau, closureReadingErrors, luauStatementErrors, syntaxErrorEnd, readDirective, withMessageLines];\n',
    ),
    [],
  );
  assert.deepEqual(
    await lint(
      LOWER_DEEP_PROBE,
      'import type { LowerContext } from "../context";\nimport { lower } from "..";\nimport { AstExpr } from "../../typecheck/luau/Ast";\nexport type C = LowerContext;\nexport const probe = [lower, AstExpr];\n',
    ),
    [],
  );
  assert.deepEqual(
    await lint(
      LOWER_DEPTH3_PROBE,
      'import type { LowerContext } from "../../context";\nimport { lower } from "../..";\nimport { AstExpr } from "../../../typecheck/luau/Ast";\nexport type C = LowerContext;\nexport const probe = [lower, AstExpr];\n',
    ),
    [],
  );
});

test("compiler/lint refuses SparkdownCompiler, documents, lower, morph, pipeline stages, inkjs and compiler root barrel in every import form", async () => {
  const LINT_PROBE = "packages/sparkdown/src/compiler/lint/probe.ts";
  const LINT_DEEP_PROBE = "packages/sparkdown/src/compiler/lint/sub/probe.ts";
  for (const spec of [
    "../SparkdownCompiler",
    "../CompileSessionTracker",
    "../compiledPrelude",
    "..",
    "../index",
    "@impower/sparkdown/src/compiler",
    "../documents/SparkdownDocument",
    "../lower/lower",
    "../morph/validateMorph",
    "../workspace/CompilerWorkspace",
    "../story/StoryAssembler",
    "../context/IncrementalContextBuilder",
    "../materialize/ProgramMaterializer",
    "../validators/registry",
    "../inspector/DefinitionInspectorService",
    "../../inkjs/engine/Story",
    "../../program/ProgramResolver",
    "../../program/ChunkStore",
  ]) {
    for (const code of IMPORT_FORMS(spec)) {
      const messages = await lint(LINT_PROBE, code);
      assert.equal(messages.length, 1, `${spec} (${code}): ${messages.join("; ")}`);
      assert.ok(messages[0].startsWith("no-restricted-syntax: "), messages[0]);
      assert.match(messages[0], /packages\/sparkdown\/src\/compiler\/lint/);
    }
  }
  for (const spec of ["../..", "../../SparkdownCompiler", "../../documents/SparkdownDocument"]) {
    const messages = await lint(LINT_DEEP_PROBE, `import { probe } from "${spec}";\nexport const p = probe;\n`);
    assert.equal(messages.length, 1, `${spec}: ${messages.join("; ")}`);
    assert.match(messages[0], /packages\/sparkdown\/src\/compiler\/lint/);
  }
  const disabled = await lint(
    LINT_PROBE,
    '// eslint-disable-next-line no-restricted-syntax\nimport { SparkdownCompiler } from "../SparkdownCompiler";\nexport const c = SparkdownCompiler;\n',
  );
  assert.equal(disabled.length, 1, disabled.join("; "));
  await assertRefused(LINT_PROBE, PROBE, "no-restricted-syntax");
  assert.deepEqual(
    await lint(
      LINT_PROBE,
      'import type { SparkDiagnostic } from "../types/diagnosticTypes";\nimport { AstStatBlock } from "../typecheck/luau/Ast";\nimport { readLuauStatements } from "../typecheck/bridge/readLuauAst";\nexport type D = SparkDiagnostic;\nexport const probe = [AstStatBlock, readLuauStatements];\n',
    ),
    [],
  );
});

test("compiler/morph refuses SparkdownCompiler, documents, lint, typecheck, pipeline stages and compiler root barrel while allowing lower/context and pure morph helpers", async () => {
  const MORPH_PROBE = "packages/sparkdown/src/compiler/morph/probe.ts";
  const MORPH_DEEP_PROBE = "packages/sparkdown/src/compiler/morph/sub/probe.ts";
  for (const spec of [
    "../SparkdownCompiler",
    "../CompileSessionTracker",
    "../compiledPrelude",
    "..",
    "../index",
    "@impower/sparkdown/src/compiler",
    "../documents/SparkdownDocument",
    "../lint/collectLuauLints",
    "../typecheck/luau/Ast",
    "../typecheck/bridge/readLuauAst",
    "../workspace/CompilerWorkspace",
    "../story/StoryAssembler",
    "../context/IncrementalContextBuilder",
    "../materialize/ProgramMaterializer",
    "../validators/registry",
    "../inspector/DefinitionInspectorService",
    "../../inkjs/engine/Story",
    "../../program/ProgramResolver",
    "../../program/ChunkStore",
  ]) {
    for (const code of IMPORT_FORMS(spec)) {
      const messages = await lint(MORPH_PROBE, code);
      assert.equal(messages.length, 1, `${spec} (${code}): ${messages.join("; ")}`);
      assert.ok(messages[0].startsWith("no-restricted-syntax: "), messages[0]);
      assert.match(messages[0], /packages\/sparkdown\/src\/compiler\/morph/);
    }
  }
  for (const spec of ["../..", "../../SparkdownCompiler", "../../story/variableLiterals"]) {
    const messages = await lint(MORPH_DEEP_PROBE, `import { probe } from "${spec}";\nexport const p = probe;\n`);
    assert.equal(messages.length, 1, `${spec}: ${messages.join("; ")}`);
    assert.match(messages[0], /packages\/sparkdown\/src\/compiler\/morph/);
  }
  const disabled = await lint(
    MORPH_PROBE,
    '// eslint-disable-next-line no-restricted-syntax\nimport { SparkdownCompiler } from "../SparkdownCompiler";\nexport const c = SparkdownCompiler;\n',
  );
  assert.equal(disabled.length, 1, disabled.join("; "));
  await assertRefused(MORPH_PROBE, PROBE, "no-restricted-syntax");
  assert.deepEqual(
    await lint(
      MORPH_PROBE,
      'import type { LowerContext } from "../lower/context";\nimport { readConfigDefine } from "../lower/define/configDefineReading";\nimport { parseLiteral } from "../syntax/literals";\nimport { MORPH_CHANNELS } from "../../morph/channel";\nexport type C = LowerContext;\nexport const probe = [readConfigDefine, parseLiteral, MORPH_CHANNELS];\n',
    ),
    [],
  );
});

test("compiler/typecheck/luau stays strictly isolated to sibling ./ imports in every import form", async () => {
  const LUAU_PROBE = "packages/sparkdown/src/compiler/typecheck/luau/probe.ts";
  for (const spec of [
    "../bridge/readLuauAst",
    "../bridge/SparkdownReading",
    "../index",
    "../../diagnostics/stringDistance",
    "../../SparkdownCompiler",
    "./../bridge/readLuauAst",
    "@lezer/common",
    "@impower/sparkdown/src/compiler/types",
    "node:fs",
  ]) {
    for (const code of IMPORT_FORMS(spec)) {
      const messages = await lint(LUAU_PROBE, code);
      assert.equal(messages.length, 1, `${spec} (${code}): ${messages.join("; ")}`);
      assert.ok(messages[0].startsWith("no-restricted-syntax: "), messages[0]);
      assert.match(messages[0], /packages\/sparkdown\/src\/compiler\/typecheck\/luau/);
    }
  }
  const disabled = await lint(
    LUAU_PROBE,
    '// eslint-disable-next-line no-restricted-syntax\nimport { readLuauBlock } from "../bridge/readLuauAst";\nexport const r = readLuauBlock;\n',
  );
  assert.equal(disabled.length, 1, disabled.join("; "));
  assert.deepEqual(
    await lint(
      LUAU_PROBE,
      'import { AstStatBlock } from "./Ast";\nimport { editDistance } from "./StringUtils";\nimport builtin from "./definitions/builtin.json";\nexport const probe = [AstStatBlock, editDistance, builtin];\n',
    ),
    [],
  );
});

test("compiler/typecheck/bridge refuses SparkdownCompiler, documents, lower, lint, morph, pipeline stages and compiler root barrel while allowing typecheck/luau, types, syntax and diagnostics", async () => {
  const BRIDGE_PROBE = "packages/sparkdown/src/compiler/typecheck/bridge/probe.ts";
  const BRIDGE_DEEP_PROBE = "packages/sparkdown/src/compiler/typecheck/bridge/sub/probe.ts";
  for (const spec of [
    "../../SparkdownCompiler",
    "../../CompileSessionTracker",
    "../../compiledPrelude",
    "../..",
    "../../index",
    "@impower/sparkdown/src/compiler",
    "../../documents/SparkdownDocument",
    "../../lower/lower",
    "../../lint/collectLuauLints",
    "../../morph/validateMorph",
    "../../workspace/CompilerWorkspace",
    "../../story/StoryAssembler",
    "../../context/IncrementalContextBuilder",
    "../../materialize/ProgramMaterializer",
    "../../validators/registry",
    "../../inspector/DefinitionInspectorService",
    "../../../inkjs/engine/Story",
    "../../../program/ProgramResolver",
    "../../../program/ChunkStore",
  ]) {
    for (const code of IMPORT_FORMS(spec)) {
      const messages = await lint(BRIDGE_PROBE, code);
      assert.equal(messages.length, 1, `${spec} (${code}): ${messages.join("; ")}`);
      assert.ok(messages[0].startsWith("no-restricted-syntax: "), messages[0]);
      assert.match(messages[0], /packages\/sparkdown\/src\/compiler\/typecheck\/bridge/);
    }
  }
  for (const spec of ["../../..", "../../../SparkdownCompiler", "../../../workspace/CompilerWorkspace"]) {
    const messages = await lint(BRIDGE_DEEP_PROBE, `import { probe } from "${spec}";\nexport const p = probe;\n`);
    assert.equal(messages.length, 1, `${spec}: ${messages.join("; ")}`);
    assert.match(messages[0], /packages\/sparkdown\/src\/compiler\/typecheck\/bridge/);
  }
  const disabled = await lint(
    BRIDGE_PROBE,
    '// eslint-disable-next-line no-restricted-syntax\nimport { SparkdownCompiler } from "../../SparkdownCompiler";\nexport const c = SparkdownCompiler;\n',
  );
  assert.equal(disabled.length, 1, disabled.join("; "));
  await assertRefused(BRIDGE_PROBE, PROBE, "no-restricted-syntax");
  assert.deepEqual(
    await lint(
      BRIDGE_PROBE,
      'import type { SyntaxNode } from "@lezer/common";\nimport { AstStatBlock } from "../luau/Ast";\nimport { findChildByName } from "../../syntax/cstTraversal";\nimport { withMessageLines } from "../../diagnostics/compilerDiagnostics";\nimport type { SparkDiagnostic } from "../../types/diagnosticTypes";\nexport type T = [SyntaxNode, SparkDiagnostic];\nexport const probe = [AstStatBlock, findChildByName, withMessageLines];\n',
    ),
    [],
  );

  const TYPECHECK_SHALLOW_PROBE = "packages/sparkdown/src/compiler/typecheck/index.ts";
  for (const spec of [
    "../SparkdownCompiler",
    "..",
    "../index",
    "@impower/sparkdown/src/compiler",
    "../documents/SparkdownDocument",
    "../lower/lower",
    "../lint/collectLuauLints",
    "../morph/validateMorph",
    "../workspace/CompilerWorkspace",
    "../validators/registry",
  ]) {
    for (const code of IMPORT_FORMS(spec)) {
      const messages = await lint(TYPECHECK_SHALLOW_PROBE, code);
      assert.equal(messages.length, 1, `${spec} (${code}): ${messages.join("; ")}`);
      assert.ok(messages[0].startsWith("no-restricted-syntax: "), messages[0]);
      assert.match(messages[0], /packages\/sparkdown\/src\/compiler\/typecheck\/bridge/);
    }
  }
  assert.deepEqual(
    await lint(
      TYPECHECK_SHALLOW_PROBE,
      'export { AstExpr } from "./luau/Ast";\nexport { readLuauTrivia } from "./bridge/readLuauAst";\n',
    ),
    [],
  );

  const TYPECHECK_OTHER_SUBDIR_PROBE = "packages/sparkdown/src/compiler/typecheck/other/probe.ts";
  for (const spec of ["../../SparkdownCompiler", "../..", "../../documents/SparkdownDocument", "../../workspace/CompilerWorkspace"]) {
    const messages = await lint(TYPECHECK_OTHER_SUBDIR_PROBE, `import { probe } from "${spec}";\nexport const p = probe;\n`);
    assert.equal(messages.length, 1, `${spec}: ${messages.join("; ")}`);
    assert.match(messages[0], /packages\/sparkdown\/src\/compiler\/typecheck\/bridge/);
  }
});

const GAME_CORE = "packages/spark-engine/src/game/core";

const GAME_COLLABORATORS = [
  "program/ProgramView.ts",
  "program/probe.ts",
  "route/PreviewRoutePresenter.ts",
  "route/RoutePlanner.ts",
  "route/nested/probe.ts",
  "execution/RunHistoryController.ts",
  "execution/StoryRunner.ts",
  "execution/nested/probe.ts",
  "saves/SaveValueEditor.ts",
  "saves/GameSaveStore.ts",
  "saves/probe.ts",
  "preview/GamePreviewController.ts",
  "preview/nested/probe.ts",
  "debug/BreakpointRegistry.ts",
  "debug/DebugInspector.ts",
];

const GAME_PURE_COLLABORATORS = ["route/PreviewRoutePresenter.ts", "saves/SaveValueEditor.ts"];

test("no file of the game's core can import the VM's implementation in any import form", async () => {
  for (const name of [
    "classes/Game.ts",
    "classes/GameSurface.ts",
    "classes/gameCollaborators.ts",
    "classes/gameContext.ts",
    "classes/RuntimeState.ts",
    "classes/messages/probe.ts",
    "utils/instructionPlaces.ts",
    "types/probe.ts",
    ...GAME_COLLABORATORS,
  ]) {
    const file = `${GAME_CORE}/${name}`;
    for (const spec of [
      "@impower/sparkdown/src/ts-vm",
      "@impower/sparkdown/src/ts-vm/ProgramStory",
      "../../../../../sparkdown/src/ts-vm/storyVm/StoryVm.ts",
    ]) {
      for (const code of IMPORT_FORMS(spec)) {
        const messages = await lint(file, code);
        assert.equal(messages.length, 1, `${file} (${spec}): ${messages.join("; ")}`);
        assert.match(messages[0], /^no-restricted-syntax: Files under .*game\/core reach the story through the VM's surface/);
      }
    }
    await assertRefused(file, PROBE, "no-restricted-syntax");
  }
});

test("game collaborators cannot import the game or the files it is wired from in any import form", async () => {
  for (const name of GAME_COLLABORATORS) {
    const file = `${GAME_CORE}/${name}`;
    for (const spec of [
      "../classes/Game",
      "../classes/Game.ts",
      "@impower/spark-engine/src/game/core/classes/Game",
      "../classes/GameSurface",
      "../classes/GameSurface.ts",
      "../classes/gameCollaborators",
      "../classes/gameCollaborators.ts",
    ]) {
      for (const code of [
        ...IMPORT_FORMS(spec),
        `// eslint-disable-next-line no-restricted-syntax\nimport type { Game } from "${spec}";\nexport type G = Game;\n`,
      ]) {
        const messages = await lint(file, code);
        assert.equal(messages.length, 1, `${file} (${spec}): ${messages.join("; ")}`);
        assert.match(messages[0], /^no-restricted-syntax: .*core\/\{program,execution,route,saves,preview,debug\}/);
      }
    }
    await assertRefused(file, PROBE, "no-restricted-syntax");
    assert.deepEqual(
      await lint(
        file,
        'import type { Vm } from "@impower/sparkdown/src/vm";\nimport type { GameContext } from "../types/GameContext";\nimport type { ProgramView } from "../program/ProgramView";\nexport type P = [Vm, GameContext, ProgramView];\n',
      ),
      [],
    );
  }
});

test("the preview route presenter and the save value editor cannot import Connection, Module or message classes", async () => {
  const specs = [
    "../classes/Connection",
    "../classes/Connection.ts",
    "../classes/Module",
    "../../modules/DEFAULT_MODULES",
    "../../modules/ui/classes/UIModule",
    "../../modules/ui/classes/messages/BeatMessage",
    "../../modules/ui/classes/messages/BeatMessage.ts",
    "../classes/messages/GameExecutedMessage",
    "@impower/spark-engine/src/game/core/classes/Connection",
    "@impower/jsonrpc/src/common/types/Message",
  ];
  for (const name of GAME_PURE_COLLABORATORS) {
    const file = `${GAME_CORE}/${name}`;
    for (const spec of specs) {
      for (const code of IMPORT_FORMS(spec)) {
        const messages = await lint(file, code);
        assert.equal(messages.length, 1, `${file} (${spec}): ${messages.join("; ")}`);
        assert.match(messages[0], /^no-restricted-syntax: PreviewRoutePresenter\.ts and SaveValueEditor\.ts/);
      }
    }
  }
});

const GAME_COORDINATORS = ["Game", "GameSurface", "gameCollaborators", "gameContext"].map((name) => `${GAME_CORE}/classes/${name}.ts`);

test("the game and the files it is wired from cannot import the route, save value, breakpoint and position helpers its collaborators own", async () => {
  const message = /^no-restricted-syntax: Game\.ts, GameSurface\.ts, gameCollaborators\.ts and gameContext\.ts coordinate the collaborators/;
  for (const file of GAME_COORDINATORS) {
    for (const spec of [
      "../route/routeResumePoints",
      "../utils/listedSaveValues",
      "../utils/listedSaveValues.ts",
      "../utils/startingValueListing",
      "../utils/programBreakpoints",
      "../utils/storyPositions",
      "./planRoute",
      "./planRouteFallback",
      "./routeResume",
    ]) {
      for (const code of [
        ...IMPORT_FORMS(spec),
        `// eslint-disable-next-line no-restricted-syntax\nimport { probe } from "${spec}";\nexport const p = probe;\n`,
      ]) {
        const messages = await lint(file, code);
        assert.equal(messages.length, 1, `${file} (${spec}): ${messages.join("; ")}`);
        assert.match(messages[0], message);
      }
    }
    for (const symbol of ["planRoute", "planRouteFallback"]) {
      for (const code of [
        `import { ${symbol} } from "@impower/sparkdown/src/route";\nexport const plan = ${symbol};\n`,
        `import { ${symbol} as plan } from "@impower/sparkdown/src/route";\nexport { plan };\n`,
        `export { ${symbol} } from "@impower/sparkdown/src/route";\n`,
        `export type T = import("@impower/sparkdown/src/route").${symbol};\n`,
      ]) {
        const messages = await lint(file, code);
        assert.equal(messages.length, 1, `${file}: ${messages.join("; ")}`);
        assert.match(messages[0], message);
      }
    }
    await assertRefused(file, PROBE, "no-restricted-syntax");
    assert.deepEqual(
      await lint(
        file,
        'import type { RoutePlan } from "@impower/sparkdown/src/route";\nimport { RoutePlanner } from "../route/RoutePlanner";\nexport type P = [RoutePlan, RoutePlanner];\n',
      ),
      [],
    );
  }
});

test("Game and the files it is wired from pass the size limits without a baseline entry", async () => {
  const files = GAME_COORDINATORS;
  const results = await eslint().lintFiles(files);
  assert.equal(results.length, files.length);
  assert.deepEqual(
    results.flatMap((result) =>
      result.messages.map((m) => `${path.relative(ROOT, result.filePath)}:${m.line}: ${m.message}`),
    ),
    [],
  );
  assert.deepEqual(Object.keys(readBaseline()).filter((file) => files.includes(file)), []);
});

test("the game's collaborators hold to their boundaries and need no size limits baseline entry", async () => {
  const results = await eslint().lintFiles([`${GAME_CORE}/{program,execution,route,saves,preview,debug}/**/*.ts`]);
  const violations = results.flatMap((result) =>
    result.messages.map((m) => `${path.relative(ROOT, result.filePath)}:${m.line}: ${m.ruleId}: ${m.message}`),
  );
  assert.ok(results.length >= 23, `only ${results.length} game collaborator files linted`);
  assert.deepEqual(violations, []);
  const listed = Object.keys(readBaseline()).filter((file) =>
    ["program", "execution", "route", "saves", "preview", "debug"].some((folder) => file.startsWith(`${GAME_CORE}/${folder}/`)),
  );
  assert.deepEqual(listed, []);
});

const VITEST_RETRY_TEST_FILES = [
  "packages/sparkdown/test/compiler/probe.test.ts",
  "packages/sparkdown/test/compiler/probe.spec.tsx",
  "packages/sparkdown/src/compiler/validators/probe.test.ts",
  "packages/impower-ui/test/components/probe.test.tsx",
  "packages/spark-debug-adapter/test/probe.test.ts",
  "packages/spark-engine/src/game/modules/audio/catalog/probe.test.ts",
  "impower-dev/test/workspace/probe.test.ts",
  "impower-dev/test/components/probe.test.tsx",
  "impower-dev/src/modules/spark-editor/components/probe/Probe.test.tsx",
  "vscode-sparkdown/test/probe.test.ts",
];

const VITEST_RETRY_CONFIG_FILES = [
  "packages/sparkdown/vitest.config.ts",
  "packages/impower-ui/vitest.config.ts",
  "packages/spark-debug-adapter/vitest.config.ts",
  "impower-dev/vitest.config.mts",
  "vitest.workspace.ts",
];

const assertVitestRetryRefused = async (relativePath, code) => {
  const messages = await lint(relativePath, code);
  assert.equal(messages.length, 1, `${relativePath} (${code}): ${messages.join("; ")}`);
  assert.ok(messages[0].startsWith("no-restricted-syntax: "), messages[0]);
  assert.match(messages[0], /Vitest test-level retries are forbidden/);
};

test("Vitest test, it, describe, suite and vi.setConfig retry options fail across test files while preserving domain boundaries and the corpusRecorder exemption", async () => {
  const forbiddenTestForms = [
    'import { test } from "vitest";\ntest("flaky", { retry: 2 }, () => {});\n',
    'import { it } from "vitest";\nit("flaky", { "retry": 1 }, () => {});\n',
    'import { describe } from "vitest";\ndescribe("flaky suite", { retry: 3 }, () => {});\n',
    'import { suite } from "vitest";\nsuite("flaky suite", { retry: 1, timeout: 1000 }, () => {});\n',
    'import { test } from "vitest";\ntest.skip("flaky", { retry: 2 }, () => {});\n',
    'import { it } from "vitest";\nit.concurrent("flaky", { retry: 2 }, async () => {});\n',
    'import { describe } from "vitest";\ndescribe.sequential("flaky", { retry: 1 }, () => {});\n',
    'import { test } from "vitest";\ntest.skipIf(false)("flaky", { retry: 1 }, () => {});\n',
    'import { it } from "vitest";\nit.each([1, 2])("case %i", { retry: 2 }, () => {});\n',
    'import { describe } from "vitest";\ndescribe.for([1])("suite %i", { retry: 1 }, () => {});\n',
    'import { test } from "vitest";\nconst retry = 2;\ntest("shorthand", { retry }, () => {});\n',
    'import { vi } from "vitest";\nvi.setConfig({ retry: 2 });\n',
    'import { vi } from "vitest";\nvi.setConfig({ testTimeout: 60_000, "retry": 1 });\n',
    'import { vitest } from "vitest";\nvitest.setConfig({ retry: 1 });\n',
    'import { test } from "vitest";\n// eslint-disable-next-line no-restricted-syntax\ntest("inline disable", { retry: 1 }, () => {});\n',
  ];
  for (const file of VITEST_RETRY_TEST_FILES) {
    for (const code of forbiddenTestForms) {
      await assertVitestRetryRefused(file, code);
    }
  }

  await assertRefused(
    "packages/sparkdown/test/corpus/corpusRecorder.test.ts",
    PROBE,
    "no-restricted-syntax",
  );
  assert.deepEqual(
    await lint(
      "packages/sparkdown/test/corpus/corpusRecorder.test.ts",
      'import { test } from "vitest";\ntest("recorder multi-attempt exclusion", { retry: 1 }, () => {});\n',
    ),
    [],
  );

  const debugAdapterDual = await lint(
    "packages/spark-debug-adapter/test/probe.test.ts",
    'import fs from "node:fs";\nimport { test } from "vitest";\nexport const p = fs;\ntest("flaky", { retry: 1 }, () => {});\n',
  );
  assert.equal(debugAdapterDual.length, 2, debugAdapterDual.join("; "));
  assert.ok(debugAdapterDual.some((m) => /packages\/spark-debug-adapter runs in a browser page/.test(m)));
  assert.ok(debugAdapterDual.some((m) => /Vitest test-level retries are forbidden/.test(m)));

  const impowerDevDual = await lint(
    "impower-dev/src/modules/spark-editor/components/probe/Probe.test.tsx",
    'import { test } from "vitest";\nexport const Probe = () => <button />;\ntest("flaky", { retry: 1 }, () => {});\n',
  );
  assert.equal(impowerDevDual.length, 2, impowerDevDual.join("; "));
  assert.ok(impowerDevDual.some((m) => /Render buttons, dialogs and menus only inside packages\/impower-ui/.test(m)));
  assert.ok(impowerDevDual.some((m) => /Vitest test-level retries are forbidden/.test(m)));

  const validatorDual = await lint(
    "packages/sparkdown/src/compiler/validators/probe.test.ts",
    'import { SparkdownCompiler } from "../SparkdownCompiler";\nimport { test } from "vitest";\nexport const c = SparkdownCompiler;\ntest("flaky", { retry: 1 }, () => {});\n',
  );
  assert.equal(validatorDual.length, 2, validatorDual.join("; "));
  assert.ok(validatorDual.some((m) => /reaches the project only through the ProjectReadView/.test(m)));
  assert.ok(validatorDual.some((m) => /Vitest test-level retries are forbidden/.test(m)));
});

test("Vitest config files refuse test.retry in object literals and assignments", async () => {
  const forbiddenConfigForms = [
    'import { defineConfig } from "vitest/config";\nexport default defineConfig({ test: { retry: 2 } });\n',
    'import { defineConfig } from "vitest/config";\nexport default defineConfig({ "test": { "retry": 1 } });\n',
    'export default { test: { include: ["test/**/*.test.ts"], retry: 3 } };\n',
    'import { defineProject } from "vitest/config";\nexport default defineProject({ test: { retry: 1 } });\n',
    'const config = { test: {} as Record<string, unknown> };\nconfig.test.retry = 2;\nexport default config;\n',
    'const test = {} as Record<string, unknown>;\ntest["retry"] = 1;\nexport default { test };\n',
    'import { defineConfig } from "vitest/config";\n// eslint-disable-next-line no-restricted-syntax\nexport default defineConfig({ test: { retry: 1 } });\n',
  ];
  for (const file of VITEST_RETRY_CONFIG_FILES) {
    for (const code of forbiddenConfigForms) {
      await assertVitestRetryRefused(file, code);
    }
  }
});

test("valid Vitest timeouts, timers, and domain objects carrying a retry property pass without false positives", async () => {
  const validTestForms = [
    'import { test, vi } from "vitest";\nvi.setConfig({ testTimeout: 60_000 });\ntest("timeout option", { timeout: 10_000 }, () => {});\n',
    'import { test, expect, vi } from "vitest";\ntest("fake timers", () => {\n  vi.useFakeTimers();\n  setTimeout(() => {}, 50);\n  expect(Date.now()).toBeGreaterThan(0);\n});\n',
    'import { test, expect } from "vitest";\nconst helper = (label: string, opts: { retry: number }) => ({ label, ...opts });\ntest("domain retry object", () => {\n  const state = { retry: 1 };\n  expect(helper("deliver", { retry: 2 }).retry).toBe(2);\n  expect(state.retry).toBe(1);\n});\n',
  ];
  for (const file of VITEST_RETRY_TEST_FILES) {
    for (const code of validTestForms) {
      assert.deepEqual(await lint(file, code), [], `${file}: ${code}`);
    }
  }
  for (const file of VITEST_RETRY_CONFIG_FILES) {
    assert.deepEqual(
      await lint(
        file,
        'import { defineConfig } from "vitest/config";\nexport default defineConfig({ test: { testTimeout: 30_000, hookTimeout: 30_000 } });\n',
      ),
      [],
      file,
    );
  }
  assert.deepEqual(
    await lint(
      "impower-dev/src/modules/spark-editor/workspace/probe.ts",
      'export const send = (opts: { retry: boolean }) => opts.retry;\nexport const call = () => send({ retry: true });\n',
    ),
    [],
  );
});

const linesOfCode = (count) =>
  `${Array.from({ length: count }, (_, i) => `export const v${i} = ${i};`).join("\n\n// note\n")}\n`;

const functionOfLines = (count) =>
  `export function big(): number {\n${Array.from({ length: count - 3 }, (_, i) => `  const x${i} = ${i};`).join("\n\n")}\n  return x0;\n}\n`;

const functionOfComplexity = (count) =>
  `export function branchy(n: number): number {\n${Array.from({ length: count - 1 }, (_, i) => `  if (n === ${i}) return ${i};`).join("\n")}\n  return -1;\n}\n`;

const functionOfParams = (count) =>
  `export const many = (${Array.from({ length: count }, (_, i) => `a${i}: number`).join(", ")}) => a0;\n`;

const SIZE_LIMIT_CASES = [
  ["max-lines", linesOfCode, 900],
  ["max-lines-per-function", functionOfLines, 100],
  ["complexity", functionOfComplexity, 25],
  ["max-params", functionOfParams, 7],
];

test("a new file in the sparkdown, spark-engine or spark-web-player source is refused over any size limit, and an inline disable cannot lift one", async () => {
  for (const file of [
    "packages/sparkdown/src/probe.ts",
    "packages/sparkdown/src/program/probe.ts",
    "packages/spark-engine/src/game/core/classes/probe.ts",
    "packages/spark-engine/src/game/modules/ui/classes/probe.tsx",
    "packages/spark-web-player/src/app/probe.ts",
  ]) {
    for (const [rule, code, limit] of SIZE_LIMIT_CASES) {
      assert.deepEqual(await lint(file, code(limit)), [], `${file}: ${rule} at ${limit}`);
      for (const source of [
        code(limit + 1),
        `/* eslint-disable */\n${code(limit + 1)}`,
        `// eslint-disable-next-line ${rule}\n${code(limit + 1)}`,
      ]) {
        const messages = await lint(file, source);
        assert.equal(messages.length, 1, `${file}: ${rule}: ${messages.join("; ")}`);
        assert.ok(messages[0].startsWith(`${rule}: `), messages[0]);
      }
    }
  }
});

test("the TypeScript story VM, ported and generated sources, and tests are exempt from the size limits", async () => {
  for (const file of [
    "packages/sparkdown/src/ts-vm/probe.ts",
    "packages/sparkdown/src/ts-vm/nested/probe.ts",
    "packages/sparkdown/src/inkjs/compiler/probe.ts",
    "packages/sparkdown/src/compiler/typecheck/luau/probe.ts",
    "packages/spark-web-player/src/vendor/probe.ts",
    "packages/spark-engine/src/game/modules/audio/constants/MIDI_POLYPHONIC_OSCILLATORS.ts",
    "packages/sparkdown/test/probe.test.ts",
    "packages/spark-engine/test/probe.test.ts",
  ]) {
    for (const [rule, code, limit] of SIZE_LIMIT_CASES) {
      assert.deepEqual(await lint(file, code(limit + 1)), [], `${file}: ${rule}`);
    }
  }
});

test("a file in the size limits baseline is held to its own ceilings", async () => {
  const baseline = readBaseline();
  for (const [rule, code] of SIZE_LIMIT_CASES) {
    const entry = Object.entries(baseline).find(([, limits]) => limits[rule]);
    if (!entry) {
      continue;
    }
    const [file, limits] = entry;
    const refused = async (count) =>
      (await lint(file, code(count))).some((m) => m.startsWith(`${rule}: `));
    assert.equal(await refused(limits[rule]), false, `${file}: ${rule} at its ceiling`);
    assert.equal(await refused(limits[rule] + 1), true, `${file}: ${rule} over its ceiling`);
  }
});

test("every size limits baseline entry names only size limits, and an out-of-date one is printed as a warning", async () => {
  const baseline = readBaseline();
  assert.deepEqual(baselineErrors(baseline), []);
  const warnings = baselineWarnings(
    baseline,
    await measureOverLimit(ROOT),
    await measureBaselineFiles(baseline, ROOT),
    ROOT,
  );
  for (const warning of warnings) {
    console.log(warningLine(warning, process.env.GITHUB_ACTIONS === "true"));
  }
});

test("a size limits baseline entry that names a rule which is not a size limit is an error, whether or not its file exists", () => {
  for (const file of ["packages/spark-engine/src/game/core/classes/Game.ts", "packages/spark-engine/src/missing.ts"]) {
    assert.deepEqual(baselineErrors({ [file]: { "max-lines": 1000, "max-depth": 9 } }), [
      `${file} names max-depth, which is not a size limit`,
    ]);
  }
  assert.deepEqual(baselineErrors({ "packages/spark-engine/src/missing.ts": { "max-lines": 1000 } }), []);
});

test("a size limits baseline entry is warned about for a missing file, a count now within its limit, an exempt file and a loose max-lines ceiling", () => {
  const file = "packages/spark-engine/src/game/core/classes/Game.ts";
  const exempt = "packages/sparkdown/src/ts-vm/CallStack.ts";
  const overLimit = { [file]: { "max-lines": 1000, complexity: 40 } };
  const counts = {
    [file]: { "max-lines": 1000, "max-lines-per-function": 80, complexity: 40, "max-params": 6 },
    [exempt]: { "max-lines": 950 },
  };
  const warnings = (baseline) => baselineWarnings(baseline, overLimit, counts, ROOT);

  assert.deepEqual(warnings({ [file]: { "max-lines": 1030, complexity: 40 } }), []);

  for (const [baseline, message] of [
    [
      { "packages/spark-engine/src/missing.ts": { "max-lines": 1000, complexity: 40 } },
      "packages/spark-engine/src/missing.ts does not exist, but has ceilings in the size limits baseline (max-lines 1000, complexity 40).",
    ],
    [{ [file]: { "max-params": 9 } }, `${file} has a max-params ceiling of 9 and a count of 6: within the default limit of 7.`],
    [
      { [file]: { "max-lines-per-function": 120 } },
      `${file} has a max-lines-per-function ceiling of 120 and 80 lines: within the default limit of 100.`,
    ],
    [{ [exempt]: { "max-lines": 960 } }, `${exempt} has a max-lines ceiling of 960 and 950 lines: the file is exempt from the size limits.`],
    [{ [file]: { "max-lines": 1031 } }, `${file} has a max-lines ceiling of 1031 and 1000 lines: more than 30 lines below the ceiling.`],
  ]) {
    assert.deepEqual(warnings(baseline), [`${message} Run "npm run lint:size-baseline" and commit the result.`]);
  }
});

test("the files in a size limits baseline are measured whether they are over a limit, within every limit, exempt or gone", async () => {
  const within = "packages/spark-engine/src/game/core/classes/Game.ts";
  const exempt = "packages/sparkdown/src/ts-vm/CallStack.ts";
  const counts = await measureBaselineFiles({ [within]: {}, [exempt]: {}, "packages/spark-engine/src/missing.ts": {} }, ROOT);
  assert.deepEqual(Object.keys(counts).sort(), [within, exempt].sort());
  assert.ok(counts[within]["max-lines"] > 0 && counts[within]["max-lines"] <= 900);
  assert.ok(counts[exempt]["max-lines"] > 0);
  assert.deepEqual(await measureBaselineFiles({}, ROOT), {});
});

test("a size limits baseline warning is an annotation in GitHub Actions and plain text elsewhere", () => {
  assert.equal(warningLine("a.ts is stale", true), "::warning file=scripts/size-limits-baseline.json::a.ts is stale");
  assert.equal(warningLine("a.ts is stale", false), "warning: a.ts is stale");
});

test("updating the size limits baseline lowers and drops ceilings but never raises or adds one", () => {
  const baseline = {
    "a.ts": { "max-lines": 2000, complexity: 50 },
    "b.ts": { "max-lines": 1000, "max-params": 9 },
    "gone.ts": { "max-lines": 1200 },
  };
  const measured = {
    "a.ts": { "max-lines": 1500, complexity: 60 },
    "b.ts": { "max-params": 8 },
    "new.ts": { "max-lines-per-function": 150 },
  };
  const tightened = tightenBaseline(baseline, measured);
  assert.deepEqual(tightened, {
    "a.ts": { "max-lines": 1515, complexity: 50 },
    "b.ts": { "max-params": 8 },
  });
  assert.deepEqual(uncoveredCounts(tightened, measured), [
    "a.ts: complexity is 60, limit 50",
    "new.ts: max-lines-per-function is 150, limit 100",
  ]);
  assert.deepEqual(tightenBaseline(tightened, measured), tightened);
});

const TRAVERSAL_FILE = "packages/sparkdown/src/compiler/syntax/cstTraversal.ts";

const RAW_STATEMENT_READS = [
  "for (let node = tree.topNode.firstChild; node; node = node.nextSibling) read(node);",
  "const { topNode } = tree;",
  "if (node.parent?.type.isTop) read(node);",
  'if (node.name === "LuauEndKeyword" && !node.parent?.parent) read(node);',
  "while (statement.parent?.parent) statement = statement.parent;",
  "for (let parent = statement.parent; parent?.parent; parent = parent.parent) read(parent);",
  "if (block.parent.parent) read(block);",
  "if (block.parent!.parent === null) read(block);",
  'if (node.parent?.name === "sparkdown") read(node);',
  'const name = node.name; if (name === "sparkdown") read(node);',
];

test("only cstTraversal.ts reads the script's statements from the root of the syntax tree", async () => {
  for (const code of RAW_STATEMENT_READS) {
    for (const file of [
      "packages/sparkdown/src/compiler/SparkdownCompiler.ts",
      "packages/sparkdown/src/compiler/diagnostics/probe.ts",
      "packages/sparkdown/src/compiler/documents/annotators/validation/probe.ts",
      "packages/sparkdown/src/compiler/lower/lowerers/probe.ts",
      "packages/sparkdown/src/compiler/messages/probe.ts",
      "packages/sparkdown/src/compiler/syntax/probe.ts",
      "packages/sparkdown/src/compiler/typecheck/bridge/probe.ts",
      "packages/sparkdown/src/compiler/validators/probe.ts",
      "packages/sparkdown/src/compiler/validators/script/probe.ts",
      "packages/sparkdown/src/compiler/workspace/probe.ts",
    ]) {
      const messages = await lint(file, `${code}\n`);
      assert.equal(messages.length, 1, `${file} (${code}): ${messages.join("; ")}`);
      assert.match(messages[0], /^no-restricted-syntax: .*syntax\/cstTraversal\.ts/);
    }
    assert.deepEqual(await lint(TRAVERSAL_FILE, `${code}\n`), [], code);
    assert.deepEqual(await lint("packages/sparkdown/test/compiler/probe.test.ts", `${code}\n`), [], code);
  }
  const [route] = await lint(TRAVERSAL_FILE, 'import { lower } from "../lower/lower";\nexport const probe = lower;\n');
  assert.match(route, /packages\/sparkdown\/src\/compiler\/syntax/);
});

test("a compiler file may climb to the root, read a grandparent and use another isTop", async () => {
  for (const code of [
    "let root = node; while (root.parent) root = root.parent;",
    "for (let parent = node.parent; parent; parent = parent.parent) read(parent);",
    'if (node.parent?.parent?.name === "Tags_begin") read(node);',
    "const property = holder ? holder.parent?.parent : null;",
    "if (functions.isTop) read(functions);",
    'if (token.kind === "sparkdown") read(token);',
  ]) {
    assert.deepEqual(await lint("packages/sparkdown/src/compiler/syntax/probe.ts", `${code}\n`), [], code);
  }
});

const TABLE_IMPORT = 'import { defineDiagnostics } from "../../diagnostics/defineDiagnostics.ts";';
const TABLE_FILE = "packages/sparkdown/src/compiler/validators/statement/probe.diagnostics.ts";
const CHECK_FILE = "packages/sparkdown/src/compiler/validators/statement/probe.ts";

const tableOf = (entries) => `${TABLE_IMPORT}\nexport default defineDiagnostics(${entries});\n`;

test("a diagnostic table is the default export of a *.diagnostics.ts file", async () => {
  const written = tableOf('{ "unknown-tag": { severity: "warning", text: "Unknown tag `<{{tag}}>`.", example: "<b>", note: "It is here." } }');
  assert.deepEqual(await lint(TABLE_FILE, written), []);
  for (const [file, code] of [
    [CHECK_FILE, written],
    ["packages/sparkdown-language-server/src/classes/probe.ts", written.replace("../../diagnostics/defineDiagnostics.ts", "@impower/sparkdown/src/compiler/diagnostics")],
    [TABLE_FILE, written.replace("export default ", "export const table = ")],
    [TABLE_FILE, written.replace(TABLE_IMPORT, 'import * as helper from "../../diagnostics/defineDiagnostics.ts";').replace("default define", "const table = helper.define")],
  ]) {
    const messages = await lint(file, code);
    assert.equal(messages.length, 1, `${file} (${code}): ${messages.join("; ")}`);
    assert.match(messages[0], /^diagnostics\/table: .*default export of a \*\.diagnostics\.ts file/);
  }
  const [renamed] = await lint(TABLE_FILE, 'import { defineDiagnostics as define } from "../../diagnostics/defineDiagnostics.ts";\nexport default define({});\n');
  assert.match(renamed, /^diagnostics\/table: Import defineDiagnostics under its own name/);
});

test("a diagnostic table is one literal, with no template, concatenation, computed key or spread", async () => {
  for (const entries of [
    '{ "a-b": { severity: "error", text: `Unknown ${name}.` } }',
    '{ "a-b": { severity: "error", text: `Unknown.` } }',
    '{ "a-b": { severity: "error", text: "Unknown " + "tag." } }',
    '{ "a-b": { severity: "error", text: MESSAGE } }',
    '{ "a-b": { severity: "error", text: "Unknown.", example: `${name}` } }',
    '{ "a-b": { severity: "error", text: "Unknown.", ["note"]: "It is here." } }',
    '{ "a-b": { severity: "error", text: "Unknown.", detail: "It is here." } }',
    '{ [CODE]: { severity: "error", text: "Unknown." } }',
    '{ "a-b": entry }',
    "{ ...others }",
    "table",
  ]) {
    const messages = await lint(TABLE_FILE, tableOf(entries));
    assert.equal(messages.length, 1, `${entries}: ${messages.join("; ")}`);
    assert.match(messages[0], /^diagnostics\/table: Write a diagnostic table as one object literal/);
  }
});

test("only the files that bridge Luau and ink import reportUpstream", async () => {
  const source = (from) => `import { reportUpstream } from "${from}";\nexport const probe = reportUpstream("SyntaxError", "error", "Expected 'end'");\n`;
  for (const [file, from] of [
    ["packages/sparkdown/src/compiler/typecheck/bridge/syntaxErrorReport.ts", "../../diagnostics/defineDiagnostics.ts"],
    ["packages/sparkdown/src/compiler/lint/scriptLints.ts", "../diagnostics/defineDiagnostics.ts"],
    ["packages/sparkdown/src/compiler/validators/opaque/definitionValueTypes.ts", "../../diagnostics/defineDiagnostics.ts"],
    ["packages/sparkdown/src/compiler/story/storyDiagnostics.ts", "../diagnostics/defineDiagnostics.ts"],
    ["packages/sparkdown/src/compiler/lower/validation/validateAssignmentValue.ts", "../../diagnostics/defineDiagnostics.ts"],
  ]) {
    assert.deepEqual(await lint(file, source(from)), [], file);
  }
  for (const [file, code] of [
    [CHECK_FILE, source("../../diagnostics/defineDiagnostics.ts")],
    ["packages/sparkdown/src/compiler/validators/opaque/probe.ts", source("../../diagnostics/defineDiagnostics.ts")],
    ["packages/sparkdown/src/compiler/typecheck/bridge/probe.ts", source("../../diagnostics/defineDiagnostics.ts")],
    ["packages/sparkdown/src/compiler/lint/probe.ts", source("../diagnostics/defineDiagnostics.ts")],
    ["packages/sparkdown/src/inkjs/compiler/probe.ts", source("../../compiler/diagnostics/defineDiagnostics.ts")],
    ["packages/sparkdown-language-server/src/utils/probe.ts", source("@impower/sparkdown/src/compiler/diagnostics")],
    [CHECK_FILE, 'import * as helper from "../../diagnostics/defineDiagnostics.ts";\nexport const probe = helper.reportUpstream("SyntaxError", "error", "Expected");\n'],
  ]) {
    const messages = await lint(file, code);
    assert.equal(messages.length, 1, `${file}: ${messages.join("; ")}`);
    assert.match(messages[0], /^diagnostics\/upstream: reportUpstream passes on Luau's and ink's own wording/);
  }
});

const MESSAGE_READS = [
  'export const probe = (d) => d.message === "Stray mark.";',
  'export const probe = (d) => "Stray mark." !== d.message.value;',
  'export const probe = (d) => d.report.message.value.startsWith("Stray");',
  "export const probe = (d) => /stray/.test(d.message);",
  'export const probe = (d) => (typeof d.message === "string" ? d.message : d.message.value).includes("Stray");',
  'export const probe = (d) => d!.message!.value.replace(/Stray/, "");',
  'export const probe = (d) => { const text = d.message; return text.endsWith("mark."); };',
  'export const probe = ({ message: text }) => text === "Stray mark.";',
  'export const probe = ({ message: { value } }) => value === "Stray mark.";',
  'export const probe = (d) => { const { message } = d; return message == "Stray mark."; };',
  'export const probe = (message: string) => message.startsWith("Stray");',
  "const messageOf = ({ message }) => message.value;\nexport const probe = (a, b) => messageOf(a) === messageOf(b);",
  "function messageOf(d) { return d.message; }\nexport const probe = (d, known) => known.has(messageOf(d));",
  'export const probe = (d) => { switch (d.message) { case "Stray mark.": return true; } return false; };',
];

test("only the files that read Luau's wording compare or match a diagnostic's message", async () => {
  for (const code of MESSAGE_READS) {
    for (const file of [CHECK_FILE, "packages/sparkdown/src/morph/probe.ts", "packages/sparkdown-language-server/src/utils/providers/probe.ts"]) {
      const messages = await lint(file, `${code}\n`);
      assert.equal(messages.length, 1, `${file} (${code}): ${messages.join("; ")}`);
      assert.match(messages[0], /^diagnostics\/message: Choose by a diagnostic's code and data\.values/);
    }
    assert.deepEqual(await lint("packages/sparkdown/test/compiler/probe.test.ts", `${code}\n`), [], code);
  }
  for (const file of LUAU_WORDING_FILES) assert.deepEqual(await lint(file, `${MESSAGE_READS[0]}\n`), [], file);
});

test("a compiler file may publish a message, ask whether there is one, and compare codes", async () => {
  for (const code of [
    'export const probe = (d) => (typeof d.message === "string" ? d.message : d.message.value);',
    "export const probe = (d) => d.message === undefined || d.message != null;",
    'export const probe = (d) => d.code === "stray-mark" && d.data.values.mark === "shwo";',
    'export const probe = (message) => message.type === "bake" && message.kind.startsWith("b");',
    "export const probe = (d) => ({ ...d, message: `On line 4: ${d.message.value}` });",
  ]) {
    assert.deepEqual(await lint(CHECK_FILE, `${code}\n`), [], code);
  }
});

test("every file listed as reading Luau's wording reads it", async () => {
  const unlisted = new ESLint({
    cwd: ROOT,
    allowInlineConfig: false,
    overrideConfig: [{ files: LUAU_WORDING_FILES, rules: { "diagnostics/message": "error" } }],
  });
  const results = await unlisted.lintFiles(LUAU_WORDING_FILES);
  assert.equal(results.length, LUAU_WORDING_FILES.length);
  for (const { filePath, messages } of results) assert.ok(messages.some(({ ruleId }) => ruleId === "diagnostics/message"), filePath);
});
