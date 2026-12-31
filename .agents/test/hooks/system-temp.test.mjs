import "../scripts/fixtures/own-temp.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { decide } from "../../hooks/policy.mjs";
import { normalize } from "../../hooks/pre-tool-use.mjs";
import { decide as systemTempRule } from "../../hooks/system-temp.mjs";
import { testShell } from "../../skills/drive-web-editor/redgreen.mjs";
import { systemTemp } from "../../skills/drive-web-editor/worktree-temp.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const slashes = (p) => p.split(path.sep).join("/");
const own = systemTemp();
const temp = slashes(path.dirname(own));
const absent = `absent-${path.basename(own)}.json`;
const present = `/tmp/${path.basename(own)}/present.mjs`;
fs.writeFileSync(path.join(own, "present.mjs"), "");
const pointAt = (folder) => { for (const name of ["TEMP", "TMP", "TMPDIR", "IMPOWER_SYSTEM_TMPDIR"]) process.env[name] = folder; };
pointAt(path.dirname(own));
const scratch = `${temp}/claude/s/123456789012/scratchpad`;
const artifacts = `${slashes(path.dirname(root))}/impower.writer-jobs/issue-7/writer-7-abcdef`;

const judge = (command, shell, cwd = root) => systemTempRule(command, shell, cwd);
const REFUSED = /is refused, because it leaves a file or folder directly in the system temp folder.*artifactDir.*scratch directory your runner named/;

