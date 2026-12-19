// A dropped drawing or library file is imported, never loaded into the open scene: the editor's own drop of a
// `.excalidraw` file would replace the drawing in front of the person. The listeners run in the capture phase on the
// host's element, ahead of the editor's.

import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import { notify } from 'basalt-ui'
import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'
import { importObsidianMarkdown, parseDrawing } from '../../core/index.js'
import type { DrawingFile, DrawingProblem } from '../../core/index.js'

export interface DropImportOptions {
  /** A dropped drawing, with its file name without the extension. The host stores it as a new drawing. */
  onImport: (doc: DrawingFile, name: string) => void | Promise<void>
  /** Takes dropped library files; `null` while there is no editor. */
  api: Pick<ExcalidrawImperativeAPI, 'updateLibrary'> | null
}

/** The extensions this claims; every other file is the editor's. */
const KINDS = [
  ['obsidian', /\.excalidraw\.md$/i],
  ['drawing', /\.excalidraw$/i],
  ['library', /\.excalidrawlib$/i],
] as const

type Kind = (typeof KINDS)[number][0]

function kindOf(name: string): { kind: Kind; base: string } | undefined {
  for (const [kind, extension] of KINDS) {
    if (extension.test(name)) return { kind, base: name.replace(extension, '') }
  }
  return undefined
}

function reason(problems: readonly DrawingProblem[]): string {
  const [first] = problems
  if (first === undefined) return 'the file is not a drawing'
  return first.path === '' ? first.message : `${first.path}: ${first.message}`
}

async function importDrawing(
  file: File,
  kind: 'drawing' | 'obsidian',
  name: string,
  onImport: DropImportOptions['onImport'],
): Promise<void> {
  const text = await file.text()
  let doc: DrawingFile
  let missing = 0
  if (kind === 'drawing') {
    const result = parseDrawing(text)
    if (!result.ok) throw new Error(reason(result.problems))
    doc = result.doc
  } else {
    const result = importObsidianMarkdown(text)
    if (!result.ok) throw new Error(reason(result.problems))
    doc = result.doc
    missing = Object.keys(result.embeddedFiles).length
  }
  await onImport(doc, name)
  if (missing > 0) {
    notify('warning', {
      message: `${name} was imported without the images it embeds from the vault (${missing})`,
    })
  }
}

async function importFile(file: File, options: DropImportOptions): Promise<void> {
  const claim = kindOf(file.name)
  if (claim === undefined) return
  if (claim.kind !== 'library') {
    return importDrawing(file, claim.kind, claim.base, options.onImport)
  }
  if (options.api === null) throw new Error('the editor is not ready yet')
  await options.api.updateLibrary({ libraryItems: file, merge: true })
  notify('success', { message: `${claim.base} was added to the library` })
}

export function useDropImport(
  ref: RefObject<HTMLElement | null>,
  options: DropImportOptions,
): void {
  const latest = useRef(options)
  useEffect(() => {
    latest.current = options
  })

  useEffect(() => {
    const host = ref.current
    if (host === null) return
    const over = (event: DragEvent): void => {
      // names are not readable yet: every file drag may be dropped here
      if (event.dataTransfer?.types.includes('Files') === true) event.preventDefault()
    }
    const drop = (event: DragEvent): void => {
      const files = Array.from(event.dataTransfer?.files ?? [])
      const claimed = files.filter((file) => kindOf(file.name) !== undefined)
      if (claimed.length === 0) return
      event.preventDefault()
      event.stopPropagation()
      if (claimed.length < files.length) {
        notify('warning', {
          message: 'Only the drawing and library files were taken; drop the rest on their own',
        })
      }
      void (async () => {
        for (const file of claimed) {
          try {
            await importFile(file, latest.current)
          } catch (error) {
            notify('error', {
              message: `Could not import ${file.name}: ${error instanceof Error ? error.message : String(error)}`,
            })
          }
        }
      })()
    }
    host.addEventListener('dragover', over, true)
    host.addEventListener('drop', drop, true)
    return () => {
      host.removeEventListener('dragover', over, true)
      host.removeEventListener('drop', drop, true)
    }
  }, [ref])
}
