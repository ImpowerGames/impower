import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { voiceMuted } from "./voice-control.mjs";

export const alertShape = {
  session: z
    .object({ id: z.string().min(1).max(128) })
    .strict()
    .optional()
    .describe(
      "Optional legacy desktop session metadata.",
    ),
  message: z
    .string()
    .trim()
    .min(1)
    .max(280)
    .describe(
      "A short notification accompanying the normal chat handoff: what you finished and, if needed, what the user should do next. Any topic. Use plain text without markdown, code, or secrets; the receiver chooses how to deliver it.",
    ),
  category: z
    .enum(["done", "user_input_needed", "blocked"])
    .default("done")
    .describe(
      "done: finished with no user action required; user_input_needed: a normal question, decision or review; blocked: a problem requires user help before work can continue.",
    ),
};
export const alertSchema = z.object(alertShape).strict();
const configSchema = z
  .object({
    speech: z.boolean(),
    volume: z.number().int().min(0).max(100),
    rate: z.number().int().min(-10).max(10),
  })
  .strict();
export async function readConfig() {
  const defaults = JSON.parse(
    await readFile(new URL("../config.example.json", import.meta.url), "utf8"),
  );
  let local = {};
  try {
    local = JSON.parse(
      await readFile(
        process.env.AGENT_ALERT_CONFIG ||
          new URL("../config.local.json", import.meta.url),
        "utf8",
      ),
    );
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  const { keyboard, shortcutModifiers, durationMs, zone, color, colors, keys, shortcuts, ...overrides } = local;
  return configSchema.parse({ ...defaults, ...overrides });
}
export function speak(alert, config) {
  if (voiceMuted()) return Promise.resolve("Voice muted.");
  if (process.platform !== "win32")
    return Promise.reject(new Error("Speech currently requires Windows."));
  return new Promise((resolve, reject) => {
    const localVoice = Boolean(process.env.AGENT_ALERT_KOKORO_DIR);
    const child = spawn(
      localVoice ? (process.env.AGENT_ALERT_PYTHON || "python") : "powershell.exe",
      localVoice ? [fileURLToPath(new URL("./speak-kokoro.py", import.meta.url))] : [
        "-NoProfile",
        "-NonInteractive",
        "-File",
        fileURLToPath(new URL("./speak.ps1", import.meta.url)),
      ],
      {
        windowsHide: true,
        stdio: ["pipe", "ignore", "pipe"],
      },
    );
    let errors = "";
    child.stderr.on("data", (chunk) => {
      errors += chunk;
    });
    child.stdin.on("error", () => {});
    const timeout = setTimeout(() => child.kill(), 90000);
    let muted = false;
    const muteWatch = setInterval(() => {
      if (voiceMuted()) { muted = true; child.kill(); }
    }, 100);
    child.on("error", (error) => {
      clearTimeout(timeout);
      clearInterval(muteWatch);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timeout);
      clearInterval(muteWatch);
      if (muted) resolve("Voice muted.");
      else if (code === 0)
        resolve(`${localVoice ? "Local Kokoro" : "Windows"} speech playback completed on default audio output.`);
      else reject(new Error(errors || `Speech exited with code ${code}`));
    });
    child.stdin.end(
      JSON.stringify({
        text: alert.message,
        volume: config.volume,
        rate: config.rate,
      }),
    );
  });
}
export async function previewAlert(input) {
  const alert = alertSchema.parse(input);
  const config = await readConfig();
  return { dryRun: true, alert, speech: config.speech };
}
