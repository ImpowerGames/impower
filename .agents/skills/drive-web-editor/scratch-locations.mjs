import fs from "node:fs";
import path from "node:path";
import { systemTemp, worktreeTempDir } from "./worktree-temp.mjs";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export const SCRATCH_AGE_MS = DAY_MS;
export const SCRATCH_NAME = /^impower-(?:measure|diagnostics|timing|line-timing|line-timing-out|pacing|desktop|profile)-[A-Za-z0-9]{6}$/;
export const PLAYWRIGHT_ARTIFACTS_NAME = /^playwright-artifacts-[A-Za-z0-9]{6}$/;
export const PLAYWRIGHT_SCRATCH_NAME = new RegExp(`${PLAYWRIGHT_ARTIFACTS_NAME.source}|^playwright_[a-z]+dev_profile-[A-Za-z0-9]{6}$`);
export const CHECKOUT_SCRATCH_NAME = new RegExp(`${SCRATCH_NAME.source}|^tsx-[A-Za-z0-9._-]+$|^node-compile-cache$`);

export const scratchPrefix = (name) => path.join(worktreeTempDir(), `impower-${name}-`);
export const scratchDir = (name) => fs.mkdtempSync(scratchPrefix(name));

// workaround(chromium): CacheStorage and a VS Code profile's logs fail once their path nears the Windows path limit, which a profile under a worktree's .tmp does, so profiles sit in the short system temp folder
export const shortPrefix = (name) => path.join(systemTemp(), `impower-${name}-`);
export const profileDir = () => fs.mkdtempSync(shortPrefix("profile"));

export const CHECK_SCRATCH_NAME = /^impower-check-([1-9]\d*)-[A-Za-z0-9]{6}$/;
export const checkScratchDir = () => fs.realpathSync.native(fs.mkdtempSync(path.join(systemTemp(), `impower-check-${process.pid}-`)));
export const checkScratchPid = (name) => Number(CHECK_SCRATCH_NAME.exec(name)[1]);

export function browserScratch(name) {
  const dir = scratchDir(name);
  const profile = profileDir();
  return {
    dir,
    profile,
    remove() {
      const left = [];
      for (const made of [profile, dir]) {
        try {
          fs.rmSync(made, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
        } catch (error) {
          left.push(`${made} was left behind: ${String(error?.message ?? error)}`);
        }
      }
      if (left.length) throw new Error(left.join("; "));
    },
  };
}

export const VSCODE_PROJECT_AGE_MS = DAY_MS;
export const VSCODE_LOG_AGE_MS = DAY_MS;
export const VSCODE_BUILD_AGE_MS = 30 * DAY_MS;
export const VSCODE_LOG_NAME = /^serve-(\d+)\.log$/;
export const vscodeDataDir = (temp = systemTemp()) => path.join(temp, "impower-vscode-test-web");

export function vscodeLayout(root) {
  return {
    builds: path.join(root, "builds"),
    projects: path.join(root, "projects"),
    logs: path.join(root, "logs"),
    locks: path.join(root, "locks"),
  };
}

export const GITHUB_CACHE_AGE_MS = 7 * DAY_MS;
export const GITHUB_CACHE_NAME = /^[0-9a-f]{64}\.json(?:\.\d+\.[0-9a-f-]{36}\.tmp)?$/;
export const githubCacheDir = (temp = systemTemp()) => path.join(temp, "impower-gh-conditional");
