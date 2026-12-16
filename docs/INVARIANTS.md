# Project invariant checks

Run `npm run check:invariants` from the repository root for a quick check.
`npm test` runs the same check before starting the test suite. Install with
`npm ci --include=dev` if development dependencies are missing. The checker
uses the Acorn parser bundled with Prettier and makes no model or network calls.

For this project, set **Files → Check before landing** to
`node scripts/check-invariants.mjs`. This setting belongs to the local project.
Harness runs it after rebasing and before advancing the project branch. A
failure lists the file, line, column, rule and correction. Fix the violations,
rerun the check, commit and retry landing. Run `npm run build` separately to
check the browser bundle.

## Rules

| Rule | Why it matters | Fix |
| --- | --- | --- |
| `hidden-process` | Background helpers can flash a console or steal focus on Windows. | Set `windowsHide: true` in the options for Node's `spawn`, `exec`, `execFile`, `fork` and their synchronous variants. Put it after any spreads that might override it. |
| `identity-pid` | Passing a runner record to a PID lookup can make a live watch appear to have exited. | Pass `child.pid` to `processIdentity` or `current.runner?.pid` to the command identity lookup. |
| `kill-identity` | A PID can be reused by an unrelated process. | Pass the saved record containing both `pid` and `createdAt` to `killIfMatched`, for example `watch.runner`. |

The [checker](../scripts/check-invariants.mjs) scans `.mjs` files under
`src`, `scripts` and `test`. It recognizes static imports, simple aliases,
`promisify` calls and the watcher's command interface. It checks recognizable
argument shapes. Dynamic options, values supplied through spreads, arbitrary
wrappers and code inside strings can escape detection. Keep the runtime
identity checks and behavioral tests.

## Intentional exceptions

Put a line comment immediately above the line where the call starts. Name one
rule and explain why the exception is needed.

```js
// invariant-ignore hidden-process: Show the startup error log to the user in Notepad.
const child = spawn("notepad.exe", [log], { detached: true });
```

An exemption covers one matching violation on the next line. Unknown rules,
missing reasons and unused exemptions fail the check. Remove the comment when
the exception goes away.

When adding a rule, document the specific failure it prevents and add both
failing and passing examples to [the tests](../test/invariants.test.mjs).
Run them with `node --test test/invariants.test.mjs`.
