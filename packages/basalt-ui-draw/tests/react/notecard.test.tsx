import '../setup/dom'
import { afterEach, describe, expect, test } from 'bun:test'
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import { runExportTransforms } from '../../src/react/canvas/extensions.js'
import {
  InsertNoteDialog,
  NoteCard,
  insertNoteCard,
  noteCardProps,
  noteCardsAsImages,
  registerNoteCardExport,
  firstLines,
} from '../../src/react/index.js'
import { knownNote, loadNote } from '../../src/react/notecard/notes.js'
import type { InsertEngine, NoteContent, NoteHost, TitleCard } from '../../src/react/index.js'

const NOTES: Record<string, NoteContent> = {
  hello: { title: 'Greeting', markdown: '# Hello\n\n- one\n- two\n- three', href: '/notes/hello' },
}

function fakeHost(over: Partial<NoteHost> = {}): NoteHost & { opened: string[] } {
  const opened: string[] = []
  return {
    opened,
    resolve: async (id) => NOTES[id],
    search: async (query) =>
      Object.entries(NOTES)
        .filter(([, note]) => note.title.toLowerCase().includes(query.toLowerCase()))
        .map(([id, note]) => ({ id, title: note.title })),
    open: (id) => void opened.push(id),
    ...over,
  }
}

const ui = () => within(document.body)

afterEach(() => {
  cleanup()
})

describe('NoteCard', () => {
  test('a note "# Hello" followed by a list draws the heading "Hello" and the list', async () => {
    const host = fakeHost()
    render(<NoteCard noteId="hello" host={host} />)
    await waitFor(() => expect(ui().getByRole('heading', { name: 'Hello' })).not.toBeNull(), {
      timeout: 10_000,
    })
    expect(
      ui()
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['one', 'two', 'three'])
  })

  test('the title is a link that opens the note through the host', async () => {
    const host = fakeHost()
    render(<NoteCard noteId="hello" host={host} />)
    fireEvent.click(await ui().findByRole('button', { name: 'Greeting' }))
    expect(host.opened).toEqual(['hello'])
  })

  test('an unknown id draws "Note not found" with the id', async () => {
    render(<NoteCard noteId="gone" host={fakeHost()} />)
    expect(await ui().findByText('Note not found')).not.toBeNull()
    expect(ui().getByText(/gone/)).not.toBeNull()
  })

  test('a host that fails draws the error state', async () => {
    const host = fakeHost({ resolve: () => Promise.reject(new Error('offline')) })
    render(<NoteCard noteId="hello" host={host} />)
    expect(await ui().findByText('The note did not load')).not.toBeNull()
  })

  test('while the host answers it draws a loading state, and without a host a placeholder with the id', async () => {
    const host = fakeHost({ resolve: () => new Promise(() => {}) })
    const view = render(<NoteCard noteId="hello" host={host} />)
    expect(view.container.querySelector('[aria-busy="true"]')).not.toBeNull()
    view.unmount()
    render(<NoteCard noteId="hello" host={undefined} />)
    expect(ui().getByText(/hello/)).not.toBeNull()
  })

  test('raw HTML in the note is drawn as text, never as an element', async () => {
    const host = fakeHost({
      resolve: async () => ({
        title: 'Raw',
        markdown: '<img src=x onerror=alert(1)>\n\nbody',
        href: '/n',
      }),
    })
    const view = render(<NoteCard noteId="raw" host={host} />)
    await ui().findByText('body', {}, { timeout: 10_000 })
    expect(view.container.querySelector('img')).toBeNull()
  })
})

