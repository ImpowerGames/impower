# Guards on maintainer requests

Two repository hooks hold these rules in every harness that runs the shared hooks.

The hooks are a tripwire against an agent changing or publishing to a maintainer request by mistake. They are not a security boundary against a deliberately crafted command: they read the command's text, and what that text says can differ from what the tool sends. Their known limits:

- an issue number, endpoint, directory or body built from a shell variable or read from standard input (such as `xargs`) is not seen;
- a call made from a wrapper script or another program is not seen;
- whether a command changes something is inferred from its flags, not from what is sent;
- a request filed on another machine is known only after `list` runs here.

The rules apply whether or not a hook catches a command.

The exact-ID comment editor and `ask-maintainer tag` share an issue lock under the host-local request index root. The lock spans separate worktrees and is scoped to one repository and issue. If the lock is held, the second operation fails before writing. After interruption, confirm the operation ended and inspect the GitHub issue and comment before removing the empty lock directory named by the error. Changes from GitHub's UI or another host do not take this lock. The editor reports an uncertain write if read-back detects a change in issue state or cannot confirm the intended edit.

A command that changes or publishes to the tickets repository is checked only in a plain form, and any other form is refused with the plain form to use:

- `gh issue` and `gh pr` subcommands with each flag and its value given separately (no `-wb`, no `-R<repo>`);
- `gh api` with separate flags and one `-X` or `--method`;
- one curl transfer: separate flags, one URL, no `--next`;
- `Invoke-RestMethod` and `Invoke-WebRequest` with full parameter names and separate values (no `-Me`, no `-Uri:<url>`).

A command counts as changing when it names a method other than GET or HEAD, or, for `gh api` and curl, names none and sends data; a PowerShell call that names no method is a GET whatever body it carries. A changing `gh api`, curl or PowerShell call must use only the options the guard reads (method, headers, data or body, output and timing flags). Curl uploads, forms, config files, `--request-target`, variable expansion and proxies, and PowerShell forms, are refused there even on an apparent read, and so is a changing call whose path holds dot segments, doubled slashes or percent-encoding, since they can carry a method, body or destination the guard cannot see. Reads, including an explicit `-X GET`, and commands aimed at other repositories are not limited this way.

A `gh issue` comment, edit, close or reopen, or a REST call that changes an issue, is refused on a number the tool knows as a request, and the refusal names the tool command to use instead. A change to a tickets-repository comment addressed by its comment id (`issues/comments/<id>`) is refused on any issue, because the raw command supplies no issue scope. For an ordinary ticket use `node .agents/skills/review-pr/edit-comment.mjs <issue> <comment-id> <body-file>`. The helper checks the request index and live issue, verifies the comment and its author, then checks the saved body by ID.

No hook reads published text for language that claims a maintainer decision: whether prose claims a decision cannot be read reliably from its phrasing. Text that states a maintainer decision cites the request whose answer `record` has recorded, as a bare `#N` in the tickets repository or as `<owner>/<repo>#N`, the autolink form `I-N` or its address anywhere else; when an agent went ahead because no answer came, it says "decided by fallback" instead of naming the maintainer. Writers and reviewers hold that rule; no hook checks it.

The hooks read the request index the tool keeps on this machine (`impower/maintainer-requests` under `%LOCALAPPDATA%`, or elsewhere under `$XDG_STATE_HOME` or `~/.local/state`): `file`, `tag`, `read`, `record`, `revise`, `withdraw`, `wait` and `answer-from-chat` add or update the requests they touch, and `list` adds every request in GitHub, open or closed, and forgets a tagged ticket whose `maintainer: task` label was removed. When the index cannot be read the hooks refuse the command and say to run `list`.
