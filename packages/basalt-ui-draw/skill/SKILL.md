---
name: basalt-ui-draw
description: Draw and change Excalidraw diagrams (.excalidraw files) with the basalt-ui-draw CLI. Use for any request to draw, edit, fix or review a diagram, architecture sketch, flowchart, sequence or ER diagram, and before touching a .excalidraw file. Reads a compact outline instead of JSON, changes drawings with a patch, lints the layout and renders a picture to look at.
---

<!-- basalt-ui-draw:managed -->

# basalt-ui-draw

## When to use

Any task that reads, creates or changes an `.excalidraw` drawing. The CLI works on a folder of them; run it as `basalt-ui-draw`, or `./node_modules/.bin/basalt-ui-draw` when a project installed it. `basalt-ui-draw --help` lists every verb and flag, also the ones that reach a hosted instance.

`render`, `check` and `mermaid` need three optional packages. Where one is missing (`bunx` installs none), run the verb as:

```sh
npx -y -p basalt-ui-draw -p @excalidraw/cli@1.4.0 -p playwright-core@1.66.0 -p @excalidraw/excalidraw@0.18.0-0d9da45 basalt-ui-draw <verb> <args>
```

## The loop

1. `basalt-ui-draw ls` to find the drawing. An id is the path in the folder, `.excalidraw` included. `basalt-ui-draw new <id>` makes an empty one.
2. `basalt-ui-draw show <id>` and read the outline (id, type, text, box, bindings). Never read the raw JSON.
3. Write a patch file: a JSON array of operations.
4. `basalt-ui-draw apply <id> <patch> --dry-run` and read the lines it would change.
5. `basalt-ui-draw apply <id> <patch>`.
6. `basalt-ui-draw check <id>` and fix every finding.
7. `basalt-ui-draw render <id> --preview` and look at the picture before you say it is done. It prints the path of an SVG; if you only see its markup, `basalt-ui-draw render <id> --out <file>.png` writes a PNG.

An older drawing may be rough and hand-lettered: `basalt-ui-draw restyle <id> --look clean --dry-run` prints the counts, then `basalt-ui-draw restyle <id> --look clean` gives it straight lines, the normal font and basalt black (other colours stay; a text is measured again, its box grows to fit). `--look hand-drawn` goes back. Run it only when the user asks for the look.

For a flow, sequence or ER diagram, start with `basalt-ui-draw mermaid <id> --from <file>`, then `basalt-ui-draw show <id>`, and continue at step 3.

## The patch

```json
[
  { "op": "add", "type": "rectangle", "id": "api", "x": 0, "y": 0, "text": "API" },
  { "op": "add", "type": "rectangle", "id": "db", "x": 320, "y": 0, "text": "Postgres" },
  { "op": "connect", "from": "api", "to": "db", "label": "SQL" }
]
```

The operations and their fields (a shape is 160 by 80 unless you give `width` and `height`):

- `add`: `type`, `x`, `y`; optional `id`, `width`, `height`, `text`, `style`
- `update`: `id`, `set` (element fields)
- `delete`: `id`
- `connect`: `from`, `to`; optional `label`, `id`, `style`
- `label`: `id`, `text` (`""` removes it)
- `move`: `ids`, `dx`, `dy`
- `group`: `ids`; optional `groupId`

Types are `rectangle`, `ellipse`, `diamond`, `text`, `line`, `arrow` and `frame`. `text` labels a shape or arrow, names a frame, or is the content of a text element. `style` takes look fields such as `strokeColor`, `backgroundColor`, `strokeStyle`, `opacity` and `fontSize`. Operations run in order, so a later one can use an `id` an earlier one gave. The patch applies whole or not at all.

## Traps

- `update` refuses `text` on anything but a text: label a shape or arrow with the `label` operation, name a frame with `set.name`, add a text element beside anything else. A text with `autoResize: false` keeps its width; its lines are broken there when its text, width or font size changes.
- `move` of both ends of an arrow takes the arrow along, route and all. New `points` of an arrow or line are kept as given; `width` and `height` follow them and are refused alone.
- What a patch leaves wholly outside its frame leaves the frame; where it lies between two operations does not count. `move` of a frame carries what it holds, except what the patch already left wholly outside it and the move does not name.
- Connect shapes with the `connect` operation, not with a loose `arrow`: only it binds both ends, so the arrow follows a move.
- No diagonal arrows unless you mean them: an arrow runs from centre to centre, so line up the centres of the two shapes.
- A shape does not grow to fit its label: at the default font size a character is about 12 px wide and a line 25 px high.
- You do not see coordinates until you look: keep gaps of 80 px or more between shapes, and render.
- Never edit element JSON by hand: the operations bump `version` and `versionNonce`, a hand edit does not, so an open canvas drops it.
- Exit 1 with "changed since read" means someone saved first: run `basalt-ui-draw show <id>` again and redo the patch.
- Do not set roughness or fonts unless the user asks: the default is the clean look.

## Design

- **A diagram argues, it does not display.** Without its text the structure should still show the idea; a reader should learn something concrete, not see labelled boxes.
- **Zoom in levels** for a technical subject: a summary flow, named sections around related parts, and real detail inside them.
- **Show evidence:** real names of events, methods and endpoints, sample payloads, short snippets. Never "Endpoint" or "Service".
- **One pattern per concept:** fan-out, convergence, timeline, tree, cycle, before and after, side by side. No uniform grid of cards.
- **Containers are the exception:** free text by default, a shape only for what an arrow connects, what is the focus, or where the shape means something. Keep under 30 % of the texts in containers.
- **Colour is meaning:** choose the roles first (primary, external, error, cached), give each one colour and reuse it; never colour for decoration.