const refused = {
  bash: [
    "node x.mjs > /tmp/out.txt",
    "node x.mjs >/tmp/out.txt 2>&1",
    "node x.mjs 2> /tmp/err.txt",
    "node x.mjs &> /tmp/all.txt",
    "node x.mjs >| /tmp/all.txt",
    "echo done >> /tmp/out.txt",
    `echo hi > "$TMPDIR/out.txt"`,
    `echo hi > "\${TEMP}/out.txt"`,
    `echo hi > '${temp}/out.txt'`,
    `F="$TEMP/ui.ts"; git show HEAD:a.ts > "$F"`,
    "for j in 1 2; do gh run view $j > /tmp/j$j.log; done",
    "(cd packages && ls > /tmp/list.txt)",
    "date > /tmp/$(date +%s).log",
    "{ echo a; echo b; } > /tmp/list.txt",
    "cat > /tmp/p.py <<'EOF'\nprint(1)\nEOF",
    "node x.mjs | tee /tmp/out.txt",
    "node x.mjs | tee -a out.txt /tmp/out.txt",
    "mkdir /tmp/t5004",
    "mkdir -p -m 700 /tmp/t5004/logs",
    "touch /tmp/marker",
    "cp a.txt /tmp/a.txt",
    "cp a.txt /tmp/",
    "cp -t /tmp a.txt b.txt",
    "mv a.txt /tmp",
    "cd /tmp && echo hi > out.txt",
    "cd /tmp/t5004; mkdir logs",
    "mktemp",
    "D=$(mktemp -d)",
    'D="$(mktemp -d)"',
    "mktemp -d -t slice-XXXXXX",
    "mktemp -d /tmp/slice-XXXXXX",
    "mktemp -d -p /tmp",
    `node build.mjs /tmp/${absent}`,
    `node build.mjs --report=/tmp/${absent}`,
    `node -e "require('fs').writeFileSync('/tmp/x.txt', 'a')"`,
    `python -c "open('/tmp/x.txt', 'w').write('a')"`,
    "npx tsc --outDir=/tmp/out",
    "npx tsc --outDir /tmp",
    "git init /tmp",
    `node -e "require('fs').mkdtempSync('/tmp/')"`,
    "git archive -o /tmp/tree.tar HEAD",
    "git diff --output=/tmp/change.patch",
    "git format-patch -o /tmp/patches HEAD~1",
    "git bundle create /tmp/x.bundle HEAD",
    "git clone https://github.com/acme/other.git /tmp/other",
    "gh run download 12 -D /tmp/artifacts",
    "gh run download 12 --dir=/tmp/artifacts",
    "curl -sSLo /tmp/page.html https://example.invalid",
    "tar -xzf a.tgz -C /tmp/tree",
    "tar -czf /tmp/a.tgz packages",
    "tar -xf a.tgz -C/tmp/tree",
    "tar -cf/tmp/a.tgz packages",
    "tar czf /tmp/a.tgz packages",
    "tar --create --file=/tmp/a.tgz packages",
    "dd if=a.bin of=/tmp/a.bin",
    `bash -c "node x.mjs > /tmp/out.txt"`,
    'echo hi > "${TMPDIR:-/tmp}/out.txt"',
    'echo hi > "${TEMP%/}/out.txt"',
    `node --eval="require('fs').writeFileSync('/tmp/x.txt', 'a')"`,
    `node --max-old-space-size 4096 -e "require('fs').writeFileSync('/tmp/x.txt', 'a')"`,
    "xargs -I{} cp {} /tmp/logs < list.txt",
    "git -C /tmp diff --output=change.patch",
    "git -C /tmp archive -o tree.tar HEAD",
    "cd /tmp && git clone https://github.com/acme/other.git",
    "cd /tmp && tar -xzf a.tgz",
    "cd /tmp && unzip a.zip",
    "cd /tmp && curl -sSO https://example.invalid/a.zip",
    "pushd /tmp && echo hi > out.txt && popd",
    'cd /tmp && x="$(echo hi > out.txt)"',
    "echo hi > /tmp/claude/out.txt",
  ],
  powershell: [
    "node x.mjs > $env:TEMP/out.txt",
    `node x.mjs *> "$env:TEMP/out.txt"`,
    `node x.mjs > "$($env:TMP)/out.txt"`,
    `node x.mjs > '${temp}/out.txt'`,
    "node x.mjs > /tmp/out.txt",
    `$f = "$env:TEMP/out.txt"; node x.mjs > $f`,
    "$f = Join-Path $env:TEMP 'out.txt'; node x.mjs | Out-File $f",
    "node x.mjs | Out-File -FilePath $env:TEMP/out.txt -Encoding utf8",
    "node x.mjs | Out-File (Join-Path $env:TEMP out.txt)",
    "node x.mjs | Out-File -FilePath (Join-Path $env:TEMP out.txt)",
    "node x.mjs | Tee-Object -FilePath $env:TEMP/out.txt",
    "Set-Content -Encoding utf8 $env:TEMP/out.txt 'hi'",
    "New-Item -ItemType Directory -Path $env:TEMP/t5004",
    "New-Item -ItemType Directory -Path $env:TEMP -Name t5004",
    "mkdir $env:TEMP/t5004",
    "Copy-Item a.txt $env:TEMP/a.txt",
    "Move-Item -Path a.txt -Destination $env:TEMP",
    "Set-Location $env:TEMP; node x.mjs > out.txt",
    "New-TemporaryFile",
    "$f = [IO.Path]::GetTempFileName()",
    `[IO.File]::WriteAllText("$env:TEMP/out.txt", 'hi')`,
    "Invoke-WebRequest https://example.invalid -OutFile $env:TEMP/page.html",
    "Expand-Archive a.zip -DestinationPath $env:TEMP/tree",
    `node build.mjs $env:TEMP/${absent}`,
    "git archive -o $env:TEMP/tree.tar HEAD",
    "Copy-Item -Path a.txt $env:TEMP/a.txt",
    "Expand-Archive -Path a.zip $env:TEMP/tree",
    "Set-Location -Path:$env:TEMP; echo hi > out.txt",
    "[IO.File]::WriteAllText((Join-Path $env:TEMP 'out.txt'), 'hi')",
    '$d = $env:TEMP; echo hi > "$($d)/out.txt"',
    "node x.mjs > (Join-Path $env:TEMP 'out.txt')",
    "node x.mjs > $(Join-Path $env:TEMP 'out.txt')",
    `node x.mjs > "$(Join-Path $env:TEMP 'logs')/out.txt"`,
    "$f = (Join-Path $env:TEMP 'out.txt'); node x.mjs | Out-File $f",
    "Out-File (Join-Path -ChildPath 'out.txt' -Path $env:TEMP)",
    "Out-File (Join-Path -Path:$env:TEMP -ChildPath:out.txt)",
    "Out-File (Join-Path (Join-Path $env:TEMP 'logs') 'out.txt')",
    "$f = [IO.Path]::Combine($env:TEMP, 'out.txt'); echo hi > $f",
    `node x.mjs | Out-File ("$env:TEMP/out.txt")`,
    "Set-Content ($env:TEMP + '/out.txt') 'hi'",
    "$f = $env:TEMP + '/out.txt'; echo hi > $f",
    "$f = Join-Path ([IO.Path]::GetTempPath()) 'out.txt'; echo hi > $f",
    `echo hi > "$([IO.Path]::GetTempPath())out.txt"`,
    "[IO.Directory]::CreateDirectory([IO.Path]::Combine($env:TEMP, 'logs'))",
    "[IO.File]::Create([IO.Path]::GetTempPath() + 'out.txt')",
    "[IO.File]::Copy('a.txt', (Join-Path $env:TEMP 'a.txt'))",
    "[IO.File]::Copy('a.txt',\"$env:TEMP/a.txt\")",
    "(New-Object Net.WebClient).DownloadFile('https://example.invalid', \"$env:TEMP/page.html\")",
    "Join-Path 'C:/src' 'a.txt' > $env:TEMP/out.txt",
    `"a" + "b">$env:TEMP/out.txt`,
    "Set-Content -LP $env:TEMP/out.txt 'hi'",
    "Set-Content -PSPath $env:TEMP/out.txt 'hi'",
    "New-Item -Forc $env:TEMP/out.txt",
    "New-Item -f $env:TEMP/out.txt",
    "New-Item -Path $env:TEMP -Na t5004",
    "Start-Transcript -OutputDirectory $env:TEMP",
    "Set-Location $env:TEMP; Expand-Archive C:/foo/a.zip",
    "Set-Location $env:TEMP; Expand-Archive -Path C:/foo/a.zip",
    "Set-Location $env:TEMP; Copy-Item C:/foo/a.txt",
    "Set-Location $env:TEMP; Move-Item -LiteralPath C:/foo/a.txt",
    "Set-Location $env:TEMP; Get-ChildItem C:/foo | Copy-Item",
    "Start-Transcript -Out $env:TEMP",
    "Start-Transcript -IncludeInvocationHeader $env:TEMP/out.txt",
    "Export-Csv -NTI $env:TEMP/out.csv",
    "Out-File -NoOverwrite $env:TEMP/out.txt",
    "Out-File -VB $env:TEMP/out.txt",
    "Out-File -Ap $env:TEMP/out.txt",
    "Out-File -Fo $env:TEMP/out.txt",
    "Out-File -Path $env:TEMP/out.txt",
    "Set-Content -WI $env:TEMP/out.txt 'hi'",
    "Start-Process -NNW -RSO $env:TEMP/out.txt node",
    "Copy-Item -Lit a.txt $env:TEMP/a.txt",
    "Expand-Archive -Lit a.zip $env:TEMP/tree",
    "Compress-Archive -Pa a.txt $env:TEMP/a.zip",
    "Start-Process node -ArgumentList x.mjs -RSO $env:TEMP/out.txt",
    `set-content '${temp}/out.txt' 'hi'`,
    `echo hi | out-file '${temp}/out.txt'`,
    `sc '${temp}/out.txt' 'hi'`,
    `iwr https://example.invalid -outfile '${temp}/page.html'`,
    `copy a.txt '${temp}/a.txt'`,
  ],
};

