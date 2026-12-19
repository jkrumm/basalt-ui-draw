// Leaves the page's html and body as the editor found them.
//
// What the editor leaves behind on html and body, measured in docs/spikes/engine.md (M2):
//   - attributes it writes while open (`dir`; `lang`, `class` and `style` in the builds that write them): saved
//     before it renders and put back when it unmounts;
//   - 25 custom properties (--zIndex-*, --sa*) on `:root` from its stylesheet, which a lazy chunk leaves loaded
//     and a layer does not scope. The sheets the import adds are found, switched off at once, switched on while
//     an editor is open and off again after the last one unmounts.
// Decided: the sheets are switched off after unmount, not the editor mounted in an iframe (the spike row's
// fallback): after unmount 0 properties differ with the sheet removed (M2), the editor keeps the host's
// `document` for portals, paste and fullscreen, and the parts after this one pass React children and functions
// into it. Revert: mount the editor in a same-origin iframe (canvas/frame.tsx, a second HTML entry).
//
// A host that writes `class`, `dir`, `lang` or `style` on html or body while an editor is open (a scheme
// switch) has that write undone at unmount; write it before the editor mounts or after it unmounts.

const ATTRS = ['class', 'dir', 'lang', 'style'] as const
type Saved = Record<(typeof ATTRS)[number], string | null>

const sheets = new Set<CSSStyleSheet>()
/** How many editors are open, and what html and body held before the first of them. */
let open = 0
let saved: Saved[] = []

const roots = (): HTMLElement[] => [document.documentElement, document.body]

function save(el: HTMLElement): Saved {
  return Object.fromEntries(ATTRS.map((name) => [name, el.getAttribute(name)])) as Saved
}

function restore(el: HTMLElement, saved: Saved): void {
  for (const name of ATTRS) {
    const value = saved[name]
    if (value === null) el.removeAttribute(name)
    else el.setAttribute(name, value)
  }
}

function isEditorSheet(sheet: CSSStyleSheet): boolean {
  try {
    return Array.from(sheet.cssRules).some((rule) => rule.cssText.includes('.excalidraw'))
  } catch {
    return false // a cross-origin sheet cannot be read, and is not the editor's
  }
}

/**
 * Runs `load` and keeps the editor's stylesheets it added to the document, switched off until
 * `enterEditor` is called.
 */
export async function captureSheets<T>(load: () => Promise<T>): Promise<T> {
  const before = new Set<CSSStyleSheet>(Array.from(document.styleSheets))
  try {
    return await load()
  } finally {
    // also after a failed import: the stylesheet may have arrived before the script that failed
    for (const sheet of Array.from(document.styleSheets)) {
      if (before.has(sheet) || !isEditorSheet(sheet)) continue
      sheet.disabled = true
      sheets.add(sheet)
    }
  }
}

/**
 * Call before an editor renders. Returns `leave`, to call after it unmounted (once; a second call does nothing).
 * With several editors open, html and body are saved at the first and restored at the last.
 */
export function enterEditor(): () => void {
  if (open === 0) saved = roots().map(save) // before the first editor: later ones would save its writes
  open += 1
  for (const sheet of sheets) sheet.disabled = false
  let left = false
  return () => {
    if (left) return
    left = true
    open -= 1
    if (open > 0) return
    roots().forEach((el, index) => restore(el, saved[index]!))
    for (const sheet of sheets) sheet.disabled = true
  }
}
