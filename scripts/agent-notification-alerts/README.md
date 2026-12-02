# Agent notification alerts

A local MCP tool and command that reads agent messages aloud on Windows.
Notification text is passed to the speech process as JSON over stdin.

For offline Kokoro voices and the Windows desktop and tray controls, see
[Local voice and desktop controls](LOCAL-VOICE.md).

## Run

Requires Node.js 20.8+ and Windows.
From this directory:

```powershell
npm ci
npm run demo
node src/main.mjs notify "Hey, I finished the settings page. Can you take a look?" --category user_input_needed
node src/main.mjs notify "Your photos are organized. Everything is ready."
node src/main.mjs notify "I compared the flights. Can you choose a departure time?" --dry-run
npm test
```

`npm start` runs the MCP server and waits silently for a client on stdin. It is
not an interactive terminal app. For a manual notification, use `notify` or `demo`.

## Agent interface

MCP is the standard protocol an agent uses to discover and call tools. This
program exposes custom tools, `notify_user` and `acknowledge_notification`; these are not standard MCP
notification event. The agent deliberately calls it with structured input:

```json
{
  "message": "Hey, I finished the settings page. Can you take a look?",
  "category": "user_input_needed"
}
```

`message` is required; `category` defaults to `done`. Any topic is welcome.
The exact message is spoken without an
automatic "Agent" prefix. Messages are limited to 280 characters, with one or
two short, natural sentences recommended. Categories are `done` (green, no action
needed), `user_input_needed` (orange, normal question/decision/review), and `blocked`
(red, a problem requires user help). If work is done but needs review, use
`user_input_needed`. The tool delivers a message; it does not verify claims
or perform the action described in the message.

### End-of-turn behavior

Chat is always the default handoff: preserve the usual summary, questions,
links, evidence and limitations. For users with a connected notifier, agents
also send one short companion message, such as "Hey, I finished organizing the
photos. Can you pick a cover?" Its brevity does not constrain the chat response.
Respect explicit notification opt-outs. If no notifier is connected, skip the
event silently without setup prompts or warnings. Delivery failures do not
suppress chat or start a troubleshooting detour unless the user requested one.
These are agent instructions, not an automatic interception of final responses:
the agent must call the tool. No idle detector or Stop hook is installed.

The shared [notify-user skill](../../.agents/skills/notify-user/SKILL.md) is
invoked at user handoffs by `resolve-issue`, `file-bug`, `file-feature`, and `file-task`.
It retains each workflow's completion gates and always uses chat, whether or
not the optional tool is available. Skills become available in checkouts containing this
change; a running session may need to restart to discover them.

For Claude Code, register an absolute path to this program (replace the example):

```powershell
claude mcp add --transport stdio --scope user agent-alerts --env AGENT_ALERT_APP=claude -- node "C:/path/to/impower/scripts/agent-notification-alerts/src/main.mjs" mcp
claude mcp get agent-alerts
```

Restart Claude Code and check `/mcp`. Ask: "When you finish work or need my
attention, also call notify_user with a short, natural message saying what you
finished and what you need from me, if anything. Keep your normal handoff in chat."
An agent/subagent can call this only if its MCP tool permissions
allow it. Otherwise have the main agent send the alert. Explicit tool calls do
not automatically cover every idle/permission event. Lifecycle hook wiring is
not installed by this version.

Other MCP clients can launch the same program over stdio with command `node`
and arguments `["/absolute/path/to/src/main.mjs", "mcp"]`. Configure their tool
timeout to allow queued notifications if you run many agents.

For Codex (CLI and desktop share its MCP config):

```powershell
codex mcp add agent-alerts --env AGENT_ALERT_APP=codex -- node "C:/path/to/impower/scripts/agent-notification-alerts/src/main.mjs" mcp
codex mcp get agent-alerts
```

