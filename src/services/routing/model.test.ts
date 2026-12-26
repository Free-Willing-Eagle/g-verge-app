import { describe, expect, it } from 'vitest'

import {
  claudePort,
  compileWorkspace,
  connectionTarget,
  connectionUsers,
  emptyWorkspace,
  noLinkKey,
  readConnection,
  routeRules,
  serverConnection,
  serverTarget,
  siteAddress,
} from './model'

const route = {
  id: 'one',
  name: 'Chrome',
  match: 'app' as const,
  value: '/Applications/Google Chrome.app',
  target: 'DIRECT',
  enabled: true,
}

describe('personal routing compilation', () => {
  it('matches the complete app bundle including helper processes', () => {
    const [rule] = routeRules(route)
    const regex = new RegExp(rule.split(',')[1])
    expect(
      regex.test(
        '/Applications/Google Chrome.app/Contents/Frameworks/Google Chrome Helper.app/Contents/MacOS/Google Chrome Helper',
      ),
    ).toBe(true)
    expect(
      regex.test('/Applications/Google ChromeXapp/Contents/MacOS/Chrome'),
    ).toBe(false)
    expect(regex.test('/Applications/Other.app/Contents/MacOS/Chrome')).toBe(
      false,
    )
  })

  it('routes Safari through its sealed system location and WebKit network process', () => {
    const rules = routeRules({
      ...route,
      value: '/Applications/Safari.app',
      target: 'connection-a',
    })
    expect(
      new RegExp(rules[0].split(',')[1]).test(
        '/System/Volumes/Preboot/Cryptexes/App/System/Applications/Safari.app/Contents/MacOS/Safari',
      ),
    ).toBe(true)
    expect(rules[1]).toBe(
      'PROCESS-NAME,com.apple.WebKit.Networking,connection-a',
    )
  })

  it('reaches the own server through Tailscale first and the internet when Tailscale fails', () => {
    const server = readConnection('s', 'VPS', {
      proxies: [
        { name: 'VPS', type: 'socks5', server: '100.64.0.10', port: 1080 },
        { name: 'Интернет', type: 'vless', server: '203.0.113.5', port: 8443 },
      ],
    })
    const auto = compileWorkspace(emptyWorkspace(), [
      serverConnection(server, 'auto', 'utun5'),
    ])
    expect(auto.proxies.map((node) => node['interface-name'])).toEqual([
      'utun5',
      undefined,
    ])
    expect(auto['proxy-groups'][0]).toMatchObject({
      type: 'fallback',
      proxies: ['connection-s/VPS', 'connection-s/Интернет'],
    })
    expect(serverConnection(server, 'auto', null).proxies).toHaveLength(1)
    expect(serverConnection(server, 'vpn', 'utun5').proxies).toEqual([
      server.proxies[1],
    ])
    expect(() => serverConnection(server, 'tailscale', null)).toThrow(
      'Tailscale',
    )
  })

  it('places Tailscale exceptions first, chosen sites above Russian sites, programs after them', () => {
    const site = {
      ...route,
      id: 'site',
      match: 'domain' as const,
      value: 'kinopoisk.ru',
      target: 'REJECT',
    }
    const result = compileWorkspace(
      { ...emptyWorkspace(), routes: [route, site] },
      [],
    )
    expect(result.rules.slice(0, 3)).toEqual([
      'IP-CIDR,100.64.0.0/10,DIRECT,no-resolve',
      'IP-CIDR6,fd7a:115c:a1e0::/48,DIRECT,no-resolve',
      'DOMAIN-SUFFIX,kinopoisk.ru,REJECT',
    ])
    expect(result.rules[3]).toBe('DOMAIN-SUFFIX,ru,DIRECT')
    expect(result.rules.at(-2)).toContain('PROCESS-PATH-REGEX')
    expect(result.rules.at(-1)).toBe('MATCH,DIRECT')
    expect(
      compileWorkspace(
        { ...emptyWorkspace(), russiaDirect: false, routes: [route] },
        [],
      ).rules.some((rule) => rule.includes(',ru,')),
    ).toBe(false)
  })

  it('matches a Windows program by name and its own folder, never a shared system folder', () => {
    const [byName, byFolder] = routeRules({
      ...route,
      value: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    })
    expect(byName).toBe('PROCESS-NAME-REGEX,(?i)^chrome\\.exe$,DIRECT')
    const folder = new RegExp(byFolder.split(',')[1].replace('(?i)', ''), 'i')
    expect(
      folder.test(
        'c:\\program files\\google\\chrome\\application\\chrome_proxy.exe',
      ),
    ).toBe(true)
    expect(
      folder.test('C:\\Program Files\\Google\\Chrome\\Application\\1.0\\x.exe'),
    ).toBe(false)
    expect(
      routeRules({ ...route, value: 'C:\\Windows\\System32\\mstsc.exe' }),
    ).toHaveLength(1)
  })

  it('isolates identical server and provider names from different subscriptions', () => {
    const config = {
      proxies: [
        { name: 'London', type: 'socks5', server: '127.0.0.1', port: 1080 },
        { name: 'Tunnel', type: 'ssh', 'dialer-proxy': 'London' },
      ],
      'proxy-providers': {
        nodes: {
          type: 'http',
          url: 'https://example.com/profile',
          path: './same.yaml',
        },
      },
    }
    const sources = ['a', 'b'].map((id) => readConnection(id, id, config))
    const result = compileWorkspace(emptyWorkspace(), sources)
    expect(new Set(result.proxies.map((node) => node.name)).size).toBe(4)
    expect(result.proxies[1]['dialer-proxy']).toBe('connection-a/London')
    expect(
      Object.values(result['proxy-providers']).map((item) => item.path),
    ).toEqual([
      './providers/connection-a-nodes.yaml',
      './providers/connection-b-nodes.yaml',
    ])
    expect(config.proxies[0].name).toBe('London')
  })

  it('never silently falls back to direct when a selected connection disappears', () => {
    expect(() =>
      compileWorkspace(
        { ...emptyWorkspace(), defaultTarget: connectionTarget('missing') },
        [],
      ),
    ).toThrow('недоступно')
  })

  it('rejects injected rules, malformed networks and missing nodes', () => {
    expect(() =>
      routeRules({ ...route, value: '/Applications/Chrome.app,REJECT' }),
    ).toThrow()
    expect(() =>
      routeRules({ ...route, match: 'network', value: '999.1.1.1/24' }),
    ).toThrow()
    expect(() =>
      routeRules({ ...route, match: 'network', value: '::::/64' }),
    ).toThrow()
    expect(() => readConnection('a', 'Мой VPN', {})).toThrow(
      'серверы не найдены',
    )
  })

  it('reports unreachable duplicate app rules', () => {
    expect(() =>
      compileWorkspace(
        {
          ...emptyWorkspace(),
          routes: [route, { ...route, id: 'two', target: 'REJECT' }],
        },
        [],
      ),
    ).toThrow('Повторяется')
  })
  it('keeps different countries of one VPN independent for different apps', () => {
    const source = readConnection('vpn', 'Мой VPN', {
      proxies: [
        { name: 'London', type: 'socks5', server: '127.0.0.1', port: 1080 },
        { name: 'Berlin', type: 'socks5', server: '127.0.0.1', port: 1081 },
      ],
    })
    const result = compileWorkspace(
      {
        ...emptyWorkspace(),
        routes: [
          { ...route, target: serverTarget('vpn', 'London') },
          {
            ...route,
            id: 'second',
            value: '/Applications/Claude.app',
            target: serverTarget('vpn', 'Berlin'),
          },
        ],
      },
      [source],
    )
    expect(
      result['proxy-groups'].find(
        (group) => group.name === serverTarget('vpn', 'London'),
      )?.proxies,
    ).toEqual(['connection-vpn/London'])
    expect(
      result['proxy-groups'].find(
        (group) => group.name === serverTarget('vpn', 'Berlin'),
      )?.proxies,
    ).toEqual(['connection-vpn/Berlin'])
  })
  it('keeps programs on their VPN when its link is replaced or deleted', () => {
    const replaced = readConnection('vpn', 'Мой VPN', {
      proxies: [
        { name: 'Paris', type: 'socks5', server: '127.0.0.1', port: 1080 },
      ],
    })
    const deleted = readConnection('old', 'Старый VPN', { [noLinkKey]: true })
    const result = compileWorkspace(
      {
        ...emptyWorkspace(),
        serverDefaults: { vpn: 'London' },
        chains: { vpn: connectionTarget('old') },
        routes: [
          { ...route, target: serverTarget('vpn', 'London') },
          {
            ...route,
            id: 'second',
            value: '/Applications/Claude.app',
            target: serverTarget('old', 'Berlin'),
          },
        ],
      },
      [replaced, deleted],
    )
    expect(result.rules).toContain(
      'PROCESS-PATH-REGEX,^(?:/System/Volumes/Preboot/Cryptexes/App/System)?/Applications/Google Chrome\\.app/.*,connection-vpn',
    )
    expect(result.rules).toContain(
      'PROCESS-PATH-REGEX,^(?:/System/Volumes/Preboot/Cryptexes/App/System)?/Applications/Claude\\.app/.*,connection-old',
    )
    expect(
      result['proxy-groups'].find((group) => group.name === 'connection-old')
        ?.proxies,
    ).toEqual(['REJECT'])
    expect(result.proxies[0]['dialer-proxy']).toBe('connection-old')
  })
  it('makes a website exception take precedence over its browser', () => {
    const result = compileWorkspace(
      {
        ...emptyWorkspace(),
        routes: [
          route,
          {
            ...route,
            id: 'site',
            match: 'domain',
            value: 'example.com',
            target: 'REJECT',
          },
        ],
      },
      [],
    )
    expect(result.rules[2]).toBe('DOMAIN-SUFFIX,example.com,REJECT')
  })
  it('reads a site from a pasted link and covers its subdomains', () => {
    expect(siteAddress('https://www.Google.com:443/store?q=1#x')).toEqual({
      name: 'google.com',
      value: 'google.com',
    })
    expect(siteAddress('*.store.google.com.').value).toBe('store.google.com')
    expect(siteAddress('госуслуги.рф')).toEqual({
      name: 'госуслуги.рф',
      value: 'xn--c1aapkosapc.xn--p1ai',
    })
    for (const wrong of ['google', '192.168.1.1', '[::1]', 'a b.com', ''])
      expect(() => siteAddress(wrong)).toThrow()
  })
  it('lets a chosen subdomain override its site', () => {
    const site = (value: string, target: string) => ({
      ...route,
      id: value,
      match: 'domain' as const,
      value,
      target,
    })
    const result = compileWorkspace(
      {
        ...emptyWorkspace(),
        routes: [
          site('google.com', 'REJECT'),
          site('store.google.com', 'DIRECT'),
        ],
      },
      [],
    )
    expect(result.rules.slice(2, 4)).toEqual([
      'DOMAIN-SUFFIX,store.google.com,DIRECT',
      'DOMAIN-SUFFIX,google.com,REJECT',
    ])
  })
  it('sends the video and image domains of a chosen service with its site', () => {
    const site = (value: string, target: string) => ({
      ...route,
      id: value,
      match: 'domain' as const,
      value,
      target,
    })
    const result = compileWorkspace(
      {
        ...emptyWorkspace(),
        routes: [site('youtube.com', 'REJECT'), site('ytimg.com', 'DIRECT')],
      },
      [],
    )
    expect(result.rules).toContain('DOMAIN-SUFFIX,googlevideo.com,REJECT')
    expect(result.rules).toContain('DOMAIN-SUFFIX,ytimg.com,DIRECT')
    expect(result.rules).not.toContain('DOMAIN-SUFFIX,ytimg.com,REJECT')
    expect(result.dns['nameserver-policy']).toMatchObject({
      'mask.icloud.com': 'rcode://name_error',
    })
  })
  it('sends UDP through the VPN instead of leaking it directly', () => {
    const result = compileWorkspace(
      { ...emptyWorkspace(), sourceIds: ['vpn'] },
      [
        readConnection('vpn', 'VPN', {
          proxies: [
            { name: 'AM', type: 'vless', server: '192.0.2.1', port: 443 },
          ],
        }),
      ],
    )
    expect(result.proxies[0].udp).toBe(true)
  })

  it('reaches a blocked VPN through another one and refuses loops', () => {
    const blocked = readConnection('blocked', 'Windscribe', {
      proxies: [
        { name: 'Amsterdam', type: 'wireguard', server: '192.0.2.1', port: 1 },
      ],
      'proxy-providers': {
        nodes: { type: 'http', url: 'https://example.com/p', path: './p.yaml' },
      },
    })
    const working = readConnection('working', 'VPN', {
      proxies: [
        { name: 'Moscow', type: 'vless', server: '192.0.2.2', port: 443 },
      ],
    })
    const via = serverTarget('working', 'Moscow')
    const compile = (chains: Record<string, string>, list = [blocked]) =>
      compileWorkspace({ ...emptyWorkspace(), chains }, [...list, working])
    const result = compile({ blocked: via })
    const node = (name: string) =>
      result.proxies.find((item) => item.name === name)
    expect(node('connection-blocked/Amsterdam')?.['dialer-proxy']).toBe(via)
    expect(node('connection-working/Moscow')?.['dialer-proxy']).toBeUndefined()
    expect(
      result['proxy-providers']['connection-blocked/nodes'].override,
    ).toMatchObject({ 'dialer-proxy': via })
    expect(result['proxy-groups'].some((group) => group.name === via)).toBe(
      true,
    )
    expect(() =>
      compile({
        blocked: connectionTarget('working'),
        working: connectionTarget('blocked'),
      }),
    ).toThrow('друг через друга')
    expect(() => compile({ blocked: connectionTarget('blocked') })).toThrow(
      'друг через друга',
    )
    expect(() => compile({ working: connectionTarget('gone') })).toThrow(
      'больше недоступно',
    )
    expect(() =>
      compile({ blocked: connectionTarget('working') }, [
        {
          ...blocked,
          proxies: blocked.proxies.map((node) => ({
            ...node,
            'interface-name': 'utun5',
          })),
        },
      ]),
    ).toThrow('Tailscale')
  })

  it('sends everything of Claude one way, above the owner sites, programs and the Russian list', () => {
    const server = serverConnection(
      readConnection('s', 'VPS', {
        proxies: [
          { name: 'VPS', type: 'socks5', server: '100.64.0.10', port: 1080 },
          { name: 'Через интернет', type: 'vless', server: '203.0.113.9' },
        ],
      }),
      'auto',
      'utun4',
    )
    const target = connectionTarget('s')
    const workspace = {
      ...emptyWorkspace(),
      sourceIds: ['s'],
      claude: { target },
      routes: [
        { ...route, id: 'site', match: 'domain' as const, value: 'claude.ai' },
        { ...route, id: 'app', value: '/Applications/Claude.app' },
      ],
    }
    const result = compileWorkspace(workspace, [server])
    const claude = result.rules.filter((rule) => rule.includes(`,${target}`))
    const position = (start: string) =>
      result.rules.findIndex((rule) => rule.startsWith(start))
    expect(result.rules[2]).toBe(`DOMAIN-SUFFIX,anthropic.com,${target}`)
    expect(claude).toContain(`DOMAIN-SUFFIX,claude.ai,${target}`)
    expect(claude).toContain(`IP-CIDR,160.79.104.0/23,${target},no-resolve`)
    expect(claude).toContain(`IP-CIDR6,2607:6bc0::/48,${target},no-resolve`)
    // The owner's own claude.ai site would be unreachable below, so it is dropped rather than left to mislead.
    expect(result.rules).not.toContain('DOMAIN-SUFFIX,claude.ai,DIRECT')
    expect(position('DOMAIN-SUFFIX,ru,')).toBeGreaterThan(
      result.rules.lastIndexOf(claude.at(-1)!),
    )
    expect(position('PROCESS-PATH-REGEX,^(?:')).toBeGreaterThan(
      position('DOMAIN-SUFFIX,ru,'),
    )
    const matches = (path: string) =>
      claude.some((rule) => {
        const [kind, pattern] = rule.split(',')
        const name = path.split(/[/\\\\]/).pop()!
        if (kind === 'PROCESS-NAME') return name === pattern
        const insensitive = pattern.startsWith('(?i)')
        const regex = new RegExp(
          pattern.replace('(?i)', ''),
          insensitive ? 'i' : '',
        )
        return (
          (kind === 'PROCESS-PATH-REGEX' && regex.test(path)) ||
          (kind === 'PROCESS-NAME-REGEX' && regex.test(name))
        )
      })
    for (const path of [
      '/Applications/Claude.app/Contents/MacOS/Claude',
      '/Applications/Claude.app/Contents/Frameworks/Claude Helper.app/Contents/MacOS/Claude Helper',
      '/Applications/Claude.app/Contents/Frameworks/Squirrel.framework/Resources/ShipIt',
      '/Users/me/Applications/Claude.app/Contents/MacOS/Claude',
      '/Users/me/Library/Application Support/Claude/claude-code/2.1.322/claude',
      '/Users/me/.local/share/claude/versions/2.1.322',
      '/opt/homebrew/lib/node_modules/@anthropic-ai/claude-code-darwin-arm64/claude',
      '/opt/homebrew/Caskroom/claude-code/2.1.322/claude',
      '/Users/me/.vscode/extensions/anthropic.claude-code-2.1.322/resources/native-binary/claude',
      'C:\\Users\\me\\.local\\bin\\claude.exe',
      'C:\\Users\\me\\AppData\\Local\\AnthropicClaude\\app-1.2.3\\Claude.exe',
      'C:\\Program Files\\WindowsApps\\Claude_1.2.3.0_x64__pzs8sxrjxfjjc\\app\\resources\\cowork-svc.exe',
    ])
      expect(matches(path), path).toBe(true)
    for (const path of [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Claudette.app/Contents/MacOS/Claudette',
      '/usr/bin/curl',
      '/opt/homebrew/bin/node',
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    ])
      expect(matches(path), path).toBe(false)
    expect(result.listeners).toEqual([
      {
        name: 'claude',
        type: 'mixed',
        listen: '127.0.0.1',
        port: claudePort,
        proxy: target,
      },
    ])
    // Tailscale first, the internet way second, and no direct way out when both are down.
    expect(
      result['proxy-groups'].find((group) => group.name === target),
    ).toMatchObject({
      type: 'fallback',
      proxies: [`${target}/VPS`, `${target}/Через интернет`],
    })
    expect(connectionUsers('s', workspace, [])).toContain('Claude целиком')
    expect(compileWorkspace(emptyWorkspace(), [])).not.toHaveProperty(
      'listeners',
    )
    expect(() =>
      compileWorkspace(
        { ...emptyWorkspace(), claude: { target: connectionTarget('gone') } },
        [],
      ),
    ).toThrow('Claude целиком')
  })

  it('sends everything of OpenAI one way, independently of Claude', () => {
    const vps = readConnection('v', 'VPS', {
      proxies: [{ name: 'VPS', type: 'vless', server: '203.0.113.9' }],
    })
    const target = connectionTarget('v')
    const workspace = {
      ...emptyWorkspace(),
      sourceIds: ['v'],
      openai: { target, code: true },
      routes: [
        {
          ...route,
          id: 'site',
          match: 'domain' as const,
          value: 'chatgpt.com',
        },
      ],
    }
    const result = compileWorkspace(workspace, [vps])
    const openai = result.rules.filter((rule) => rule.endsWith(`,${target}`))
    expect(result.rules[2]).toBe(`DOMAIN-SUFFIX,openai.com,${target}`)
    expect(openai).toContain(`DOMAIN-SUFFIX,oaiusercontent.com,${target}`)
    expect(openai).toContain(`DOMAIN,o33249.ingest.sentry.io,${target}`)
    expect(result.rules).not.toContain('DOMAIN-SUFFIX,chatgpt.com,DIRECT')
    expect(result.rules.some((rule) => rule.includes('anthropic'))).toBe(false)
    expect(result).not.toHaveProperty('listeners')
    const matches = (path: string) =>
      openai.some((rule) => {
        const [kind, pattern] = rule.split(',')
        const name = path.split(/[/\\\\]/).pop()!
        const regex = new RegExp(
          pattern.replace('(?i)', ''),
          pattern.startsWith('(?i)') ? 'i' : '',
        )
        return kind === 'PROCESS-PATH-REGEX'
          ? regex.test(path)
          : kind === 'PROCESS-NAME-REGEX' && regex.test(name)
      })
    for (const path of [
      '/Applications/ChatGPT.app/Contents/MacOS/ChatGPT',
      '/Applications/ChatGPT Atlas.app/Contents/MacOS/ChatGPT Atlas',
      '/Applications/Codex.app/Contents/Resources/codex',
      '/opt/homebrew/lib/node_modules/@openai/codex/vendor/aarch64-apple-darwin/codex/codex',
      '/opt/homebrew/Caskroom/codex/0.80.0/codex-aarch64-apple-darwin',
      '/Users/me/.vscode/extensions/openai.chatgpt-0.4.1/bin/macos-aarch64/codex',
      'C:\\Program Files\\WindowsApps\\OpenAI.ChatGPT-Desktop_1.2.3.0_x64__2p2nqsd0c76g0\\app\\ChatGPT.exe',
      'C:\\Users\\me\\AppData\\Roaming\\npm\\codex.exe',
    ])
      expect(matches(path), path).toBe(true)
    for (const path of [
      '/Applications/Safari.app/Contents/MacOS/Safari',
      '/Applications/Claude.app/Contents/MacOS/Claude',
      '/usr/bin/curl',
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    ])
      expect(matches(path), path).toBe(false)
    expect(connectionUsers('v', workspace, [])).toContain(
      'ChatGPT и Codex целиком',
    )
  })

  it('sends the other Claude domains with claude.ai chosen as a plain site', () => {
    const result = compileWorkspace(
      {
        ...emptyWorkspace(),
        routes: [
          {
            ...route,
            match: 'domain' as const,
            value: 'claude.ai',
            target: 'REJECT',
          },
        ],
      },
      [],
    )
    expect(result.rules).toContain('DOMAIN-SUFFIX,anthropic.com,REJECT')
    expect(result.rules).toContain('DOMAIN-SUFFIX,claudeusercontent.com,REJECT')
  })
})

