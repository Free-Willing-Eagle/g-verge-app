import { useVerge } from '@/hooks/use-verge'
import type { RoutingState } from '@/services/bindings'
import {
  getRoutingStatus,
  getRuntimeConfig,
  tailscaleTakesDns,
} from '@/services/cmds'
import { useQuery } from '@/services/query-client'
import { findTailscaleInterface } from '@/services/routing/workspace'

const texts: Record<RoutingState, { title: string; detail: string }> = {
  off: { title: 'G Verge выключен', detail: 'Нажми, чтобы включить' },
  on: { title: 'G Verge включен', detail: 'Выбор программ работает' },
  checking: {
    title: 'Проверяю подключение',
    detail: 'Это займет несколько секунд',
  },
  problem: {
    title: 'G Verge не работает',
    detail: 'Пробую подключиться снова',
  },
  failed: {
    title: 'Не удалось подключиться',
    detail: 'Нажми кнопку, чтобы включить заново',
  },
}

/** The app checks the state in the background, so the window and the tray icon read the same answer. */
async function checkRouting() {
  const state = await getRoutingStatus()
  if (state !== 'on') return { state, tailscaleMoved: false, dnsLeak: false }
  const [config, tailscale, dnsLeak] = await Promise.all([
    getRuntimeConfig(),
    findTailscaleInterface().catch(() => null),
    tailscaleTakesDns().catch(() => false),
  ])
  const proxies = (config as { proxies?: Record<string, unknown>[] } | null)
    ?.proxies
  const bound = (proxies ?? [])
    .map((proxy) => proxy['interface-name'])
    .filter((name): name is string => typeof name === 'string')
  return {
    state,
    tailscaleMoved: !!tailscale && bound.some((name) => name !== tailscale),
    dnsLeak,
  }
}

export function useRoutingStatus() {
  const { verge } = useVerge()
  const requested = verge?.enable_tun_mode ?? false
  const { data } = useQuery({
    queryKey: ['personal-routing-status'],
    enabled: requested,
    queryFn: checkRouting,
    refetchInterval: 3000,
    retry: false,
  })
  const state: RoutingState = requested ? (data?.state ?? 'checking') : 'off'
  const extras = state === 'on' && data ? data : null
  return {
    state,
    ...texts[state],
    tailscaleMoved: extras?.tailscaleMoved ?? false,
    dnsLeak: extras?.dnsLeak ?? false,
  }
}