const accepted = {
  bash: [
    `node x.mjs > '${scratch}/out.txt' 2>&1`,
    `cd '${scratch}' && echo hi > out.txt && mkdir logs`,
    `node x.mjs > '${artifacts}/out.txt'`,
    `mkdir -p '${artifacts}/logs' && cp a.txt '${artifacts}/logs/'`,
    `A='${artifacts}'; node x.mjs | tee "$A/out.txt"`,
    `mktemp -d -p '${artifacts}'`,
    `mktemp -d '${scratch}/task.XXXXXX'`,
    `TMPDIR='${artifacts}' mktemp -d`,
    "mktemp -u",
    "cat /tmp/out.txt",
    "grep -c fail < /tmp/out.txt",
    "tail -5 /tmp/out.txt | sort > sorted.txt",
    "cp /tmp/out.txt out.txt",
    "ls -la /tmp $TEMP",
    "[ -f /tmp/marker ] && echo yes",
    `rm -f -- '${temp}/out.txt'`,
    "diff <(git show HEAD:a.md) /tmp/a.md",
    `node ${present}`,
    `node read.mjs ${present} /tmp`,
    "node /tmp/script.mjs",
    `node -e "console.log(require('fs').readFileSync('/tmp/x.txt', 'utf8'))"`,
    "gh issue comment 7 -R ImpowerGames/impower-internal --body-file /tmp/body.md",
    "git commit -m 'write to /tmp/out.txt with > /tmp/out.txt'",
    `git commit -m "say \\"x > /tmp/out.txt\\" here"`,
    "echo 'node x.mjs > /tmp/out.txt'",
    "grep -rn '> /tmp/' .agents",
    "grep -rn \"mkdir /tmp/t5004\" .agents",
    `cat > '${artifacts}/notes.md' <<'EOF'\nnode x.mjs > /tmp/out.txt\nmkdir /tmp/t5004\nEOF`,
    "# node x.mjs > /tmp/out.txt\necho hi",
    "node x.mjs > /dev/null 2>&1",
    "(cd /tmp && ls); echo hi > out.txt",
    "pushd /tmp && ls && popd && echo hi > out.txt",
    'x="$(echo hi > out.txt)"; cd /tmp && ls',
    'x="$(echo hi > out.txt)"; (cd /tmp && ls)',
    "git clone https://github.com/acme/other.git",
    "tar -xzf a.tgz",
    "echo hi > src/tmp/out.txt",
    `node x.mjs > ${temp}/impower-profile-abc123/log.txt`,
    `node x.mjs > ${temp}/impower-check-12-abc123/log.txt`,
    `node x.mjs > ${temp}/playwright-artifacts-abc123/log.txt`,
    "node .agents/scripts/check-agent-tooling.mjs --tier skills",
    `node .agents/skills/resolve-issue/writer-artifacts.mjs --issue 7 --writer w --session s --scratch '${scratch}'`,
    `node scripts/test-suite.mjs run packages/sparkdown test/a.test.ts --wait 600 > '${artifacts}/red.log'`,
    "mv /tmp/out.txt here.txt",
    "tar -xf/tmp/a.tgz",
    "tar -tf /tmp/a.tgz",
    `git commit -m "Co-Authored-By: Claude" -m "say \\"x > /tmp/out.txt\\" here"`,
    `curl -H "Content-Type: text/plain" -d 'it'\\''s >/tmp/out.txt' https://example.invalid`,
    `git commit -m 'read $env:TEMP' -m 'it'\\''s >/tmp/out.txt'`,
  ],
  powershell: [
    `node x.mjs > '${scratch}/out.txt'`,
    `node x.mjs *> '${artifacts}/out.txt'`,
    `Set-Content -Path '${artifacts}/out.txt' -Value "$env:TEMP/out.txt"`,
    "Get-Content $env:TEMP/out.txt",
    "Get-ChildItem $env:TEMP | Sort-Object LastWriteTime",
    "Copy-Item $env:TEMP/out.txt out.txt",
    "Test-Path $env:TEMP/out.txt",
    "Remove-Item -LiteralPath 'C:/scratch/file.log' -Force; node x.mjs > $null",
    "git commit -m 'write > $env:TEMP/out.txt'",
    `Set-Content '${artifacts}/notes.md' @'\nnode x.mjs > $env:TEMP/out.txt\n'@`,
    "Select-String -Pattern '> /tmp/' -Path a.md",
    `Set-Content '${artifacts}/notes.md' @'\nDon't write >/tmp/out.txt\n'@`,
    'Write-Output "say `">/tmp/out.txt`""',
    "Push-Location $env:TEMP; Get-ChildItem; Pop-Location; echo hi > out.txt",
    "Get-Content (Join-Path $env:TEMP 'out.txt')",
    "Set-Content out.txt ($env:TEMP + '/a.txt')",
    "Join-Path $env:TEMP 'a.txt' > out.txt",
    "Copy-Item -LP $env:TEMP/a.txt a.txt",
    "Copy-Item -Lit $env:TEMP/a.txt a.txt",
    "Copy-Item $env:TEMP/a.txt",
    "Expand-Archive $env:TEMP/a.zip",
    "Set-Location $env:TEMP; Copy-Item a.txt C:/foo",
    "Set-Location $env:TEMP; Copy-Item @options",
    "Out-File out.txt -InputObject $env:TEMP/a.txt",
    "Set-Content out.txt -Val $env:TEMP/a.txt",
    "Start-Process node -ArgumentList $env:TEMP/a.mjs -NoNewWindow",
    "[IO.File]::Copy((Join-Path $env:TEMP 'a.txt'), 'a.txt')",
    "[IO.File]::ReadAllText([IO.Path]::Combine($env:TEMP, 'a.txt'))",
    `Out-File (Join-Path '${artifacts}' 'out.txt')`,
    "git commit -m 'write > (Join-Path $env:TEMP out.txt)'",
    `Write-Output "use > (Join-Path $env:TEMP out.txt)"`,
  ],
};

