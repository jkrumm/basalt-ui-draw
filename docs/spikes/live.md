# Spike: live

The spike code is deleted; e860c14 is the last commit with it. The paths and rerun commands below are history: they run only in a checkout of that commit.

Does merging an agent's write into an open canvas lose an element, and does `fs.watch` see every atomic write? Plan row `draw-spike-live`; the code is in `spikes/live/`, outside the workspaces and outside `make check`.

Engine version measured: `@excalidraw/excalidraw@0.18.1` with `react` and `react-dom` 19.3.1, `vite` 8.4.4 and `playwright-core` 1.66.0 (all exact pins, past the cooldown). Bun 1.4.5 on the host (macOS arm64), Bun 1.4.3 in the container (the root `packageManager`).

Writes: 200 (100 human, 100 agent)

## Table

| Measure | Result | Consequence |
|-|-|-|
| updateScene with captureUpdate NEVER plus reconcileElements | 0 elements lost on either side | draw-part-live merges silently and shows a toast naming the writer |
| | any lost | draw-part-live shows "changed on disk" with Merge and Reload, never an automatic merge |
| fs.watch on macOS and Linux for atomic rename writes | every write seen | draw-core-fs uses fs.watch |
| | misses | draw-core-fs polls mtime every second |

## Filled

| Id | Measure | Observed | Outcome | Consequence |
|-|-|-|-|-|
| L1 | updateScene with captureUpdate NEVER plus reconcileElements | 3 runs of 200 writes (150 ids: 100 human, 50 agent; 34 to 37 distinct human elements moved by the agent): 0 ids missing or deleted from `api.getSceneElements()` and 0 from the file in every run; every moved element at the agent's last x in both. The server accepted 100 human and 100 agent writes in each run; the page applied 100 remote changes. Run 3 hit the 409 path twice (2 conflicts, 2 re-saves, 102 PUTs) and lost nothing. | 0 elements lost on either side | draw-part-live merges silently and shows a toast naming the writer |
| L2 | fs.watch on macOS and Linux for atomic rename writes | macOS (darwin/arm64, Bun 1.4.5): 200 of 200 hashes recorded in two runs, 201 and 200 events. Linux (linux/arm64 container, Bun 1.4.3, container-local `/tmp`): 200 of 200, 200 events. | every write seen | draw-core-fs uses fs.watch |

## How it was measured

- Server: `server.ts` (Bun) holds one drawing file in a temp directory. `GET /file` returns the JSON and its revision (SHA-256 of the bytes, header `x-rev`); `PUT /file?base=<rev>` writes by temp file plus rename only if the current revision is `base`, else 409 with the current document; `POST /agent` is the agent's read-modify-write under the same in-process mutex with the same rename; `GET /events` is server-sent events fed by `fs.watch` on the directory (an atomic rename replaces the inode), one `changed` event with the new revision per change, a comment line every 5 s.
- Page: `src/main.tsx` mounts Excalidraw. On `changed` it fetches the file and calls `updateScene({ elements: reconcileElements(local, remote, appState), captureUpdate: CaptureUpdateAction.NEVER })`; on its own change (after the stroke ends) it saves with `PUT`, and on 409 reconciles with the returned document and saves again.
- L1: `bun human.ts` starts the server and Chrome (headless Google Chrome, playwright-core), draws 100 rectangles with real pointer drags (down, moves, up), each saved, and calls `agent.ts` for 100 writes: even ones add a rectangle with a fresh id, odd ones move a random human-drawn element by 10 px; every touched element gets `version` + 1, a new random `versionNonce` and `updated`. Order of writes is strictly human, agent, human, agent. Agent write i-1 is issued while human stroke i is still in progress (pointer down), so the remote change reaches the page mid-stroke. After the last write it waits 2 s, then checks all 150 ids in `getSceneElements()` and in the file, and each moved element's x against the agent's last write.
- L2: `bun watch-probe.ts` makes 200 atomic writes (temp file in the same directory, then rename over the target), 100 ms apart, each with different content, while a watcher on the directory reads the file on every event and records its SHA-256. `bash run-linux.sh` runs it in an `oven/bun` container at the root Bun version, copied in with `docker cp`, in `/tmp` on the container's own file system (no bind mount).

## Findings the later rows need

- **A watcher is not armed the instant `fs.watch` returns.** The first macOS run of L2 recorded 199 of 200: only write 0, issued immediately after creating the watcher, was missed. With a 500 ms pause after creating the watcher the macOS runs saw 200 of 200 each, so `draw-core-fs` must start its watcher before any write it must see and read the file once after starting it.
- **One write can raise more than one event** (201 events for 200 writes in one macOS run). The consumer reads the file on each event and compares revisions; `server.ts` does so and drops a repeat. Writes closer together than the 100 ms of this probe were not measured, so whether events coalesce under a burst is open.
- **The save skips a scene equal to the last known file.** Without that comparison the page would write back every remote change it just applied.
- **Agent-added elements have `index: null`.** `reconcileElements` assigns the fractional index; the file keeps the null until the next human save.
