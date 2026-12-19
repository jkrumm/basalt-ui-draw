# Drawing eval: baseline

Date: 2026-12-19. CLI: `0ae40bb7d298`. Authors and reviewers: Claude Sonnet 5.5, one fresh subagent session per task and per review. The target is 8 of 10.

| task | check exit | review | failed criteria |
|-|-|-|-|
| t01 | 0 | fail | The layout shows the tiers in order: browser first, API in the middle, database and cache last. |
| t02 | 0 | pass | - |
| t03 | 0 | pass | - |
| t04 | 0 | pass | - |
| t05 | 0 | pass | - |
| t06 | 0 | pass | - |
| t07 | 0 | pass | - |
| t08 | 0 | pass | - |
| t09 | 0 | pass | - |
| t10 | 0 | pass | - |

Result: 9 of 10

## Failed criteria by task kind

| kind | tasks | failed criteria |
|-|-|-|
| create | 3 | 1 |
| mermaid | 1 | 0 |
| edit | 3 | 0 |
| repair | 1 | 0 |
| search-edit | 1 | 0 |
| arrange | 1 | 0 |

The one failure, t01: the cache is drawn under the API, in the middle column, not in the last tier with the database.

## What this number does not show

- One run of one model, one attempt per task: a single task flipping moves the result by one.
- A picture does not show grouping, so t06's "group them" is not judged. `show` after this run listed one group on Auth, Billing and Search.
- Arrows end about 8 px short of their boxes (the binding gap); the reviewers counted that as touching.
- The sessions ran inside this repository's harness, so they also had its agent instructions.

## How to run it again

1. `make typegen`, then in `packages/basalt-ui-draw`: `bun scripts/eval.ts --prepare <run-dir>` with an empty folder outside the repository.
2. One fresh session per task gets the brief below.
3. `bun scripts/eval.ts --score <run-dir>` writes each `out.png`.
4. One fresh session per task, never its author, gets [review-brief.md](review-brief.md), the task's prompt and criteria from [tasks.json](tasks.json) and the path of `out.png`.
5. `bun scripts/eval.ts --score <run-dir>` prints the table.

The author's brief, with `<...>` filled in:

```text
You are asked to do one drawing task with the basalt-ui-draw CLI.

TASK
<prompt>

YOUR FOLDER
<run-dir>/<id>
Run the CLI as: node <package>/dist/cli/index.js --root <run-dir>/<id> <command> ...
(where the skill below says `basalt-ui-draw`, use that). Put any patch or Mermaid file of yours in your folder.
Work only through the CLI. Read no file outside your folder and never edit a drawing's JSON yourself.
Leave the finished drawing in your folder as out.excalidraw (`mv <id> out.excalidraw` renames one).
When done, reply with one short line.

THE SKILL (output of `basalt-ui-draw skill`)
<output of basalt-ui-draw skill>
```
