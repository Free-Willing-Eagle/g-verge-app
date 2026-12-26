import { isValidIpCidr } from '@/utils/network'

export type AppRoute = {
  id: string
  name: string
  match: 'app' | 'process' | 'domain' | 'network'
  value: string
  target: string
  enabled: boolean
}

export type Connection = {
  id: string
  name: string
  proxies: Record<string, unknown>[]
  providers: Record<string, Record<string, unknown>>
  /** The owner's server with both ways in: Tailscale first, the internet when Tailscale fails. */
  fallback?: boolean
}

/** How G Verge reaches the owner's own server. Through another VPN is stored in `chains`, like for any VPN. */
export type ServerMode = 'auto' | 'tailscale' | 'internet'

// Checked every 30 s whether Tailscale is still reachable; a dead way is skipped within that time.
const fallbackCheck = {
  url: 'https://www.gstatic.com/generate_204',
  'expected-status': 204,
  interval: 30,
  timeout: 5000,
  lazy: false,
}

export type Site = { name: string; value: string }

/** Sites that share one connection, so the whole group switches at once. */
export type SiteList = {
  id: string
  name: string
  target: string
  sites: Site[]
}

export type Workspace = {
  version: 1
  defaultTarget: string
  preserveTailscale: boolean
  routes: AppRoute[]
  sourceIds: string[]
  appPaths?: string[]
  serverDefaults?: Record<string, string>
  /** A connection reached through another one, for VPNs blocked on the local network. */
  chains?: Record<string, string>
  serverModes?: Record<string, ServerMode>
  russiaDirect?: boolean
  /** The owner's changes to the Russian list: sites added to it and sites taken out of it. */
  russia?: { add?: Site[]; skip?: Site[] }
  siteLists?: SiteList[]
  /** One choice for everything Claude; `code` also ties Claude Code to it through its own settings file. */
  claude?: WholeChoice
  /** The same for ChatGPT, Codex and everything else of OpenAI; `code` is its switch «только через G Verge». */
  openai?: WholeChoice
}

/** A service whose whole traffic follows one choice and, on macOS, is kept from leaving past G Verge. */
export type WholeService = 'claude' | 'openai'
export type WholeChoice = { target: string; code?: boolean }
export const wholeServices: WholeService[] = ['claude', 'openai']

export const workspaceKey = 'x-personal-routing'
export const workspaceDescription = 'personal-routing-workspace-v1'
/** Marks a VPN whose link was deleted while programs still use it; they stay offline until a new link arrives. */
export const noLinkKey = 'x-g-verge-no-link'

export const emptyWorkspace = (): Workspace => ({
  version: 1,
  defaultTarget: 'DIRECT',
  preserveTailscale: true,
  routes: [],
  sourceIds: [],
  russiaDirect: true,
})

// Russian banks and government services often refuse foreign addresses.
const russiaConditions = [
  'DOMAIN-SUFFIX,ru',
  'DOMAIN-SUFFIX,su',
  'DOMAIN-SUFFIX,xn--p1ai',
  'GEOSITE,category-ru',
  'GEOIP,RU',
]

function russiaRules({ add = [], skip = [] }: Workspace['russia'] = {}) {
  // A site taken out of the list falls through to the rule of its program, as if the list never knew it.
  const build = (condition: string, removed: Site[]) => {
    const noResolve = condition.startsWith('GEOIP') ? ',no-resolve' : ''
    return removed.length
      ? `AND,((${condition}${noResolve}),${removed
          .map((site) => `(NOT,((DOMAIN-SUFFIX,${site.value})))`)
          .join(',')}),DIRECT`
      : `${condition},DIRECT${noResolve}`
  }
  return [
    ...[...add]
      .sort((a, b) => b.value.length - a.value.length)
      .map((site) =>
        build(
          `DOMAIN-SUFFIX,${site.value}`,
          skip.filter((item) => isSubdomain(item.value, site.value)),
        ),
      ),
    ...russiaConditions.map((condition) => build(condition, skip)),
  ]
}