`AGENT_ALERT_APP` identifies which app owns a pending alert. The app identity is set by
the local registration, not supplied by the model. Restart the client after
registration and permit the notification tool if prompted. Claude Code's local
Desktop Code sessions share its CLI registration; ordinary Claude Chat has a
separate desktop configuration. See the [Codex MCP docs](https://learn.chatgpt.com/docs/extend/mcp)
and [Claude Desktop shared configuration](https://code.claude.com/docs/en/desktop#shared-configuration).

### Bring your own automation

Developers do not need to install this Windows adapter. They can connect their
own MCP server as `agent-alerts` with a `notify_user` tool accepting the same
input contract: required nonempty `message` (up to 280 characters) and optional
`category` (`done`, `user_input_needed`, `blocked`; default `done`). Return a standard
MCP tool result and mark delivery failures with `isError: true`. The server can
route that call to any automation the developer configures. Those destinations
and credentials stay in the developer's personal setup, not shared agent rules.

The message/category contract is independent of speech and OS.
This repository provides one implementation; it does not broadcast MCP events
to disconnected listeners. With no connected receiver there is no tool call,
no queued event, and nothing to configure for developers who only want chat.

### Acknowledgement contract

`notify_user` returns `notificationId`, `status: "queued"`, and
`persistent: true`. Retain that ID in the task context. At the start of the next
user turn, acknowledge the alert their reply addresses:

```json
{ "notificationId": "the UUID returned by notify_user" }
```

Pass this to `acknowledge_notification`. Repeated acknowledgements are harmless.
An old ID cannot clear a newer alert or an alert from the other app. Acknowledging
receipt does not grant approval or establish that the underlying task is resolved.
The agent can issue a new alert at its next handoff if more input is needed.

Abandoned sessions can be cleared manually:

```powershell
node src/main.mjs status
# Use the same AGENT_ALERT_APP value as the original notification:
node src/main.mjs acknowledge NOTIFICATION_UUID
node src/main.mjs stop
```

`stop` stops the background process and retains pending alerts for restart.
Queued delivery is not proof that speech succeeded; `status` reports
channel state. Custom receivers should return an ID and expose the same
acknowledgement tool. They choose what acknowledgement does in their automations.

## Machine settings

Copy `config.example.json` to ignored `config.local.json`, or set
`AGENT_ALERT_CONFIG` to an absolute JSON file outside the repo. Partial overrides
are supported. A private launcher can set that
environment variable and invoke the shared entry point.

- `speech` enables spoken announcements.
- `volume`: Windows speech volume, 0–100; default 70.
- `rate`: Windows speech rate, -10–10.
Older configuration files can still be loaded. Speech uses the default Windows audio output.
Local invocations share a background process over a Windows named pipe. Speech is serialized.
Pending alerts are saved under AGENT_ALERT_STATE_DIR (default ~/.agent-notification-alerts).
The desktop controls can dismiss pending alerts individually or all at once.
Restarting the background process retains pending alerts without replaying their speech.

## Existing projects considered

Research date: 2026-09-11. Reviewed documentation, not full security audits.

- [lucastononro/notify](https://github.com/lucastononro/notify): closest match for
  deliberate MCP speech notifications, supports Claude and Codex. Windows is
  described as best-effort/untested; no license file was present in the inspected
  tree. No code was copied. No documented SteelSeries support.
- [Gem-o-b/claude-code-notifier](https://github.com/Gem-o-b/claude-code-notifier):
  MIT, Windows-tested according to its README, extensible toast/sound/webhook
  channels and automatic Claude hook installation. A useful alternative if
  desktop banners and general notification channels become the priority. No
  documented speech or SteelSeries channel.
- [ashmitb95/claude-notifier](https://github.com/ashmitb95/claude-notifier): VS Code
  controls, sounds/popups, per-session suppression and remote audio support.
  Windows setup uses the extension. No documented spoken-message or SteelSeries
  integration.

## Verification

`npm test` covers MCP and CLI dry runs, input validation, persistent state across
process restarts, app isolation, idempotent acknowledgement, and voice mute.
