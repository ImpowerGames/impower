import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";

const real = file => fs.realpathSync.native(file);
const inside = (root, file) => {
  const relative = path.relative(root, file);
  return relative !== "" && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
};
const launchers = ["npm", "npm.exe", "npm.com", "npm.cmd", "npm.bat", "npm.ps1"];

function bundledOnPath(bin) {
  try {
    for (const directory of process.env.PATH?.split(path.delimiter) ?? []) {
      if (!path.isAbsolute(directory)) return false;
      if (launchers.some(name => fs.lstatSync(path.join(directory, name), { throwIfNoEntry: false }))) {
        return path.relative(bin, real(directory)) === "";
      }
    }
  } catch {}
  return false;
}

function nodeNpm() {
  try {
    const node = real(process.execPath), bin = path.dirname(node);
    if (["npm", "npm.cmd", "npm.ps1"].some(name => !inside(bin, real(path.join(bin, name))))) return null;
    if (["npm.exe", "npm.com", "npm.bat"].some(name => fs.lstatSync(path.join(bin, name), { throwIfNoEntry: false }))) return null;
    const root = real(path.join(bin, "node_modules/npm"));
    const cli = real(path.join(root, "bin/npm-cli.js"));
    const prefixScript = real(path.join(root, "bin/npm-prefix.js"));
    if (!inside(bin, root) || !inside(root, cli) || !inside(root, prefixScript)) return null;
    const require = createRequire(cli);
    const load = name => {
      const file = real(require.resolve(name));
      if (!inside(root, file)) throw new Error("The npm module is outside the selected Node installation");
      return require(file);
    };
    const { definitions, shorthands } = load("@npmcli/config/lib/definitions");
    const { typeDefs } = load("@npmcli/config");
    const { lib } = load("nopt");
    if (!definitions || !shorthands || !typeDefs || typeof lib?.nopt !== "function") return null;
    const types = Object.fromEntries(Object.entries(definitions).map(([name, { type }]) => [name, type]));
    return { node, bin, root, prefixScript, types, shorthands, typeDefs, parse: lib.nopt };
  } catch {
    return null;
  }
}

let bundled;
export function installedWindowsNpm(program, command) {
  if (process.platform !== "win32" || program.toLowerCase() !== "npm" || /\b(?:PATH|NODE_OPTIONS|NODE_PATH|NPM_CONFIG_[A-Z_]+)\s*=|\b(?:Set-Alias|New-Alias|function)\s+npm\b/i.test(command)) return null;
  if (bundled === undefined) bundled = nodeNpm();
  return bundled && bundledOnPath(bundled.bin) ? bundled : null;
}

export function npmOptionKind(npm, flag) {
  if (!npm || !flag.startsWith("-")) return null;
  const name = flag.replace(/^-+/, "");
  const alias = Object.hasOwn(npm.shorthands, name) ? npm.shorthands[name] : null;
  if (alias?.length > 1) return "standalone";
  const fullName = (alias?.[0] ?? ("--" + name)).slice(2);
  const key = fullName.replace(/^(?:no-)+/, "");
  if (!Object.hasOwn(npm.types, key)) return null;
  const type = npm.types[key];
  const types = Array.isArray(type) ? type : [type];
  if (fullName !== key || types.includes(Boolean)) return "boolean";
  const urlType = npm.typeDefs?.url?.type;
  return urlType && types.includes(urlType) ? "url" : "value";
}

export function parseNpm(npm, args) {
  if (!npm) return null;
  try {
    let uncertain = false;
    const unavailable = () => { uncertain = true; };
    const parsed = npm.parse([...args], {
      types: npm.types,
      shorthands: npm.shorthands,
      typeDefs: npm.typeDefs,
      invalidHandler: unavailable,
      unknownHandler: unavailable,
    });
    return { selector: parsed.argv.remain[0], usage: !uncertain && parsed.usage === true };
  } catch {
    return null;
  }
}

export function verifiesBundledNpm(npm, directories) {
  return directories.every(cwd => {
    if (launchers.some(name => fs.existsSync(path.join(cwd, name)))) return false;
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^NODE_(?:OPTIONS|PATH)$/i.test(name)));
    const result = spawnSync(npm.node, [npm.prefixScript], { cwd, env, encoding: "utf8", windowsHide: true, timeout: 1500, maxBuffer: 8192 });
    const prefix = result.stdout?.trim();
    let verified = false;
    if (!result.error && result.status === 0 && prefix && path.isAbsolute(prefix) && !/[\r\n]/.test(prefix)) {
      const alternate = path.join(prefix, "node_modules/npm/bin/npm-cli.js");
      try {
        const stat = fs.statSync(alternate, { throwIfNoEntry: false });
        verified = !stat || path.relative(npm.root, real(path.dirname(path.dirname(alternate)))) === "";
      } catch {}
    }
    return verified;
  });
}
