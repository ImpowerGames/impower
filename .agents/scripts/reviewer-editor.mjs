import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { OWNER_VARIABLE } from "../../scripts/process-table.mjs";
import { isRefusedProjectDirectory } from "../skills/drive-web-editor/project-paths.mjs";

export const editorRequestBytes = 128 * 1024;
const name = /^[a-z][a-z0-9-]{0,63}$/;
const object = value => value && typeof value === "object" && !Array.isArray(value);
const keys = (value, allowed) => object(value) && Object.keys(value).every(key => allowed.includes(key));
const text = (value, max) => typeof value === "string" && value.length <= max && !value.includes("\u0000");
const position = value => Number.isInteger(value) && value > 0 && value <= 100000;
const member = (value, values) => values.includes(value);
const panels = ["find", "goto"];
const targets = ["page", "editor", "find", "goto", "hover", "completion"];
const presses = ["Escape", "Enter", "Tab", "Backspace", "Delete", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "Control+Home", "Control+End", "Control+a", "Control+s", "Shift+Alt+f", "Control+z", "Control+Shift+z", "Shift+ArrowLeft", "Shift+ArrowRight", "Shift+ArrowUp", "Shift+ArrowDown"];

const fixtureFileBytes = 256 * 1024;
const fixtureBytes = 1024 * 1024;
const fixtureSegment = /^[a-z0-9_-]+(?:\.[a-z0-9_-]+)*$/i;
const reservedSegment = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i;

function fixtureFile(content) {
  if (keys(content, ["text"]) && text(content.text, fixtureFileBytes)) return Buffer.from(content.text, "utf8");
  if (keys(content, ["base64"]) && typeof content.base64 === "string" && content.base64.length <= Math.ceil(fixtureFileBytes / 3) * 4) {
    const data = Buffer.from(content.base64, "base64");
    if (data.toString("base64") === content.base64) return data;
  }
  throw new Error("Editor fixture files need bounded text or canonical base64");
}

export function editorFixtureFiles(fixture) {
  if (!object(fixture) || !Object.hasOwn(fixture, "main.sd") || !keys(fixture["main.sd"], ["text"])) throw new Error("Editor fixture needs a root main.sd text file");
  const entries = Object.entries(fixture);
  if (entries.length > 32) throw new Error("Editor fixture exceeds 32 files");
  const seen = new Map();
  let bytes = 0;
  return entries.map(([file, content]) => {
    const parts = file.split("/");
    if (file.length > 160 || parts.some(part => !fixtureSegment.test(part) || reservedSegment.test(part))) {
      throw new Error("Editor fixture paths must use portable relative names");
    }
    for (let index = 0; index < parts.length; index++) {
      const prefix = parts.slice(0, index + 1).join("/");
      const normalized = prefix.toLowerCase();
      const existing = seen.get(normalized);
      const directory = index < parts.length - 1;
      if (directory && isRefusedProjectDirectory(parts[index])) throw new Error("Editor fixture paths cannot contain build or dependency directories");
      if (existing && (!directory || !existing.directory || existing.prefix !== prefix)) throw new Error("Editor fixture paths collide");
      seen.set(normalized, { prefix, directory });
    }
    const data = fixtureFile(content);
    bytes += data.length;
    if (data.length > fixtureFileBytes || bytes > fixtureBytes) throw new Error("Editor fixture exceeds byte limits");
    return [parts, data];
  });
}

export function validateEditorRequest(value) {
  if (!keys(value, ["requestId", "command", "script", "steps", "line"]) || !name.test(value.requestId ?? "") || !member(value.command, ["ui", "verify"])) throw new Error("Editor request needs requestId and command ui or verify; no paths or extra fields");
  if (value.script !== undefined && !text(value.script, 65536)) throw new Error("Editor script must be text up to 65536 characters without NUL");
  if (value.command === "verify") {
    if (value.steps !== undefined || (value.line !== undefined && !position(value.line))) throw new Error("verify accepts only script and a positive line");
    return value;
  }
  if (value.line !== undefined || !Array.isArray(value.steps) || value.steps.length > 30) throw new Error("ui needs 0..30 steps and no line field");
  for (const step of value.steps) {
    let valid = false;
    if (object(step)) switch (step.action) {
      case "open": case "close": valid = keys(step, ["action", "value"]) && member(step.value, panels); break;
      case "screen": valid = keys(step, ["action", "value"]) && member(step.value, ["logic", "assets", "share", "main", "scripts", "image", "audio", "video", "text", "font", "other", "game", "screenplay"]); break;
      case "step":
        if (!keys(step, ["action", "value"]) || step.value !== "asset-inspector") {
          throw new Error('Unknown or invalid editor step; expected "asset-inspector" for action "step"');
        }
        valid = true;
        break;
      case "click": valid = keys(step, ["action", "value"]) && member(step.value, ["next", "prev", "select", "replace", "replaceAll", "close", "submit"]); break;
      case "toggle": valid = keys(step, ["action", "value"]) && member(step.value, ["case", "re", "word"]); break;
      case "press": valid = keys(step, ["action", "value"]) && member(step.value, presses); break;
      case "type": valid = keys(step, ["action", "field", "text"]) && member(step.field, ["search", "replace", "line"]) && text(step.text, 4096); break;
      case "hover": valid = keys(step, ["action", "line", "column"]) && position(step.line) && position(step.column); break;
      case "complete": valid = keys(step, ["action", "line", "column", "text"]) && position(step.line) && position(step.column) && text(step.text, 4096) && step.text.length > 0; break;
      case "play": valid = keys(step, ["action", "value"]) && member(step.value, ["start", "stop"]); break;
      case "insert": valid = keys(step, ["action", "line", "column", "text"]) && position(step.line) && position(step.column) && text(step.text, 4096) && step.text.length > 0; break;
      case "scrub": valid = keys(step, ["action", "line"]) && position(step.line); break;
      case "shot": valid = keys(step, ["action", "target"]) && member(step.target, targets); break;
    }
    if (!valid) throw new Error("Unknown or invalid editor step; only bounded built-in UI actions are delegated");
  }
  if (value.steps.filter(step => step.action === "shot").length > 4) throw new Error("At most four surface screenshots per request");
  if (JSON.stringify(value.steps).length > 16384) throw new Error("Editor step payload exceeds 16384 serialized characters; split it into smaller requests");
  return value;
}

