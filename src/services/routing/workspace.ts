import { homeDir, join } from '@tauri-apps/api/path'
import { open } from '@tauri-apps/plugin-dialog'
import { exists, readFile, writeFile } from '@tauri-apps/plugin-fs'
import { dump, load } from 'js-yaml'
import {
  closeAllConnections,
  selectNodeForGroup,
} from 'tauri-plugin-mihomo-api'

import {
  createProfile,
  deleteProfile,
  fetchServerLink,
  getNetworkInterfacesInfo,
  getProfiles,
  patchProfile,
  patchProfilesConfig,
  patchClashMode,
  readProfileFile,
  guardState,
  saveProfileFile,
  setGuard,
} from '@/services/cmds'
import { mutate } from '@/services/mutate'
import { revalidateQuery } from '@/services/query-client'
import parseUri from '@/utils/uri-parser'

import { withClaudeProxy } from './claude-code'
import {
  compileWorkspace,
  emptyWorkspace,
  inTailscaleRange,
  noLinkKey,
  readConnection,
  serverConnection,
  targetSource,
  wholeNames,
  wholeServices,
  workspaceDescription,
  workspaceKey,
  type WholeService,
  type Workspace,
} from './model'
import { isWindows } from './platform'
import {
  downloadSubscription,
  parseWireGuard,
  subscriptionKey,
} from './subscription'

const serverExitDescription = 'g-verge:tailscale-exit'

/** macOS numbers utun devices at connect time, so the name is looked up on every save. */
export async function findTailscaleInterface() {
  const interfaces = await getNetworkInterfacesInfo()
  return (
    interfaces.find((item) =>
      item.addr.some((addr) => !!addr.V4 && inTailscaleRange(addr.V4.ip)),
    )?.name ?? null
  )
}

function parseProfile(content: string): Record<string, unknown> {
  let value: unknown
  try {
    value = load(content)
  } catch {
    throw new Error(
      'Не удалось прочитать профиль. Проверь формат YAML в разделе подписок.',
    )
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Нужен профиль в формате Clash/Mihomo.')
  }
  return value as Record<string, unknown>
}

export async function loadWorkspace() {
  const profiles = await getProfiles()
  const managed = profiles.items?.find(
    (item) => item.desc === workspaceDescription,
  )
  const config = managed?.uid
    ? parseProfile(await readProfileFile(managed.uid))
    : null
  const workspace = config?.[workspaceKey] as Workspace | undefined
  if (workspace && workspace.version !== 1)
    throw new Error('Версия правил не поддерживается.')
  return {
    workspace: workspace ?? emptyWorkspace(),
    managedUid: managed?.uid ?? null,
    currentUid: profiles.current,
    sources: await Promise.all(
      (profiles.items ?? [])
        .filter(
          (item) =>
            item.uid &&
            ['remote', 'local'].includes(item.type ?? '') &&
            item.desc !== workspaceDescription,
        )
        .map(async (item) => {
          const viaServer = item.desc === serverExitDescription
          try {
            const content = parseProfile(await readProfileFile(item.uid!))
            const proxies = (
              Array.isArray(content.proxies) ? content.proxies : []
            ) as Record<string, unknown>[]
            return {
              uid: item.uid,
              name: item.name,
              viaServer,
              // The server's ways in are chosen by its mode, not offered as countries.
              nodes: viaServer ? [] : proxies.map((node) => String(node.name)),
              internet:
                viaServer &&
                proxies.some((node) => !inTailscaleRange(String(node.server))),
              subscription: !!content[subscriptionKey],
              empty: !!content[noLinkKey],
              problem: false,
            }
          } catch {
            return {
              uid: item.uid,
              name: item.name,
              viaServer,
              nodes: [],
              internet: false,
              subscription: false,
              empty: false,
              problem: true,
            }
          }
        }),
    ),
  }
}

/** The reason a switch «только через G Verge» could not be turned on; nothing was saved. */
export class WholeOnlyRefused extends Error {
  constructor(
    message: string,
    readonly service: WholeService,
  ) {
    super(message)
  }
}

