// agent-tooling-timeout-ms: 600000
import "../scripts/fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import os from "node:os";
import { decide } from "../../hooks/policy.mjs";
import { normalize } from "../../hooks/pre-tool-use.mjs";
import { createRequire } from "node:module";
import { classifyComment, judgeComments, loadTypescript, loadYaml, refusedComments, scanComments, stripComments } from "../../hooks/comment-policy.mjs";
import { testShell } from "../../skills/drive-web-editor/redgreen.mjs";
import { ACCOUNT_PULL_METADATA_QUERY } from "../../hooks/typed-issue-hook.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const event = (tool_name, tool_input) => ({ session_id: "policy-test", tool_name, tool_input });

{
  const query = ACCOUNT_PULL_METADATA_QUERY;
  for (const harness of ["claude", "codex"]) for (const tool of ["Bash", "PowerShell"]) {
    const command = `gh api graphql --paginate --slurp -f 'query=${query}'`;
    const request = normalize({ ...event(tool, { command }), cwd: root }, harness);
    assert.equal(decide(request), null, `the normalized ${harness} ${tool} adapter permits account closing-reference metadata`);
    const forbidden = command.replace("nodes { number url }", "nodes { number url body }");
    assert.match(decide(normalize({ ...event(tool, { command: forbidden }), cwd: root }, harness)) ?? "", /GraphQL query.*refused/, `the normalized ${harness} ${tool} adapter refuses issue text`);
  }
}

{
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "scratch-cleanup-"));
  console.log(`Scratch cleanup repository: ${scratch}`);
  const initialized = spawnSync("git", ["init", scratch], { encoding: "utf8", windowsHide: true });
  assert.equal(initialized.status, 0, initialized.stderr);
  const judge = (command, shell) => decide({ kind: "shell", command, shell, cwd: scratch });
  for (const [shell, command] of [
    ["bash", 'rm -rf "$A/copy"'],
    ["powershell", "Remove-Item -LiteralPath $d -Recurse -Force"],
  ]) {
    const reason = judge(command, shell);
    assert.match(reason ?? "", /quoted absolute literal/, "unverifiable scratch targets name the supported literal retry");
    assert.match(reason, /rm -f --/);
    assert.match(reason, /Remove-Item -LiteralPath/);
  }
  const log = path.join(path.dirname(scratch), `${path.basename(scratch)} log.txt`).replaceAll(path.sep, "/");
  fs.writeFileSync(log, "scratch log");
  for (const [shell, command] of [
    ["bash", `rm -f -- '${log}' && time node --version`],
    ["powershell", `Remove-Item -LiteralPath '${log}' -Force; node --version`],
  ]) assert.equal(judge(command, shell), null, "literal single-file cleanup with spaces and a following command passes");
  for (const [shell, command] of [
    ["bash", `rm -rf '${scratch.replaceAll(path.sep, "/")}'`],
    ["powershell", `Remove-Item -LiteralPath '${scratch}' -Recurse -Force`],
  ]) assert.match(judge(command, shell) ?? "", /contains registered checkout/, "a repository under temp stays protected");
}