export const executionPassed = result => result.exit === 0 && !result.signal && !result.timedOut && !result.launchError && !result.stopError;

export function createEditorSession(command, root, directory, run) {
  const session = `review-${randomUUID()}`;
  const environment = { IMPOWER_DRIVER_SESSION: session, [OWNER_VARIABLE]: String(process.pid) };
  if (process.env.PLAYWRIGHT_BROWSERS_PATH !== undefined) environment.PLAYWRIGHT_BROWSERS_PATH = process.env.PLAYWRIGHT_BROWSERS_PATH;
  const sessionDirectory = fs.mkdtempSync(path.join(directory, `editor-${command.id}-`));
  fs.writeFileSync(path.join(sessionDirectory, "session.json"), JSON.stringify({ root, session, driver: command.args[0] }), { flag: "wx" });
  let started = false;
  const invoke = async (id, args, dir) => run({ id, args: [command.args[0], ...args], timeoutSeconds: command.timeoutSeconds, environment }, root, dir);
  return {
    async run(request) {
      validateEditorRequest(request);
      const requestDirectory = fs.mkdtempSync(path.join(sessionDirectory, "request-"));
      fs.writeFileSync(path.join(requestDirectory, "request.json"), JSON.stringify(request, null, 2), { flag: "wx" });
      if (!started) {
        let project;
        if (command.fixture !== undefined) {
          project = fs.mkdtempSync(path.join(sessionDirectory, "project-"));
          for (const [parts, contents] of editorFixtureFiles(command.fixture)) {
            const file = path.join(project, ...parts);
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, contents, { flag: "wx" });
          }
        }
        started = true;
        const result = await invoke("up", ["up", "--keep"], sessionDirectory);
        if (!executionPassed(result)) throw new Error(`Editor startup failed; inspect ${result.log ?? sessionDirectory}`);
        if (project) {
          const seed = await invoke("seed", ["seed", "--project", project], sessionDirectory);
          if (!executionPassed(seed)) throw new Error(`Editor fixture seed failed; inspect ${seed.log ?? sessionDirectory}`);
        }
      }
      const args = [request.command], screenshots = [];
      if (request.script !== undefined) {
        const script = path.join(requestDirectory, "main.sd");
        fs.writeFileSync(script, request.script, { flag: "wx" });
        if (request.command === "ui") args.push("--screen", "main");
        args.push("--sd", script);
      }
      const shot = target => {
        const file = path.join(requestDirectory, `image-${screenshots.length}.png`);
        screenshots.push(file);
        return target === "page" ? ["--shot", file] : ["--shot-of", target, file];
      };
      if (request.command === "verify") {
        if (request.line !== undefined) args.push("--line", String(request.line));
      } else for (const step of request.steps) {
        if (step.action === "type") args.push("--type", `${step.field}=${step.text}`);
        else if (step.action === "hover") args.push("--hover", `${step.line}:${step.column}`);
        else if (step.action === "complete") args.push("--complete", `${step.line}:${step.column}=${step.text}`);
        else if (step.action === "insert") args.push("--insert", `${step.line}:${step.column}=${step.text.replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n")}`);
        else if (step.action === "scrub") args.push("--scrub", String(step.line));
        else if (step.action === "shot") args.push(...shot(step.target));
        else args.push(`--${step.action}`, step.value);
      }
      args.push(...shot("page"));
      const result = await invoke("attempt", args, requestDirectory);
      const images = screenshots.filter(file => fs.existsSync(file));
      return { ...result, requestId: request.requestId, session, images };
    },
    async close() {
      if (!started) return;
      started = false;
      const result = await invoke("down", ["down"], sessionDirectory);
      if (!executionPassed(result)) throw new Error(`Editor shutdown unverified; preserve ${sessionDirectory} and inspect ${result.log ?? "driver state"}`);
    },
  };
}

export function editorImages(files = []) {
  return files.map((file, index) => {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 8 * 1024 * 1024) throw new Error("Invalid or oversized editor screenshot");
    const bytes = fs.readFileSync(file);
    if (!bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) throw new Error("Editor screenshot is not PNG");
    return { name: `image-${index}.png`, base64: bytes.toString("base64") };
  });
}