const guardOn = (state: string) => state === 'on' || state === 'outdated:on'
/** The query that keeps the state of the macOS guard of a service. */
export const guardKey = (service: WholeService) => `${service}-guard`
const askedKey = (service: WholeService) => `g-verge-${service}-only-asked`
export const onlyLabels: Record<WholeService, string> = {
  claude: 'Claude только через G Verge',
  openai: 'ChatGPT и Codex только через G Verge',
}

/**
 * Claude Code takes its proxy from its own settings file, not from the system.
 * `check` only reads; `optional` accepts a computer without Claude Code.
 */
async function syncClaudeCode(
  on: boolean,
  { check = false, optional = false } = {},
) {
  const folder = await join(await homeDir(), '.claude')
  const file = await join(folder, 'settings.json')
  const present = await exists(file)
  if (!present && !on) return
  if (!present && !(await exists(folder))) {
    if (optional) return
    throw new Error(
      'Claude Code на этом компьютере не найден (нет папки .claude). Запусти его один раз или выключи «Claude Code только через G Verge».',
    )
  }
  const updated = withClaudeProxy(
    present ? new TextDecoder().decode(await readFile(file)) : null,
    on,
  )
  if (updated !== null && !check)
    await writeFile(file, new TextEncoder().encode(updated))
}

/** Both halves or none: the system guard stands before the choice is saved and Claude Code's proxy is written. */
async function requireGuard(service: WholeService) {
  const state = await guardState(service)
  if (state === 'unsupported') return
  if (service === 'claude')
    try {
      await syncClaudeCode(true, { check: true, optional: true })
    } catch (error) {
      throw new WholeOnlyRefused(
        `${error instanceof Error ? error.message : ''} Выбор не сохранен.`,
        service,
      )
    }
  if (guardOn(state)) return
  const reason = await setGuard(service, true).catch(String)
  await revalidateQuery(guardKey(service))
  if (reason === 'on') return
  const label = onlyLabels[service]
  throw new WholeOnlyRefused(
    `${
      reason === 'canceled'
        ? `Пароль Mac не введен, поэтому «${label}» не включен.`
        : reason === 'foreign'
          ? service === 'openai'
            ? `«${label}» не включен: в папке /etc/resolver уже есть чужая настройка для сайтов OpenAI. Убери ее и повтори.`
            : `«${label}» не включен: другая программа заменила системные правила фильтра macOS. Выключи ее защиту от утечек и повтори.`
          : `«${label}» не включен: запрет в macOS не встал. Повтори еще раз.`
    } Выбор не сохранен.`,
    service,
  )
}

const reconciled = new Set<WholeService>()
/**
 * Once per launch for each service: a computer where only one half is on gets both. The password is asked
 * a single time; after a refusal the page shows the state and a button instead.
 * Returns the choices that were changed here.
 */
export async function reconcileWholeOnly(workspace: Workspace) {
  const changed: Partial<Pick<Workspace, WholeService>> = {}
  for (const service of wholeServices) {
    if (reconciled.has(service)) continue
    reconciled.add(service)
    const choice = workspace[service]
    if (!choice) continue
    const state = await guardState(service)
    if (state === 'unsupported') continue
    if (!choice.code) {
      if (guardOn(state)) changed[service] = { ...choice, code: true }
      continue
    }
    if (guardOn(state)) {
      // Claude Code may have been installed since the choice was saved.
      if (service === 'claude') await syncClaudeCode(true, { optional: true })
    } else if (!localStorage.getItem(askedKey(service))) {
      localStorage.setItem(askedKey(service), '1')
      await setGuard(service, true)
        .catch(() => undefined)
        .finally(() => revalidateQuery(guardKey(service)))
    }
  }
  if (Object.keys(changed).length === 0) return
  await applyWorkspace({ ...workspace, ...changed })
  return changed
}

