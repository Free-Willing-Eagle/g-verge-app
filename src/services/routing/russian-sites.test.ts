import { describe, expect, it } from 'vitest'

import { compileWorkspace, emptyWorkspace, type Workspace } from './model'
import { russianSites, russianStatus, setRussianSite } from './russian-sites'

const site = (value: string) => ({ name: value, value })
const edit = (workspace: Workspace, value: string, direct: boolean) => ({
  ...workspace,
  ...setRussianSite(workspace, site(value), direct),
})
const rules = (workspace: Workspace) =>
  compileWorkspace(workspace, []).rules.filter(
    (rule) => rule.endsWith('DIRECT') || rule.includes('GEOIP'),
  )

describe('Russian sites', () => {
  it('knows why a site opens without VPN', () => {
    const workspace = emptyWorkspace()
    expect(russianSites.length).toBeGreaterThan(300)
    expect(russianStatus(workspace, 'sberbank.ru').by).toBe('zone')
    expect(russianStatus(workspace, 'xn--c1aapkosapc.xn--p1ai').by).toBe('zone')
    expect(russianStatus(workspace, 'm.vk.com')).toEqual({
      direct: true,
      by: 'list',
    })
    expect(russianStatus(workspace, 'example.com').direct).toBe(false)
  })

  it('adds a site and takes one out, the closest choice wins', () => {
    let workspace: Workspace = emptyWorkspace()
    workspace = edit(workspace, 'example.com', true)
    workspace = edit(workspace, 'news.example.com', false)
    workspace = edit(workspace, 'kinopoisk.ru', false)
    workspace = edit(workspace, 'hd.kinopoisk.ru', true)
    expect(russianStatus(workspace, 'a.example.com').direct).toBe(true)
    expect(russianStatus(workspace, 'a.news.example.com').direct).toBe(false)
    expect(russianStatus(workspace, 'www.kinopoisk.ru').direct).toBe(false)
    expect(russianStatus(workspace, 'hd.kinopoisk.ru').direct).toBe(true)
    const list = rules(workspace)
    expect(list).toContain('DOMAIN-SUFFIX,hd.kinopoisk.ru,DIRECT')
    expect(list).toContain(
      'AND,((DOMAIN-SUFFIX,example.com),(NOT,((DOMAIN-SUFFIX,news.example.com)))),DIRECT',
    )
    expect(list).toContain(
      'AND,((GEOIP,RU,no-resolve),(NOT,((DOMAIN-SUFFIX,news.example.com))),(NOT,((DOMAIN-SUFFIX,kinopoisk.ru)))),DIRECT',
    )
  })

  it('leaves nothing behind when a change is undone', () => {
    let workspace: Workspace = emptyWorkspace()
    workspace = edit(edit(workspace, 'vk.com', false), 'vk.com', true)
    workspace = edit(edit(workspace, 'example.com', true), 'example.com', false)
    expect(workspace.russia).toBeUndefined()
    expect(rules(workspace)).toEqual(rules(emptyWorkspace()))
  })
})
