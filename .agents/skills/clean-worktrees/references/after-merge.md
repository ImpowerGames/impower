# Clean up when a pull request merges

A stand-alone resolve-issue session ends while its pull request is open, so it leaves a small background program that removes the ticket's files once the pull request has merged. A coordinated writer starts none: its coordinator cleans up after each confirmed merge. The program refuses a ticket that a coordinated run on this machine holds.

## Start it

Right after the pull request opens, from the root of the ticket's worktree:

```sh
node .agents/skills/clean-worktrees/after-merge.mjs start --pr <P> --artifacts <absolute artifactDir>
```

`artifactDir` is the private writer directory; its `owner.json` names the ticket. The command prints the program's pid and record, and the ignored paths that go with the worktree. Nobody looks at those again before the removal, so move out any worth keeping, such as a local settings file, before the session ends. Starting it again for the same pull request changes nothing. Name the program and its record in the handoff.

## Name the folders you made in your scratch directory

The program does not know which folders in the scratch directory your runner gave you are yours, and nothing else removes them. At your handoff, after the last review round, list them from the ticket's worktree or the main checkout:

```sh
node .agents/skills/clean-worktrees/after-merge.mjs scratch --pr <P> --artifacts <absolute artifactDir>
```

It prints each folder in the scratch directories that this session recorded in the ticket's folder, as `named` or `unnamed`. For each `unnamed` one, do one of these:

- You made it: name it, by adding `--folder <absolute folder>` once per folder to the same command. The program removes it after the merge.
- You made it and nothing needs it now: delete it yourself.
- You did not make it, or it must stay: leave it, and name it in the handoff with the reason.

A named folder goes whole, whatever is in it by then, so move out anything worth keeping. Names add up over several calls and cannot be taken back; a folder you delete or move away needs nothing more. One that a guard keeps stays in the program's record until a later preflight can remove it or a person deletes it. The command refuses a path outside those scratch directories, the scratch directory itself, a path behind a link, and anything but a listed folder at its top, such as a folder inside another one or a `writer-<N>-*` directory. One refused path means that no folder of that call is named. It also refuses names when no program waits for the pull request, as when the cleanup has finished or the pull request was closed without merging, and for a coordinated ticket, whose coordinator has `leftInScratch` for this.

## What it does

The program looks at the pull request every 5 minutes. What it finds decides what happens:

- **Merged.** It fetches `origin/main`, then removes that one worktree with `--apply --remove`, the same guards included, with its branch, driver directory, `pr-<N>` review job directory and [ticket folder](locations.md#ticket-folders), and the loose files of the scratch directories that folder records. Before the ticket folder it removes each [folder the session named](#name-the-folders-you-made-in-your-scratch-directory), one at a time with `--apply --remove` and [its refusals](locations.md#other-folders-in-a-sessions-scratch); a registered worktree stays too. A named folder that is refused counts as something that stays, with its reason, and the ticket's other files still go. Then it removes any `writer-<N>-*` directory the session left in session scratch, by the [session scratch rules](locations.md#writer-artifact-directories), and its own record, log and lock. A folder of the session's scratch directory that nobody named, the scratch record and ticket folder that wait for it, and loose files that only another ticket or another checkout still keeps are not work left: the program ends, and a full run lists them. It never runs `--apply` without `--remove` or `--leftovers`.
- **Something stays.** A guard, a failed fetch or a held lock keeps things. It also keeps a worktree with another branch checked out, or with a commit that is neither the head that merged nor on `origin/main`, and any other directory that stands at the worktree's path. It checks this again under the cleanup lock, right before the removal. A removal git stopped part-way counts as something that stays, and the next try finishes it, as it does one that was [killed](classification.md#a-removal-that-was-killed), unless [a file in it was written since](classification.md#a-removal-that-stopped-part-way). It tries again every 10 minutes for 24 hours, then ends with the reason in its record.
- **Closed without merging.** It removes nothing and ends. The work stays for a person, named folders included.
- **Still open after 14 days.** It ends, and the next preflight starts it again.

Before the removal it stops, through the driver's `down`, a server the worktree's own driver state records, when the record's `owners` name only the session that started the program and no browser or other program is connected. A server that names a person, another session, an owner that cannot be checked or no port keeps the worktree, with that reason.

Once nothing of the ticket stays, and before its record goes, the program runs [`--apply --leftovers`](classification.md#what-finished-sessions-left) once, which removes what finished sessions left, such as the job directories of the session's filing runs. A refusal or failure there is written to the main checkout's `.git/clean-worktrees.log` and holds nothing up.

After a merge it also checks once for what [killed review launchers](locations.md#killed-review-launchers) left, whether or not the worktree could go.

## Where it runs from

Each program has one directory, `<main checkout>/.git/after-merge/pr-<P>/`, with `record.json`, `scratch-folders.json` (the folders the session named, in a file of its own because the program rewrites `record.json` while it runs), `program.log`, a `lock` that names its pid and start time, and a copy of the scripts it runs. The copy comes from `origin/main`, or from the main checkout when `origin/main` has no such script; the main checkout may be far behind, and the worktree is what gets removed. When neither has the script, the record says so and the next preflight tries again. The program's working directory is the main checkout and its command line names only its record, so it never holds the worktree itself.

## Pick up what a program left

The clean-worktrees dry run lists every record with its state and reason. A stand-alone session's preflight then runs, from the main checkout:

```sh
node .agents/skills/clean-worktrees/after-merge.mjs resume
```

It leaves a running program alone. For a record whose program has ended or died, after a computer restart say, it finishes the cleanup when the pull request has merged and starts the program again while it is open. Each `kept` row names what stays and why; report it in the handoff and never force it. The record of a pull request closed without merging goes once a person has removed its worktree and branch.