/** `wasOnly` tells which switches the saved choice had on, so turning one off lifts its system guard too. */
export async function applyWorkspace(
  workspace: Workspace,
  wasOnly: Partial<Record<WholeService, boolean>> = {},
) {
  return mutate(
    async () => {
      const code = !!workspace.claude?.code
      for (const service of wholeServices)
        if (workspace[service]?.code) await requireGuard(service)
      const before = await getProfiles()
      const sources = before.items ?? []
      const tailscale = await findTailscaleInterface()
      const connections = await Promise.all(
        workspace.sourceIds.map(async (id) => {
          const item = sources.find((source) => source.uid === id)
          if (!item)
            throw new Error(
              'Одно из подключений удалено. Выбери доступные подключения.',
            )
          const connection = readConnection(
            id,
            item.name ?? 'Подключение',
            parseProfile(await readProfileFile(id)),
          )
          if (item.desc !== serverExitDescription) return connection
          const used = [
            workspace.defaultTarget,
            ...wholeServices.flatMap(
              (service) => workspace[service]?.target ?? [],
            ),
            ...workspace.routes
              .filter((route) => route.enabled)
              .map((route) => route.target),
            ...(workspace.siteLists ?? []).map((list) => list.target),
            ...Object.values(workspace.chains ?? {}),
          ].some((target) => targetSource(target) === id)
          const mode = workspace.chains?.[id]
            ? 'vpn'
            : (workspace.serverModes?.[id] ?? 'auto')
          try {
            return serverConnection(connection, mode, tailscale)
          } catch (error) {
            if (used) throw error
            // Nothing uses the server now, so it waits without a way in instead of blocking the save.
            return { ...connection, proxies: [] }
          }
        }),
      )
      const config = compileWorkspace(workspace, connections)
      const content = dump(config, { noRefs: true, lineWidth: -1 })
      let managed = sources.find((item) => item.desc === workspaceDescription)
      if (managed?.uid) {
        if (!(await saveProfileFile(managed.uid, content))) {
          throw new Error(
            'Движок не принял правила. Прежняя конфигурация сохранена.',
          )
        }
      } else {
        await createProfile(
          {
            type: 'local',
            name: 'Мои подключения',
            desc: workspaceDescription,
          },
          content,
        )
        const after = await getProfiles()
        managed = after.items?.find(
          (item) => item.desc === workspaceDescription,
        )
      }
      if (!managed?.uid)
        throw new Error('Не удалось создать профиль. Повтори применение.')
      const outcome = await patchProfilesConfig({ current: managed.uid })
      if (outcome.status !== 'valid') {
        throw new Error(
          'Правила сохранены, но не включены. Проверь профиль в разделе подписок.',
        )
      }
      await patchClashMode('rule')
      for (const [sourceId, server] of Object.entries(
        workspace.serverDefaults ?? {},
      )) {
        // A replaced link may no longer have this country; the group then starts with the first one.
        const connection = connections.find((item) => item.id === sourceId)
        if (!connection?.proxies.some((node) => node.name === server)) continue
        await selectNodeForGroup(
          `connection-${sourceId}`,
          `connection-${sourceId}/${server}`,
        )
      }
      // Open connections keep their old route; programs reconnect through the new one.
      await closeAllConnections().catch(() => undefined)
      // Only after the core opened the port: an earlier write would leave Claude Code without a way out.
      const guard = await guardState('claude')
      try {
        await syncClaudeCode(code, { optional: guard !== 'unsupported' })
      } catch (error) {
        if (code)
          throw new Error(
            `Выбор сохранен, но настройка Claude Code не записана. ${error instanceof Error ? error.message : ''}`,
            { cause: error },
          )
      }
      for (const service of wholeServices) {
        if (!wasOnly[service] || workspace[service]?.code) continue
        const state = service === 'claude' ? guard : await guardState(service)
        if (!guardOn(state)) continue
        const left = await setGuard(service, false).catch(String)
        await revalidateQuery(guardKey(service))
        if (!left.endsWith('off'))
          throw new Error(
            `Выбор сохранен, но запрет в macOS не снят. Нажми «Снять запрет» ниже, в блоке «${wholeNames[service]}».`,
          )
      }
      return managed.uid
    },
    {
      id: 'personal-routing-workspace',
      errorNotice: false,
      revalidate: [
        ['getProfiles'],
        ['personal-routing-workspace'],
        ['getRuntimeConfig'],
        ['personal-routing-extras'],
      ],
    },
  )
}

