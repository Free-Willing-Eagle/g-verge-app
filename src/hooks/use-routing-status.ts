import type { RoutingState } from '@/services/bindings'
import {
  foreignTunnel,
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

/** Only for the hints under the button; the color never depends on them. */
async function checkExtras() {
  const [config, tailscale, dnsLeak] = await Promise.all([
    getRuntimeConfig().catch(() => null),
    findTailscaleInterface().catch(() => null),
    tailscaleTakesDns().catch(() => false),
  ])
  const proxies = (config as { proxies?: Record<string, unknown>[] } | null)
    ?.proxies
  const bound = (proxies ?? [])
    .map((proxy) => proxy['interface-name'])
    .filter((name): name is string => typeof name === 'string')
  return {
    tailscaleMoved: !!tailscale && bound.some((name) => name !== tailscale),
    dnsLeak,
  }
}

/**
 * The app decides the state and pushes every change to the tray and to this window at once
 * (verge://routing-status-changed), so the window shows exactly what the tray icon shows.
 */
export function useRoutingStatus() {
  const { data: state = 'off' } = useQuery({
    queryKey: ['routing-status'],
    queryFn: getRoutingStatus,
    // Only a safety net for a missed event, e.g. while the window was hidden.
    refetchInterval: 5000,
    refetchOnWindowFocus: true,
  })
  const { data: extras } = useQuery({
    queryKey: ['personal-routing-extras'],
    enabled: state === 'on',
    queryFn: checkExtras,
    refetchInterval: 5000,
    retry: false,
  })
  // Also while connecting or failing: another VPN is then the likely reason.
  const { data: foreign } = useQuery({
    queryKey: ['foreign-tunnel'],
    enabled: state !== 'off',
    queryFn: foreignTunnel,
    refetchInterval: 5000,
    retry: false,
  })
  return {
    state,
    ...texts[state],
    foreign: state === 'off' ? null : (foreign ?? null),
    tailscaleMoved: state === 'on' && !!extras?.tailscaleMoved,
    dnsLeak: state === 'on' && !!extras?.dnsLeak,
  }
}
