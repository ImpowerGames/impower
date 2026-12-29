import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readRepos } from "../repos.mjs";
import { outsideReason } from "../skills/clean-worktrees/clean-worktrees.mjs";

const sourceCheckout = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const GIT_VALUES = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--super-prefix", "--config-env", "--attr-source"]);
const ADD = { long: ["--reason"], short: ["-b", "-B"] };
const CLONE = {
  long: ["--origin", "--branch", "--revision", "--upload-pack", "--reference", "--reference-if-able", "--separate-git-dir", "--depth", "--shallow-since", "--shallow-exclude", "--jobs", "--filter", "--config", "--server-option", "--template", "--bundle-uri", "--ref-format"],
  short: ["-o", "-b", "-u", "-j", "-c"],
};
const GH_CLONE = { long: ["--upstream-remote-name"], short: ["-u"] };

const fold = (p) => (process.platform === "win32" ? path.resolve(p).toLowerCase() : path.resolve(p));
const same = (a, b) => fold(a) === fold(b);
const quoted = (p) => `'${p.split(path.sep).join("/")}'`;

function readOptions(tokens, read, { long, short }) {
  const values = {}, flags = new Set(), operands = [];
  const next = (at) => (tokens[at] ? read(tokens[at]) : null);
  let ended = false;
  for (let at = 0; at < tokens.length; at++) {
    const token = tokens[at], text = token.text;
    if (ended || text === "-" || !text.startsWith("-")) operands.push(token);
    else if (text === "--") ended = true;
    else if (text.startsWith("--")) {
      const equal = text.indexOf("="), flag = equal < 0 ? text : text.slice(0, equal);
      const name = long.find((option) => option === flag) ?? long.find((option) => flag.length > 3 && option.startsWith(flag));
      if (name) values[name] = equal < 0 ? next(++at) : read(token, equal + 1);
      else flags.add(flag);
    } else {
      for (let k = 1; k < text.length; k++) {
        const name = `-${text[k]}`;
        if (!short.includes(name)) { flags.add(name); continue; }
        values[name] = k + 1 < text.length ? read(token, k + 1) : next(++at);
        break;
      }
    }
  }
  return { values, flags, operands };
}

export function copyOperation(program, tokens, read) {
  if (program === "gh") {
    if (tokens[0]?.text !== "repo" || tokens[1]?.text !== "clone") return null;
    const end = tokens.findIndex((token) => token.text === "--");
    const { operands } = readOptions(tokens.slice(2, end < 0 ? undefined : end), read, GH_CLONE);
    if (!operands.length) return null;
    const passed = end < 0 ? [] : tokens.slice(end + 1), forwarded = readOptions(passed, read, CLONE);
    const destinations = [operands[1], ...forwarded.operands].filter(Boolean).map((token) => read(token));
    if (!destinations.length) destinations.push(undefined);
    if ("--separate-git-dir" in forwarded.values) destinations.push(forwarded.values["--separate-git-dir"]);
    return { form: "clone", gh: true, bases: [], source: read(operands[0], 0, false), destinations };
  }
  const bases = [];
  let gitDir, at = 0;
  while (tokens[at]?.text.startsWith("-")) {
    const text = tokens[at].text, equal = text.indexOf("=");
    if (GIT_VALUES.has(text)) {
      const value = tokens[at + 1] ? read(tokens[at + 1]) : null;
      if (text === "-C") bases.push(value);
      if (text === "--git-dir") gitDir = value;
      at += 2;
    } else {
      if (text.startsWith("--git-dir=")) gitDir = read(tokens[at], equal + 1);
      at++;
    }
  }
  const selector = tokens[at]?.text.toLowerCase();
  if (selector === "clone") {
    const { operands, values } = readOptions(tokens.slice(at + 1), read, CLONE);
    if (!operands.length) return null;
    const destinations = [operands[1] ? read(operands[1]) : undefined];
    if ("--separate-git-dir" in values) destinations.push(values["--separate-git-dir"]);
    return { form: "clone", bases, source: read(operands[0], 0, false), destinations };
  }
  if (selector !== "worktree" || tokens[at + 1]?.text.toLowerCase() !== "add") return null;
  const { operands, values, flags } = readOptions(tokens.slice(at + 2), read, ADD);
  if (!operands.length) return null;
  return {
    form: "worktree", bases, gitDir,
    destination: read(operands[0]),
    commit: operands[1] ? read(operands[1]) : undefined,
    branch: values["-b"] ?? values["-B"] ?? null,
    detached: flags.has("-d") || flags.has("--detach"),
  };
}

