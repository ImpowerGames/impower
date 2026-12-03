import { execFileSync } from "node:child_process";
import { createPrivateKey, createSign } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import path from "node:path";

export const KEY_VARIABLE = "ASK_MAINTAINER_APP_KEY";
const API = "https://api.github.com";
const ACCESS = new Set(["read", "write"]);

export class KeyError extends Error {}

const base64url = (value) => Buffer.from(value).toString("base64url");

export function signJwt(appId, key, now = new Date()) {
  const seconds = Math.floor(now.getTime() / 1000);
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = base64url(JSON.stringify({ iat: seconds - 60, exp: seconds + 540, iss: String(appId) }));
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${payload}`);
  return `${header}.${payload}.${signer.sign(key).toString("base64url")}`;
}

export function insideRepository(dir, { env = process.env, run = execFileSync } = {}) {
  const clean = Object.fromEntries(Object.entries(env).filter(([name]) => !/^GIT_/i.test(name)));
  try {
    run("git", ["-C", dir, "rev-parse", "--git-dir"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], windowsHide: true, env: { ...clean, LC_ALL: "C", LANGUAGE: "C" } });
    return true;
  } catch (error) {
    if (error.status === 128 && /not a git repository/i.test(`${error.stderr ?? ""}`)) return false;
    throw new KeyError(`Cannot tell whether the file ${KEY_VARIABLE} names lies inside a Git repository (git ${error.status === undefined ? `did not run: ${error.code ?? "unknown error"}` : `exited with status ${error.status}`}); the key is not used until that check succeeds`);
  }
}

export function readKey(env = process.env, { inRepository = insideRepository } = {}) {
  const file = env[KEY_VARIABLE];
  if (!file) return null;
  if (!path.isAbsolute(file)) throw new KeyError(`${KEY_VARIABLE} does not hold an absolute path; set it to the absolute path of the App's private key file, never to the key itself`);
  let text;
  let real;
  try {
    text = readFileSync(file, "utf8");
    real = realpathSync(file);
  } catch (error) {
    throw new KeyError(`The file ${KEY_VARIABLE} names cannot be read (${error.code ?? "unreadable"}); save the App's private key there or correct ${KEY_VARIABLE}`);
  }
  if ([...new Set([path.dirname(file), path.dirname(real)])].some((dir) => inRepository(dir, { env }))) throw new KeyError(`The file ${KEY_VARIABLE} names lies inside a Git repository; move the key outside every repository and point ${KEY_VARIABLE} at its new place`);
  try {
    const key = createPrivateKey(text);
    if (key.asymmetricKeyType !== "rsa") throw new Error();
    return key;
  } catch {
    throw new KeyError(`The file ${KEY_VARIABLE} names is not an RSA private key in PEM form; download a new private key from the App's settings and save it there`);
  }
}

export function checkPermissions(permissions) {
  const entries = permissions && typeof permissions === "object" && !Array.isArray(permissions) ? Object.entries(permissions) : [];
  if (!entries.length || entries.some(([name, access]) => !/^[a-z_]+$/.test(name) || !ACCESS.has(access))) throw new Error("Name the token's permissions as an object of permission names to read or write, such as { issues: \"write\" }");
  return Object.fromEntries(entries);
}

const unavailable = (reason) => Object.freeze({ mode: "maintainer", reason });

export async function resolveIdentity({ repo, app, permissions, userAgent = "impower-agents", env = process.env, fetch = globalThis.fetch, now = new Date(), inRepository } = {}) {
  const scope = checkPermissions(permissions);
  if (typeof repo !== "string" || !/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error("Name the token's repository as owner/name");
  const key = readKey(env, { inRepository });
  if (!key) return unavailable(`${KEY_VARIABLE} is not set on this machine`);
  if (!app?.id || !app?.installationId || !app?.slug) return unavailable("the App is not configured in .agents/repos.json (maintainer.app)");
  const [owner, name] = repo.split("/");
  let response;
  try {
    response = await fetch(`${API}/app/installations/${app.installationId}/access_tokens`, {
      method: "POST",
      headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${signJwt(app.id, key, now)}`, "X-GitHub-Api-Version": "2022-11-28", "User-Agent": userAgent },
      body: JSON.stringify({ repositories: [name], permissions: scope }),
    });
  } catch (error) {
    return unavailable(`the App's token request did not reach GitHub (${error.cause?.code ?? error.message})`);
  }
  let data = null;
  try {
    data = await response.json();
  } catch {}
  if (!response.ok || typeof data?.token !== "string") return unavailable(`GitHub refused the App's token request for ${owner}/${name} (HTTP ${response.status}${typeof data?.message === "string" ? `: ${data.message}` : ""})`);
  return Object.freeze({ mode: "app", token: data.token, expiresAt: data.expires_at, appId: app.id, login: `${app.slug}[bot]` });
}

export function tokenEnv(identity, env = process.env) {
  if (identity?.mode !== "app") return undefined;
  const { GITHUB_TOKEN, GH_ENTERPRISE_TOKEN, GITHUB_ENTERPRISE_TOKEN, ...rest } = env;
  return { ...rest, GH_TOKEN: identity.token };
}