export async function addTunnel(name: string, proxy: Record<string, unknown>) {
  return mutate(
    () =>
      createProfile(
        {
          type: 'local',
          name,
          desc: `g-verge:connection:${String(proxy.type)}`,
        },
        dump({ proxies: [{ ...proxy, name }], rules: ['MATCH,DIRECT'] }),
      ),
    {
      id: 'personal-routing-workspace',
      errorNotice: false,
      revalidate: [['getProfiles'], ['personal-routing-workspace']],
    },
  )
}

export async function addServerExit(name: string, host: string, port: number) {
  return mutate(
    () =>
      createProfile(
        { type: 'local', name, desc: serverExitDescription },
        dump({
          proxies: [{ name, type: 'socks5', server: host, port, udp: true }],
          rules: ['MATCH,DIRECT'],
        }),
      ),
    {
      id: 'personal-routing-workspace',
      errorNotice: false,
      revalidate: [['getProfiles'], ['personal-routing-workspace']],
    },
  )
}

const internetNodeName = 'Через интернет'

function withTimeout<T>(work: Promise<T>, ms: number, message: string) {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms)
    }),
  ]).finally(() => clearTimeout(timer))
}

async function saveServerEntry(uid: string, entry: object) {
  const content = parseProfile(await readProfileFile(uid))
  const proxies = (content.proxies ?? []) as Record<string, unknown>[]
  const tailscale = proxies.filter((node) =>
    inTailscaleRange(String(node.server)),
  )
  if (!tailscale.length) throw new Error('Не удалось прочитать сервер.')
  const updated = dump(
    {
      ...content,
      proxies: [...tailscale, { ...entry, name: internetNodeName }],
    },
    { noRefs: true, lineWidth: -1 },
  )
  if (!(await saveProfileFile(uid, updated)))
    throw new Error('Не удалось сохранить данные входа. Прежние остались.')
}

/**
 * The server hands its public entry link to devices in the owner's Tailscale network
 * (server/tailscale-exit/link-server.py), so the owner never copies it by hand.
 */
export async function fetchServerEntry(uid: string) {
  const content = parseProfile(await readProfileFile(uid))
  const host = ((content.proxies ?? []) as Record<string, unknown>[])
    .map((node) => String(node.server))
    .find(inTailscaleRange)
  if (!host) throw new Error('Не удалось прочитать сервер.')
  // Outside the queue of changes: a slow server must not hold up other saves.
  const link = await withTimeout(
    fetchServerLink(host),
    20_000,
    'Сервер не ответил. Проверь, что Tailscale включен, и повтори.',
  )
  await withTimeout(
    mutate(() => saveServerEntry(uid, parseUri(link)), vpnRevalidate),
    60_000,
    'Данные получены, но сохранить их не вышло: G Verge занята. Перезапусти G Verge и повтори.',
  )
}

/** Renames the server and, with a pasted link, replaces only its way in through the internet. */
export async function editServer(uid: string, name: string, link: string) {
  return mutate(async () => {
    await checkVpnName(name, uid)
    if (link.trim()) await saveServerEntry(uid, parseUri(link.trim()))
    await patchProfile(uid, { name: name.trim() })
  }, vpnRevalidate)
}

export async function removeConnection(uid: string, workspace: Workspace) {
  const used = [
    workspace.defaultTarget,
    ...wholeServices.flatMap((service) => workspace[service]?.target ?? []),
    ...workspace.routes.map((route) => route.target),
    ...(workspace.siteLists ?? []).map((list) => list.target),
  ].some((target) => targetSource(target) === uid)
  if (used)
    throw new Error(
      'Это подключение выбрано для программ или сайтов. Сначала выбери для них другое и сохрани выбор.',
    )
  if (
    Object.values(workspace.chains ?? {}).some(
      (via) => targetSource(via) === uid,
    )
  )
    throw new Error(
      'Через это подключение работает другой VPN. Сначала выбери для него «Напрямую» и сохрани выбор.',
    )
  return mutate(() => deleteProfile(uid), {
    id: 'personal-routing-workspace',
    errorNotice: false,
    revalidate: [['getProfiles'], ['personal-routing-workspace']],
  })
}

export async function chooseApplication() {
  const selection = await open({
    title: isWindows ? 'Выбери файл программы' : 'Выбери приложение Mac',
    defaultPath: isWindows ? 'C:\\Program Files' : '/Applications',
    multiple: false,
    directory: false,
    filters: [{ name: 'Программы', extensions: [isWindows ? 'exe' : 'app'] }],
  })
  return typeof selection === 'string' ? selection : null
}

