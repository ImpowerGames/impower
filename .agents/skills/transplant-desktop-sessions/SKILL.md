---
name: transplant-desktop-sessions
description: Move Claude desktop sessions from one account to another on Windows by merging session folders. Use after switching or adding a Claude desktop account when the old account's sessions are missing from the new one.
---

# Transplant Claude desktop sessions between accounts

Desktop Code stores each account's Code-tab session list in `<accountId>\<orgId>` subfolders of the sessions folder. Session storage location depends on your Code version: newer installations store sessions in `%LOCALAPPDATA%`, while older ones use `%APPDATA%`. Each folder contains one `local_<uuid>.json` per session, `archived-sessions.idx`, `deleted_*` markers and `scheduled-tasks.json`. Transcripts live in `~/.claude/projects` and are shared across accounts, so only the session list needs moving. `.agents/scripts/transplant-desktop-sessions.ps1` auto-detects the location and merges sessions from one account to another.

## Steps

1. Fully quit Claude desktop, including the tray icon. A running app can overwrite the copied files; the script warns when it sees the app running.
2. Run from the repository root with `-WhatIf` to see what will happen:

```sh
pwsh -File .agents/scripts/transplant-desktop-sessions.ps1 -WhatIf
```

   Windows PowerShell works too: `powershell -File .agents/scripts/transplant-desktop-sessions.ps1 -WhatIf`.

3. The script lists all accounts and orgs, marks the current account with `(current)`, and auto-detects the source (the only other folder with sessions) and target (the current account). Check the detection—it shows session counts and modification times. If the detection is wrong or ambiguous, explicitly name the folders:

```sh
pwsh -File .agents/scripts/transplant-desktop-sessions.ps1 -SourceAccount <id> -SourceOrg <id> -TargetAccount <id> -TargetOrg <id> -WhatIf
```

4. Run again without `-WhatIf` to perform the transfer. The script backs up the target folder to `%TEMP%` first and prints a summary (new, updated, skipped, archived, total).
5. Reopen Claude desktop. The transferred sessions should appear in your session list.

## What the merge does

A source session the target lacks is copied. A target session is replaced only when the source's `lastActivityAt` is greater; identical or newer target sessions stay. `archived-sessions.idx` becomes the sorted union of both lists, keeping only ids that have a session file in the target. `deleted_*` markers and `scheduled-tasks.json` are not copied, and nothing is removed from the target. The script is safe to run twice. To undo a run, quit Claude and copy the backup folder's contents back over the target folder.

`-SessionsRoot <folder>` points the script at a scratch copy of the sessions folder for a trial run; never test against the real folder with the app open.