const firefoxCanary = 'use-application-dns.net'

// Apple's documented signal that a network turns off iCloud Private Relay. With the relay on, Safari
// resolves and loads every site through these hosts, so its sites would follow Safari's rule instead.
const privateRelay = ['mask.icloud.com', 'mask-h2.icloud.com']

// Hosts Anthropic lists for Claude Desktop, Claude Code and claude.ai
// (code.claude.com/docs/en/network-config, code.claude.com/docs/en/desktop).
const claudeDomains = [
  'anthropic.com',
  'claude.ai',
  'claude.com',
  'claude.app',
  'claudeusercontent.com',
  'claudemcpcontent.com',
  'clau.de',
]

// Anthropic's own address ranges (platform.claude.com/docs/en/api/ip-addresses) catch a connection whose
// site name the core could not read, as with a browser's own encrypted DNS.
const claudeNetworks = ['160.79.104.0/23', '153.61.224.0/22', '2607:6bc0::/48']

const claudePrograms = [
  // Claude Desktop with its helpers, updater and Cowork, wherever the app is installed.
  'PROCESS-PATH-REGEX,^.*/Claude\\.app/.*',
  // Claude Code copies and Cowork tools that Claude Desktop downloads.
  'PROCESS-PATH-REGEX,^.*/Library/Application Support/Claude(?:-3p)?/.*',
  // The native Claude Code file is named by its version; npm, Homebrew and editor extensions keep their own copies.
  'PROCESS-PATH-REGEX,^.*/\\.local/share/claude/versions/.*',
  'PROCESS-PATH-REGEX,^.*/node_modules/@anthropic-ai/.*',
  'PROCESS-PATH-REGEX,^.*/Caskroom/claude-code[^/]*/.*',
  'PROCESS-PATH-REGEX,^.*/extensions/anthropic\\.claude-code-[^/]+/.*',
  'PROCESS-NAME,claude',
  'PROCESS-NAME-REGEX,(?i)^claude\\.exe$',
  'PROCESS-PATH-REGEX,(?i)^.*\\\\(?:AnthropicClaude|Claude_[^\\\\]+)\\\\.*',
]

/** Claude Code and the commands it starts enter here; this port leads only to the connection chosen for Claude. */
export const claudePort = 17897

// Domains OpenAI lists for ChatGPT and Codex (help.openai.com/en/articles/9247338, 26-12-2026) that belong
// only to it, with chat.com and sora.com; its shared third parties (WorkOS, Intercom, Stripe, Cloudflare) stay out.
const openaiDomains = [
  'openai.com',
  'chatgpt.com',
  'chat.com',
  'sora.com',
  'oaistatic.com',
  'oaiusercontent.com',
  'oaistatsig.com',
  'openaimerge.com',
]

// The error reports of OpenAI's own Sentry projects from the same list.
const openaiHosts = ['o207216.ingest.sentry.io', 'o33249.ingest.sentry.io']

const openaiPrograms = [
  // ChatGPT, the Codex app and the ChatGPT Atlas browser with their helpers, wherever installed.
  'PROCESS-PATH-REGEX,^.*/(?:ChatGPT|Codex)[^/]*\\.app/.*',
  // The Codex command line from npm and Homebrew; the editor extension keeps a copy named codex.
  'PROCESS-PATH-REGEX,^.*/node_modules/@openai/.*',
  'PROCESS-PATH-REGEX,^.*/Caskroom/codex[^/]*/.*',
  'PROCESS-NAME-REGEX,(?i)^codex(?:-[a-z0-9_]+(?:-[a-z0-9_]+)*)?(?:\\.exe)?$',
  'PROCESS-NAME-REGEX,(?i)^chatgpt\\.exe$',
  // Microsoft Store packages of OpenAI.
  'PROCESS-PATH-REGEX,(?i)^.*\\\\OpenAI\\.[^\\\\]+\\\\.*',
]

const wholeParts: Record<
  WholeService,
  {
    domains: string[]
    hosts?: string[]
    networks?: string[]
    programs: string[]
  }
