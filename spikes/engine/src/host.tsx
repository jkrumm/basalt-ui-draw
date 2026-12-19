import { useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { loadEditor, type EditorCss } from './lazy-editor'

type EditorModule = Awaited<ReturnType<typeof loadEditor>>
// The imperative API is typed loosely: the spike runs the same source on versions whose API types differ.
type Api = any

const params = new URLSearchParams(location.search)
const basalt = params.get('ui') === 'basalt'
const theme = params.get('theme') === 'dark' ? 'dark' : 'light'
const welcome = params.get('welcome') === '1'
const seedEmbed = params.get('seed') === 'embed'

const ATTRS = ['class', 'dir', 'lang', 'style'] as const
const saveAttrs = () =>
  [document.documentElement, document.body].map((el) =>
    Object.fromEntries(ATTRS.map((name) => [name, el.getAttribute(name)])),
  )
const restoreAttrs = (saved: ReturnType<typeof saveAttrs>) =>
  [document.documentElement, document.body].forEach((el, index) => {
    for (const name of ATTRS) {
      const value = saved[index]![name]
      if (value === null) el.removeAttribute(name)
      else el.setAttribute(name, value ?? '')
    }
  })

const TOOLS = ['selection', 'rectangle', 'arrow', 'text'] as const
const COLOURS = ['#e03131', '#2f9e44', '#1971c2']

function Toolbar({ api }: { api: Api }) {
  return (
    <div
      data-testid="basalt-toolbar"
      className="flex gap-1 border-b border-[var(--basalt-hairline)] bg-[var(--basalt-card)] p-2"
    >
      {TOOLS.map((tool) => (
        <button
          key={tool}
          type="button"
          data-testid={`basalt-tool-${tool}`}
          className="rounded-md px-3 py-1 text-sm text-[var(--basalt-ink)] hover:bg-[var(--basalt-hover)]"
          onClick={() => api?.setActiveTool({ type: tool })}
        >
          {tool}
        </button>
      ))}
    </div>
  )
}

function Panel({ api }: { api: Api }) {
  const paint = (strokeColor: string) => {
    if (!api) return
    const selected = api.getAppState().selectedElementIds as Record<string, boolean>
    const elements = api
      .getSceneElements()
      .map((element: any) =>
        selected[element.id]
          ? { ...element, strokeColor, version: element.version + 1, versionNonce: Math.floor(Math.random() * 2 ** 31) }
          : element,
      )
    api.updateScene({ elements })
  }
  return (
    <div
      data-testid="basalt-panel"
      className="flex w-40 flex-col gap-2 border-l border-[var(--basalt-hairline)] bg-[var(--basalt-card)] p-2"
    >
      <span className="text-xs text-[var(--basalt-ink-muted)]">Stroke</span>
      <div className="flex gap-1">
        {COLOURS.map((colour) => (
          <button
            key={colour}
            type="button"
            aria-label={colour}
            data-testid={`basalt-stroke-${colour}`}
            className="size-6 rounded-md border border-[var(--basalt-hairline)]"
            style={{ background: colour }}
            onClick={() => paint(colour)}
          />
        ))}
      </div>
    </div>
  )
}

function EditorHost({ mod, onApi }: { mod: EditorModule; onApi: (api: Api) => void }) {
  const { Excalidraw, MainMenu, WelcomeScreen, CommandPalette } = mod
  const [api, setApi] = useState<Api>(null)
  const take = (next: Api) => {
    setApi(next)
    onApi(next)
  }
  return (
    <div style={{ position: 'fixed', inset: 0, display: 'flex', flexDirection: 'column' }}>
      {basalt && <Toolbar api={api} />}
      <div style={{ flex: 1, display: 'flex', minHeight: 0 }}>
        <div style={{ flex: 1, minWidth: 0, position: 'relative' }}>
          <Excalidraw
            theme={theme}
            ui={basalt ? false : undefined}
            UIOptions={
              basalt
                ? {
                    canvasActions: {
                      changeViewBackgroundColor: false,
                      clearCanvas: false,
                      export: false,
                      loadScene: false,
                      saveToActiveFile: false,
                      saveAsImage: false,
                      toggleTheme: null,
                    },
                    tools: { image: false },
                  }
                : undefined
            }
            renderTopLeftUI={basalt ? () => null : undefined}
            renderTopRightUI={basalt ? () => null : undefined}
            onExcalidrawAPI={take}
            excalidrawAPI={take}
            initialData={
              seedEmbed
                ? {
                    elements: mod
                      .convertToExcalidrawElements([
                        { type: 'embeddable', x: 200, y: 150, width: 400, height: 250, link: location.origin + '/note/42' },
                      ])
                      .map((element) => ({ ...element, id: 'embed-1', customData: { noteId: '42' } })),
                  }
                : undefined
            }
            validateEmbeddable={true}
            renderEmbeddable={() => (
              <div style={{ width: '100%', height: '100%', background: '#fff', color: '#000' }}>NOTE-CARD</div>
            )}
          >
            {!basalt && (
              <MainMenu>
                <MainMenu.DefaultItems.LoadScene />
                <MainMenu.DefaultItems.Export />
                <MainMenu.DefaultItems.SaveAsImage />
                <MainMenu.DefaultItems.ClearCanvas />
                <MainMenu.DefaultItems.ToggleTheme />
                <MainMenu.DefaultItems.ChangeCanvasBackground />
              </MainMenu>
            )}
            {!basalt && welcome && <WelcomeScreen />}
            {!basalt && CommandPalette && <CommandPalette />}
          </Excalidraw>
        </div>
        {basalt && <Panel api={api} />}
      </div>
    </div>
  )
}

export function installSpike({ css }: { css: EditorCss }) {
  let root: Root | null = null
  let saved: ReturnType<typeof saveAttrs> | null = null
  let mod: EditorModule | null = null
  let api: Api = null
  const spike = {
    css,
    async open() {
      mod = await loadEditor({ css })
      saved = saveAttrs() // the mount hook: runs before the editor renders
      const apiReady = new Promise<void>((resolve) => {
        root = createRoot(document.getElementById('editor')!)
        flushSync(() =>
          root!.render(
            <EditorHost
              mod={mod!}
              onApi={(next) => {
                api = next
                if (next) resolve()
              }}
            />,
          ),
        )
      })
      await apiReady
    },
    close() {
      flushSync(() => root?.unmount())
      root = null
      api = null
      if (saved) restoreAttrs(saved) // the unmount hook
    },
    get api() {
      return api
    },
    get mod() {
      return mod
    },
  }
  ;(window as unknown as { __spike: typeof spike }).__spike = spike
  if (params.get('open') === '1') void spike.open()
  return spike
}