for (const [shell, commands] of Object.entries(refused)) {
  const missed = commands.filter((command) => !REFUSED.test(judge(command, shell) ?? ""));
  assert.deepEqual(missed, [], `${shell}: writes directly to the system temp folder are refused with the place to use instead`);
}
console.log("PASS: writes directly to the system temp folder are refused in Bash and PowerShell, and the refusal names the place to use");

for (const [shell, commands] of Object.entries(accepted)) {
  const stopped = commands.map((command) => [command, judge(command, shell)]).filter(([, reason]) => reason);
  assert.deepEqual(stopped, [], `${shell}: covered places, reads and mentions are accepted`);
}
console.log("PASS: covered places, reads, mentions and the repository's own tools are accepted");

assert.match(judge("node x.mjs > /tmp/out.txt", undefined) ?? "", REFUSED, "a runner that does not name its shell refuses a Bash write");
assert.match(judge("node x.mjs > $env:TEMP/out.txt", undefined) ?? "", REFUSED, "a runner that does not name its shell refuses a PowerShell write");
assert.match(judge(String.raw`node -e "console.log(\"hi\")" > $env:TEMP/out.txt`, undefined) ?? "", REFUSED, "a runner that does not name its shell refuses a PowerShell write after escaped quotes");
if (process.platform === "win32") assert.match(judge(`mkdir ${temp.replaceAll("/", path.sep)}${path.sep}logs`, undefined) ?? "", REFUSED, "a runner that does not name its shell refuses an unquoted Windows path");
for (const [shell, commands] of Object.entries(refused)) {
  const missed = commands.filter((command) => !REFUSED.test(judge(command, undefined) ?? ""));
  assert.deepEqual(missed, [], `a runner that does not name its shell refuses the ${shell} forms`);
}
for (const [shell, commands] of Object.entries(accepted)) {
  const stopped = [...commands, String.raw`echo 'it'\''s >/tmp/out.txt'`].map((command) => [command, judge(command, undefined)]).filter(([, reason]) => reason);
  assert.deepEqual(stopped, [], `a runner that does not name its shell accepts the ${shell} forms`);
}
console.log("PASS: a runner that does not name its shell is read both ways");