> = {
  claude: {
    domains: claudeDomains,
    networks: claudeNetworks,
    programs: claudePrograms,
  },
  openai: {
    domains: openaiDomains,
    hosts: openaiHosts,
    programs: openaiPrograms,
  },
}

function wholeRules(service: WholeService, target: string): string[] {
  const { domains, hosts = [], networks = [], programs } = wholeParts[service]
  return [
    ...domains.map((value) => `DOMAIN-SUFFIX,${value},${target}`),
    ...hosts.map((value) => `DOMAIN,${value},${target}`),
    ...networks.map(
      (value) =>
        `${value.includes(':') ? 'IP-CIDR6' : 'IP-CIDR'},${value},${target},no-resolve`,
    ),
    ...programs.map((rule) => `${rule},${target}`),
  ]
}

/** How the owner sees each service in messages. */
export const wholeNames: Record<WholeService, string> = {
  claude: 'Claude целиком',
  openai: 'ChatGPT и Codex целиком',
}

// A page of these services loads its video, images and scripts from the other domains of its group,
// which otherwise follow the browser's own rule.
const serviceDomains = [
  [
    'youtube.com',
    'youtu.be',
    'youtube-nocookie.com',
    'googlevideo.com',
    'ytimg.com',
    'ggpht.com',
  ],
  [
    'instagram.com',
    'cdninstagram.com',
    'igcdn.com',
    'ig.me',
    // Help, login and password recovery pages of Instagram load from Facebook.
    'facebook.com',
    'facebook.net',
    'fbcdn.net',
    'fbsbx.com',
  ],
  ['facebook.com', 'fb.com', 'fb.me', 'facebook.net', 'fbcdn.net', 'fbsbx.com'],
  ['x.com', 'twitter.com', 'twimg.com', 't.co'],
  ['linkedin.com', 'licdn.com', 'lnkd.in'],
  [
    'discord.com',
    'discord.gg',
    'discordapp.com',
    'discordapp.net',
    'discord.media',
    'discordcdn.com',
  ],
  openaiDomains,
  claudeDomains,
]

const invalidField = /[,\r\n]/

function field(value: string, label: string): string {
  if (!value.trim() || invalidField.test(value)) {
    throw new Error(`${label}: укажи значение без запятых и переносов строк.`)
  }
  return value.trim()
}

const escapeRegex = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const domainPattern =
  /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i

