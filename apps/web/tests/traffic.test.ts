import { describe, expect, test } from 'bun:test'
import { beforeSend, cutUrl } from '../src/lib/traffic'

const ID = 'k3v9secret'
const site = 'https://draw.basalt-ui.com'

describe('cutUrl', () => {
  test.each([
    [`/d/${ID}`, '/d'],
    [`/s/${ID}`, '/s'],
    [`/d/${ID}/`, '/d'],
    [`d/${ID}`, '/d'],
    [`//draw.basalt-ui.com/d/${ID}`, `${site}/d`],
    [`/D/${ID}?name=My+plan#${ID}`, '/d'],
    [`/%64/${ID}`, '/d'],
    [`/d%2F${ID}`, '/d'],
    [`/%64/${ID}%E0`, ''],
    [`${site}/d/${ID}`, `${site}/d`],
    [`${site}/s/${ID}?x=${ID}`, `${site}/s`],
    [`/?folder=My+plan&q=${ID}#${ID}`, '/'],
    ['/favorites', '/favorites'],
    ['https://example.com/post?q=1', 'https://example.com/post'],
    [`android-app://${ID}`, ''],
    ['', ''],
  ])('%s', (input, expected) => {
    expect(cutUrl(input)).toBe(expected)
  })
})

test('the payload carries no id or drawing name in url, referrer or title', () => {
  const sent = beforeSend('event', {
    website: 'w',
    url: `${site}/d/${ID}`,
    referrer: `/s/${ID}`,
    title: 'My plan',
  })
  expect(sent).toEqual({ website: 'w', url: `${site}/d`, referrer: '/s', title: 'Draw' })
})