const tests = path.join(root, ".agents", "test");
pointAt(tests);
assert.equal(judge(`node read.mjs '${slashes(tests)}/hooks/policy.test.mjs'`, "bash"), null, "a script that is handed something already in the system temp folder only reads it");
assert.match(judge(`node read.mjs '${slashes(tests)}/hooks-not-there.mjs'`, "bash") ?? "", REFUSED, "a script that is handed a path that is not there yet would write it");
assert.match(judge(`npx tsc --outDir='${slashes(tests)}/hooks'`, "bash") ?? "", REFUSED, "an output option is a write even when its folder is there already");
const top = path.parse(root).root, elsewhere = path.join(top, "work"), unnamed = path.join(top, "Scratch place");
const plain = slashes(unnamed);
pointAt(unnamed);
for (const [command, shell, cwd = elsewhere] of [
  [`node x.mjs > '${plain}/out.txt'`, "bash"],
  [`node x.mjs > ${plain.replace(" ", String.raw`\ `)}/out.txt`, "bash"],
  [`mkdir "${plain}/logs"`, "bash"],
  [`Set-Content '${plain}/out.txt' 'hi'`, "powershell"],
  [`node x.mjs > '${plain}/out.txt'`, undefined],
  ["node x.mjs > out.txt", "bash", unnamed],
  ["node x.mjs > '../Scratch place/out.txt'", "bash"],
  ...(process.platform === "win32" ? [
    [`node x.mjs > '${plain.toLowerCase()}/out.txt'`, "bash"],
    [`node x.mjs > '/${plain[0].toLowerCase()}${plain.slice(2)}/out.txt'`, "bash"],
    [`node x.mjs > '${unnamed}${path.sep}out.txt'`, "powershell"],
  ] : []),
]) assert.match(judge(command, shell, cwd) ?? "", REFUSED, `a temp folder whose name says nothing about temp is still one: ${command}`);
for (const command of [`cat '${plain}/out.txt'`, "node x.mjs > out.txt", `echo '> ${plain}/out.txt'`]) assert.equal(judge(command, "bash", elsewhere), null, `a read, a mention or another folder is accepted: ${command}`);
pointAt(own);
assert.equal(judge("node x.mjs > $TEMP/out.txt", "bash"), null, "a temp folder that is itself a covered place is accepted");
const localAppData = process.env.LOCALAPPDATA;
if (localAppData) assert.match(judge("echo hi > /tmp/out.txt", "bash") ?? "", REFUSED, "/tmp is still the system temp folder when TEMP names a covered place");
pointAt(path.join(root, ".tmp"));
delete process.env.IMPOWER_SYSTEM_TMPDIR;
assert.equal(judge("echo hi > .tmp/out.txt && mkdir $TEMP/logs", "bash"), null, "a checkout's own .tmp is not the system temp folder");
if (localAppData) assert.match(judge("echo hi > /tmp/out.txt", "bash") ?? "", REFUSED, "/tmp is the system temp folder whatever TEMP names");
pointAt(path.dirname(own));
console.log("PASS: existing entries are read, and a covered temp folder is accepted");

