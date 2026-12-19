// What an empty drawing shows: a heading and a hint to the menu and to the toolbar. The engine shows it only while
// the scene is empty. Its help hint is left out: the help button is not part of this chrome, help is a menu item.

import { Heading } from 'basalt-ui/page'
import type { ReactElement } from 'react'
import type { Engine } from '../canvas/engine.js'

export function DrawWelcomeScreen({ engine }: { engine: Engine }): ReactElement {
  const { WelcomeScreen } = engine
  return (
    <WelcomeScreen>
      <WelcomeScreen.Hints.MenuHint>Find, reset and change the look</WelcomeScreen.Hints.MenuHint>
      <WelcomeScreen.Hints.ToolbarHint>Pick a tool</WelcomeScreen.Hints.ToolbarHint>
      <WelcomeScreen.Center>
        <Heading level={2} size="headline">
          Start drawing
        </Heading>
      </WelcomeScreen.Center>
    </WelcomeScreen>
  )
}
