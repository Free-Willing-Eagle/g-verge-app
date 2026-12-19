import { describe, expect, it } from 'vitest'

import { compileWorkspace, emptyWorkspace, type Workspace } from './model'
import { readPastedSites, saveSingleSite, saveSiteList } from './site-lists'

const domain = (value: string, target: string) => ({
  id: value,
  name: value,
  match: 'domain' as const,
  value,
  target,
  enabled: true,
})

describe('site lists', () => {
  it('reads pasted links and addresses with any separator', () => {
    const pasted = readPastedSites(
      '1. https://www.YouTube.com/watch?v=1\n- chatgpt.com, instagram.com;Госуслуги.рф\n«x.com» youtube.com:443 ну 10.0.0.1',
    )
    expect(pasted.sites.map((site) => site.value)).toEqual([
      'youtube.com',
      'chatgpt.com',
      'instagram.com',
      'xn--c1aapkosapc.xn--p1ai',
      'x.com',
    ])
    expect(pasted.repeated).toEqual(['youtube.com'])
    expect(pasted.invalid).toEqual(['ну', '10.0.0.1'])
  })

  it('keeps every site in one place and a subdomain above its site', () => {
    let workspace: Workspace = {
      ...emptyWorkspace(),
      russiaDirect: false,
      routes: [
        domain('mail.google.com', 'DIRECT'),
        domain('youtube.com', 'DIRECT'),
      ],
    }
    workspace = {
      ...workspace,
      ...saveSiteList(workspace, {
        id: 'work',
        name: 'Работа',
        target: 'REJECT',
        sites: ['google.com', 'youtube.com', 'docs.google.com'].map(
          (value) => ({ name: value, value }),
        ),
      }),
    }
    workspace = {
      ...workspace,
      ...saveSingleSite(
        workspace,
        { name: 'docs.google.com', value: 'docs.google.com' },
        'DIRECT',
      ),
    }
    expect(workspace.siteLists?.[0].sites.map((site) => site.value)).toEqual([
      'google.com',
      'youtube.com',
    ])
    expect(compileWorkspace(workspace, []).rules).toEqual([
      'IP-CIDR,100.64.0.0/10,DIRECT,no-resolve',
      'IP-CIDR6,fd7a:115c:a1e0::/48,DIRECT,no-resolve',
      'DOMAIN-SUFFIX,mail.google.com,DIRECT',
      'DOMAIN-SUFFIX,docs.google.com,DIRECT',
      'DOMAIN-SUFFIX,youtube.com,REJECT',
      'DOMAIN-SUFFIX,google.com,REJECT',
      'DOMAIN-SUFFIX,youtu.be,REJECT',
      'DOMAIN-SUFFIX,youtube-nocookie.com,REJECT',
      'DOMAIN-SUFFIX,googlevideo.com,REJECT',
      'DOMAIN-SUFFIX,ytimg.com,REJECT',
      'DOMAIN-SUFFIX,ggpht.com,REJECT',
      'MATCH,DIRECT',
    ])
  })
})