const [write] = refused.bash, read = "cat /tmp/out.txt";
for (const [harness, event] of [
  ["claude", (command) => ({ tool_name: "Bash", tool_input: { command }, cwd: root })],
  ["codex", (command) => ({ tool_name: "Bash", tool_input: { command }, cwd: root })],
  ["antigravity", (command) => ({ toolCall: { name: "run_command", args: { CommandLine: command } }, cwd: root })],
]) {
  assert.match(decide(normalize(event(write), harness)) ?? "", REFUSED, `${harness}: a write is refused`);
  assert.equal(decide(normalize(event(read), harness)), null, `${harness}: a read is accepted`);
}
const settings = JSON.parse(fs.readFileSync(path.join(root, ".claude", "settings.json"), "utf8"));
const shellProgram = process.platform === "win32" ? testShell() : "bash";
for (const [tool, writes, reads] of [["Bash", write, read], ["PowerShell", refused.powershell[0], "Get-Content $env:TEMP/out.txt"]]) {
  const hooks = settings.hooks.PreToolUse.filter(({ matcher }) => new RegExp(`^(?:${matcher})$`).test(tool)).flatMap((group) => group.hooks);
  const answers = (command) => hooks.map((hook) => {
    const child = spawnSync(shellProgram, ["-c", hook.command], { cwd: root, env: { ...process.env, CLAUDE_PROJECT_DIR: slashes(root) }, input: JSON.stringify({ session_id: "system-temp-test", tool_name: tool, tool_input: { command }, cwd: root }), encoding: "utf8", windowsHide: true });
    assert.equal(child.status, 0, child.stderr);
    return child.stdout.trim() ? JSON.parse(child.stdout).hookSpecificOutput : null;
  }).filter(Boolean);
  const [answer, ...rest] = answers(writes);
  assert.equal(answer?.permissionDecision, "deny", `Claude's configured ${tool} hooks refuse a write`);
  assert.match(answer.permissionDecisionReason, REFUSED);
  assert.deepEqual(rest, [], `one ${tool} hook answers`);
  assert.deepEqual(answers(reads), [], `Claude's configured ${tool} hooks accept a read`);
}
console.log("PASS: every runner's shell events reach the rule, Claude's through its configured hooks");
