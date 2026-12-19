import { expect, test } from 'bun:test'
import { app } from '../src/app.js'

test('the OpenAPI document lists the plugin routes, tag and 409', async () => {
  const response = await app.handle(new Request('http://localhost/openapi/json'))
  const doc = (await response.json()) as {
    paths: Record<string, Record<string, { tags?: string[]; responses?: Record<string, unknown> }>>
  }
  expect(Object.keys(doc.paths)).toEqual(expect.arrayContaining(['/api/drawings', '/api/drawing', '/api/watch']))
  expect(doc.paths['/api/drawings']?.['get']?.tags).toContain('draw')
  expect(doc.paths['/api/drawing']?.['put']?.tags).toContain('draw')
  expect(doc.paths['/api/watch']?.['get']?.tags).toContain('draw')
  expect(doc.paths['/api/drawing']?.['put']?.responses).toHaveProperty('409')
})