/** VPN services that hand out WireGuard give a .conf file instead of a link. */
export async function chooseWireGuardFile() {
  const selection = await open({
    title: 'Выбери файл WireGuard',
    multiple: false,
    directory: false,
    filters: [{ name: 'WireGuard', extensions: ['conf'] }],
  })
  if (typeof selection !== 'string') return null
  return {
    name: selection
      .split(/[/\\]/)
      .pop()!
      .replace(/\.conf$/i, ''),
    text: new TextDecoder().decode(await readFile(selection)),
  }
}

const vpnRevalidate = {
  id: 'personal-routing-workspace',
  errorNotice: false,
  revalidate: [['getProfiles'], ['personal-routing-workspace']],
} as const

async function checkVpnName(name: string, except?: string) {
  if (!name.trim())
    throw new Error('Укажи название, чтобы отличать этот VPN от остальных.')
  const existing = await getProfiles()
  if (
    existing.items?.some(
      (item) =>
        item.uid !== except &&
        item.name?.trim().toLowerCase() === name.trim().toLowerCase(),
    )
  )
    throw new Error(
      'VPN с таким названием уже добавлен. Обнови его в списке или укажи другое название.',
    )
}

/** Downloads or parses the link before anything is saved, so a bad link never replaces a working one. */
async function vpnFile(name: string, link: string) {
  const value = link.trim()
  const subscription = /^https?:\/\//i.test(value)
  const config = subscription
    ? await downloadSubscription(value)
    : /^\s*\[interface\]/im.test(value)
      ? { proxies: [{ ...parseWireGuard(value), name: name.trim() }] }
      : { proxies: [parseUri(value)] }
  readConnection('new', name, config)
  return dump(
    {
      ...config,
      ...(subscription ? { [subscriptionKey]: { url: value } } : {}),
      rules: ['MATCH,DIRECT'],
    },
    { noRefs: true, lineWidth: -1 },
  )
}

export async function importPersonalVpn(name: string, link: string) {
  return mutate(async () => {
    await checkVpnName(name)
    await createProfile(
      { type: 'local', name: name.trim(), desc: 'g-verge:vpn' },
      await vpnFile(name, link),
    )
  }, vpnRevalidate)
}

/** Keeps the VPN's place, so programs and sites that chose it work again with the new link. */
export async function editPersonalVpn(uid: string, name: string, link: string) {
  return mutate(async () => {
    await checkVpnName(name, uid)
    if (link.trim() && !(await saveProfileFile(uid, await vpnFile(name, link))))
      throw new Error('Не удалось сохранить новую ссылку. Прежняя осталась.')
    await patchProfile(uid, { name: name.trim() })
  }, vpnRevalidate)
}

/** Programs that chose this VPN stay without internet until a new link is put in its place. */
export async function clearPersonalVpn(uid: string) {
  return mutate(async () => {
    if (
      !(await saveProfileFile(
        uid,
        dump({ [noLinkKey]: true, proxies: [], rules: ['MATCH,DIRECT'] }),
      ))
    )
      throw new Error('Не удалось удалить ссылку. Повтори позже.')
  }, vpnRevalidate)
}

export async function refreshPersonalVpn(uid: string) {
  return mutate(
    async () => {
      const old = parseProfile(await readProfileFile(uid))
      const source = old[subscriptionKey] as { url?: string } | undefined
      if (!source?.url)
        throw new Error('У этого подключения нет ссылки для обновления.')
      const config = await downloadSubscription(source.url)
      readConnection(uid, 'VPN', config)
      if (
        !(await saveProfileFile(
          uid,
          dump(
            { ...config, [subscriptionKey]: source, rules: ['MATCH,DIRECT'] },
            { noRefs: true, lineWidth: -1 },
          ),
        ))
      ) {
        throw new Error(
          'Не удалось обновить VPN. Прежний список стран сохранен.',
        )
      }
    },
    {
      id: 'personal-routing-workspace',
      errorNotice: false,
      revalidate: [['getProfiles'], ['personal-routing-workspace']],
    },
  )
}