function statOf(p) {
  try { return fs.statSync(p); }
  catch (error) { if (["ENOENT", "ENOTDIR"].includes(error.code)) return null; throw error; }
}

function repositoryAt(dir, git) {
  if (!statOf(dir)?.isDirectory()) return null;
  try {
    const common = git(dir, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
    const main = git(dir, ["worktree", "list", "--porcelain", "-z"]).split("\0")[0].replace(/^worktree /, "");
    return { dir, common: fs.realpathSync.native(common), main: path.resolve(main) };
  } catch (error) {
    if (error.outsideRepository) return null;
    throw error;
  }
}

function namesThisRepository(url) {
  const parts = url.replace(/[?#].*$/, "").replace(/\/+$/, "").replace(/\.git$/i, "").split(/[/:]/);
  return parts.slice(-2).join("/").toLowerCase() === readRepos().code.toLowerCase();
}

function isCopy(repo, git, depth = 0) {
  const own = repositoryAt(sourceCheckout, git);
  if (own && same(own.common, repo.common)) return true;
  if (depth > 3) return false;
  const urls = git(repo.dir, ["remote", "-v"]).split(/\r?\n/).map((line) => /^\S+\t(.+) \((?:fetch|push)\)/.exec(line)?.[1]).filter(Boolean);
  return [...new Set(urls)].some((url) => sourceKind(url, repo.main, git, { depth: depth + 1 }) === "ours");
}

function sourceKind(source, base, git, { gh = false, depth = 0 } = {}) {
  if (source === null) return "unknown";
  const kind = (ours) => (ours ? "ours" : "other");
  const drive = /^[A-Za-z]:[\\/]/.test(source);
  if (gh && !source.includes("/")) return kind(source.toLowerCase() === readRepos().code.split("/")[1].toLowerCase());
  let local = source;
  if (/^file:\/\//i.test(source)) {
    try { local = fileURLToPath(source); } catch { return "unknown"; }
  } else if (gh || (!drive && /^[^/\\:]+:/.test(source))) return kind(namesThisRepository(source));
  if (!path.isAbsolute(local) && base === null) return "unknown";
  const at = base === null ? path.resolve(local) : path.resolve(base, local);
  const found = [at, `${at}.git`].find((p) => statOf(p));
  if (!found) return "other";
  if (!statOf(found).isDirectory()) return "unknown";
  const repo = repositoryAt(found, git);
  return kind(repo !== null && isCopy(repo, git, depth));
}

function physicalOf(target) {
  const rest = [];
  for (let at = path.resolve(target); ; at = path.dirname(at)) {
    try { return path.join(fs.realpathSync.native(at), ...rest); }
    catch (error) {
      if (error.code !== "ENOENT" || path.dirname(at) === at) throw error;
      rest.unshift(path.basename(at));
    }
  }
}

function foldersAbove(target) {
  const found = [];
  for (let at = path.dirname(physicalOf(target)); ; at = path.dirname(at)) {
    found.push(at);
    if (path.dirname(at) === at) return found;
  }
}

function inJobFolder(target, git) {
  return foldersAbove(target).some((folder) => {
    const name = /^(.+)\.(?:review|filer)-jobs$/i.exec(path.basename(folder))?.[1];
    const repo = name ? repositoryAt(path.join(path.dirname(folder), name), git) : null;
    return repo !== null && same(fs.realpathSync.native(repo.main), path.join(path.dirname(folder), name)) && isCopy(repo, git);
  });
}

function inWriterDirectory(target) {
  return foldersAbove(target).some((folder) => {
    const issue = /^writer-(\d+)-./.exec(path.basename(folder))?.[1];
    if (!issue) return false;
    try {
      const owner = JSON.parse(fs.readFileSync(path.join(folder, "owner.json"), "utf8"));
      return owner?.issue === Number(issue) && owner.attempt === path.basename(folder) && typeof owner.worktree === "string" && path.isAbsolute(owner.worktree);
    } catch { return false; }
  });
}

function branchOf({ branch, commit, detached }, destination, repo, git) {
  if (branch) return branch;
  if (detached) return null;
  if (!commit) return path.basename(destination);
  const refs = git(repo.dir, ["for-each-ref", "--format=%(refname)", `refs/heads/${commit}`, `refs/remotes/*/${commit}`]);
  return refs.split(/\r?\n/).some((ref) => ref === `refs/heads/${commit}` || /^refs\/remotes\/[^/]+\//.test(ref) && ref.replace(/^refs\/remotes\/[^/]+\//, "") === commit) ? commit : null;
}

function worktreeRoute(main, name, commit = "origin/main") {
  const target = path.join(`${main}.worktrees`, "check", name);
  return `git worktree add --detach ${quoted(target)} ${commit}, then node .agents/skills/clean-worktrees/clean-worktrees.mjs --apply --root ${quoted(main)} --remove ${quoted(target)} when you are done with it`;
}

function baseOf(copy, cwd, locationError) {
  let base = locationError ? null : cwd;
  for (const next of copy.bases) {
    if (next === null) base = null;
    else if (path.isAbsolute(next)) base = path.resolve(next);
    else if (base !== null) base = path.resolve(base, next);
  }
  return base;
}

function worktreeReason(copy, base, git) {
  const from = copy.gitDir === undefined ? base : copy.gitDir === null || (base === null && !path.isAbsolute(copy.gitDir)) ? null : path.resolve(base ?? "", copy.gitDir);
  if (from === null) return "git worktree add is refused, because which repository it is for cannot be read from the command, and it may be this one: name the repository with git -C and a quoted absolute path, without a variable or GIT_DIR.";
  const repo = repositoryAt(from, git);
  if (!repo || !isCopy(repo, git)) return null;
  if (copy.destination === null || (base === null && !path.isAbsolute(copy.destination))) return `git worktree add is refused, because where it would put the worktree cannot be read from the command: write the destination as a quoted absolute path. For a check of merged main or another commit, use ${worktreeRoute(repo.main, "<name>")}.`;
  const destination = path.resolve(base ?? "", copy.destination);
  if (inJobFolder(destination, git)) return null;
  const why = outsideReason({ path: destination, branch: branchOf(copy, destination, repo, git) }, { mainRoot: repo.main, root: `${repo.main}.worktrees` });
  if (!why) return null;
  return `git worktree add at ${destination} is refused, because clean-worktrees would not remove it there: it is ${why}. For a ticket, use git worktree add -b <type>/<N>-<slug> ${quoted(path.join(`${repo.main}.worktrees`, "<type>", "<N>-<slug>"))} origin/main. For a check of merged main or another commit, use ${worktreeRoute(repo.main, path.basename(destination), copy.commit ?? undefined)}.`;
}

function cloneReason(copy, base, git) {
  const kind = sourceKind(copy.source, base, git, { gh: copy.gh });
  if (kind === "other") return null;
  const derived = copy.source?.replace(/[\\/]+$/, "").replace(/[\\/]\.git$/, "").replace(/\.git$/, "").split(/[\\/:]/).at(-1) || null;
  const places = copy.destinations.map((written) => {
    const target = written === undefined ? derived : written;
    if (target === null || (base === null && !path.isAbsolute(target))) return null;
    return base === null ? path.resolve(target) : path.resolve(base, target);
  });
  if (places.every((place) => place !== null && (inJobFolder(place, git) || inWriterDirectory(place)))) return null;
  const main = repositoryAt(sourceCheckout, git)?.main ?? sourceCheckout;
  const what = kind === "unknown"
    ? "A clone whose source cannot be read from the command is refused, because it may be this repository: write the source and the destination as quoted literal text"
    : places.includes(null)
      ? "A clone of this repository whose destination cannot be read from the command is refused: write it as a quoted absolute path"
      : `A clone of this repository at ${places.find((place) => !inJobFolder(place, git) && !inWriterDirectory(place))} is refused, because clean-worktrees would not remove it there`;
  const name = places[0] ? path.basename(places[0]) : "check";
  return `${what}. To check merged main or another commit, use a worktree: ${worktreeRoute(main, name)}. A clone of this repository goes only in a directory writer-artifacts.mjs allocated (writer-<N>-<suffix>, with its owner.json) or in a review-job or filer-job folder.`;
}

export function copyReason(copy, { cwds, locationError }, git) {
  try {
    for (const cwd of cwds) {
      const base = baseOf(copy, cwd, locationError);
      const reason = copy.form === "worktree" ? worktreeReason(copy, base, git) : cloneReason(copy, base, git);
      if (reason) return reason;
    }
    return null;
  } catch (error) {
    return `Where this command would put a copy of the repository cannot be checked, so it is refused: ${error.message}`;
  }
}