{
  const checkout = fs.mkdtempSync(path.join(os.tmpdir(), "comment-policy-"));
  const outside = fs.mkdtempSync(path.join(process.env.IMPOWER_SYSTEM_TMPDIR || os.tmpdir(), "comment-policy-outside-"));
  try {
    fs.mkdirSync(path.join(checkout, ".git"));
    fs.mkdirSync(path.join(checkout, ".agents/hooks"), { recursive: true });
    fs.copyFileSync(path.join(root, ".agents/hooks/comment-policy.json"), path.join(checkout, ".agents/hooks/comment-policy.json"));
    fs.writeFileSync(path.join(checkout, "package-lock.json"), JSON.stringify({
      packages: {
        "": { name: "fixture-monorepo" },
        "packages/sparkle": { name: "@impower/sparkle" },
        "packages/spark-engine": { name: "@impower/spark-engine" },
        "node_modules/@impower/sparkle": { resolved: "packages/sparkle", link: true },
        "node_modules/@codemirror/view": { version: "6.0.0" },
        "packages/sparkle/node_modules/idiomorph": { version: "0.3.0" },
      },
    }));
    const at = (rel) => path.join(checkout, rel);
    const write = (rel, text) => {
      fs.mkdirSync(path.dirname(at(rel)), { recursive: true });
      fs.writeFileSync(at(rel), text);
    };
    const judge = (tool, input, harness = "claude") => decide(normalize({ ...event(tool, input), cwd: checkout }, harness));
    write("src/a.ts", "// legacy rationale the file already holds\nexport const a = 1;\n");
    const added = (line) => judge("Edit", { file_path: at("src/a.ts"), old_string: "export const a = 1;", new_string: `${line}\nexport const a = 1;` });

    const prose = added("// keeps the row direction, since the host forces column");
    assert.match(prose ?? "", /comment rule \(AGENTS\.md, Repository-wide rules\)/, "a prose comment is refused with the rule as the reason");
    assert.match(prose, /src\/a\.ts:2: `\/\/ keeps the row direction/, "the reason names the file and the first offending line");
    assert.equal(added("// @ts-expect-error the fixture's value is untyped"), null);
    assert.equal(added("// workaround(chromium): rows collapse in Chromium 131, https://crbug.com/1"), null);
    assert.equal(added("// workaround(@codemirror/view): measure runs late in 6.0.0, https://github.com/codemirror/dev/issues/1"), null);
    assert.equal(added("// workaround(idiomorph): a nested lockfile entry is a dependency too"), null);
    assert.equal(added("// SPDX-License-Identifier: MPL-2.0"), null, "adding a licence notice is never refused");
    assert.equal(added("/* Copyright (c) 2024 Example Holder. Released under the MIT License. */"), null);
    assert.match(added("// keeps the copyright header because the generator depends on it") ?? "", /neither a directive/, "prose that mentions copyright is refused on the edit route");
    for (const name of ["sparkle", "spark-engine", "@impower/sparkle"]) assert.match(added(`// workaround(${name}): the reset forces column`) ?? "", /is a package of this repository/, name);
    assert.match(added("// workaround(left-pad): not installed") ?? "", /neither a dependency in a package-lock\.json or the Cargo\.lock nor a platform/);
    assert.match(added("// workaround: no name") ?? "", /takes the form/);
    assert.equal(judge("Edit", { file_path: at("src/a.ts"), old_string: "export const a = 1;", new_string: "export const a = 2;" }), null, "an edit near a legacy comment introduces none");
    assert.equal(judge("Edit", { file_path: at("src/a.ts"), old_string: "// legacy rationale the file already holds\nexport const a = 1;", new_string: "// legacy rationale the file already holds\nexport const a = 2;" }), null, "unchanged context lines are not introduced");
    assert.match(judge("MultiEdit", { file_path: at("src/a.ts"), edits: [{ old_string: "a = 1", new_string: "a = 3" }, { old_string: "export", new_string: "/* added block */ export" }] }) ?? "", /`\/\* added block \*\/`/);

    const legacy = "// legacy note\nexport const b = 1; // trailing legacy note\n";
    write("src/b.ts", legacy);
    assert.equal(judge("Write", { file_path: at("src/b.ts"), content: legacy + "export const c = 2;\n" }), null, "a whole-file write that introduces no comment is allowed");
    assert.match(judge("Write", { file_path: at("src/b.ts"), content: legacy + "export const c = 2; // a new note\n" }) ?? "", /src\/b\.ts:3/, "a whole-file write that adds one is refused");
    assert.match(judge("Write", { file_path: at("src/new.mjs"), content: "export {};\n# not a comment in JavaScript\n/** prose doc */\n" }) ?? "", /src\/new\.mjs:3/);
    assert.equal(judge("Write", { file_path: at("src/new.mjs"), content: "/** @type {number} */\nexport const n = 1;\n" }), null);

    for (const rel of ["packages/sparkdown/src/inkjs/engine/Story.ts", "impower-app/src/a.tsx", "admin/scripts/migrate/doMigrate.ts", "impower-dev/src/modules/spark-editor/workspace/types/RemoteStorageTypes.ts", "docs/guide.md"]) {
      assert.equal(judge("Write", { file_path: at(rel), content: "// upstream prose\nexport {};\n" }), null, `${rel} is never judged`);
    }
    assert.equal(judge("Write", { file_path: path.join(outside, "a.ts"), content: "// prose\n" }), null, "a file outside a checkout carrying the policy is not judged");

    const patch = (body) => judge("apply_patch", { command: `*** Begin Patch\n${body}\n*** End Patch` }, "codex");
    assert.match(patch("*** Update File: src/a.ts\n@@\n export const a = 1;\n+// a patch note\n+export const z = 0;") ?? "", /src\/a\.ts:3: `\/\/ a patch note`/);
    write("src/template.ts", "export const t = `\nalpha\nmiddle\nomega\n`;\nexport const after = 1;\n");
    assert.equal(patch("*** Update File: src/template.ts\n@@\n alpha\n+// literal text\n middle"), null, "a hunk inside a template literal adds text, not a comment");
    assert.match(patch("*** Update File: src/template.ts\n@@\n-alpha\n+alpha changed\n@@\n export const after = 1;\n+// forbidden note") ?? "", /src\/template\.ts:7: `\/\/ forbidden note`/, "a hunk is judged in the patched file, not beside the other hunks");

    write("src/anchored.ts", "export const t = `\n  target();\n`;\nfunction f() {\n  target();\n}\n");
    assert.match(patch("*** Update File: src/anchored.ts\n@@ function f() {\n   target();\n+  // forbidden prose\n }") ?? "", /src\/anchored\.ts:6: `\/\/ forbidden prose`/, "a hunk is placed after its @@ anchor");
    assert.equal(patch("*** Update File: src/anchored.ts\n@@\n   target();\n+  // literal text\n `;"), null, "without an anchor the first matching context is the template");

    write("src/eof.ts", "export const t = `\ntarget();\n`;\ntarget();\n");
    assert.match(patch("*** Update File: src/eof.ts\n@@\n target();\n+// forbidden prose\n*** End of File") ?? "", /src\/eof\.ts:5: `\/\/ forbidden prose`/, "an End of File hunk matches the file's last lines");

    write("src/trailing.ts", "export const a = 1; // legacy note\n");
    assert.equal(judge("Edit", { file_path: at("src/trailing.ts"), old_string: "a = 1", new_string: "a = 2" }), null, "editing code beside a legacy comment introduces no comment");
    assert.equal(judge("Write", { file_path: at("src/trailing.ts"), content: "export const a = 2; // legacy note\n" }), null);
    assert.match(judge("Edit", { file_path: at("src/trailing.ts"), old_string: "// legacy note", new_string: "// legacy note, reworded" }) ?? "", /src\/trailing\.ts:1/, "a reworded comment is a new comment");
    assert.match(judge("Edit", { file_path: at("src/trailing.ts"), old_string: "export const a = 1; // legacy note", new_string: "export const a = 1; // legacy note\nexport const b = 1; // legacy note" }) ?? "", /src\/trailing\.ts:2/, "a copy of an existing comment is introduced");
    assert.equal(patch("*** Update File: src/a.ts\n@@\n-// legacy rationale the file already holds\n-export const a = 1;\n+export const a = 1;\n+// legacy rationale the file already holds"), null, "a moved comment line is not introduced");
    assert.match(patch("*** Add File: src/c.ts\n+export {};\n+// added prose") ?? "", /src\/c\.ts:2/);
    assert.equal(patch("*** Add File: src/d.ts\n+// @ts-nocheck\n+export {};"), null);

    const typescript = loadTypescript(root);
    assert.ok(typescript || process.env.COMMENT_POLICY_REQUIRE_TYPESCRIPT !== "1", "COMMENT_POLICY_REQUIRE_TYPESCRIPT is set, so typescript must resolve from this checkout or its main checkout");
    if (!typescript) console.log("SKIP: typescript does not resolve from this checkout or its main checkout, so the JavaScript and TypeScript cases ran through the fallback scanner only");
    const labelBlock = "outer: {} /[/*]/.test(\"/\"); // yes";
    const heuristicLimits = new Map([[labelBlock, "a brace after a statement label is read as an object literal, so the regex after it reads as division"]]);
    const javascript = (file) => /\.(?:ts|tsx|js|mjs|cjs)$/.test(file);
    const yamlLexer = loadYaml(root);
    assert.ok(yamlLexer || process.env.COMMENT_POLICY_REQUIRE_YAML !== "1", "COMMENT_POLICY_REQUIRE_YAML is set, so yaml must resolve from this checkout or its main checkout");
    if (!yamlLexer) console.log("SKIP: yaml does not resolve from this checkout or its main checkout, so the YAML cases ran through the fallback scanner only");
    const yamlFile = (file) => /\.ya?ml$/.test(file);
    const comments = (text, file) => {
      const fallback = scanComments(text, file, { scanner: "fallback" }).map((c) => c.text);
      if (!(typescript && javascript(file)) && !(yamlLexer && yamlFile(file))) return fallback;
      const exact = scanComments(text, file).map((c) => c.text);
      if (heuristicLimits.has(text)) assert.notDeepEqual(fallback, exact, `known fallback limit still differs: ${heuristicLimits.get(text)}`);
      else assert.deepEqual(fallback, exact, `both scanners agree on ${JSON.stringify(text)}`);
      return exact;
    };
    if (typescript) assert.deepEqual(comments(labelBlock, "a.js"), ["// yes"]);
    assert.match(scanComments("a(); // x", "src/a.ts", { root: checkout })[0].scanner, /^the fallback JavaScript scanner/, "a checkout without typescript, whose main checkout cannot be found, takes the fallback");
    assert.match(added("// prose through the fallback") ?? "", /scanned with the fallback JavaScript scanner/, "the refusal names the scanner that judged the file");
    if (typescript) {
      assert.equal(scanComments("a(); // x", "src/a.ts")[0].scanner, `TypeScript ${typescript.version}`);
      const tsCheckout = fs.mkdtempSync(path.join(os.tmpdir(), "comment-policy-ts-"));
      try {
        fs.mkdirSync(path.join(tsCheckout, ".git"));
        fs.mkdirSync(path.join(tsCheckout, ".agents/hooks"), { recursive: true });
        fs.copyFileSync(path.join(root, ".agents/hooks/comment-policy.json"), path.join(tsCheckout, ".agents/hooks/comment-policy.json"));
        fs.mkdirSync(path.join(tsCheckout, "node_modules/typescript"), { recursive: true });
        fs.writeFileSync(path.join(tsCheckout, "node_modules/typescript/package.json"), JSON.stringify({ name: "typescript", version: typescript.version, main: "index.js" }));
        const common = spawnSync("git", ["-C", root, "rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8", windowsHide: true }).stdout.trim();
        const resolveFrom = (base) => {
          try {
            return createRequire(path.join(base, "package.json")).resolve("typescript");
          } catch {
            return null;
          }
        };
        const real = resolveFrom(root) ?? resolveFrom(path.dirname(common));
        fs.writeFileSync(path.join(tsCheckout, "node_modules/typescript/index.js"), `module.exports = require(${JSON.stringify(real)});\n`);
        fs.mkdirSync(path.join(tsCheckout, "src"));
        fs.writeFileSync(path.join(tsCheckout, "src/a.ts"), "export const a = 1;\n");
        const reason = decide(normalize({ ...event("Edit", { file_path: path.join(tsCheckout, "src/a.ts"), old_string: "export", new_string: "// prose\nexport" }), cwd: tsCheckout }, "claude"));
        assert.match(reason ?? "", new RegExp(`src/a\\.ts:1: .*scanned with TypeScript ${typescript.version.replaceAll(".", "\\.")}`), "a checkout holding typescript is judged by TypeScript's scanner");
      } finally {
        fs.rmSync(tsCheckout, { recursive: true, force: true });
      }
    }
    assert.deepEqual(comments(String.raw`const s = "// no", t = '/* no */', u = /\/\/no[/]/g; // yes`, "a.ts"), ["// yes"]);
    assert.deepEqual(comments("const t = `a // no ${f(/* yes */ 1, `b // no ${2}`)} c // no`; const r = x / 2 / y; // yes", "a.ts"), ["/* yes */", "// yes"]);
    assert.deepEqual(comments("const v = <a href=\"http://x\">see</a>; // yes", "a.tsx"), ["// yes"]);
    assert.deepEqual(comments("const a = {} / 2; // yes\nlet b = 2; const c = b++ / 2; // yes\nif (x) {} /re/.test(y); // yes\nconst o = { k: 1 } / 3; // yes\nconst s = `${d}` / 2; // yes", "a.ts"), ["// yes", "// yes", "// yes", "// yes", "// yes"]);
    assert.deepEqual(comments("const n = function() {} / 2; // yes\nswitch (1) { case 1: {} /[/*]/.test(\"/\"); default: {} /a/.test(\"a\"); } // yes\nexport default {} / 2; // yes", "a.ts"), ["// yes", "// yes", "// yes"]);
    assert.deepEqual(comments("const s = \"a\\\r\n// no\";\r\n// yes\r\n", "a.ts"), ["// yes"]);
    assert.deepEqual(comments("const r = /a//* yes */; const q = /b/// yes\nconst n = function () {} / 2; // yes\nfunction g() {} /c/.test(d); // yes", "a.ts"), ["/* yes */", "// yes", "// yes", "// yes"]);
    assert.deepEqual(comments("switch (1) { case true ? 1 : 2: {} /[/*]/.test(\"/\"); case a?.b ?? c: {} /d/.test(e); } // yes", "a.ts"), ["// yes"]);
    const breaks = [0x2028, 0x2029, 13].map((code) => String.fromCharCode(code));
    for (const lineBreak of breaks) {
      for (const scanner of typescript ? ["fallback", "typescript"] : ["fallback"]) {
        assert.deepEqual(scanComments(`a(); // yes${lineBreak}b(); // yes`, "a.ts", { scanner }).map((c) => [c.text, c.line]), [["// yes", 1], ["// yes", 2]], `JavaScript line terminator ${lineBreak.charCodeAt(0)} through the ${scanner} scanner`);
      }
    }
    assert.deepEqual(comments("|\n  # no\n", "a.yaml"), []);
    assert.deepEqual(comments("key: |2\n  value\n # yes\nnext: ok\nother: >\n    text\n  # yes\n- |\n  # no\n", "a.yaml"), ["# yes", "# yes"]);
    assert.deepEqual(comments("echo \"$(case x in\nx)\n  # yes\n  echo hi;;\n(y) echo y;;\nesac)\" # yes\n", "a.sh"), ["# yes", "# yes"]);
    assert.deepEqual(comments("Write-Output \"$(\n  # yes\n  Get-Date\n) # no\" # yes\n$h = @\"\n$( <# yes #> 1 ) # no\n\"@\n", "a.ps1"), ["# yes", "# yes", "<# yes #>"]);
    assert.deepEqual(comments("const id = <T = string>(x: T) => x;\n// yes\nconst k = <const T,>(x: T) => x; // yes", "a.tsx"), ["// yes", "// yes"]);
    assert.deepEqual(comments("const a = b <c && d > e;\n// yes\n", "a.tsx"), ["// yes"], "a guess at JSX that never closes is rescanned as code");
    assert.deepEqual(comments("if (true) /[/*]/.test(\"/\"); while (x) /a\\/b/.test(y); f(a) / 2 / g; // yes", "a.ts"), ["// yes"]);
    assert.deepEqual(comments("const el = <p>https://example.com {/* yes */} <br/> it's <b>x</b></p>; // yes", "a.tsx"), ["/* yes */", "// yes"]);
    assert.deepEqual(comments("const id = <T,>(x: T) => x; // yes\nconst f = <>a // no</>; // yes", "a.tsx"), ["// yes", "// yes"]);
    assert.deepEqual(comments("const i = (\n  <input\n    // yes\n    size={1} /* yes */\n    title=\"// no\"\n  />\n);", "a.tsx"), ["// yes", "/* yes */"]);
    assert.deepEqual(comments("<div title=\"<!-- no -->\">ok</div><script>if (a<!--b) x</script><style>p{}</style><!-- yes -->", "a.html"), ["<!-- yes -->"]);
    assert.deepEqual(comments("#!/usr/bin/env node\nreturn /re/.test(s) // yes", "a.mjs"), ["// yes"]);
    assert.deepEqual(comments(".a { content: '/* no */'; } /* yes */ // no", "a.css"), ["/* yes */"]);
    assert.deepEqual(comments("<p>// no</p><!-- yes -->", "a.html"), ["<!-- yes -->"]);
    assert.deepEqual(comments("#!/bin/sh\necho \"# no\" '# no' a#no $# ${#x} # yes\ncat <<'EOF'\n# no\nEOF\n# yes", "a.sh"), ["# yes", "# yes"]);
    assert.deepEqual(comments("s = '# no' + \"\"\"\n# no\n\"\"\"  # yes", "a.py"), ["# yes"]);
    assert.deepEqual(comments("$a = 'x # no' + \"y `\" # no\" ; a#no # yes\n<# yes #>\n@'\n# no\n'@", "a.ps1"), ["# yes", "<# yes #>"]);
    assert.deepEqual(comments("a: 'x # no' # yes\nb: c#no\nbody: |\n  ## Heading, not a comment\n  text # no\nsteps:\n  - shell: pwsh\n    run: |\n      Write-Output \"foo `\" # no\" # yes\n# lookaround: yes", "a.yml"), ["# yes", "# yes", "# lookaround: yes"], "a run block is scanned in its shell's language and other block scalars are text");
    assert.deepEqual(comments("a: (?:\"x|[^\"])(?:\"|$)\n# yes\nb: [\"q # no\", 'r'] # yes\nc: x - \"y\" # yes\nd:\n  - \"e # no\" # yes\n", "a.yml"), ["# yes", "# yes", "# yes", "# yes"], "a quote opens a quoted scalar only where a value starts, so a quote inside a plain scalar hides no later comment");
    assert.deepEqual(comments("a: {\"key\":\"value # no\"} # yes\nb: {\"key\":[x], \"next # no\": value} # yes\nc: {? \"key # no\": value} # yes\n", "a.yml"), ["# yes", "# yes", "# yes"], "inside a flow collection a value or nested collection starts right after a colon or explicit key indicator");
    assert.deepEqual(comments("a: [word:\"tail, \"safe # no\"] # yes\nb: [word:\"tail # yes\n]\n# yes\nc: {?x:\"y # yes\n}\n", "a.yml"), ["# yes", "# yes", "# yes", "# yes"], "inside a flow collection a colon or question mark within a plain scalar starts no value");
    assert.match(scanComments("a: b # c\n", "a.yml", { root: checkout })[0].scanner, /^the fallback YAML scanner/, "a checkout without yaml, whose main checkout cannot be found, takes the fallback");
    if (yamlLexer) {
      assert.equal(scanComments("a: b # c\n", "a.yml")[0].scanner, "the yaml package's lexer");
      const lexerOnly = [
        ["a: [word\":\"tail, \"safe # no\"] # yes\n", ["# yes"], "a quote inside a plain key before a colon closes no key"],
        ["a: [word\":\"tail # yes\n]\n", ["# yes"], "a plain key holding a quote hides no comment"],
        ["a: {\"key\"\n  :\"value # no\"} # yes\n", ["# yes"], "a JSON-like key and its colon on separate lines"],
        ["a: first\n  [tail\nb: word, \"tail # yes\n# yes\n", ["# yes", "# yes"], "a continued plain scalar starting with a bracket"],
        ["a: !!str \"value # no\" # yes\nb: &v \"value # no\" # yes\n", ["# yes", "# yes"], "a tagged or anchored quoted scalar"],
        ["? ? 's # no'\n- ? 's # no'\n", [], "nested block indicators before a quoted scalar"],
      ];
      const bom = "﻿a: b # prose\nc: d\n";
      assert.deepEqual(scanComments(bom, "a.yml").map((c) => [c.start, c.text]), [[6, "# prose"]], "a byte order mark is a source character, so the comment range counts it");
      assert.equal(stripComments(bom, "a.yml"), "﻿a: b\nc: d\n");
      for (const [text, expected, why] of lexerOnly) {
        heuristicLimits.set(text, why);
        assert.deepEqual(comments(text, "a.yml"), expected, why);
      }
      const plain = (v) => (v instanceof Map ? [[...v].map(([k, x]) => [plain(k), plain(x)])] : v instanceof Set ? [[...v].map(plain)] : Array.isArray(v) ? v.map(plain) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)])) : v);
      const data = (text) => {
        const docs = yamlLexer.parseAllDocuments(text);
        return docs.some((d) => d.errors.length || d.warnings.length) ? null : JSON.stringify(docs.map((d) => plain(d.toJS({ maxAliasCount: -1, mapAsMap: true }))));
      };
      for (const [text, stripped] of [
        ["a: |+\n  content\n\n# prose\n", "a: |+\n  content\n\n"],
        ["a: |+\n  content\n\n# prose\n\nb: 1\n", "a: |+\n  content\n\nb: 1\n"],
        ["a: >+\n  x\n# one\n\n# two\n\nb: 1\n", "a: >+\n  x\nb: 1\n"],
        ["a: |+ # header\n  x\n\n# c\n", "a: |+\n  x\n\n"],
      ]) {
        assert.equal(stripComments(text, "a.yml"), stripped, `a comment after a keep-chomped block scalar leaves its kept blank lines as they were: ${JSON.stringify(text)}`);
        assert.equal(data(stripped), data(text));
      }
      for (const header of ["&script |", "!!str |", "&script !!str |"]) {
        assert.deepEqual(comments(`steps:\n  - run: ${header}\n      # prose\n      echo ok\n`, "w.yml"), ["# prose"], `a run block whose header carries ${header} is scanned in its shell's language`);
      }
      assert.deepEqual(comments("steps:\n  - run: !!str >\n      # prose\n      echo ok\n", "w.yml"), ["# prose\n      echo ok"], "a folded run block with a tag folds its next line into the comment");
      assert.deepEqual(comments("steps:\n  - run: &script#part |\n      # prose\n      echo ok\n", "w.yml"), ["# prose"], "an anchor name may hold a hash");
      const splitHeader = "steps:\n  - run: &script\n      |\n      # prose\n      echo ok\n";
      heuristicLimits.set(splitHeader, "the hand scanner reads a block scalar header only on its key's line");
      assert.deepEqual(comments(splitHeader, "w.yml"), ["# prose"], "a run block whose indicator sits on the line after its properties");
      assert.equal(stripComments(splitHeader, "w.yml"), "steps:\n  - run: &script\n      |\n      echo ok\n");
      const withoutYamlComments = (text) => {
        let out = "";
        const control = new Set([yamlLexer.CST.DOCUMENT, yamlLexer.CST.FLOW_END, yamlLexer.CST.SCALAR]);
        for (const token of new yamlLexer.Lexer().lex(text)) if (!control.has(token) && yamlLexer.CST.tokenType(token) !== "comment") out += token;
        return out;
      };
      const tracked = spawnSync("git", ["-C", root, "ls-files", "-z", "--", "*.yml", "*.yaml"], { encoding: "utf8", maxBuffer: 1 << 26, windowsHide: true }).stdout.split("\0").filter(Boolean);
      assert.ok(tracked.length > 0);
      for (const file of new Set(tracked)) {
        assert.ok(fs.existsSync(path.join(root, file)), `${file} is a tracked YAML file the corpus check reads, so a sparse checkout must include it (.github/workflows/hook-tests.yml)`);
        const text = fs.readFileSync(path.join(root, file), "utf8");
        const before = data(text);
        if (before === null) continue;
        assert.deepEqual(scanComments(text, file, { scanner: "fallback" }).map((c) => [c.start, c.end]), scanComments(text, file).map((c) => [c.start, c.end]), `both YAML scanners agree on ${file}`);
        assert.equal(data(withoutYamlComments(text)), before, `removing ${file}'s YAML comments keeps its data`);
      }
      let seed = 7;
      const next = () => {
        seed = (seed + 0x6d2b79f5) >>> 0;
        let x = seed;
        x = Math.imul(x ^ (x >>> 15), x | 1);
        x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
        return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
      };
      const pick = (xs) => xs[Math.floor(next() * xs.length)];
      const atoms = ["a", "b:c", "x?y", "w:\"t", "q'r", "(?:\"", "[", "]", "{", "}", ",", ":", "? ", ": ", " ", "\"s # h\"", "'s # h'", "\"k\"", "'k'", "\"\"", " # c", "-", "- ", "#", "\\", "\"e\\\"f\"", "!!str ", "&a ", "\n  ", "|+\n  x\n\n", ">+\n  x\n", "|-\n  x\n", "|\n  # x\n\n"];
      let parsed = 0, commentDependent = 0;
      const losses = [];
      for (let k = 0; k < 6000; k++) {
        const text = Array.from({ length: 1 + Math.floor(next() * 3) }, () => pick(["a: ", "- ", "? ", "k: [", "k: {", "", "  "]) + Array.from({ length: 1 + Math.floor(next() * 7) }, () => pick(atoms)).join("")).join("\n") + "\n";
        const before = data(text);
        if (before === null) continue;
        parsed++;
        if (data(withoutYamlComments(text)) !== before) {
          commentDependent++;
          continue;
        }
        if (data(stripComments(text, "a.yml")) !== before) losses.push(text);
      }
      assert.ok(parsed > 500 && commentDependent < parsed / 20, `the generator produced ${parsed} parseable inputs, ${commentDependent} of them parsed differently once the lexer's own comments are removed`);
      assert.deepEqual(losses.slice(0, 5), [], `stripping keeps the parsed data of every generated input whose data does not depend on its comments (${losses.length} of ${parsed - commentDependent} lost data)`);
    }
    const workflow =({ top = [], job = [], step = [] } = {}) => [
      ...top,
      "jobs:",
      "  build:",
      "    runs-on: ubuntu-latest",
      ...job,
      "    steps:",
      "      - name: probe",
      ...step,
      "        run: |",
      "          # shell",
      "          <# block #>",
      "          cat <<EOF",
      "          # heredoc",
      "          EOF",
      "      - run: echo next # next",
      "",
    ].join("\n");
    const sh = ["# shell", "# block #>", "# next"], ps = ["# shell", "<# block #>", "# heredoc", "# next"], py = ["# shell", "# block #>", "# heredoc", "# next"];
    assert.deepEqual(comments(workflow({ step: ["        shell: pwsh"] }), "w.yml"), ps, "the step's shell selects the scanner");
    assert.deepEqual(comments(workflow({ step: ["        shell: python"], job: ["    defaults:", "      run:", "        shell: pwsh"] }), "w.yml"), py, "the step's shell wins over the job default");
    assert.deepEqual(comments(workflow({ job: ["    defaults:", "      run:", "        shell: powershell"], top: ["defaults:", "  run:", "    shell: bash"] }), "w.yml"), ps, "the job default wins over the workflow default");
    assert.deepEqual(comments(workflow({ top: ["defaults:", "  run:", "    shell: pwsh"] }), "w.yml"), ps, "the workflow default applies when the job sets none");
    assert.deepEqual(comments(workflow(), "w.yml"), sh, "an unset shell is sh");
    assert.deepEqual(comments(workflow({ step: ["        shell: cmd"] }), "w.yml"), ["# next"], "a cmd run block has no scanner and stays text");
    assert.deepEqual(comments("steps:\n  - shell: cmd\n    run: echo ok\n  - run: |\n      # yes\n      echo ok\n    shell: bash\n", "w.yml"), ["# yes"], "a step whose run comes first keeps its own shell, not the step before");
    assert.deepEqual(comments("steps:\n  - shell: pwsh\n    run: echo ok\n  - run: |\n      cat <<'EOF'\n      # no\n      EOF\n", "w.yml"), [], "a run-first step after a PowerShell step is sh");
    assert.deepEqual(comments("steps:\n  - 'run': |\n      # yes\n  - \"run\": |\n      # yes\n", "w.yml"), ["# yes", "# yes"], "a quoted run key is a run key");
    const folded = "steps:\n  - run: >\n      echo first\n      # prose\n      echo second\n\n      echo third # tail\n";
    assert.deepEqual(comments(folded, "w.yml"), ["# prose\n      echo second", "# tail"], "a folded run block is scanned as its folded value, so a comment runs to the end of its folded line");
    assert.equal(stripComments(folded, "w.yml", { root: checkout }), "steps:\n  - run: >\n      echo first\n\n      echo third\n", "stripping a folded comment removes every physical line it covers");
    assert.deepEqual(comments("echo \"$(\n  # yes\n  echo \"# no\" $((1 + 2))\n)\" # yes\n", "a.sh"), ["# yes", "# yes"]);
    assert.deepEqual(comments("printf '%s' foo\\\n#no\nprintf '%s' foo \\\n#yes\n", "a.sh"), ["#yes"], "a line continuation joins the word across lines, so # after it starts a comment only where a word would start");
    assert.equal(stripComments("printf '%s' foo\\\n#bar\n", "a.sh", { root: checkout }), "printf '%s' foo\\\n#bar\n");
    assert.deepEqual(comments("EOF=1\nx=$((1<<EOF))\n((y = 1 << EOF))\n# yes\nprintf '%s' \"$x\" # yes\n", "a.sh"), ["# yes", "# yes"], "an arithmetic shift is not a heredoc");
    assert.deepEqual(comments("Write-Output a=#no b,#no\nWrite-Output 1<# no #>2\nWrite-Output 1 <# yes #> 2\n", "a.ps1"), ["#>2", "<# yes #>"], "PowerShell comments start only at a token start");

    const kind = (text, file = "src/a.ts") => classifyComment(text, file, { root: checkout }).kind;
    assert.equal(kind("/// <reference types=\"vite/client\" />"), "directive");
    assert.equal(kind("/* eslint-disable no-console */"), "directive");
    assert.equal(kind("/** @type {number} */"), "refused", "TypeScript reads JSDoc types only in JavaScript files");
    assert.equal(kind("/**\n * @param {string} a the name\n * @returns {number}\n */", "src/a.js"), "directive");
    assert.equal(kind("/**\n * Describes the function.\n * @param {string} a\n */", "src/a.js"), "refused");
    assert.equal(kind("// value-level: the token carries the flag"), "directive");
    assert.equal(kind("// not a node name"), "directive", "scripts/check-node-names.mjs reads the opt-out");
    assert.equal(kind("// not a node name, since it is a global"), "refused");
    assert.equal(kind("// Luau: LintGlobalAsLocal / LintSameLineStatement", "test/a.test.ts"), "directive", "packages/sparkdown/test/compiler/luauPortCapture.ts and luau-conformance/LintCoverage.test.ts read the case marker");
    assert.equal(kind("// Luau:", "test/a.test.ts"), "refused");
    assert.equal(kind("// Luau: statement_error_recovery_* / parse_nesting_based_end_detection*", "test/a.test.ts"), "directive");
    assert.equal(kind("// Luau: ImportOnlyUsedInTypeAnnotation (adapted)", "test/a.test.ts"), "directive");
    assert.equal(kind("// Luau: LocalRegisterLimit / UpvalueRegisterLimit /", "test/a.test.ts"), "directive");
    assert.equal(kind("// Luau: `assert(v, ...)` returns ALL its arguments on success", "test/a.test.ts"), "refused", "prose after the marker is not a case name either reader takes");
    assert.equal(kind("// Luau: extra_token_in_consume / extra_token_in_consume_match are the", "test/a.test.ts"), "refused");
    assert.equal(kind("// Luau: extra_table_indexer_recovery — exactly one error.", "test/a.test.ts"), "refused");
    assert.equal(kind("// Sparkdown-specific", "test/a.test.ts"), "directive", "packages/sparkdown/test/compiler/luauPortCapture.ts ends a Luau case group at it");
    assert.equal(kind("// Sparkdown-specific: the rules about loop ranges", "test/a.test.ts"), "refused");
    assert.equal(kind("# lookaround: Luau owns the suffix", "definitions/yaml/g.yaml"), "directive", "packages/eslint-plugin-sparkdown-grammar/src/rules/lookaround-needs-rival-comment.ts reads the justification");
    assert.equal(kind("# referenced-from: packages/a/src/b.ts", "definitions/yaml/g.yaml"), "directive", "packages/eslint-plugin-sparkdown-grammar/src/rules/no-unreferenced-rule.ts and no-unreferenced-variable.ts read the marker");
    assert.equal(kind("# referenced-from:", "definitions/yaml/g.yaml"), "refused");
    assert.equal(kind("// agent-tooling-timeout-ms: 600000", "scripts/x.test.mjs"), "directive", ".agents/scripts/check-agent-tooling.mjs reads the timeout header");
    assert.equal(kind("// agent-tooling-serial: holds a machine-wide fixture lock", "scripts/x.test.mjs"), "directive", ".agents/scripts/check-agent-tooling.mjs reads the serial header");
    assert.equal(kind("/* agent-tooling-timeout-ms: 600000 */", "scripts/x.test.mjs"), "refused", ".agents/scripts/check-agent-tooling.mjs reads the header only as a // line");
    assert.equal(kind("//agent-tooling-timeout-ms: 600000", "scripts/x.test.mjs"), "refused");
    assert.equal(kind("// agent-tooling-timeout-ms: soon", "scripts/x.test.mjs"), "refused", "the timeout header takes a whole number of milliseconds");
    assert.equal(kind("// agent-tooling-serial:", "scripts/x.test.mjs"), "refused", "the serial header takes a reason");
    assert.equal(kind("/* windows-hide: caller */", "scripts/x.mjs"), "directive", ".agents/test/scripts/windows-hide.test.mjs skips a launch whose options come from the caller at it");
    assert.equal(kind("/* windows-hide: caller, which hides it */", "scripts/x.mjs"), "refused");
    assert.equal(kind("/* windows-hide: caller */", "src/a.ts"), "refused", ".agents/test/scripts/windows-hide.test.mjs scans only JavaScript files");
    assert.equal(kind("/*windows-hide: caller*/", "scripts/x.mjs"), "refused", ".agents/test/scripts/windows-hide.test.mjs reads only the exact spelling `/* windows-hide: caller */`");
    assert.equal(kind("// windows-hide: caller", "scripts/x.mjs"), "refused");
    assert.equal(kind("/**\n * windows-hide: caller\n */", "scripts/x.mjs"), "refused");
    assert.equal(kind("<#\n.SYNOPSIS\nMerges the session folders.\n\n.PARAMETER Source\nThe folder to copy from.\n.EXAMPLE\n./merge.ps1 -WhatIf\n#>", "scripts/merge.ps1"), "directive", "Get-Help reads a comment-based help block, its prose included");
    assert.equal(kind("<#\n.parameter Source\nThe folder to copy from.\n#>", "scripts/merge.ps1"), "directive", "Get-Help reads help keywords in any case");
    assert.equal(kind("<#\nMerges the session folders.\n.SYNOPSIS\nMerges.\n#>", "scripts/merge.ps1"), "refused", "a block that does not open with a help keyword is not help");
    assert.equal(kind("<#\n.SYNOPSISES\n#>", "scripts/merge.ps1"), "refused");
    assert.equal(kind("# .SYNOPSIS", "scripts/merge.ps1"), "refused");
    assert.equal(kind("/*\n.SYNOPSIS\nMerges.\n*/", "src/a.ts"), "refused", "only PowerShell reads comment-based help");
    assert.equal(kind("<#\n.SYNOPSIS because the old code needs this\nignored\n#>", "scripts/merge.ps1"), "refused", "Get-Help reads no block whose .SYNOPSIS line carries text");
    assert.equal(kind("<#\n * .SYNOPSIS\n * Merges.\n#>", "scripts/merge.ps1"), "refused", "a keyword behind a star is no keyword to Get-Help");
    assert.equal(kind("<#\n.SYNOPSIS\nMerges.\n.RATIONALE\nbecause\n#>", "scripts/merge.ps1"), "refused", "an unknown keyword anywhere makes Get-Help drop the block");
    assert.equal(kind("<#\n.PARAMETER\nThe folder.\n#>", "scripts/merge.ps1"), "refused", ".PARAMETER takes a parameter name");
    assert.equal(kind("<#\n.EXTERNALHELP\n#>", "scripts/merge.ps1"), "refused");
    assert.equal(kind("<#\n.FORWARDHELPTARGETNAME Get-Item\n#>", "scripts/merge.ps1"), "directive");
    assert.equal(kind("<!-- prettier-ignore -->", "a.html"), "directive");
    assert.equal(kind("// @vitest-environment jsdom", "src/a.test.ts"), "directive");
    assert.equal(kind("/* @vite-ignore */"), "directive");
    assert.equal(kind("/// @internal"), "refused");
    assert.equal(kind("//"), "refused");
    assert.equal(kind("// prose", "packages/spark-evaluate/src/_modules/x.ts"), "exempt");
    assert.equal(kind("// prose", "packages/sparkdown/test/luau-conformance/upstream/ast/luau-ast.cjs"), "exempt");
    assert.equal(kind("/* Copyright (c) 2015 Tobias Nickel */", "packages/sparkdown/src/txml/txml.ts"), "exempt");
    assert.equal(kind("// prose", "packages/sparkdown/vendor/luau-analysis/backend.js"), "exempt");
    assert.equal(kind("// prose", "admin/scripts/restructure/doWipe.ts"), "exempt");
    assert.equal(kind("// prose", "README.md"), "exempt");

    const sdSample = [
      "--!strict",
      "// top-level prose",
      "/* block prose */",
      "-- top-level dialogue line",
      "Visit https://example.com today.",
      "override config.ui {",
      "  -- struct prose",
      "  --[[ long prose ]]",
      "  --[=[ nested ]] long prose ]=]",
      "  -- workaround(chromium): layout bug in Chromium 131",
      "  bg = \"url(\\\"data:image/svg+xml,http://www.w3.org/2000/svg\\\")\"",
      "  grad = \"var(--_fill-percentage, 0%)\"",
      "  raw = [[ -- not a comment ]]",
      "  interp = `hello {a -- interp prose\n} -- not a comment`",
      "  half = 10 // 2",
      "}",
      "~ local x = 1 -- explicit statement prose",
      "function helper()",
      "  -- function prose",
      "  return 1",
      "end",
    ].join("\n") + "\n";
    assert.deepEqual(
      scanComments(sdSample, "src/a.sd").map((c) => c.text),
      [
        "--!strict",
        "// top-level prose",
        "/* block prose */",
        "-- struct prose",
        "--[[ long prose ]]",
        "--[=[ nested ]] long prose ]=]",
        "-- workaround(chromium): layout bug in Chromium 131",
        "-- interp prose",
        "-- explicit statement prose",
        "-- function prose",
      ],
      "Sparkdown scanner reads //, /* */, --, and --[=[ ]=] in their respective scopes while ignoring strings, floor division, and top-level -- dialogue",
    );
    assert.equal(kind("// prose", "src/a.sd"), "refused");
    assert.equal(kind("/* prose */", "src/a.sd"), "refused");
    assert.equal(kind("-- prose", "src/a.sd"), "refused");
    assert.equal(kind("--[[ prose ]]", "src/a.sd"), "refused");
    assert.equal(kind("--[=[ prose ]=]", "src/a.sd"), "refused");
    assert.equal(kind("-- workaround(chromium): layout quirk", "src/a.sd"), "workaround");
    assert.equal(kind("--[[ workaround(chromium): layout quirk ]]", "src/a.sd"), "workaround");
    assert.equal(kind("-- SPDX-License-Identifier: MPL-2.0", "src/a.sd"), "licence");
    assert.equal(kind("--[[ Copyright (c) 2024 Example Holder ]]", "src/a.sd"), "licence");
    for (const directive of ["--!strict", "--!strict   ", "--!nonstrict\t", "--!nocheck", "--!native", "--!optimize 2  ", "--!nolint  ", "--!nolint LocalUnused"]) {
      assert.equal(kind(directive, "src/a.sd"), "directive", `${JSON.stringify(directive)} is a Luau hot-comment directive`);
    }
    assert.equal(kind("--!unknown", "src/a.sd"), "refused");
    assert.deepEqual(
      scanComments("function f(a, b, c)\n  local x = if a then 1 elseif b then 2 else if c then 3 else 4\n  local y = if a then if b then 1 else 2 else 3\n  a:end()\n  if if a then b else c then\n    return if b then 3 else 4\n  end\n  return x + y\nend\n-- top-level dialogue\n// top-level comment\n", "src/a.sd").map((c) => c.text),
      ["// top-level comment"],
      "Luau if-expressions (including nested then/else/condition forms) and :end() method calls inside function ... end do not prevent exiting back to story mode",
    );
    for (const exemptSd of [
      "corpus/story.sd",
      "docs/guide.sd",
      "packages/sparkdown/docs/guide.sd",
      "packages/sparkdown/test/sample.sd",
      "packages/sparkdown/tests/sample.sd",
      "packages/sparkdown/test/fixtures/sample.sd",
      "packages/sparkdown/src/fixtures/sample.sd",
    ]) {
      assert.equal(kind("// prose", exemptSd), "exempt", `${exemptSd} is exempt`);
      assert.equal(judge("Write", { file_path: at(exemptSd), content: "// prose\ndefine a {\n  -- prose\n}\n" }), null, `${exemptSd} is not judged on edit`);
    }
    assert.equal(kind("// prose", "packages/sparkdown/test/a.ts"), "refused", ".sd test-directory exemptions do not exempt TypeScript tests");
    assert.match(
      judge("Write", { file_path: at("packages/sparkdown/src/compiler/builtins/builtins.sd"), content: "define a {\n  -- prose\n  x = 1\n}\n" }) ?? "",
      /builtins\.sd:2: `-- prose`/,
      "non-exempt .sd source files are refused when rationale comments are introduced",
    );
    fs.writeFileSync(at("Cargo.lock"), [
      "version = 4", "",
      "[[package]]", 'name = "spark-vm"', 'version = "0.1.0"', "",
      "[[package]]", 'name = "wasm-bindgen"', 'version = "0.2.100"', 'source = "registry+https://github.com/rust-lang/crates.io-index"', "",
    ].join("\n"));
    const rustRoot = fs.mkdtempSync(path.join(os.tmpdir(), "comment-policy-rust-"));
    fs.copyFileSync(at("Cargo.lock"), path.join(rustRoot, "Cargo.lock"));
    const rust = (...lines) => judgeComments(lines.join("\n") + "\n", "crates/spark-vm/src/a.rs", { root: rustRoot }).map((c) => c.kind);
    try {
      assert.deepEqual(rust("//! The module.", "//!", "//! More.", "", "/// An item.", "///", "/// # Errors", "pub fn a() {}"), Array(6).fill("directive"), "rustdoc reads /// and //! lines, blank ones included");
      assert.deepEqual(rust("// SAFETY: the pointer is valid.", "unsafe { read(p) }"), ["directive"]);
      assert.deepEqual(rust("// SAFETY: the pointer is valid", "// for the whole call.", "let x = unsafe { read(p) };"), ["directive", "directive"], "a safety note runs over several lines and precedes the statement holding the block");
      assert.deepEqual(rust("// SAFETY: the pointer is valid.", "let [a, b]: Pair<A, B> =", "    unsafe { read(p) };"), ["directive"], "a formatter may put the block on the statement's next line");
      assert.deepEqual(rust("// SAFETY: the handle is owned.", "unsafe impl<T: Host> Send for Vm<T> {}"), ["directive"], "Clippy asks an unsafe impl for the note too");
      assert.deepEqual(rust("// SAFETY: the handle is owned.", "unsafe impl<T> Send for Vm<T>", "where", "    T: Host,", "    T: Send,", "{", "}"), ["directive"], "an impl's where clause may take several lines");
      assert.deepEqual(rust("// SAFETY: the handle is owned.", "#[cfg(windows)]", "unsafe impl<", "    T: Host,", "    U: Fn(T) -> bool,", "> Send for Vm<T, U> {}"), ["directive"], "an impl's generic parameters may take several lines");
      assert.deepEqual(rust("// SAFETY: the pointer is valid.", "let x: Pair<", "    fn(A) -> B,", "    C,", "> = unsafe { read(p) };"), ["directive"], "a statement's type may take several lines");
      for (const statement of ["let S { a, b } = unsafe { read(p) };", "let Some(S {\n    a: T { b },\n    ..\n}) = (unsafe { read(p) }) else {", "if let S { a, .. } = unsafe { read(p) } {"]) {
        assert.deepEqual(rust("// SAFETY: the pointer is valid.", statement), ["directive"], `a struct pattern opens no block: ${statement}`);
      }
      assert.deepEqual(rust("// SPDX-License-Identifier: MIT", "// Copyright (c) 2024 Example Holder", "fn a() {}"), ["licence", "licence"]);
      assert.deepEqual(rust("// workaround(wasm-bindgen): drops the name in 0.2.100", "// on every export.", "fn a() {}"), ["workaround", "workaround"], "a crate in the Cargo.lock is a dependency");
      assert.deepEqual(rust("// workaround(windows): the path is too long", "fn a() {}"), ["workaround"]);

      for (const [why, ...lines] of [
        ["prose", "// adds one", "fn a() {}"],
        ["a trailing comment", "let a = 1; // one"],
        ["a block comment", "/* adds one */", "fn a() {}"],
        ["an outer block doc comment", "/** Adds one. */", "fn a() {}"],
        ["an inner block doc comment", "/*! The module. */"],
        ["four slashes, which rustdoc does not read", "//// adds one", "fn a() {}"],
        ["an empty comment", "//", "fn a() {}"],
        ["commented-out code", "// let a = 1;", "fn a() {}"],
        ["another language's directive", "// @ts-ignore", "fn a() {}"],
        ["another linter's directive", "// eslint-disable-next-line", "fn a() {}"],
        ["a safety note without text", "// SAFETY:", "unsafe { a() }"],
        ["a safety note in a block comment", "/* SAFETY: valid. */", "unsafe { a() }"],
        ["a safety note before safe code", "// SAFETY: valid.", "let a = 1;", "unsafe { b() }"],
        ["a safety note apart from its block", "// SAFETY: valid.", "", "unsafe { a() }"],
        ["a safety note after code", "let a = 1; // SAFETY: valid.", "unsafe { b() }"],
        ["a safety note before an unsafe function", "// SAFETY: valid.", "unsafe fn a() {}"],
        ["a safety note before an extern block", "// SAFETY: valid.", 'unsafe extern "C" {}'],
        ["a safety note on a function whose body opens the block", "// SAFETY: valid.", "fn a() {", "    unsafe { b() }", "}"],
        ["a safety note on an earlier field", "S {", "    // SAFETY: valid.", "    a: 1,", "    b: unsafe { c() },", "}"],
        ["a safety note on a struct literal that holds the block", "// SAFETY: valid.", "let S { a } = S { a: unsafe { b() } };"],
        ["a safety note at the end of a block", "{", "    // SAFETY: valid.", "}", "let a = unsafe { b() };"],
        ["a safety note before a block named only in a string", "// SAFETY: valid.", 'a("unsafe {");'],
        ["a safety note at the end of the file", "// SAFETY: valid."],
        ["a note on this workspace's own crate", "// workaround(spark-vm): resets twice", "fn a() {}"],
        ["a note on a crate that is not locked", "// workaround(libm): rounds twice", "fn a() {}"],
      ]) assert.deepEqual(rust(...lines), ["refused"], `${why} is refused`);
      assert.deepEqual(rust("/// See LICENSE.md for the terms.", "// adds one", "fn a() {}"), ["directive", "refused"], "a doc comment that names the licence does not carry the prose under it");
      assert.deepEqual(rust("// adds one", "// SAFETY: valid.", "unsafe { a() }"), ["refused", "directive"]);
      assert.deepEqual(rust("// SAFETY: valid.", "// in every call.", "fn a() {}"), ["refused", "refused"], "a misplaced safety note carries no lines after it");
    } finally {
      fs.rmSync(rustRoot, { recursive: true, force: true });
    }

    const rustSource = [
      "#![no_std] // 1",
      String.raw`let a = "// no \" // no"; // 2`,
      'let b = "// no',
      '// no"; // 3',
      String.raw`let c = r"\"; // 4`,
      'let d = r#"// no " // no"#; // 5',
      'let e = (br##"/* no "# "##, cr"// no", b"// no"); // 6',
      String.raw`let f = ('"', '\'', '\\', '\u{22}', b'"', '/'); // 7`,
      "fn g<'a>(h: &'a str) -> &'a str { 'l: loop { break 'l h } } // 8",
      "let r#in = bar; /* 9 /* nested */ // still 9 */ let i = 1 / 2; // 10",
    ].join("\n");
    assert.deepEqual(
      scanComments(rustSource, "a.rs").map((c) => c.text),
      ["// 1", "// 2", "// 3", "// 4", "// 5", "// 6", "// 7", "// 8", "/* 9 /* nested */ // still 9 */", "// 10"],
      "the Rust scanner reads strings, raw strings, characters, lifetimes and nested block comments",
    );
    assert.deepEqual(scanComments("#!/usr/bin/env run // no\nfn a() {} // yes\n", "a.rs").map((c) => c.text), ["// yes"]);
    assert.equal(
      stripComments("//! Keep.\n// drop\nlet a/* drop */b = 1; // drop\n// SAFETY: keep.\nunsafe { a() }\n", "src/a.rs", { root: checkout }),
      "//! Keep.\nlet a b = 1;\n// SAFETY: keep.\nunsafe { a() }\n",
    );
    write("crates/a.rs", "//! The module.\n");
    assert.equal(judge("Write", { file_path: at("crates/a.rs"), content: "//! The module.\n\n/// Adds one.\npub fn a() {}\n" }), null, "a doc comment is written");
    assert.match(judge("Write", { file_path: at("crates/a.rs"), content: "//! The module.\n\n// adds one\npub fn a() {}\n" }) ?? "", /crates\/a\.rs:3: `\/\/ adds one`/, "a prose comment in Rust is refused");

    assert.equal(
      stripComments("--!strict\n// drop\n-- dialogue\ndefine a {\n  -- drop\n  -- workaround(chromium): keep\n  -- continues workaround\n  x = --[[ drop ]] 1\n}\n", "src/a.sd", { root: checkout }),
      "--!strict\n-- dialogue\ndefine a {\n  -- workaround(chromium): keep\n  -- continues workaround\n  x = 1\n}\n",
      "stripComments removes refused .sd comments while preserving directives, workarounds, dialogue, and token spacing",
    );
    const builtinsPath = path.join(root, "packages/sparkdown/src/compiler/builtins/builtins.sd");
    if (fs.existsSync(builtinsPath)) {
      assert.deepEqual(
        refusedComments(fs.readFileSync(builtinsPath, "utf8"), "packages/sparkdown/src/compiler/builtins/builtins.sd", { root }),
        [],
        "packages/sparkdown/src/compiler/builtins/builtins.sd contains no refused comments",
      );
    }
    assert.equal(kind("// SPDX-License-Identifier: MIT"), "licence");
    assert.equal(kind("# SPDX-License-Identifier: Apache-2.0", "scripts/a.sh"), "licence");
    assert.equal(kind("// SPDX-FileCopyrightText: 2024 Example Holder"), "licence");
    assert.equal(kind("/**\n * Based on rainbowBrackets <https://github.com/eriknewland/rainbowbrackets>\n *\n * Copyright (c) 2023 eriknewland\n * Released under the MIT License.\n */"), "licence", "the whole comment around a copyright line is the notice");
    for (const line of ["// Copyright 2021 Matthijs Steen", "// Copyright (C) Microsoft Corporation. All rights reserved.", "// Copyright Microsoft Corporation", "// ©2024 Example Holder", "/* © Example Holder */", "/* © example.org */"]) {
      assert.equal(kind(line, line.startsWith("/*") ? "a.css" : "src/a.ts"), "licence", `${line} begins with a copyright statement`);
    }
    assert.equal(kind("/* This Source Code Form is subject to the terms of the Mozilla Public\n * License, v. 2.0. If a copy of the MPL was not distributed with this\n * file, You can obtain one at https://mozilla.org/MPL/2.0/. */"), "licence", "the Exhibit A opening is recognised across a line break");
    assert.equal(kind("// Licensed under the Apache License, Version 2.0 (the \"License\");"), "licence");
    assert.equal(kind("// Permission is hereby granted, free of charge, to any person obtaining a copy"), "licence");
    assert.equal(kind("// Redistribution and use in source and binary forms, with or without"), "licence");
    for (const reference of ["// see `LICENSE-luau.txt`", "// terms in LICENSE.md", "// see LICENSE", "// packages/sparkdown/LICENSE.md"]) {
      assert.equal(kind(reference), "licence", `${reference} names a licence file as its own token`);
    }
    for (const prose of [
      "/**\n * Based on awesome-line-wrapping.js by dralletje\n * <https://gist.github.com/dralletje/058fe51415fe7dbac4709a65c615b52e>\n */",
      "// copyright notices are kept",
      "// Copyright",
      "// keeps the copyright header because the generator depends on it",
      "// Released under the Apache-2.0 license.",
      "// Luau is MIT-licensed",
      "// the license check runs before the build",
      "// MIT",
      "// MIT License",
      "// LICENSED_FEATURES gates the menu",
      "// See LICENSED_FEATURES before the build",
      "// read the licenses/ directory",
      "// Neither the name of the cache nor its key may change during this loop.",
    ]) assert.equal(kind(prose), "refused", `${prose} is none of the notice forms`);
    assert.equal(kind("/** @type BuildOptions */", "src/a.js"), "directive", "TypeScript reads a type name without braces");
    assert.equal(kind("/** @type BuildOptions */"), "refused");

    const refusedLines = (text, file = "src/a.ts") => refusedComments(text, file, { root: checkout }).map((c) => c.line);
    const header = (line) => `${"x();\n".repeat(line - 1)}// agent-tooling-timeout-ms: 600000\n`;
    assert.deepEqual(refusedLines(header(10), "scripts/x.test.mjs"), [], ".agents/scripts/check-agent-tooling.mjs reads a header in a check's first ten lines");
    assert.deepEqual(refusedLines(header(11), "scripts/x.test.mjs"), [11], "a header below the tenth line is never read");
    assert.deepEqual(refusedLines("  // agent-tooling-timeout-ms: 600000\n", "scripts/x.test.mjs"), [1], ".agents/scripts/check-agent-tooling.mjs reads a header only at the start of its line");
    assert.deepEqual(refusedLines("\t// agent-tooling-serial: holds a lock\n", "scripts/x.test.mjs"), [1]);
    assert.deepEqual(refusedLines("x(); // agent-tooling-timeout-ms: 600000\n", "scripts/x.test.mjs"), [1]);
    assert.deepEqual(refusedLines("// workaround(webkit): first line\n// continues the note\n// still the note\nx();\n// @ts-ignore\n// not a continuation\n  // indented differently"), [6, 7]);
    assert.deepEqual(refusedLines("// workaround(webkit): note\nx(); // not a continuation"), [2]);
    const grammar = "# prose above\n# lookaround: steps aside for\n  # LuauRival, since it\n#\n# owns the suffix\nA:\n  match: x # trailing\n# lookaround: Rival\nB: 1\n# after code\n# lookaround: inside a comment\n";
    assert.deepEqual(refusedLines(grammar, "definitions/yaml/g.yaml"), [1, 7, 10], "packages/eslint-plugin-sparkdown-grammar/src/utils/grammar-index.ts markedComment reads from a lookaround: line to the end of its block of whole-line comments, so those lines are the directive");
    assert.deepEqual(refusedLines("// lookaround: x\n// more\nexport {};\n"), [1, 2], "the through-block form is a YAML directive only");
    const luau = "// Copying types, ported from Luau's `Clone.cpp`; Luau is MIT-licensed (see\n// `LICENSE-luau.txt`).\n//\n// The clone walks each type once.\nexport {};\n";
    assert.deepEqual(refusedLines(luau), [3, 4], "a paragraph of line comments holding a notice form is kept whole, and the paragraph after an empty comment line is judged alone");
    assert.deepEqual(refusedLines("// Constraints, ported from Luau's `Constraint.h`; Luau is\n// MIT-licensed (see `LICENSE-luau.txt`). The generator emits\n// one per relationship.\nexport {};\n"), [], "a licence file token on a later line covers its paragraph");
    assert.deepEqual(refusedLines("// prose\n  // see `LICENSE-luau.txt`\nexport {};\n"), [1], "a line comment at another column is a separate paragraph");

    const strip = (text, file) => {
      const fallback = stripComments(text, file, { root: checkout, scanner: "fallback" });
      if (typescript && javascript(file)) assert.equal(stripComments(text, file), fallback, `both scanners strip ${JSON.stringify(text)} alike`);
      return fallback;
    };
    if (typescript) {
      const jsx = (text) => stripComments(text, "src/a.tsx");
      assert.equal(jsx("const v = (\n  <>\n    {/* a note */}\n    <A />\n    {\n      // a note\n    }\n    <B />\n  </>\n);\n"), "const v = (\n  <>\n    <A />\n    <B />\n  </>\n);\n", "a JSX container that held only a stripped comment goes with it");
      assert.equal(jsx("const v = (\n  <p>\n    text\n    {/* a note */}\n    more\n  </p>\n);\n"), "const v = (\n  <p>\n    text\n    {}\n    more\n  </p>\n);\n", "a container between JSX text stays, since removing it would join the text");
      assert.equal(jsx("const v = (\n  <>\n    {/* a note */}\n    {/* @ts-expect-error */}\n    <A />\n    {\n      // a note\n      /* @ts-expect-error */\n    }\n    <B />\n  </>\n);\n"), "const v = (\n  <>\n    {/* @ts-expect-error */}\n    <A />\n    {\n      /* @ts-expect-error */\n    }\n    <B />\n  </>\n);\n", "a container holding a kept directive stays when the file has comments to strip");
      assert.equal(jsx("const v = (\n  <>\n    <A />{/* a note */}\n  </>\n);\n"), "const v = (\n  <>\n    <A />{}\n  </>\n);\n", "a container sharing its line with markup stays");
    }
    const source = [
      "// a whole-line note",
      "import { a } from \"./a\"; // a trailing note",
      "",
      "/**",
      " * A block note",
      " */",
      "",
      "// @ts-expect-error the value is untyped",
      "const b = f(/* inline */ a, c/* tight */d, /* lead */ e);",
      "// workaround(chromium): rows collapse in Chromium 131, https://crbug.com/1",
      "// with a continuation line",
      "const s = \"// kept\";",
      "",
      "// last note",
      "",
    ].join("\n");
    const expected = [
      "import { a } from \"./a\";",
      "",
      "// @ts-expect-error the value is untyped",
      "const b = f(a, c d, e);",
      "// workaround(chromium): rows collapse in Chromium 131, https://crbug.com/1",
      "// with a continuation line",
      "const s = \"// kept\";",
      "",
    ].join("\n");
    const stripped = strip(source, "src/a.ts");
    assert.equal(stripped, expected, "a removed comment takes its line and one neighbouring blank line when it stood between two blanks, at the file start, or at the file end");
    const codeTokens = (text) => {
      let code = "", at = 0;
      for (const c of scanComments(text, "src/a.ts")) {
        code += text.slice(at, c.start) + " ";
        at = c.end;
      }
      return (code + text.slice(at)).match(/[\w$]+|\S/g);
    };
    assert.deepEqual(codeTokens(stripped), codeTokens(source), "stripping leaves the non-comment token stream identical");
    assert.equal(strip("a();\r\n// note\r\nb();\r\n", "src/a.ts"), "a();\r\nb();\r\n");
    assert.equal(strip("if (receiver.name === \"_G\") return; // not a node name\n", "src/a.ts"), "if (receiver.name === \"_G\") return; // not a node name\n", "the opt-out scripts/check-node-names.mjs reads survives the strip");
    assert.equal(strip("const child = /* windows-hide: caller */ spawn(exe, args, options);\n", "scripts/a.mjs"), "const child = /* windows-hide: caller */ spawn(exe, args, options);\n", "the marker .agents/test/scripts/windows-hide.test.mjs reads survives the strip");
    assert.equal(strip("<#\n.SYNOPSIS\nMerges the session folders.\n#>\n# prose\nparam([string]$Source)\n", "scripts/merge.ps1"), "<#\n.SYNOPSIS\nMerges the session folders.\n#>\nparam([string]$Source)\n", "comment-based help survives the strip and the prose beside it goes");
    const help = "<#\n.SYNOPSIS\nMerges.\n#>";
    assert.equal(strip(`param()\n${help}\n$x = 1\n`, "scripts/merge.ps1"), "param()\n$x = 1\n", "help between statements is not where Get-Help reads it");
    assert.equal(strip(`param()\n$x = 1\n${help}\n`, "scripts/merge.ps1"), `param()\n$x = 1\n${help}\n`, "Get-Help reads script help at the end of the script");
    assert.equal(strip(`$x = 1\n${help}\n\nfunction Merge-Folder {\n}\n`, "scripts/merge.ps1"), `$x = 1\n${help}\n\nfunction Merge-Folder {\n}\n`, "Get-Help reads function help one blank line above the function");
    assert.equal(strip(`$x = 1\n${help}\n\n\nfunction Merge-Folder {\n}\n`, "scripts/merge.ps1"), "$x = 1\n\n\nfunction Merge-Folder {\n}\n", "two blank lines separate help from the function below it");
    assert.equal(strip(`$x = 1\nfunction Merge-Folder {\n  ${help}\n  param()\n}\n`, "scripts/merge.ps1"), `$x = 1\nfunction Merge-Folder {\n  ${help}\n  param()\n}\n`, "Get-Help reads function help at the start of the function body");
    assert.equal(strip(`$x = 1\nfunction Merge-Folder {\n  param()\n  'merged'\n  ${help}\n}\n$y = 2\n`, "scripts/merge.ps1"), `$x = 1\nfunction Merge-Folder {\n  param()\n  'merged'\n  ${help}\n}\n$y = 2\n`, "Get-Help reads function help at the end of the function body");
    assert.equal(strip(`$x = 1\nfunction Merge-Folder (\n  [string]$Source\n) {\n  ${help}\n}\n$y = 2\n`, "scripts/merge.ps1"), `$x = 1\nfunction Merge-Folder (\n  [string]$Source\n) {\n  ${help}\n}\n$y = 2\n`, "a function head may spread its parameters over several lines");
    assert.equal(strip(`$x = 1\nfunction Merge-Folder {\n  if ($x) {\n    'merged'\n    ${help}\n  }\n}\n$y = 2\n`, "scripts/merge.ps1"), `$x = 1\nfunction Merge-Folder {\n  if ($x) {\n    'merged'\n  }\n}\n$y = 2\n`, "help closing an if block is not function help");
    const fnEnd = (inner) => `$x = 1\nfunction Merge-Folder {\n${inner}\n  ${help}\n}\n$y = 2\n`;
    for (const inner of ["  '{'", "  \"}\"", "  $s = @'\n}\n'@", "  $h = @{ a = '}' }", "  Write-Output `{", "  \"$('}')\""]) {
      assert.equal(strip(fnEnd(inner), "scripts/merge.ps1"), fnEnd(inner), `a brace inside ${JSON.stringify(inner.trim())} does not move the function body that holds the help`);
    }
    const ifEnd = `$x = 1\nfunction Merge-Folder {\n  if ($x) {\n    '}'\n    ${help}\n  }\n}\n$y = 2\n`;
    assert.equal(strip(ifEnd, "scripts/merge.ps1"), "$x = 1\nfunction Merge-Folder {\n  if ($x) {\n    '}'\n  }\n}\n$y = 2\n", "a quoted brace does not turn help closing an if block into function help");
    for (const [source, where] of [
      [`'before'\n${help}\n$x = 1\n`, "after a string at the start of the script"],
      [`$x = 1\n${help}\n'after'\n`, "before a string at the end of the script"],
      [`\`$x = 1\n${help}\n$y = 2\n`, "after an escaped statement at the start of the script"],
      [`$x = 1\nfunction Merge-Folder {\n  'first'\n  ${help}\n  'last'\n}\n`, "between strings in a function body"],
    ]) {
      assert.equal(strip(source, "scripts/merge.ps1").includes(".SYNOPSIS"), false, `help ${where} is not where Get-Help reads it`);
    }
    for (const head of ["($n = (1 + 2))", "($n = ')')", "($n = '{')"]) {
      const source = `$x = 1\nfunction Merge-Folder ${head} {\n  ${help}\n}\n$y = 2\n`;
      assert.equal(strip(source, "scripts/merge.ps1"), source, `a function head ${head} still opens a function body`);
    }
    assert.equal(strip("describe(\"x\", () => {\n  // note\n\n  test();\n});\n", "src/a.ts"), "describe(\"x\", () => {\n  test();\n});\n", "a removed run directly after an opening bracket takes the blank line below it");
    assert.equal(strip("if (a) {\n  b();\n\n  // note\n}\n", "src/a.ts"), "if (a) {\n  b();\n}\n", "a removed run directly before a closing bracket takes the blank line above it");
    assert.equal(strip("f({\n  // one\n\n  // two\n});\n", "src/a.ts"), "f({\n});\n", "removals that meet across a blank line keep neither the blank nor any code between them");
    const asi = "function f() { return /* why\n*/ 1; }";
    const asiStripped = strip(asi, "src/a.ts");
    assert.equal(asiStripped, "function f() { return\n1; }", "a removed block comment holding a line break leaves one, so automatic semicolon insertion is unchanged");
    assert.equal(new Function(`${asiStripped}; return f();`)(), new Function(`${asi}; return f();`)());
    assert.equal(strip("<div title=\"<!-- kept -->\">ok</div><!-- note -->\n", "a.html"), "<div title=\"<!-- kept -->\">ok</div>\n");
    const adjacent = "function f() { return /* first *//* second\n*/ 1; }";
    const adjacentStripped = strip(adjacent, "src/a.ts");
    assert.equal(adjacentStripped, "function f() { return\n1; }", "merged removals keep the strongest separator either needed");
    assert.equal(new Function(`${adjacentStripped}; return f();`)(), undefined);
    assert.equal(strip("div/* prose */.active { color: red; }\na /* prose */ b {}\n", "a.css"), "div.active { color: red; }\na  b {}\n", "CSS removal inserts no whitespace a selector would read");
    assert.equal(strip("<p>hello<!-- prose -->world</p>\n", "a.html"), "<p>helloworld</p>\n", "HTML removal inserts no text");
    assert.equal(strip("<pre>A\n<!-- note --> B</pre><pre>A <!-- note -->\nB</pre>\n  <!-- line -->\n", "a.html"), "<pre>A\n B</pre><pre>A \nB</pre>\n  \n", "HTML removal takes the comment and nothing around it");
    const separator = String.fromCharCode(0x2028);
    const terminated = `function f() { const value = 1; // prose${separator}return value + 1; }`;
    const terminatedStripped = strip(terminated, "src/a.ts");
    assert.equal(terminatedStripped, `function f() { const value = 1;${separator}return value + 1; }`);
    assert.equal(new Function(`${terminatedStripped}; return f();`)(), 2);
    const adjacentRegex = "function f() { const r = /a//* prose */; return r.test(\"a\"); }";
    assert.equal(new Function(`${strip(adjacentRegex, "src/a.ts")}; return f();`)(), true, "a regex followed directly by a comment keeps its code");
    const crlf = "const s = \"a\\\r\n// literal\";\r\n";
    assert.equal(strip(crlf, "src/a.ts"), crlf);
    assert.equal(strip(source, "packages/sparkdown/src/inkjs/a.ts"), source, "an exempt file is returned unchanged");
    const mpl = "/* This Source Code Form is subject to the terms of the Mozilla Public\n * License, v. 2.0. If a copy of the MPL was not distributed with this\n * file, You can obtain one at https://mozilla.org/MPL/2.0/. */\n";
    const mit = "/**\n * Based on rainbowBrackets <https://github.com/eriknewland/rainbowbrackets>\n *\n * Copyright (c) 2023 eriknewland\n * Released under the MIT License.\n */\n";
    const ported = "// Copying types, ported from Luau's `Clone.cpp`; Luau is MIT-licensed (see\n// `LICENSE-luau.txt`).\n";
    const symbols = "// ©2024 Example Holder\n// SPDX-FileCopyrightText: 2024 Example Holder\n";
    const fullMit = "/*\n * MIT License\n *\n * Copyright (c) 2024 Example Holder\n *\n * Permission is hereby granted, free of charge, to any person obtaining a copy\n * of this software.\n *\n * THE SOFTWARE IS PROVIDED \"AS IS\", WITHOUT WARRANTY OF ANY KIND.\n */\n";
    const apache = "/*\n * Copyright 2024 Example Holder\n *\n * Licensed under the Apache License, Version 2.0 (the \"License\");\n * you may not use this file except in compliance with the License.\n *\n *     http://www.apache.org/licenses/LICENSE-2.0\n *\n * Unless required by applicable law or agreed to in writing, software\n * distributed under the License is distributed on an \"AS IS\" BASIS.\n */\n";
    const bsd = "/*\n * Copyright (c) 2024 Example Holder\n *\n * Redistribution and use in source and binary forms, with or without\n * modification, are permitted provided that the following conditions are met:\n *\n * 1. Redistributions of source code must retain the above copyright notice.\n * 2. Redistributions in binary form must reproduce the above copyright notice.\n * 3. All advertising materials mentioning features or use of this software\n *    must display the following acknowledgement.\n *\n * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS \"AS IS\".\n */\n";
    for (const notice of [mpl, mit, ported, symbols, fullMit, apache, bsd]) {
      assert.equal(strip(`${notice}\n// prose\nexport const n = 1;\n`, "src/a.ts"), `${notice}\nexport const n = 1;\n`, "a licence notice is kept verbatim while the prose beside it goes");
    }
    assert.equal(strip("// Copyright (c) 2024 Example Holder\n//\n// SPDX-License-Identifier: MIT\n//\n// The parser reads the header first.\nexport const n = 1;\n", "src/a.ts"), "// Copyright (c) 2024 Example Holder\n//\n// SPDX-License-Identifier: MIT\nexport const n = 1;\n", "an empty comment line between two notice paragraphs belongs to the notice, and a prose paragraph after one is removed");
    assert.equal(strip("// keeps the copyright header because the generator depends on it\nexport const n = 1;\n", "src/a.ts"), "export const n = 1;\n");
    const mixedDoc = "/**\n * Loads raw files.\n * @type {import('esbuild').Plugin}\n */\nconst p = {};\n";
    assert.equal(strip(mixedDoc, "src/a.ts"), "const p = {};\n", "TypeScript reads no JSDoc types in a TypeScript file");
    assert.equal(stripComments(mixedDoc, "src/a.js", { root: checkout, scanner: "fallback" }), mixedDoc, "without TypeScript's JSDoc parser a JavaScript doc comment holding a tag is kept whole");
    assert.equal(stripComments("/** Loads raw files. */\nconst p = {};\n", "src/a.js", { root: checkout, scanner: "fallback" }), "const p = {};\n", "without TypeScript a JavaScript doc comment holding no tag is still removed");
    if (typescript) {
      const jsStrip = (text, file = "src/a.js") => stripComments(text, file);
      assert.equal(jsStrip(mixedDoc), "/** @type {import('esbuild').Plugin} */\nconst p = {};\n", "a JavaScript doc comment keeps the tags TypeScript reads and loses its prose");
      assert.equal(jsStrip("  /**\n   * Adds.\n   * @param {number} a the left side\n   * @returns {number}\n   */\n  function f(a) { return a; }\n", "src/a.mjs"), "  /**\n   * @param {number} a the left side\n   * @returns {number}\n   */\n  function f(a) { return a; }\n");
      assert.equal(jsStrip("/** Prose. @example is described here **/\nconst q = 1;\n"), "const q = 1;\n", "a tag TypeScript does not read is prose");
      assert.equal(jsStrip("/** See {@link Other} and @example usage. */\nlet value;\n"), "let value;\n");
      assert.equal(jsStrip("/** See {@link Other @type {number}}. */\nlet value;\n"), "let value;\n", "text inside an inline link is never a tag");
      assert.equal(jsStrip("/** The value.\n * @type string | number\n */\nlet value;\n"), "/** @type string | number */\nlet value;\n", "an unbraced type is the whole type TypeScript parses after @type");
      assert.equal(jsStrip("/** Accepts a literal { character.\n * @type {number}\n */\nlet value;\n"), "/** @type {number} */\nlet value;\n", "a brace in the prose does not hide the tags after it");
      assert.equal(jsStrip("/**\n * @example {\n * @type {number}\n */\nlet value;\n"), "/** @type {number} */\nlet value;\n", "a brace in a tag TypeScript does not read does not hide the tags after it");
      assert.equal(jsStrip("/** Counter.\n * @type\n * {{ a: number,\n *   b: { c: string } }}\n */\nlet value;\n"), "/**\n * @type\n * {{ a: number,\n *   b: { c: string } }}\n */\nlet value;\n", "a type expression may start on the line after its tag");
      assert.equal(jsStrip("/**\n * @param {{ a: { b: number } }} o the options @ the edge\n * @returns {number}\n */\nfunction g(o) { return 1; }\n"), "/**\n * @param {{ a: { b: number } }} o the options @ the edge\n * @returns {number}\n */\nfunction g(o) { return 1; }\n", "a comment of tags TypeScript reads is a directive and stays as written");
      assert.equal(jsStrip("/**\n * The options.\n * @typedef {Object} Options\n * @property {string} name the label\n */\n"), "/**\n * @typedef {Object} Options\n * @property {string} name the label\n */\n", "a typedef keeps its property tags");
      assert.equal(jsStrip("/** Prose.\n * @param value {number}\n */\nfunction f(value) { return value; }\n"), "/** @param value {number} */\nfunction f(value) { return value; }\n", "a name-first parameter type is a tag TypeScript reads");
      for (const tag of ["@this Number", "@enum {number}", "@extends Base", "@implements Disposable", "@private", "@readonly", "@type *", "@type {'} @example hi'}"]) {
        assert.equal(jsStrip(`/** Prose.\n * ${tag}\n */\nlet value;\n`), `/** ${tag} */\nlet value;\n`, `${tag} is kept as TypeScript reads it`);
      }
      const asiDoc = "function f() { return /** Counter.\n * @type {number}\n */ 1; }";
      const asiDocStripped = jsStrip(asiDoc);
      assert.equal(asiDocStripped, "function f() { return /**\n * @type {number}\n */ 1; }", "a rewritten doc comment after code keeps the line break automatic semicolon insertion reads");
      assert.equal(new Function(`${asiDocStripped}; return f();`)(), undefined);
      assert.equal(jsStrip("/** Counter. @type {number} */\nlet value;\n"), "/** @type {number} */\nlet value;\n", "a tag after prose on the same line is kept");
      const objectTypeStripped = jsStrip("/** Counter.\n * @type {{\n * answer: number\n * }}\n */\nlet value;\n");
      assert.equal(objectTypeStripped, "/**\n * @type {{\n * answer: number\n * }}\n */\nlet value;\n", "a type expression spanning lines is kept whole");
      assert.deepEqual(refusedComments(objectTypeStripped, "src/a.js"), [], "the rewritten comment is a directive");
      assert.equal(jsStrip(jsStrip(mixedDoc)), jsStrip(mixedDoc), "stripping a rewritten doc comment again changes nothing");
    }
  } finally {
    fs.rmSync(checkout, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
  console.log("PASS: comment policy classifier, scanner, strip function and edit route");
}
const nul = String.fromCharCode(0), esc = String.fromCharCode(0x1b), bs = String.fromCharCode(92);
const writeHazards = [
  [event("Write", { file_path: "src/key.ts", content: `const SEP = "${nul}";\n` }), true],
  [event("Edit", { file_path: "src/key.ts", old_string: "a", new_string: `b${esc}[0m` }), true],
  [event("apply_patch", { command: `*** Begin Patch\n*** Update File: src/key.ts\n@@\n-a\n+const SEP = "${nul}";\n*** End Patch` }), true],
  [event("Write", { file_path: "src/key.ts", content: `const SEP = "${bs}u0000";\r\n\tx\n` }), false],
  [event("Bash", { command: `Set-Location C:/w; [IO.File]::WriteAllText("packages/a.ts", $t)` }), true],
  [event("Bash", { command: `$p = 'packages/a.ts'; $t = [System.IO.File]::ReadAllText($p)` }), true],
  [event("Bash", { command: `$w = "src"; [IO.File]::WriteAllText("$w/a.ts", $t)` }), true],
  [event("Bash", { command: `[IO.Path]::GetFullPath('a.ts')` }), true],
  [event("Bash", { command: `[IO.File]::WriteAllText('C:${bs}w${bs}a.ts', $t); [IO.File]::ReadAllText("/tmp/a")` }), false],
  [event("Bash", { command: `$w = "C:/w"; [System.IO.File]::WriteAllText("$w/a.ts", $t); [IO.File]::ReadAllText((Join-Path $PWD 'a'))` }), false],
  [event("Bash", { command: `Get-ChildItem | % { [IO.File]::ReadAllText($_.FullName) }` }), false],
  [event("Bash", { command: `[IO.File]::WriteAllText((Join-Path 'packages' 'a.ts'), $t)` }), true],
  [event("Bash", { command: `[IO.File]::WriteAllText(('packages/a.ts'), $t)` }), true],
  [event("Bash", { command: "[IO.File]::WriteAllText( `\n  'packages/a.ts', $t)" }), true],
  [event("Bash", { command: `# [IO.File]::ReadAllText('a.ts')\ngit status` }), false],
  [event("Bash", { command: `$body = @"\n[IO.File]::WriteAllText('a.ts', $t)\n"@\nSet-Content -Path (Join-Path $PWD 'notes.md') -Value $body` }), false],
  [event("Bash", { command: `Write-Output '[IO.File]::WriteAllText(''rel.ts'', $t)'` }), false],
  [event("Bash", { command: `$w = "$env:TEMP/x.ts"; [IO.File]::WriteAllText($w, $t)` }), false],
  [event("Bash", { command: `$r = "C:/w"; $w = "$r/a.ts"; [IO.File]::WriteAllText($w, $t)` }), false],
  [event("Bash", { command: `$r = "src"; $w = "$r/a.ts"; [IO.File]::WriteAllText($w, $t)` }), true],
  [event("Bash", { command: `$p='packages/a.ts'; [IO.File]::WriteAllText($p, $t)` }), true],
  [event("Bash", { command: `[IO.File]::WriteAllText((Join-Path -ChildPath 'a.ts' -Path 'packages'), $t)` }), true],
  [event("Bash", { command: `[IO.File]::WriteAllText((Join-Path -Path:packages -ChildPath:a.ts), $t)` }), true],
  [event("Bash", { command: `[IO.File]::WriteAllText((Join-Path -Resolve 'packages' 'a.ts'), $t)` }), true],
  [event("Bash", { command: `[IO.File]::WriteAllText((Join-Path -Path $($PWD) -ChildPath 'a.ts'), $t)` }), false],
  [event("Bash", { command: `[IO.File]::WriteAllText((Join-Path (Get-Location) 'a.ts'), $t)` }), false],
  [event("Bash", { command: `[IO.File]::WriteAllText((Join-Path -ChildPath 'a.ts' -Path $PWD), $t)` }), false],
  [event("Bash", { command: `Write-Output "$([IO.File]::WriteAllText('packages/a.ts', 'x'))"` }), true],
  [event("Bash", { command: `Write-Output "$([IO.File]::WriteAllText('C:/w/a.ts', 'x'))"` }), false],
  [event("Bash", { command: `$r = "C:/w"; Write-Output "$([IO.File]::WriteAllText("$r/a.ts", 'x'))"` }), false],
  [event("Bash", { command: `[IO.File]::WriteAllText((Join-Path -Verbose 'C:/absolute-root' 'child.ts'), 'x')` }), false],
  [event("Bash", { command: `[IO.File]::WriteAllText((Join-Path -Verbose 'packages' 'child.ts'), 'x')` }), true],
];
const inRoot = (e) => ({ ...e, cwd: root });
const checks = [
  [event("Bash", { command: "git stash pop" }), true],
  [event("Bash", { command: "git stash list" }), false],
  [inRoot(event("Bash", { command: "cd packages/sparkdown && npx vitest run" })), true],
  [inRoot(event("Bash", { command: "node scripts/test-suite.mjs start packages/sparkdown" })), true],
  [inRoot(event("Bash", { command: "node scripts/test-suite.mjs status .git/test-suites/run-1" })), false],
  [inRoot(event("Bash", { command: "npm run typecheck" })), true],
  [inRoot(event("Bash", { command: "npm run typecheck -- packages/sparkdown/tsconfig.json" })), false],
  [event("Bash", { command: "gh issue create --title x" }), true],
  [event("Bash", { command: "gh issue create --title x --type Task -R ImpowerGames/impower-internal" }), false],
  [event("Bash", { command: 'irm -InFile $(Get-Content "C:\\dist\\") -Method Post -Uri https://api.github.com/repos/ImpowerGames/impower/issues -Body @{title="x"}' }), true],
  [event("Write", { file_path: "C:\\repo\\packages\\sparkdown\\language\\sparkdown.language-grammar.json" }), true],
  [event("Edit", { file_path: "definitions/yaml/sparkdown.language-grammar.yaml" }), false],
  [event("Edit", { file_path: "definitions/yaml/grammar/selectors.yaml" }), false],
  [event("Write", { file_path: "C:\\repo\\packages\\sparkdown\\language\\sparkdown-luau.language-config.json" }), true],
  [event("Edit", { file_path: "vscode-sparkdown/language/sparkdown-luau.language-config.json" }), true],
  [event("Edit", { file_path: "packages/sparkdown/language/sparkdown-luau.language-grammar.json" }), true],
  [event("Edit", { file_path: "vscode-sparkdown/language/sparkdown-luau.language-snippets.json" }), true],
  [event("Edit", { file_path: "definitions/yaml/sparkdown-luau.language-config.yaml" }), false],
  [event("apply_patch", { command: "*** Begin Patch\n*** Update File: ordinary.txt\n@@\n-a\n+b\n*** Add File: packages/sparkdown/language/sparkdown.language-config.json\n+{}\n*** End Patch" }), true],
  [event("apply_patch", { command: "*** Begin Patch\r\n*** Update File: plain.txt\r\n*** Move to: vscode-sparkdown/language/sparkdown.language-snippets.json\r\n@@\r\n-a\r\n+b\r\n*** End Patch" }), true],
  [event("apply_patch", { command: "*** Begin Patch\n*** Delete File: packages/sparkdown/language/sparkdown.language-grammar.json\n*** End Patch" }), true],
  [event("apply_patch", { command: "*** Begin Patch\n*** Add File: docs/example.txt\n+*** Update File: packages/sparkdown/language/sparkdown.language-grammar.json\n*** End Patch" }), false],
  ...writeHazards,
  [event("Bash", { command: `gh pr checks 1 --jq '.[] | select(.name == "test-suite")'` }), false],
];
const config = JSON.parse(fs.readFileSync(path.join(root, ".codex/hooks.json"), "utf8"));
const group = config.hooks.PreToolUse[0], hook = group.hooks[0];
const shell = process.platform === "win32" ? "powershell.exe" : "bash";
const args = process.platform === "win32" ? ["-NoProfile", "-NonInteractive", "-Command", hook.commandWindows] : ["-c", hook.command];
for (const [payload, blocked] of checks) {
  assert.ok(new RegExp(group.matcher).test(payload.tool_name), "configured matcher covers " + payload.tool_name);
  assert.equal(Boolean(decide(normalize(payload, "codex"))), blocked, JSON.stringify(payload));
  const child = spawnSync(shell, args, { cwd: path.join(root, "scripts"), input: JSON.stringify(payload), encoding: "utf8", windowsHide: true });
  assert.equal(child.status, 0, child.stderr);
  assert.equal(Boolean(child.stdout.trim() && JSON.parse(child.stdout).hookSpecificOutput?.permissionDecision === "deny"), blocked, child.stdout);
}
const malformed = spawnSync(shell, args, { cwd: root, input: "{broken", encoding: "utf8", windowsHide: true });
assert.equal(malformed.status, 2);
assert.match(malformed.stderr, /could not check/);
assert.throws(() => normalize(event("apply_patch", {}), "codex"), /missing/);
assert.throws(() => normalize(event("Bash", {}), "codex"), /missing/);
assert.throws(() => normalize({}, "unknown"), /adapter/);

{
  const scratch = fs.mkdtempSync(path.join(process.env.IMPOWER_WRITER_ARTIFACT_DIR || os.tmpdir(), "stale-registry-"));
  console.log(`Stale registry scratch repository: ${scratch}`);
  const main = path.join(scratch, "main"), stale = path.join(scratch, "stale writer"), live = path.join(scratch, "live");
  fs.mkdirSync(main);
  const git = args => {
    const result = spawnSync("git", args, { cwd: main, encoding: "utf8", windowsHide: true });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  git(["init"]);
  git(["-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", "commit", "--allow-empty", "-m", "fixture"]);
  git(["worktree", "add", "--detach", stale, "HEAD"]);
  git(["worktree", "add", "--detach", live, "HEAD"]);
  fs.renameSync(stale, path.join(scratch, "moved"));
  assert.match(git(["worktree", "list", "--porcelain"]), /prunable/);
  const slash = value => value.split(path.sep).join("/");
  for (const shell of ["bash", "powershell"]) {
    const judge = (command, cwd = main) => decide({ kind: "shell", command, shell, cwd });
    assert.equal(judge(`git worktree add -b writer '${slash(path.join(scratch, "new writer"))}' HEAD`), null, `${shell}: unrelated stale registration allows setup`);
    assert.equal(judge("npm install", live), null, `${shell}: existing checkout setup survives an unrelated stale registration`);
    if (process.platform !== "win32") assert.equal(judge(`npm --prefix '${slash(live)}' install`), null, `${shell}: non-Windows checkout prefix setup survives an unrelated stale registration`);
    for (const target of [stale, path.join(stale, "child"), scratch]) {
      assert.match(judge(`git worktree add -b writer '${slash(target)}' HEAD`) ?? "", /overlaps missing registered checkout/, `${shell}: missing target and ancestor/descendant overlaps stay protected`);
    }
    const admin = git(["-C", live, "rev-parse", "--absolute-git-dir"]).trim();
    fs.writeFileSync(path.join(admin, "filer-owner.json"), "{}");
    assert.match(judge(`npm --prefix '${slash(live)}' install`) ?? "", /owned filing/, `${shell}: existing owned checkout stays protected`);
    fs.unlinkSync(path.join(admin, "filer-owner.json"));
  }
  fs.symlinkSync(path.join(scratch, "absent"), stale, process.platform === "win32" ? "junction" : "dir");
  assert.match(decide({ kind: "shell", command: "npm install", shell: "powershell", cwd: main }) ?? "", /ownership cannot be checked/, "an existing entry with unknown physical identity stays conservative");
  fs.unlinkSync(stale);
  const staleParent = path.join(scratch, "stale parent"), nested = path.join(staleParent, "nested");
  fs.mkdirSync(staleParent);
  git(["worktree", "add", "--detach", nested, "HEAD"]);
  fs.renameSync(staleParent, path.join(scratch, "moved parent"));
  fs.symlinkSync(path.join(scratch, "absent parent"), staleParent, process.platform === "win32" ? "junction" : "dir");
  assert.match(decide({ kind: "shell", command: "npm install", shell: "powershell", cwd: main }) ?? "", /ownership cannot be checked/, "an existing dangling ancestor cannot establish a missing registration's identity");
}
const bash = process.platform === "win32" ? testShell() : "bash";
const portable = spawnSync(bash, ["-c", hook.command], { cwd: path.join(root, "scripts"), input: JSON.stringify(checks[0][0]), encoding: "utf8", windowsHide: true });
assert.equal(portable.status, 0, portable.stderr);
assert.match(portable.stdout, /permissionDecision.*deny/);
const settings = JSON.parse(fs.readFileSync(path.join(root, ".claude/settings.json"), "utf8"));
const missingNode = spawnSync(bash, ["-c", "node() { return 127; }; " + settings.hooks.PreToolUse[0].hooks[0].command], { cwd: root, input: JSON.stringify(checks[5][0]), env: { ...process.env, CLAUDE_PROJECT_DIR: root }, encoding: "utf8", windowsHide: true });
assert.equal(missingNode.status, 2, "missing runtime must block generated-file edits");
assert.match(missingNode.stderr, /node|runtime/i, "a blocking runtime failure needs an actionable reason");
if (process.platform === "win32") {
  const missingCommand = hook.commandWindows.replace("& node ", "& impower_node_missing_probe ");
  assert.notEqual(missingCommand, hook.commandWindows);
  const result = spawnSync(shell, ["-NoProfile", "-NonInteractive", "-Command", missingCommand], { cwd: root, input: JSON.stringify(checks[0][0]), encoding: "utf8", windowsHide: true });
  assert.equal(result.status, 2, "a missing Windows runtime must block, not report a non-blocking hook failure");
  assert.match(result.stderr, /Repository hook|node|runtime/i);
}
assert.ok(decide(normalize(event("MultiEdit", { file_path: "src/key.ts", edits: [{ old_string: "a", new_string: "b" }, { old_string: "c", new_string: `d${nul}` }] }), "claude")));
assert.equal(decide(normalize(event("Bash", { command: `[IO.File]::ReadAllText('a.ts')` }), "claude")), null, "bash has no .NET calls");
const dotnetHook = settings.hooks.PreToolUse.find((g) => g.matcher === "PowerShell").hooks[0].command;
for (const [command, blocked] of [[`$p = 'packages/a.ts'; [IO.File]::WriteAllText($p, $t)`, true], [`[IO.File]::WriteAllText('C:/w/a.ts', $t)`, false], ["git status", false]]) {
  const assertion = decide(normalize(event("PowerShell", { command }), "claude"));
  assert.equal(Boolean(assertion), blocked, command);
  const run = spawnSync(bash, ["-c", dotnetHook], { cwd: root, input: JSON.stringify(event("PowerShell", { command })), env: { ...process.env, CLAUDE_PROJECT_DIR: root }, encoding: "utf8", windowsHide: true });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(/permissionDecision.*deny/.test(run.stdout), blocked, command + " through the shipped hook");
}
const jqHook = settings.hooks.PreToolUse.find((g) => g.matcher === "PowerShell").hooks[1].command;
const listing = `gh api repos/o/r/issues/1/comments --paginate --jq '.[] | [.id, (.body | split("${bs}n")[0])] | @tsv'`;
assert.equal(decide(normalize(event("Bash", { command: listing }), "claude")), null, "bash passes embedded double quotes intact");
for (const [command, blocked] of [
  [listing, true],
  [`gh run list -q '.[] | select(.name | test("ubuntu"))'`, true],
  ['gh pr view 1 --jq=".title + `"x`""', true],
  [`gh api rate_limit -q'.rate.limit | tostring == "5000"'`, true],
  [`$out = gh api x --jq '.a == "b"'`, true],
  [`env gh api x --jq '.a == "b"'`, true],
  [`gh pr checks 1 --jq '.[] | .name'`, false],
  [`git log -q --format='"%s"'`, false],
  [`Write-Output "gh --jq '.a + x'"`, false],
]) {
  assert.equal(Boolean(decide(normalize(event("PowerShell", { command }), "claude"))), blocked, command);
  const run = spawnSync(bash, ["-c", jqHook], { cwd: root, input: JSON.stringify(event("PowerShell", { command })), env: { ...process.env, CLAUDE_PROJECT_DIR: root }, encoding: "utf8", windowsHide: true });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(/permissionDecision.*deny/.test(run.stdout), blocked, command + " through the shipped hook");
}
{
  const scratch = fs.mkdtempSync(path.join(process.env.IMPOWER_WRITER_ARTIFACT_DIR || os.tmpdir(), "windows-setup-"));
  console.log(`Setup shell integration scratch repository: ${scratch}`);
  const main = path.join(scratch, "main"), log = path.join(scratch, "install output.log");
  fs.mkdirSync(main);
  const git = args => {
    const result = spawnSync("git", args, { cwd: main, encoding: "utf8", windowsHide: true });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  git(["init"]);
  fs.writeFileSync(path.join(main, "package.json"), JSON.stringify({ name: "setup-fixture", version: "1.0.0", scripts: { postinstall: "node verify.cjs" } }));
  fs.writeFileSync(path.join(main, "verify.cjs"), 'require("node:assert/strict").equal(process.env.PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD, "1"); require("node:fs").writeFileSync("installed.txt", process.cwd());');
  git(["add", "package.json", "verify.cjs"]);
  git(["-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", "commit", "-m", "fixture"]);
  const slash = value => value.replaceAll(path.sep, "/");
  const msys = value => process.platform === "win32" ? slash(value).replace(/^([A-Za-z]):/, (_, drive) => `/${drive.toLowerCase()}`) : value;
  const judge = (command, shell, cwd = main) => decide({ kind: "shell", command, shell, cwd });
  if (process.platform === "win32") {
    const nested = path.join(main, "nested writer");
    git(["worktree", "add", "--detach", nested, "HEAD"]);
    const nestedAdmin = git(["-C", nested, "rev-parse", "--absolute-git-dir"]);
    const command = `npm ci --prefix='${slash(nested)}'`;
    const leadingBoolean = `npm --save-dev true install --prefix='${slash(nested)}'`;
    const nativeHelp = `npm ci --legacy-bundling --help --prefix='${slash(nested)}'`;
    assert.equal(fs.existsSync(path.join(nested, "node_modules")), false);
    for (const shell of ["bash", "powershell", undefined]) {
      assert.match(judge(command, shell) ?? "", /npm prefix.*registered checkout.*direct Git Bash: cd/, command);
      assert.match(judge(leadingBoolean, shell) ?? "", /npm prefix.*registered checkout/, "leading Boolean setup keeps its destination check");
      assert.equal(judge(`npm ci --registry=https://registry.npmjs.org/ --help --prefix='${slash(nested)}'`, shell), null, "npm help accepts an inline registry URL before install");
    }
    fs.writeFileSync(path.join(nestedAdmin, "filer-owner.json"), "{}");
    for (const shell of ["bash", "powershell", undefined]) {
      assert.match(judge(command, shell) ?? "", /owned filing tree/, command);
      assert.match(judge(leadingBoolean, shell) ?? "", /owned filing tree/, "leading Boolean setup keeps its ownership check");
      assert.match(judge(`${command} --registry=https://registry.npmjs.org/ --help`, shell) ?? "", /owned filing tree/, "registry help keeps its configured path ownership check");
    }
    fs.unlinkSync(path.join(nestedAdmin, "filer-owner.json"));
    for (const shell of ["bash", "powershell", undefined]) {
      assert.equal(judge(`npm ci --help --prefix='${slash(nested)}'`, shell), null, "read-only npm help honors the prefix");
      assert.equal(judge(`npm --usage ci --prefix='${slash(nested)}'`, shell), null, "read-only npm usage honors the prefix");
      assert.equal(judge(`npm ci -h --prefix='${slash(nested)}'`, shell), null, "short npm help honors the prefix");
      assert.equal(judge(`npm -H ci --prefix='${slash(nested)}'`, shell), null, "uppercase npm help alias honors the prefix");
      assert.equal(judge(`npm ci '-?' --prefix='${slash(nested)}'`, shell), null, "quoted npm help alias honors the prefix");
      assert.equal(judge(`npm install lodash --help --prefix='${slash(nested)}'`, shell), null, "npm help with a package operand honors the prefix");
      assert.equal(judge(`npm install '@scope/example@latest' --help --prefix='${slash(nested)}'`, shell), null, "npm help with a scoped package honors the prefix");
      assert.equal(judge(`npm install --save-dev --help --prefix='${slash(nested)}'`, shell), null, "npm help with an install flag honors the prefix");
      assert.equal(judge(`npm ci --help=true --prefix='${slash(nested)}'`, shell), null, "explicit npm help honors the prefix");
      assert.equal(judge(`npm --usage true ci --prefix='${slash(nested)}'`, shell), null, "explicit npm usage before the selector honors the prefix");
      assert.equal(judge(`npm install --no-save --help --prefix='${slash(nested)}'`, shell), null, "npm help with no-save honors the prefix");
      assert.equal(judge(`npm install --save-dev true --help --prefix='${slash(nested)}'`, shell), null, "npm help with an explicit install Boolean honors the prefix");
      assert.equal(judge(`${leadingBoolean} --help`, shell), null, "leading Boolean help honors the prefix");
      assert.equal(judge(`npm ci --omit=dev --help --prefix='${slash(nested)}'`, shell), null, "npm help with a value option honors the prefix");
      assert.equal(judge(nativeHelp, shell), null, "installed npm metadata recognizes legacy-bundling help before install");
      assert.equal(judge(`npm --https-proxy 'http://localhost:3128' ci --help --prefix='${slash(nested)}'`, shell), null, "npm help accepts a separate proxy URL before install");
      assert.match(judge(`${command} --registry=https://registry.npmjs.org/`, shell) ?? "", /npm prefix.*registered checkout/);
      assert.equal(judge(`npm --legacy-bundling ci --help --prefix='${slash(nested)}'`, shell), null, "installed npm metadata recognizes a leading install option");
      assert.equal(judge(`npm install prefix --help --prefix='${slash(nested)}'`, shell), null, "package named prefix stays a positional operand");
      assert.equal(judge(`npm ci --offline --help --prefix='${slash(nested)}'`, shell), null, "npm offline help honors the prefix");
      assert.equal(judge(`npm --loglevel warn ci --help --prefix='${slash(nested)}'`, shell), null, "npm help with a leading value option honors the prefix");
      assert.match(judge(`npm ci --omit=dev --prefix='${slash(nested)}'`, shell) ?? "", /npm prefix.*registered checkout/);
      assert.match(judge(`npm ci --omit --help --prefix='${slash(nested)}'`, shell) ?? "", /npm option value is missing/);
      assert.match(judge(`${command} --help false`, shell) ?? "", /npm prefix.*registered checkout/);
      assert.match(judge(`npm --usage false ci --prefix='${slash(nested)}'`, shell) ?? "", /npm prefix.*registered checkout/);
      assert.match(judge(`${command} --help --usage=false`, shell) ?? "", /npm prefix.*registered checkout/);
      assert.match(judge(`npm install --save-dev --prefix='${slash(nested)}'`, shell) ?? "", /npm prefix.*registered checkout/);
      assert.match(judge(`${command} --help --no-usage`, shell) ?? "", /npm prefix.*registered checkout/);
      assert.match(judge(`${command} -- --help`, shell) ?? "", /npm prefix.*registered checkout/);
    }
    assert.match(judge(`${command} -?`, "bash") ?? "", /npm prefix.*registered checkout/);
    const alternateBin = path.join(scratch, "alternate npm");
    fs.mkdirSync(alternateBin);
    fs.writeFileSync(path.join(alternateBin, "npm.cmd"), "fixture");
    const originalPath = process.env.PATH;
    try {
      process.env.PATH = alternateBin + path.delimiter + originalPath;
      for (const shell of ["bash", "powershell", undefined]) {
        assert.equal(judge("npm ci", shell, nested), null, "direct setup works without verified npm metadata");
        assert.match(judge(nativeHelp, shell) ?? "", /npm prefix.*registered checkout/, "unverified npm metadata cannot authorize prefixed help");
        assert.match(judge(command, shell) ?? "", /npm prefix.*registered checkout/, "prefix protection works without verified npm metadata");
      }
    } finally {
      process.env.PATH = originalPath;
    }
  }
  const run = (command, shell) => {
    assert.equal(judge(command, shell), null, command);
    console.log(`Accepted ${shell} setup: ${command}`);
    const executable = shell === "powershell" ? "powershell.exe" : bash;
    const args = shell === "powershell" ? ["-NoProfile", "-NonInteractive", "-Command", `${command}; exit $LASTEXITCODE`] : ["-c", `set -o pipefail; ${command}`];
    const result = spawnSync(executable, args, { cwd: main, encoding: "utf8", windowsHide: true, timeout: 60000 });
    assert.equal(result.status, 0, `${command}\n${result.error ?? ""}\n${result.stdout}\n${result.stderr}`);
  };
  const shells = process.platform === "win32" ? ["bash", "powershell", "bash"] : ["bash"];
  for (const [index, shell] of shells.entries()) {
    const tree = path.join(scratch, `writer ${index}`), spelling = index === 0 ? msys(tree) : slash(tree);
    const add = `git worktree add -b setup-${index} '${spelling}' HEAD ${shell === "powershell" ? "*>" : ">"} '${slash(log)}' ${shell === "bash" ? "2>&1" : ""}`;
    run(add, shell);
    const location = shell === "bash" ? `cd '${spelling}' && PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1` : `Set-Location '${spelling}'; $env:PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD='1';`;
    for (const selector of ["install", "ci"]) {
      const install = `${location} npm ${selector} --no-audit --no-fund ${shell === "powershell" ? "*>" : ">"} '${index === 0 ? msys(log) : slash(log)}' ${shell === "bash" ? "2>&1" : ""}`;
      if (selector === "ci") assert.equal(judge(install, shell), null, install);
      else {
        run(install, shell);
        assert.equal(fs.readFileSync(path.join(tree, "installed.txt"), "utf8").toLowerCase(), tree.toLowerCase());
        assert.ok(fs.statSync(log).isFile());
      }
    }
    const sink = shell === "bash" ? "/dev/null 2>&1" : "$null";
    const nullOutput = `${location} npm ci --no-audit --no-fund ${shell === "powershell" ? "*>" : ">"} ${sink}`;
    if (index < 2) {
      fs.unlinkSync(path.join(tree, "installed.txt"));
      run(nullOutput, shell);
      assert.equal(fs.readFileSync(path.join(tree, "installed.txt"), "utf8").toLowerCase(), tree.toLowerCase());
    } else assert.equal(judge(nullOutput, shell), null, nullOutput);
    if (shell === "bash") {
      assert.equal(judge(`${location} npm ci --no-audit --no-fund >'${slash(log)}' 2>&1`, shell), null);
      assert.equal(judge(`${location} npm ci --no-audit --no-fund 2>&1 | tail -5`, shell), null);
    }
    for (const command of [
      `${location} npm ci > '$computed'`,
      `${location} npm ci >`,
      shell === "bash" ? "cd '$unknown' && npm ci" : "Set-Location $unknown; npm ci",
    ]) {
      const refusal = judge(command, shell) ?? "";
      assert.match(refusal, /direct Git Bash: cd.*npm ci.*direct PowerShell:/, command);
      assert.doesNotMatch(refusal, /filer-worktree|clean-worktrees/, command);
      assert.ok(refusal.includes(".agents/skills/resolve-issue/references/worktree.md"), command);
    }
    if (process.platform === "win32") {
      for (const command of [
        `npm install --prefix '${spelling}'`,
        `npm --prefix='${spelling}' ci`,
        `npm -C '${spelling}' ci`,
        `npm i -C='${spelling}'`,
      ]) {
        assert.match(judge(command, shell) ?? "", /npm prefix.*registered checkout.*direct Git Bash: cd/, command);
      }
      assert.equal(judge(`npm --prefix '${spelling}' --version`, shell), null);
      assert.equal(judge(`npm ci --prefix '${slash(path.join(scratch, "package fixture"))}'`, shell), null);
      assert.equal(judge(`npm ci --prefix '${slash(path.join(tree, "package fixture"))}'`, shell), null);
    }
    const admin = git(["-C", tree, "rev-parse", "--absolute-git-dir"]);
    fs.writeFileSync(path.join(admin, "filer-owner.json"), "{}");
    assert.match(judge(`${location} npm ci`, shell) ?? "", /owned filing/, "setup cannot bypass filer ownership");
    fs.unlinkSync(path.join(admin, "filer-owner.json"));
    assert.match(judge(`git worktree remove '${spelling}'`, shell) ?? "", /Direct git worktree remove is refused/);
    const redirectLink = `-redirect-${index}`;
    fs.symlinkSync(tree, path.join(main, redirectLink), process.platform === "win32" ? "junction" : "dir");
    for (const setup of ["npm ci", `git worktree add -b redirect-${index} './new-writer-${index}' HEAD`]) {
      const operator = shell === "powershell" ? "*>" : ">";
      for (const prefix of ["", "./"]) {
        const command = `${setup} ${operator} '${prefix}${redirectLink}/install.log'`;
        assert.match(judge(command, shell) ?? "", /Linked cleanup\/setup path refused/, command);
      }
      const ordinary = `${setup} ${operator} '-ordinary.log'`;
      assert.equal(judge(ordinary, shell), null, ordinary);
    }
  }
  if (process.platform === "win32") {
    for (const shell of ["bash", "powershell", undefined]) {
      const refusal = judge('cmd /c "npm install"', shell) ?? "";
      assert.match(refusal, /Explicit CMD execution is refused.*direct Git Bash:.*direct PowerShell:/);
      assert.doesNotMatch(refusal, /filer-worktree\.mjs remove|clean-worktrees --remove/, "CMD setup refusal only gives setup guidance");
    }
    assert.match(judge("npm --prefix /unqualified ci", "bash") ?? "", /no volume.*npm ci/);
    const tree = slash(path.join(scratch, "writer 1"));
    const bashInstall = `cd "${tree}" && PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm ci > "${slash(log)}" 2>&1`;
    const powerShellInstall = `Set-Location '${tree}'; $env:PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD='1'; npm ci > '${slash(log)}'`;
    assert.equal(judge(bashInstall, undefined), null);
    assert.equal(judge(powerShellInstall, undefined), null);
    const download = slash(path.join(scratch, "dl"));
    assert.equal(judge(`New-Item -ItemType Directory -Force "${download}"; Invoke-WebRequest https://example.test/fixture.zip -OutFile "${download}/fixture.zip"`, "powershell"), null);
    const unpack = slash(path.join(scratch, "code"));
    assert.equal(judge(`mkdir "${unpack}" && cd "${unpack}" && unzip -q "${download}/fixture.zip"`, "bash"), null);
  } else console.log("SKIP: Windows PowerShell and drive-qualified/MSYS setup spellings require Windows");
}
console.log("PASS: shared policy, complete multi-file patches, native hook configuration, nested cwd and blocking failures");
