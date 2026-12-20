import { registerDom, unregisterDom } from './setup/dom'
import { expect, test } from 'bun:test'
import { createRoot } from 'react-dom/client'

registerDom()

// A render React has queued when a file ends must run before the DOM goes: left over, it reads `window` in a
// process that has none and fails the run "between tests".
test('unregisterDom runs the React work that is still queued', async () => {
  // outside act, so the render goes to React's scheduler, as the commits inside `waitFor` do
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false
  let rendered = false
  function Queued() {
    rendered = true
    return null
  }
  createRoot(document.body.appendChild(document.createElement('div'))).render(<Queued />)
  await unregisterDom()
  // the DOM is gone by now, so the component says itself that it ran
  expect(rendered).toBe(true)
})