describe('DNS upstream', () => {
  const sources = [
    readConnection('vpn', 'VPN', {
      proxies: [{ name: 'a', type: 'socks5', server: '127.0.0.1', port: 1 }],
    }),
  ]
  type Dns = Record<string, unknown> & {
    nameserver: string[]
    'nameserver-policy': Record<string, unknown>
  }
  const dns = (patch: object) =>
    compileWorkspace({ ...emptyWorkspace(), ...patch }, sources).dns as Dns

  it('leaves through the VPN chosen for anything', () => {
    for (const patch of [
      { defaultTarget: connectionTarget('vpn') },
      {
        routes: [
          {
            id: 'a',
            name: 'Safari',
            match: 'app',
            value: '/Applications/Safari.app',
            target: connectionTarget('vpn'),
            enabled: true,
          },
        ],
      },
    ]) {
      const result = dns(patch)
      expect(
        result.nameserver.every((item) => item.endsWith('#connection-vpn')),
      ).toBe(true)
      // The server's own name and direct sites must not depend on the VPN.
      expect(String(result['proxy-server-nameserver'])).not.toContain('#')
      expect(String(result['direct-nameserver'])).not.toContain('#')
      expect(String(result['nameserver-policy']['+.local'])).not.toContain('#')
      expect(result['nameserver-policy']['+.ts.net']).toBe('100.100.100.100')
    }
  })

  it('stays direct while no VPN is chosen', () => {
    const result = dns({})
    expect(String(result.nameserver)).not.toContain('#')
    expect(result['direct-nameserver']).toBeUndefined()
  })
})
