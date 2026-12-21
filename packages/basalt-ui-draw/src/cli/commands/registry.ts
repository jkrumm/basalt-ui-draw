// Every command of the CLI, in the order the help lists them: one import line per command file.

import type { Command } from '../command.js'
import { applyCommands } from './apply.js'
import { fileCommands } from './files.js'
import { importCommands } from './import.js'
import { readCommands } from './read.js'
import { remoteCommands } from './remote.js'
import { renderCommands } from './render.js'
import { restyleCommands } from './restyle.js'
import { skillCommands } from './skill.js'

export const COMMANDS: readonly Command[] = [
  ...fileCommands,
  ...readCommands,
  ...applyCommands,
  ...restyleCommands,
  ...importCommands,
  ...renderCommands,
  ...remoteCommands,
  ...skillCommands,
]
