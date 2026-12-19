import { describe, expect, it } from 'vitest'

import { withClaudeProxy } from './claude-code'
import { claudePort } from './model'

const proxy = `http://127.0.0.1:${claudePort}`

describe('Claude Code settings', () => {
  it('adds the proxy beside the owner settings and removes only what it added', () => {
    const own = JSON.stringify({
      model: 'opus',
      env: { MY_KEY: 'kept', NO_PROXY: 'internal.example' },
      hooks: {},
    })
    const added = JSON.parse(withClaudeProxy(own, true)!)
    expect(Object.keys(added)).toEqual(['model', 'env', 'hooks'])
    expect(added.env).toMatchObject({
      MY_KEY: 'kept',
      NO_PROXY: 'internal.example',
      HTTPS_PROXY: proxy,
      https_proxy: proxy,
      HTTP_PROXY: proxy,
      http_proxy: proxy,
    })
    expect(added.env.no_proxy).toContain('localhost')
    expect(added.env.no_proxy).toContain('.ts.net')
    expect(withClaudeProxy(JSON.stringify(added), true)).toBeNull()
    expect(JSON.parse(withClaudeProxy(JSON.stringify(added), false)!)).toEqual({
      model: 'opus',
      hooks: {},
      env: { MY_KEY: 'kept', NO_PROXY: 'internal.example' },
    })
  })

  it('creates the file content from nothing and leaves no empty block behind', () => {
    const created = withClaudeProxy(null, true)!
    expect(JSON.parse(created).env.HTTPS_PROXY).toBe(proxy)
    expect(withClaudeProxy(created, false)).toBe('{}\n')
    expect(withClaudeProxy('{"model":"opus"}', false)).toBeNull()
  })

  it('never replaces a proxy the owner set himself or a file it cannot read', () => {
    expect(() =>
      withClaudeProxy('{"env":{"HTTPS_PROXY":"http://corp:8080"}}', true),
    ).toThrow('другой прокси')
    expect(
      withClaudeProxy('{"env":{"HTTPS_PROXY":"http://corp:8080"}}', false),
    ).toBeNull()
    expect(() => withClaudeProxy('{ broken', true)).toThrow('прочитать')
    expect(() => withClaudeProxy('[]', false)).toThrow('прочитать')
    expect(() => withClaudeProxy('null', true)).toThrow('прочитать')
  })
})
