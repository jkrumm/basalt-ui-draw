// The colours a drawing stores. Dark mode is the editor's own filter on the canvas (it inverts the stored colours),
// so what is stored is the light side of basalt's palette: the same pairs the chart series are built from, never a
// role read through `useResolvedTokens()`, which holds the dark value in dark and would be inverted twice.

import { BP, p } from 'basalt-ui/tokens'

export interface DrawPalette {
  /** The stroke of a new shape. */
  stroke: string
  /** The fill of a new shape: none. */
  fill: string
  /** The page of the drawing. */
  background: string
  /** The five categorical series, in the order of `--basalt-chart-1` to `-5`. */
  series: readonly [string, string, string, string, string]
}

/** The light side of the pair behind each series. */
const SERIES = [BP.blue, BP.orange, BP.red, BP.turquoise, BP.green] as const

export function drawPalette(): DrawPalette {
  const [one, two, three, four, five] = SERIES.map((family) => p(family).light) as [
    string,
    string,
    string,
    string,
    string,
  ]
  return {
    stroke: BP.black,
    fill: 'transparent',
    background: BP.white,
    series: [one, two, three, four, five],
  }
}
