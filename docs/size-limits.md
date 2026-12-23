# Source size limits

`eslint.config.js` refuses any file under `packages/{sparkdown,spark-engine,spark-web-player}/src` that exceeds one of these limits. Blank lines and comments do not count, and an inline `eslint-disable` comment has no effect.

| Rule | Limit |
| --- | --- |
| `max-lines` | 900 lines in a file |
| `max-lines-per-function` | 100 lines in a function |
| `complexity` | 25 per function |
| `max-params` | 7 per function |

`scripts/size-limits.mjs` holds the limits, the files they cover and the exempt paths: the TypeScript story VM (`packages/sparkdown/src/ts-vm`), `packages/sparkdown/src/inkjs`, `packages/sparkdown/src/compiler/typecheck`, `vendor` directories and the MIDI oscillator table. Directories with their own size rules in `eslint.config.js` keep those rules, whatever the baseline says.

## The baseline

`scripts/size-limits-baseline.json` gives each file that was already over a limit its own ceilings. A new file gets no entry; split it instead.

After shrinking a file that has an entry, run:

```sh
npm run lint:size-baseline
```

It lowers ceilings to match the current counts (`max-lines` keeps 15 lines of headroom) and drops entries that are no longer needed. It never raises a ceiling or adds an entry, and it exits with an error listing any count still over its limit.

What fails and what only warns:

- A count over its ceiling, or over the default limit for a file with no entry, fails `npm run lint:radix-boundary`.
- An entry that names a rule other than the four above fails `test/eslint.config.test.mjs`.
- An out-of-date entry is a warning: its file is gone or exempt, a listed count is within its default limit, or a `max-lines` ceiling is more than 30 above the file's line count. `test/eslint.config.test.mjs` passes and prints the file, the ceiling, the count and the command above. In GitHub Actions the warning is an annotation on the pull request.

`npm run lint:size-baseline -- --record` replaces the whole baseline with the current counts, raising and adding entries as needed. It is for moving a file that has an entry, or for recording a change to the limits themselves. Check its diff for ceilings that rose.
