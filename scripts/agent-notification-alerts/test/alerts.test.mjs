import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
test("real MCP client discovers and invokes tool without hardware effects", async () => {
  const client = new Client({ name: "alert-test", version: "1.0.0" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [
      fileURLToPath(new URL("../src/main.mjs", import.meta.url)),
      "mcp",
      "--dry-run",
    ],
  });
  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    const notifyTool = tools.find((tool) => tool.name === "notify_user");
    assert.deepEqual(Object.keys(notifyTool.inputSchema.properties), [
      "session",
      "message",
      "category",
    ]);
    assert.ok(tools.some((tool) => tool.name === "acknowledge_notification"));
    const ack = await client.callTool({
      name: "acknowledge_notification",
      arguments: { notificationId: "11111111-1111-4111-8111-111111111111" },
    });
    assert.equal(JSON.parse(ack.content[0].text).dryRun, true);
    const badAck = await client.callTool({
      name: "acknowledge_notification",
      arguments: { notificationId: "guessed" },
    });
    assert.equal(badAck.isError, true);
    const message =
      "Hey, I finished organizing the photos. Can you pick a cover?";
    const result = await client.callTool({
      name: "notify_user",
      arguments: { message },
    });
    assert.equal(result.isError, false);
    const payload = JSON.parse(result.content[0].text);
    assert.equal(payload.dryRun, true);
    assert.deepEqual(payload.alert, { message, category: "done" });
    assert.equal(payload.speech, true);
    assert.equal(Object.hasOwn(payload, "lighting"), false);
    const needsInput = await client.callTool({
      name: "notify_user",
      arguments: { message, category: "user_input_needed" },
    });
    assert.equal(JSON.parse(needsInput.content[0].text).alert.category, "user_input_needed");
    const badCategory = await client.callTool({
      name: "notify_user",
      arguments: { message, category: "merge_ready" },
    });
    assert.equal(badCategory.isError, true);
    const invalid = await client.callTool({
      name: "notify_user",
      arguments: { message: "a".repeat(281) },
    });
    assert.equal(invalid.isError, true);
  } finally {
    await client.close();
  }
});

test("CLI category option preserves the spoken sentence and rejects missing values", async () => {
  const run = promisify(execFile);
  const main = fileURLToPath(new URL("../src/main.mjs", import.meta.url));
  const message = "Hey, I finished the notes. Can you check them?";
  const { stdout } = await run(
    process.execPath,
    [main, "notify", message, "--category", "user_input_needed", "--dry-run"],
    { env: { ...process.env, AGENT_ALERT_APP: "claude" } },
  );
  const result = JSON.parse(stdout);
  assert.deepEqual(result.alert, { message, category: "user_input_needed" });
  assert.equal(result.speech, true);
  await assert.rejects(
    run(process.execPath, [main, "notify", message, "--category", "--dry-run"]),
  );
});