describe('noteCardProps', () => {
  const props = noteCardProps(fakeHost())
  const embed = (customData?: Record<string, unknown>) =>
    ({ id: 'e1', type: 'embeddable', link: 'x', customData }) as never

  test('a note: link is valid and any other link is left to the editor', () => {
    const validate = props.validateEmbeddable as (link: string) => boolean | undefined
    expect(validate('note:abc')).toBe(true)
    expect(validate('https://example.com/a')).toBeUndefined()
  })

  test('renderEmbeddable draws a card for a note id and returns null for a plain embed', () => {
    expect(props.renderEmbeddable?.(embed({ noteId: 'hello' }), {} as never)).not.toBeNull()
    expect(props.renderEmbeddable?.(embed(), {} as never)).toBeNull()
    expect(props.renderEmbeddable?.(embed({ other: 1 }), {} as never)).toBeNull()
  })
})

interface Scene {
  elements: Record<string, unknown>[]
  selected: Record<string, boolean>
}

function fakeEditor(): { api: ExcalidrawImperativeAPI; engine: InsertEngine; scene: Scene } {
  const scene: Scene = { elements: [{ id: 'old', type: 'rectangle' }], selected: {} }
  const api = {
    getAppState: () => ({
      scrollX: -100,
      scrollY: -50,
      zoom: { value: 2 },
      width: 1000,
      height: 600,
    }),
    getSceneElementsIncludingDeleted: () => scene.elements,
    updateScene: (data: {
      elements?: Record<string, unknown>[]
      appState?: { selectedElementIds?: Record<string, boolean> }
    }) => {
      if (data.elements) scene.elements = data.elements
      if (data.appState?.selectedElementIds) scene.selected = data.appState.selectedElementIds
    },
  } as unknown as ExcalidrawImperativeAPI
  const engine = {
    convertToExcalidrawElements: (skeletons: Record<string, unknown>[]) =>
      skeletons.map((skeleton, at) => ({ ...skeleton, id: `new${at}` })),
    CaptureUpdateAction: { IMMEDIATELY: 'IMMEDIATELY' },
  } as unknown as InsertEngine
  return { api, engine, scene }
}

describe('insert', () => {
  test('insertNoteCard adds one embeddable linked note:<id> with customData.noteId at the viewport centre', () => {
    const { api, engine, scene } = fakeEditor()
    const id = insertNoteCard({ api, noteId: 'hello', engine })
    const added = scene.elements.filter((element) => element['id'] !== 'old')
    expect(added).toHaveLength(1)
    expect(added[0]).toMatchObject({
      type: 'embeddable',
      link: 'note:hello',
      customData: { noteId: 'hello' },
      width: 320,
      height: 220,
      x: 1000 / 2 / 2 + 100 - 160,
      y: 600 / 2 / 2 + 50 - 110,
    })
    expect(scene.elements).toHaveLength(2)
    expect(scene.selected).toEqual({ [id]: true })
  })

  test('the dialog searches through the host, and a pick inserts the card and closes', async () => {
    const { api, engine, scene } = fakeEditor()
    const closed: boolean[] = []
    render(
      <InsertNoteDialog
        host={fakeHost()}
        api={api}
        engine={engine}
        open
        onOpenChange={(open) => closed.push(open)}
      />,
    )
    fireEvent.click(await ui().findByRole('button', { name: 'Greeting' }))
    await waitFor(() => expect(scene.elements).toHaveLength(2))
    expect(scene.elements[1]).toMatchObject({ link: 'note:hello', customData: { noteId: 'hello' } })
    expect(closed).toContain(false)
  })

  test('the dialog says so when nothing matches', async () => {
    const { api, engine } = fakeEditor()
    render(
      <InsertNoteDialog
        host={fakeHost({ search: async () => [] })}
        api={api}
        engine={engine}
        open
        onOpenChange={() => {}}
      />,
    )
    expect(await ui().findByText('There are no notes.')).not.toBeNull()
  })
})

const embeddable = (id: string, noteId?: string) =>
  ({
    id,
    type: 'embeddable',
    x: 10,
    y: 20,
    width: 320,
    height: 220,
    isDeleted: false,
    link: noteId === undefined ? 'https://example.com' : `note:${noteId}`,
    ...(noteId === undefined ? {} : { customData: { noteId } }),
  }) as unknown as ExcalidrawElement

