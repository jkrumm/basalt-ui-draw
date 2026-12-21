// What the card shows of a note's Markdown: the text under the title bar, so the title and the metadata a note starts
// with are not read twice.

const FRONT_MATTER = /^\uFEFF?---[ \t]*\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/
const HEADING_LINE = /^#{1,6}[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/

/** The Markdown without a leading front matter block and without a first heading that equals the title. */
export function cardMarkdown(markdown: string, title: string): string {
  const body = markdown.replace(FRONT_MATTER, '').replace(/^(?:[ \t]*\r?\n)+/, '')
  const end = body.search(/\r?\n/)
  const line = end === -1 ? body : body.slice(0, end)
  const heading = HEADING_LINE.exec(line.trim())?.[1]
  if (heading === undefined || heading.trim().toLowerCase() !== title.trim().toLowerCase())
    return body
  return end === -1 ? '' : body.slice(end).replace(/^(?:\r?\n[ \t]*)+/, '')
}

/** The last segment of a note id without `.md`: what a card that has no title yet is headed with. */
export function noteLabel(noteId: string): string {
  const last =
    noteId
      .split('/')
      .filter((part) => part !== '')
      .pop() ?? noteId
  return last.replace(/\.md$/i, '')
}
