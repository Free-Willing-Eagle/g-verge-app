import { claudePort } from './model'

const proxy = `http://127.0.0.1:${claudePort}`
// curl reads only the lowercase name for plain HTTP, so both spellings are written.
const proxyKeys = ['HTTPS_PROXY', 'HTTP_PROXY', 'https_proxy', 'http_proxy']
const directKeys = ['NO_PROXY', 'no_proxy']
// This computer, the home network and Tailscale are out of reach for a VPN server.
const direct =
  'localhost,127.0.0.1,::1,.local,.ts.net,100.64.0.0/10,192.168.0.0/16,10.0.0.0/8,172.16.0.0/12'

/**
 * Claude Code's settings file with or without the proxy that leads to the port for Claude.
 * Returns null when the file already matches; values the owner set himself are never replaced.
 */
export function withClaudeProxy(text: string | null, on: boolean) {
  let settings: Record<string, unknown> | null
  try {
    settings = text?.trim() ? JSON.parse(text) : {}
  } catch {
    settings = null
  }
  const env = settings?.env ?? {}
  if (
    !settings ||
    typeof settings !== 'object' ||
    Array.isArray(settings) ||
    typeof env !== 'object' ||
    env === null ||
    Array.isArray(env)
  )
    throw new Error(
      'Не удалось прочитать файл настроек Claude Code (settings.json в папке .claude). G Verge его не менял.',
    )
  const next = { ...(env as Record<string, unknown>) }
  if (on) {
    if (proxyKeys.some((key) => key in next && next[key] !== proxy))
      throw new Error(
        'В настройках Claude Code (файл settings.json в папке .claude) уже указан другой прокси, G Verge его не меняет. Убери его или выключи переключатель «только через G Verge».',
      )
    for (const key of proxyKeys) next[key] = proxy
    for (const key of directKeys) next[key] ??= direct
  } else {
    for (const key of proxyKeys) if (next[key] === proxy) delete next[key]
    for (const key of directKeys) if (next[key] === direct) delete next[key]
  }
  const { env: _, ...rest } = settings
  // Spreading over the file keeps `env` where the owner has it.
  const updated = Object.keys(next).length ? { ...settings, env: next } : rest
  if (JSON.stringify(updated) === JSON.stringify(settings)) return null
  return `${JSON.stringify(updated, null, 2)}\n`
}