describe('a note read twice', () => {
  test('the answer of an older read never replaces a newer one', async () => {
    const answers: ((note: NoteContent) => void)[] = []
    const host = fakeHost({ resolve: () => new Promise((done) => answers.push(done)) })
    const first = loadNote(host, 'n')
    const second = loadNote(host, 'n')
    answers[1]!({ title: 'New', markdown: '', href: '/n' })
    await second
    answers[0]!({ title: 'Old', markdown: '', href: '/n' })
    await first
    expect(knownNote(host, 'n')?.title).toBe('New')
  })

  test('an answer is remembered although a newer read has started and not yet answered', async () => {
    const answers: ((note: NoteContent) => void)[] = []
    const host = fakeHost({ resolve: () => new Promise((done) => answers.push(done)) })
    const first = loadNote(host, 'n')
    void loadNote(host, 'n')
    answers[0]!({ title: 'First', markdown: '', href: '/n' })
    await first
    expect(knownNote(host, 'n')?.title).toBe('First')
  })
})

describe('export', () => {
  const painted: TitleCard[] = []
  const painter = (card: TitleCard): string => {
    painted.push(card)
    return 'data:image/png;base64,AAAA'
  }

  test('firstLines is the first three lines as plain text, without a heading that repeats the title', () => {
    expect(firstLines('# Hello\n\n- one\n- **two**\n3. three\nfour', 'hello')).toEqual([
      'one',
      'two',
      'three',
    ])
    expect(firstLines('# Other\nbody', 'Greeting')).toEqual(['Other', 'body'])
  })

  test('firstLines keeps a mark inside a word and drops one that wraps a span', () => {
    expect(
      firstLines('snake_case_name is *set* and `ok`\n__bold__ 2*3*4\nsnake__case__name', 'x'),
    ).toEqual(['snake_case_name is set and ok', 'bold 2*3*4', 'snake__case__name'])
  })

  test('a note card becomes an image of the same place and size in a copy, a plain embed stays', () => {
    painted.length = 0
    const card = embeddable('c1', 'hello')
    const plain = embeddable('p1')
    const scene = { elements: [card, plain], appState: {}, files: {} }
    const out = noteCardsAsImages(scene, (id) => NOTES[id], painter)
    const [image, same] = out.elements
    expect(image).toMatchObject({
      id: 'c1',
      type: 'image',
      x: 10,
      y: 20,
      width: 320,
      height: 220,
      status: 'saved',
    })
    expect(same).toBe(plain)
    const fileId = (image as unknown as { fileId: string }).fileId
    expect(out.files[fileId]).toMatchObject({
      mimeType: 'image/png',
      dataURL: 'data:image/png;base64,AAAA',
    })
    expect(painted[0]).toMatchObject({
      title: 'Greeting',
      lines: ['Hello', 'one', 'two'],
      width: 320,
      height: 220,
    })
    expect(scene.elements[0]).toBe(card) // the saved scene is untouched
    expect(card.type).toBe('embeddable')
  })

  test('a scene without a note card comes back as it is', () => {
    const scene = { elements: [embeddable('p1')], appState: {}, files: {} }
    expect(noteCardsAsImages(scene, () => undefined, painter)).toBe(scene)
  })

  test('registered, it draws what prepare read, and a note that cannot be read exports as its id', async () => {
    painted.length = 0
    const host = fakeHost({
      resolve: async (id) => {
        if (id === 'broken') throw new Error('offline')
        return NOTES[id]
      },
    })
    const registered = registerNoteCardExport(host, { painter })
    const elements = [embeddable('c1', 'hello'), embeddable('c2', 'broken')]
    try {
      await registered.prepare(elements)
      const out = runExportTransforms({ elements, appState: {}, files: {} })
      expect(out.elements.map((element) => element.type)).toEqual(['image', 'image'])
      expect(painted.map((card) => card.title)).toEqual(['Greeting', 'Note broken'])
    } finally {
      registered.dispose()
    }
    const after = { elements, appState: {}, files: {} }
    expect(runExportTransforms(after)).toBe(after)
  })
})
