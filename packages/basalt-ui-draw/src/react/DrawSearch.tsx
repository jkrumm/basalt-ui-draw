// A search field over the drawings: by name and by the text inside them. Enter opens the best result, Escape
// clears the field. The results are the workspace's one index, shared with the command palette.

import { Search } from 'lucide-react'
import { useControl } from 'basalt-ui'
import { FormField, useLocalControl } from 'basalt-ui/controls'
import { DividedItem, DividedList, EmptyState } from 'basalt-ui/page'
import { Input } from 'basalt-ui/ui/input'
import { Pressable } from 'basalt-ui/ui/button'
import type { KeyboardEvent, ReactElement, ReactNode } from 'react'
import type { DrawingId } from '../core/index.js'
import { folderOf } from './tree-model.js'
import { useDrawSearch } from './find/use-search.js'
import type { DrawSearchResult } from './find/use-search.js'

export interface DrawSearchProps {
  /** A person chose a result: the best one on Enter, or the one clicked. */
  onOpen: (id: DrawingId) => void
  placeholder?: string | undefined
}

const WORD_RE = /\S+/g
const ESCAPE_RE = /[.*+?^${}()|[\]\\]/g

/** The snippet with each word of the query that sits in it marked, so a person sees why it matched. */
export function markMatches(snippet: string, query: string): ReactNode[] {
  const words = [...new Set(query.match(WORD_RE) ?? [])]
  if (words.length === 0) return [snippet]
  const pattern = new RegExp(
    `(${words.map((word) => word.replace(ESCAPE_RE, '\\$&')).join('|')})`,
    'gi',
  )
  // An odd index of the split is a match: the pattern is one capture group.
  return snippet.split(pattern).map((part, at) =>
    at % 2 === 1 ? (
      <mark key={at} className="bg-transparent font-semibold text-foreground">
        {part}
      </mark>
    ) : (
      part
    ),
  )
}

function Result(props: {
  result: DrawSearchResult
  query: string
  onOpen: (id: DrawingId) => void
}): ReactElement {
  const { result, query, onOpen } = props
  return (
    <DividedItem>
      <Pressable size="row" onClick={() => onOpen(result.id)}>
        <span className="flex flex-col items-start gap-1 text-left">
          <span className="font-medium">{result.title}</span>
          {folderOf(result.id) !== '' && (
            <span className="text-muted-foreground">{folderOf(result.id)}</span>
          )}
          {result.snippet !== '' && (
            <span className="text-muted-foreground">{markMatches(result.snippet, query)}</span>
          )}
        </span>
      </Pressable>
    </DividedItem>
  )
}

export function DrawSearch(props: DrawSearchProps): ReactElement {
  const { onOpen, placeholder = 'Search drawings' } = props
  const control = useLocalControl('')
  const [query, setQuery] = useControl(control)
  const { results, pending, indexing, error } = useDrawSearch(query)
  const text = query.trim()

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Escape') {
      setQuery('')
      return
    }
    // A composing Enter confirms the IME's text; it opens nothing.
    if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.keyCode === 229) return
    const first = results[0]
    if (first === undefined || pending) return
    event.preventDefault()
    onOpen(first.id)
  }

  return (
    <div role="search" className="flex flex-col gap-2">
      <FormField label="Search" control={control}>
        {(bind) => (
          <Input
            {...bind}
            type="search"
            autoComplete="off"
            placeholder={placeholder}
            start={Search}
            onKeyDown={onKeyDown}
          />
        )}
      </FormField>
      {indexing !== null && (
        <p role="status" className="text-muted-foreground">
          Indexing {indexing} {indexing === 1 ? 'drawing' : 'drawings'}
        </p>
      )}
      {text !== '' && error !== null && (
        <EmptyState tier="section" bare cause="The search failed; try again." />
      )}
      {text !== '' && error === null && !pending && indexing === null && results.length === 0 && (
        <EmptyState tier="section" bare cause={`No drawing's name or text has ${text}.`} />
      )}
      {text !== '' && results.length > 0 && (
        <DividedList label="Search results" padding="compact">
          {results.map((result) => (
            <Result key={result.id} result={result} query={text} onOpen={onOpen} />
          ))}
        </DividedList>
      )}
    </div>
  )
}
