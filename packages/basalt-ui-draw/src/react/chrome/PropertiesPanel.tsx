// Stroke colour, background, stroke width, stroke style, roughness and opacity of what is selected, or of the next
// shape when nothing is. Colours are the palette a drawing stores (theme/palette.ts), never a free colour.

import { ControlHome } from 'basalt-ui/controls'
import { Button } from 'basalt-ui/ui/button'
import { Card } from 'basalt-ui/ui/card'
import { Field } from 'basalt-ui/ui/field'
import { Segmented } from 'basalt-ui/ui/segmented'
import { Slider } from 'basalt-ui/ui/slider'
import { SwatchPicker } from 'basalt-ui/ui/swatch-picker'
import type { SwatchOption } from 'basalt-ui/ui/swatch-picker'
import { useState } from 'react'
import type { ReactElement } from 'react'
import { drawPalette } from '../theme/palette.js'
import type { StylePatch } from './apply.js'
import { STROKE_WIDTHS as WIDTHS } from './state.js'
import type { ChromeState, StrokeStyle } from './state.js'

interface Swatch {
  option: SwatchOption
  /** The colour a drawing stores for it. */
  hex: string
}

function swatches(): { stroke: Swatch[]; background: Swatch[] } {
  const palette = drawPalette()
  const [blue, orange, red, turquoise, green] = palette.series
  const series: Swatch[] = [
    { option: { value: 'chart-1', label: 'Blue' }, hex: blue },
    { option: { value: 'chart-2', label: 'Orange' }, hex: orange },
    { option: { value: 'chart-3', label: 'Red' }, hex: red },
    { option: { value: 'chart-4', label: 'Turquoise' }, hex: turquoise },
    { option: { value: 'chart-5', label: 'Green' }, hex: green },
  ]
  return {
    stroke: [{ option: { value: 'neutral', label: 'Ink' }, hex: palette.stroke }, ...series],
    background: series,
  }
}

const ROUGHNESS = { clean: 0, sketchy: 1, rough: 2 } as const
const STYLES: readonly StrokeStyle[] = ['solid', 'dashed', 'dotted']

/** A controlled Segmented takes a value or none: a mixed selection passes none. */
const single = <V,>(value: V | null | undefined): { value?: V } =>
  value === null || value === undefined ? {} : { value }

const keyOf = <K extends string>(table: Record<K, number>, value: number | null): K | undefined =>
  (Object.keys(table) as K[]).find((key) => table[key] === value)

export interface PropertiesPanelProps {
  state: ChromeState
  onChange: (patch: StylePatch) => void
}

export function PropertiesPanel({ state, onChange }: PropertiesPanelProps): ReactElement {
  const { stroke, background } = swatches()
  const [drag, setDrag] = useState<number | null>(null)
  const pick = (list: Swatch[], hex: string | null): SwatchOption['value'] | undefined =>
    list.find((swatch) => swatch.hex === hex)?.option.value
  const hexOf = (list: Swatch[], value: string): string | undefined =>
    list.find((swatch) => swatch.option.value === value)?.hex
  const noFill = drawPalette().fill
  return (
    <Card role="group" aria-label="Properties" fill={false} className="pointer-events-auto w-56">
      <ControlHome home="command">
        <div className="flex flex-col gap-3">
          <Field label="Stroke">
            <SwatchPicker
              aria-label="Stroke colour"
              options={stroke.map((swatch) => swatch.option)}
              value={pick(stroke, state.strokeColor)}
              onValueChange={(value) => {
                const strokeColor = hexOf(stroke, value)
                if (strokeColor !== undefined) onChange({ strokeColor })
              }}
            />
          </Field>
          <Field label="Background">
            <SwatchPicker
              aria-label="Background colour"
              options={background.map((swatch) => swatch.option)}
              value={pick(background, state.backgroundColor)}
              onValueChange={(value) => {
                const backgroundColor = hexOf(background, value)
                if (backgroundColor !== undefined) onChange({ backgroundColor })
              }}
            />
            <Button
              size="sm"
              variant="ghost"
              aria-pressed={state.backgroundColor === noFill}
              onClick={() => onChange({ backgroundColor: noFill })}
            >
              No fill
            </Button>
          </Field>
          <Field label="Stroke width">
            <Segmented<keyof typeof WIDTHS>
              aria-label="Stroke width"
              options={[
                { value: 'thin', label: 'Thin' },
                { value: 'medium', label: 'Medium' },
                { value: 'bold', label: 'Bold' },
              ]}
              {...single(keyOf(WIDTHS, state.strokeWidth))}
              onValueChange={(key) => onChange({ strokeWidth: WIDTHS[key] })}
            />
          </Field>
          <Field label="Stroke style">
            <Segmented<StrokeStyle>
              aria-label="Stroke style"
              options={STYLES.map((value) => ({
                value,
                label: value[0]!.toUpperCase() + value.slice(1),
              }))}
              {...single(state.strokeStyle)}
              onValueChange={(strokeStyle) => onChange({ strokeStyle })}
            />
          </Field>
          <Field label="Roughness">
            <Segmented<keyof typeof ROUGHNESS>
              aria-label="Roughness"
              options={[
                { value: 'clean', label: 'Clean' },
                { value: 'sketchy', label: 'Sketchy' },
                { value: 'rough', label: 'Rough' },
              ]}
              {...single(keyOf(ROUGHNESS, state.roughness))}
              onValueChange={(key) => onChange({ roughness: ROUGHNESS[key] })}
            />
          </Field>
          <Field label="Opacity">
            <Slider
              aria-label="Opacity"
              min={0}
              max={100}
              step={10}
              showValue
              value={drag ?? state.opacity ?? 100}
              onValueChange={setDrag}
              onValueCommitted={(opacity) => {
                setDrag(null)
                onChange({ opacity })
              }}
            />
          </Field>
        </div>
      </ControlHome>
    </Card>
  )
}
