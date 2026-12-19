// The agent: read-modify-write through the server's POST /agent, which holds the mutex and renames.
// Every touched element gets version + 1, a new random versionNonce and `updated` set (the server does it for
// a move; an added element is built here with those fields). 50 of the 100 writes add a rectangle with a fresh
// id, 50 move a human-drawn element by 10 px. human.ts calls step() strictly between its own saves.
import { randomBytes } from 'node:crypto'

export type AgentState = {
  added: string[]
  moved: Map<string, { x: number; version: number }>
}

export const newAgentState = (): AgentState => ({ added: [], moved: new Map() })

const rectangle = (id: string, x: number, y: number) => ({
  id,
  type: 'rectangle',
  x,
  y,
  width: 40,
  height: 30,
  angle: 0,
  strokeColor: '#1971c2',
  backgroundColor: '#a5d8ff',
  fillStyle: 'solid',
  strokeWidth: 2,
  strokeStyle: 'solid',
  roughness: 1,
  opacity: 100,
  groupIds: [],
  frameId: null,
  index: null,
  roundness: null,
  seed: randomBytes(4).readInt32BE(),
  version: 1,
  versionNonce: randomBytes(4).readInt32BE(),
  isDeleted: false,
  boundElements: null,
  updated: Date.now(),
  link: null,
  locked: false,
})

const post = async (base: string, body: unknown) => {
  const response = await fetch(`${base}/agent`, { method: 'POST', body: JSON.stringify(body) })
  if (!response.ok) throw new Error(`agent write failed: ${response.status}`)
  return (await response.json()) as { element: { id: string; x: number; version: number } }
}

// index 0..99: even adds, odd moves one of the human ids saved so far.
export const step = async (base: string, index: number, humanIds: string[], state: AgentState) => {
  if (index % 2 === 0) {
    const n = state.added.length
    const id = `agent-${index}-${randomBytes(3).toString('hex')}`
    await post(base, { op: 'add', element: rectangle(id, 1000 + (n % 6) * 60, 100 + Math.floor(n / 6) * 50) })
    state.added.push(id)
    return
  }
  const id = humanIds[Math.floor(Math.random() * humanIds.length)]!
  const { element } = await post(base, { op: 'move', id, dx: 10 })
  state.moved.set(id, { x: element.x, version: element.version })
}