/** Accepts a pasted link or a bare address; the rule covers the site with all its subdomains. */
export function siteAddress(input: string): { name: string; value: string } {
  const name = input
    .trim()
    .toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
    .replace(/[/?#].*$/, '')
    .replace(/^.*@/, '')
    .replace(/:\d*$/, '')
    .replace(/^(?:\*?\.)+/, '')
    .replace(/\.+$/, '')
    // www would leave the bare site and its other subdomains outside the rule.
    .replace(/^www\./, '')
  let value = ''
  try {
    // Converts Cyrillic and other national addresses to the form used in DNS.
    value = new URL(`http://${name}`).hostname
  } catch {}
  if (
    !domainPattern.test(value) ||
    !value.includes('.') ||
    /^[\d.]+$/.test(value)
  ) {
    throw new Error(
      'Укажи адрес сайта, например google.com, или вставь ссылку на страницу.',
    )
  }
  return { name, value }
}

export const isSubdomain = (value: string, parent: string) =>
  value.endsWith(`.${parent}`)

// Safari and other system apps run from this sealed volume; /Applications holds only a link.
const cryptexPrefix = '(?:/System/Volumes/Preboot/Cryptexes/App/System)?'

export const isSafari = (path: string) => /\/Safari\.app$/.test(path)

const isWindowsProgram = (path: string) => /^[a-z]:\\.+\.exe$/i.test(path)

// Folders shared by many unrelated programs; matching them would capture system processes.
const sharedWindowsFolder =
  /^[a-z]:(?:\\(?:windows(?:\\.*)?|program files(?: \(x86\))?|programdata|users\\[^\\]+(?:\\(?:desktop|downloads|documents)|\\appdata\\(?:local|roaming)(?:\\programs)?)?))?$/i

function windowsProgramRules(path: string, target: string): string[] {
  const split = path.lastIndexOf('\\')
  const folder = path.slice(0, split)
  const program = path.slice(split + 1)
  // The name follows updates that move a program into a new versioned folder; the folder covers helper programs beside it.
  const rules = [`PROCESS-NAME-REGEX,(?i)^${escapeRegex(program)}$,${target}`]
  if (!sharedWindowsFolder.test(folder))
    rules.push(
      `PROCESS-PATH-REGEX,(?i)^${escapeRegex(folder)}\\\\[^\\\\]+$,${target}`,
    )
  return rules
}

export function routeRules(route: AppRoute): string[] {
  const value = field(route.value, 'Условие')
  const target = field(route.target, 'Подключение')
  switch (route.match) {
    case 'app': {
      if (isWindowsProgram(value)) return windowsProgramRules(value, target)
      if (!value.startsWith('/') || !value.endsWith('.app')) {
        throw new Error('Выбери программу: .app на Mac или .exe на Windows.')
      }
      // Bundle matching includes helper processes used by Chromium and Electron apps.
      const rule = `PROCESS-PATH-REGEX,^${cryptexPrefix}${escapeRegex(value)}/.*,${target}`
      // Safari pages load through the shared WebKit network process outside the bundle.
      return isSafari(value)
        ? [rule, `PROCESS-NAME,com.apple.WebKit.Networking,${target}`]
        : [rule]
    }
    case 'process':
      return [`PROCESS-NAME,${value},${target}`]
    case 'domain':
      if (!domainPattern.test(value)) {
        throw new Error('Укажи домен без https:// и пути страницы.')
      }
      return [`DOMAIN-SUFFIX,${value},${target}`]
    case 'network': {
      const ipv6 = value.includes(':')
      if (!isValidIpCidr(value)) {
        throw new Error('Укажи сеть с маской, например 192.168.2.0/24.')
      }
      return [`${ipv6 ? 'IP-CIDR6' : 'IP-CIDR'},${value},${target},no-resolve`]
    }
  }
}

export function readConnection(
  id: string,
  name: string,
  config: Record<string, unknown>,
): Connection {
  const proxies = config.proxies
  const providers = config['proxy-providers']
  if (proxies !== undefined && !Array.isArray(proxies)) {
    throw new Error(`${name}: поле proxies должно содержать список серверов.`)
  }
  if (
    providers !== undefined &&
    (typeof providers !== 'object' ||
      providers === null ||
      Array.isArray(providers))
  ) {
    throw new Error(`${name}: неверный формат proxy-providers.`)
  }
  const nodes = (proxies ?? []) as Record<string, unknown>[]
  const feeds = (providers ?? {}) as Record<string, Record<string, unknown>>
  if (
    nodes.some(
      (node) =>
        typeof node !== 'object' ||
        node === null ||
        typeof node.name !== 'string' ||
        typeof node.type !== 'string',
    )
  ) {
    throw new Error(
      `${name}: у каждого сервера должны быть имя и тип подключения.`,
    )
  }
  if (
    nodes.length === 0 &&
    Object.keys(feeds).length === 0 &&
    !config[noLinkKey]
  ) {
    throw new Error(
      `${name}: серверы не найдены. Нужен профиль в формате Clash/Mihomo.`,
    )
  }
  for (const provider of Object.values(feeds)) {
    if (
      !provider ||
      typeof provider !== 'object' ||
      !['http', 'inline'].includes(String(provider.type))
    ) {
      throw new Error(
        `${name}: объединение поддерживает HTTP-провайдеры и встроенные списки. Файловые провайдеры используй в исходном профиле.`,
      )
    }
    if (provider['dialer-proxy']) {
      throw new Error(
        `${name}: провайдер с отдельной цепочкой нужно настроить в исходном профиле.`,
      )
    }
  }
  return { id, name, proxies: nodes, providers: feeds }
}

export const inTailscaleRange = (ip: string) => {
  const [a, b] = ip.split('.').map(Number)
  return a === 100 && b >= 64 && b <= 127
}

const isTailscaleNode = (node: Record<string, unknown>) =>
  node.type === 'socks5' && inTailscaleRange(String(node.server))

/** The ways into the owner's server that the chosen mode allows; through another VPN only the internet way can work. */
export function serverConnection(
  connection: Connection,
  mode: ServerMode | 'vpn',
  tailscale: string | null,
): Connection {
  const viaTailscale = connection.proxies.find(isTailscaleNode)
  const viaInternet = connection.proxies.find((node) => !isTailscaleNode(node))
  // The core otherwise binds every outbound to Wi-Fi, where Tailscale addresses are unreachable.
  const bound =
    viaTailscale && tailscale
      ? { ...viaTailscale, 'interface-name': tailscale }
      : undefined
  const noTailscale = `${connection.name}: Tailscale на этом компьютере не подключен. Включи Tailscale или выбери вход через интернет в разделе «Мои VPN».`
  if (mode === 'tailscale') {
    if (!bound) throw new Error(noTailscale)
    return { ...connection, proxies: [bound] }
  }
  if (mode !== 'auto') {
    if (!viaInternet)
      throw new Error(
        `${connection.name}: нет данных для входа через интернет. Открой «Мои VPN», пока Tailscale подключен, и G Verge получит их сама.`,
      )
    return { ...connection, proxies: [viaInternet] }
  }
  const proxies = [bound, viaInternet].filter((node) => !!node)
  if (!proxies.length) throw new Error(noTailscale)
  return { ...connection, proxies, fallback: true }
}

export function serverTarget(id: string, name: string): string {
  return `${connectionTarget(id)}/node/${encodeURIComponent(name)}`
}

export function connectionTarget(id: string): string {
  return `connection-${field(id, 'Идентификатор')}`
}

/** The connection a target belongs to: the whole VPN or one of its countries. */
export const targetSource = (target: string) =>
  /^connection-([^/]+)(?:\/node\/.*)?$/.exec(target)?.[1] ?? null

/** Connections that already reach the internet through the given one, directly or along a chain. */
export function chainedThrough(
  id: string,
  chains: Record<string, string> = {},
): Set<string> {
  const found = new Set<string>([id])
  let grown = true
  while (grown) {
    grown = false
    for (const [source, via] of Object.entries(chains)) {
      const hop = targetSource(via)
      if (hop && found.has(hop) && !found.has(source)) {
        found.add(source)
        grown = true
      }
    }
  }
  return found
}

/** What loses its route without this connection: programs, sites, all other programs and VPNs chained through it. */
export function connectionUsers(
  id: string,
  workspace: Workspace,
  sources: { uid: string | null; name: string | null }[],
): string[] {
  return [
    ...(targetSource(workspace.defaultTarget) === id
      ? ['остальные программы']
      : []),
    ...wholeServices
      .filter(
        (service) => targetSource(workspace[service]?.target ?? '') === id,
      )
      .map((service) => wholeNames[service]),
    ...workspace.routes
      .filter((route) => targetSource(route.target) === id)
      .map((route) => route.name),
    ...(workspace.siteLists ?? [])
      .filter((list) => targetSource(list.target) === id)
      .map((list) => `список «${list.name}»`),
    ...Object.entries(workspace.chains ?? {})
      .filter(([, via]) => targetSource(via) === id)
      .map(
        ([source]) =>
          sources.find((item) => item.uid === source)?.name ?? 'другой VPN',
      ),
  ]
}

const publicDns = [
  'https://common.dot.dns.yandex.net/dns-query',
  'https://dns.google/dns-query',
]

// Names that get their real address instead of a placeholder.
const fakeIpFilter = [
  '+.ts.net',
  '+.local',
  '+.lan',
  '+.home.arpa',
  'localhost',
  '+.localhost',
  'captive.apple.com',
  // Windows reports "No internet" when its connectivity probe gets a placeholder address.
  '+.msftconnecttest.com',
  '+.msftncsi.com',
  'time.apple.com',
  '+.time.apple.com',
  firefoxCanary,
  ...privateRelay,
]

export function compileWorkspace(
  workspace: Workspace,
  connections: Connection[],
) {
  const available = new Set([
    'DIRECT',
    'REJECT',
    ...connections.map((item) => connectionTarget(item.id)),
  ])
  const chosenServers = new Map<
    string,
    { source: Connection; server: string }
  >()
  const resolve = (target: string) => {
    if (available.has(target)) return target
    const source = connections.find((item) =>
      target.startsWith(`${connectionTarget(item.id)}/node/`),
    )
    if (!source)
      throw new Error('Выбранное подключение больше недоступно. Выбери другое.')
    const server = decodeURIComponent(
      target.slice(`${connectionTarget(source.id)}/node/`.length),
    )
    if (
      source.proxies.some((node) => node.name === server) ||
      Object.keys(source.providers).length > 0
    ) {
      chosenServers.set(target, { source, server })
      return target
    }
    // A new link renames or drops countries; the program keeps its VPN with the country chosen in «Мои VPN».
    return connectionTarget(source.id)
  }
  const defaultTarget = resolve(workspace.defaultTarget)
  const whole: Partial<Record<WholeService, string>> = {}
  for (const service of wholeServices) {
    const choice = workspace[service]
    if (!choice) continue
    try {
      whole[service] = resolve(choice.target)
    } catch {
      throw new Error(
        `«${wholeNames[service]}»: выбранный VPN больше недоступен. Выбери другое подключение.`,
      )
    }
  }
  const claude = whole.claude
  const chains: Record<string, string> = {}
  for (const [id, via] of Object.entries(workspace.chains ?? {})) {
    const connection = connections.find((item) => item.id === id)
    if (!connection) continue
    try {
      if (!targetSource(via)) throw new Error()
      chains[id] = resolve(via)
    } catch {
      throw new Error(
        `${connection.name}: подключение, через которое он работает, больше недоступно. Выбери другое в разделе «Мои VPN».`,
      )
    }
  }
  for (const [id, via] of Object.entries(chains)) {
    const connection = connections.find((item) => item.id === id)!
    // A Tailscale address is reachable only through Tailscale itself, never through a VPN.
    if (connection.proxies.some((node) => node['interface-name']))
      throw new Error(
        `${connection.name}: через Tailscale сервер подключается только напрямую.`,
      )
    if (chainedThrough(id, chains).has(targetSource(via)!))
      throw new Error(
        `${connection.name}: подключения не могут работать друг через друга. Для одного из них выбери «Напрямую».`,
      )
  }
  const seen = new Set<string>()
  const rules: string[] = []
  if (workspace.preserveTailscale) {
    rules.push(
      'IP-CIDR,100.64.0.0/10,DIRECT,no-resolve',
      'IP-CIDR6,fd7a:115c:a1e0::/48,DIRECT,no-resolve',
    )
  }
  // Above every site and program of the owner and above the Russian list: nothing of the service leaves another way.
  for (const service of wholeServices) {
    const target = whole[service]
    for (const rule of target ? wholeRules(service, target) : []) {
      seen.add(rule.slice(0, rule.lastIndexOf(`,${target}`)))
      rules.push(rule)
    }
  }
  const addRoute = (route: AppRoute) => {
    let target: string
    try {
      target = resolve(route.target)
    } catch {
      throw new Error(
        `«${route.name}»: выбранный VPN больше недоступен. Выбери другое подключение.`,
      )
    }
    for (const rule of routeRules({ ...route, target })) {
      const condition = rule.slice(0, rule.lastIndexOf(`,${target}`))
      if (seen.has(condition)) {
        // Two programs from one folder share its helper rule; the first choice keeps it.
        // Saving keeps each site in one place; should a repeat slip through, the single site, sorted first, keeps it.
        if (
          rule.startsWith('PROCESS-PATH-REGEX,(?i)') ||
          rule.startsWith('DOMAIN-SUFFIX,')
        )
          continue
        throw new Error(
          `Повторяется правило «${route.name}». Первое правило всегда имеет приоритет.`,
        )
      }
      seen.add(condition)
      rules.push(rule)
    }
  }
  const enabled = workspace.routes.filter((item) => item.enabled)
  // Single sites and list sites share one order, so a subdomain always stays above its site.
  const sites: AppRoute[] = [
    ...enabled.filter((item) => item.match === 'domain'),
    ...(workspace.siteLists ?? []).flatMap((list) =>
      list.sites.map((site) => ({
        id: list.id,
        name: list.name,
        match: 'domain' as const,
        value: site.value,
        target: list.target,
        enabled: true,
      })),
    ),
  ]
  sites.sort((a, b) => b.value.length - a.value.length).forEach(addRoute)
  // After every chosen site, so the owner's own choice for any of these domains wins.
  sites
    .flatMap((site) =>
      (serviceDomains.find((group) => group.includes(site.value)) ?? [])
        .filter((value) => value !== site.value)
        .map((value) => ({ ...site, value })),
    )
    .forEach(addRoute)
  // Chosen sites and lists stay above the Russian list; programs come after it.
  if (workspace.russiaDirect) rules.push(...russiaRules(workspace.russia))
  enabled.filter((item) => item.match !== 'domain').forEach(addRoute)
  rules.push(`MATCH,${defaultTarget}`)

  const proxies: Record<string, unknown>[] = []
  const providers: Record<string, Record<string, unknown>> = {}
  const groups: Record<string, unknown>[] = []
  for (const connection of connections) {
    const target = connectionTarget(connection.id)
    const renamed = new Map(
      connection.proxies.map((node) => [
        String(node.name),
        `${target}/${String(node.name)}`,
      ]),
    )
    if (renamed.size !== connection.proxies.length) {
      throw new Error(`${connection.name}: повторяются имена серверов.`)
    }
    for (const node of connection.proxies) {
      const copy = {
        ...node,
        name: renamed.get(String(node.name)),
        // Without UDP the core skips the rule and sends QUIC directly, exposing the real address.
        udp: true,
        // A node chained inside its own subscription keeps that chain; its first hop carries this one.
        ...(chains[connection.id] && !node['dialer-proxy']
          ? { 'dialer-proxy': chains[connection.id] }
          : {}),
      }
      const dialer = node['dialer-proxy']
      if (
        typeof dialer === 'string' &&
        !['DIRECT', 'REJECT'].includes(dialer)
      ) {
        if (!renamed.has(dialer))
          throw new Error(
            `${connection.name}: цепочка ссылается на недоступный сервер.`,
          )
        Object.assign(copy, { 'dialer-proxy': renamed.get(dialer) })
      }
      proxies.push(copy)
    }
    const feeds = Object.entries(connection.providers).map(
      ([name, provider]) => {
        const key = `${target}/${name}`
        // Separate cache files prevent subscriptions with identical paths overwriting each other.
        const copy = {
          ...provider,
          override: {
            ...(provider.override as Record<string, unknown> | undefined),
            udp: true,
            ...(chains[connection.id]
              ? { 'dialer-proxy': chains[connection.id] }
              : {}),
          },
          path: `./providers/${encodeURIComponent(target)}-${encodeURIComponent(name)}.yaml`,
        }
        providers[key] = copy
        return key
      },
    )
    if (connection.proxies.length === 0 && feeds.length === 0) {
      // The link was deleted: programs that chose this VPN stay offline instead of switching to another one.
      groups.push({ name: target, type: 'select', proxies: ['REJECT'] })
      continue
    }
    // After a new link the old country may be gone; the first one then leads.
    const chosen = workspace.serverDefaults?.[connection.id]
    const preferred = chosen && renamed.has(chosen) ? chosen : undefined
    const ordered = [...renamed.values()]
    if (preferred)
      ordered.splice(
        0,
        0,
        ...ordered.splice(ordered.indexOf(renamed.get(preferred)!), 1),
      )
    groups.push({
      name: target,
      ...(connection.fallback
        ? { type: 'fallback', ...fallbackCheck }
        : { type: 'select' }),
      ...(renamed.size ? { proxies: ordered } : {}),
      ...(feeds.length ? { use: feeds } : {}),
    })
  }
  for (const [target, { source, server }] of chosenServers) {
    const ownNode = source.proxies.find((node) => node.name === server)
    groups.push({
      name: target,
      type: 'select',
      ...(ownNode
        ? { proxies: [`${connectionTarget(source.id)}/${server}`] }
        : {
            use: Object.keys(source.providers).map(
              (key) => `${connectionTarget(source.id)}/${key}`,
            ),
            filter: `^${escapeRegex(server)}$`,
          }),
    })
  }
  const vpnForDns = [
    defaultTarget,
    claude,
    whole.openai,
    ...[...enabled, ...(workspace.siteLists ?? [])].map((item) => item.target),
  ]
    .map((target) => targetSource(target ?? ''))
    .find((id) => connections.some((item) => item.id === id))
  const dnsVia = vpnForDns ? connectionTarget(vpnForDns) : undefined
  return {
    mode: 'rule',
    'find-process-mode': 'always',
    'allow-lan': false,
    tun: {
      'auto-route': true,
      'auto-detect-interface': true,
      'route-exclude-address': workspace.preserveTailscale
        ? ['100.64.0.0/10', 'fd7a:115c:a1e0::/48']
        : [],
    },
    dns: {
      enable: true,
      // Programs get placeholder addresses, so a VPN server resolves the real name and the home provider never sees it.
      'enhanced-mode': 'fake-ip',
      'fake-ip-range': '198.18.0.1/16',
      'fake-ip-filter': fakeIpFilter,
      // With fake-ip the app replaces the Mac's DNS with a placeholder, so 'system' would no longer mean the router.
      'default-nameserver': ['77.88.8.8', '8.8.8.8'],
      // What is left to these servers, such as TXT, MX and SRV lookups, leaves through the chosen VPN.
      nameserver: dnsVia
        ? publicDns.map((server) => `${server}#${dnsVia}`)
        : publicDns,
      // Sites opened without a VPN and the VPN servers themselves are still looked up directly.
      ...(dnsVia
        ? {
            'direct-nameserver': publicDns,
            'proxy-server-nameserver': publicDns,
          }
        : {}),
      'nameserver-policy': {
        // Firefox then keeps its own encrypted DNS off, so its sites are recognised by name like in other browsers.
        // Local names and the checks of the network itself must answer while the VPN is down.
        ...(dnsVia
          ? Object.fromEntries(
              fakeIpFilter
                .filter((host) => host !== '+.ts.net')
                .map((host) => [host, publicDns]),
            )
          : {}),
        [firefoxCanary]: 'rcode://name_error',
        ...Object.fromEntries(
          privateRelay.map((host) => [host, 'rcode://name_error']),
        ),
        ...(workspace.preserveTailscale
          ? { '+.ts.net': '100.100.100.100' }
          : {}),
      },
    },
    // Browsers look up real IPv6 addresses through their own secure DNS. On networks without IPv6 such a
    // connection dies after the tunnel accepts it, so the site name from the handshake is dialed instead.
    sniffer: {
      enable: true,
      'parse-pure-ip': true,
      'override-destination': true,
      sniff: {
        HTTP: { ports: [80, '8080-8880'] },
        TLS: { ports: [443, 8443] },
        QUIC: { ports: [443, 8443] },
      },
      'skip-domain': ['+.ts.net', '+.push.apple.com'],
    },
    // A request to this port skips the rules; with the core stopped the port is closed, so nothing leaves directly.
    ...(claude
      ? {
          listeners: [
            {
              name: 'claude',
              type: 'mixed',
              listen: '127.0.0.1',
              port: claudePort,
              proxy: claude,
            },
          ],
        }
      : {}),
    proxies,
    'proxy-providers': providers,
    'proxy-groups': groups,
    rules,
    [workspaceKey]: workspace,
  }
}
