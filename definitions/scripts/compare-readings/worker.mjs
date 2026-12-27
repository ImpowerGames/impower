const [, , baseBundle, headBundle] = process.argv;
const base = await import(baseBundle);
const head = await import(headBundle);

const attempt = (run) => {
  try {
    return run();
  } catch (error) {
    return { error: String(error?.message ?? error) };
  }
};

const lineAt = (text, offset) => text.slice(0, offset).split("\n").length;

const firstDifference = (a, b) => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) return i;
  return -1;
};

const scopeDifference = (text, a, b, [left, right]) => {
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\n" || a[i] === b[i]) continue;
    return `line ${lineAt(text, i)}, ${JSON.stringify(text.slice(i).split("\n")[0].slice(0, 30))}\n      ${left}: ${a[i]}\n      ${right}: ${b[i]}`;
  }
  return null;
};

const nodeDifference = (text, a, b) => {
  const at = firstDifference(a, b);
  if (at < 0) return null;
  const from = Number.parseInt(a[at] ?? b[at], 10);
  return `line ${lineAt(text, from)}\n      base: ${a[at] ?? "nothing"}\n      now:  ${b[at] ?? "nothing"}`;
};

const compareScript = ({ name, text, compiles }) => {
  const before = attempt(() => base.read(text));
  const after = attempt(() => head.read(text));
  const found = { name, differences: [], disagrees: null, disagreedBefore: false, compiled: false };
  if (before.error || after.error) {
    if (before.error !== after.error) found.differences.push(`reading: base ${before.error ?? "reads it"}, now ${after.error ?? "reads it"}`);
  } else {
    const sides = ["base", "now "];
    const checks = {
      "our parser's nodes": nodeDifference(text, before.nodes, after.nodes),
      "our parser's scopes": scopeDifference(text, before.treeScopes, after.treeScopes, sides),
      "VS Code's scopes": scopeDifference(text, before.editorScopes, after.editorScopes, sides),
    };
    for (const [what, difference] of Object.entries(checks)) if (difference) found.differences.push(`${what}: ${difference}`);
    found.disagrees = scopeDifference(text, after.editorScopes, after.treeScopes, ["VS Code   ", "our parser"]);
    found.disagreedBefore = scopeDifference(text, before.editorScopes, before.treeScopes, ["", ""]) !== null;
  }
  if (compiles) {
    const programs = [attempt(() => base.compile(text)), attempt(() => head.compile(text))].map((program) => program.error ?? program);
    found.compiled = true;
    if (programs[0] !== programs[1]) {
      const at = firstDifference(...programs);
      const near = (program) => program.slice(Math.max(0, at - 60), at + 60);
      found.differences.push(`program:\n      base: …${near(programs[0])}…\n      now:  …${near(programs[1])}…`);
    }
  }
  return found;
};

process.on("message", (message) => {
  if (message === "done") process.exit(0);
  const results = message.map(compareScript);
  process.send({
    count: results.length,
    compiled: results.filter(({ compiled }) => compiled).length,
    found: results.filter(({ differences, disagrees, disagreedBefore }) => differences.length > 0 || disagrees || disagreedBefore),
  });
});
process.send("ready");
