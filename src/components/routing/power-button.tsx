import { PowerSettingsNewRounded } from '@mui/icons-material'
import {
  Box,
  Button,
  ButtonBase,
  CircularProgress,
  Tooltip,
  Typography,
} from '@mui/material'
import { useEffect, useEffectEvent, useState } from 'react'

import { useRoutingStatus } from '@/hooks/use-routing-status'
import { useRoutingWorkspace } from '@/hooks/use-routing-workspace'
import { useVerge } from '@/hooks/use-verge'
import type { RoutingState } from '@/services/bindings'
import { setRoutingEnabled, stopTailscaleDns } from '@/services/cmds'
import { revalidateQuery } from '@/services/query-client'
import { deviceOs } from '@/services/routing/platform'

// Same colors as the tray icons in src-tauri/icons/tray-status-*.png.
const colors: Record<RoutingState, string> = {
  on: '#2e7d32',
  off: '#757575',
  checking: '#ed6c02',
  problem: '#ed6c02',
  failed: '#c62828',
}

type Action = 'on' | 'off' | 'dns'

const actionLabels: Record<Action, string> = {
  on: 'Включаю…',
  off: 'Выключаю…',
  dns: 'Исправляю DNS…',
}

export function PowerButton({ compact }: { compact: boolean }) {
  const { mutateVerge } = useVerge()
  const { save, dirty, data } = useRoutingWorkspace()
  const status = useRoutingStatus()
  const [action, setAction] = useState<Action | null>(null)
  const [error, setError] = useState('')
  const busy = action !== null

  const turnOn = async () => {
    if (dirty)
      throw new Error(
        'Есть несохраненный выбор. Нажми «Сохранить выбор», затем включи G Verge.',
      )
    if (!data?.sources.length)
      throw new Error('Сначала добавь VPN в разделе «Мои VPN».')
    if (!(await save()))
      throw new Error('Выбор не сохранился. Ошибка показана в «Программах».')
    await setRoutingEnabled(true)
  }

  const toggle = async () => {
    const wasOn = status.state === 'on'
    setAction(wasOn ? 'off' : 'on')
    setError('')
    try {
      if (wasOn) await setRoutingEnabled(false)
      else await turnOn()
    } catch (failure) {
      // The app rolls a failed switch-on back itself and explains why in the error text.
      setError(
        typeof failure === 'string'
          ? failure
          : failure instanceof Error && failure.message
            ? failure.message
            : 'Не удалось переключить G Verge. Повтори через несколько секунд.',
      )
    } finally {
      mutateVerge()
      setAction(null)
    }
  }

  // Tailscale gets a new device name after a restart; re-saving rebinds the server exit to it.
  const fixDns = async () => {
    setAction('dns')
    setError('')
    try {
      await stopTailscaleDns()
      await revalidateQuery(['personal-routing-extras'])
    } catch {
      setError(
        'Не удалось исправить DNS. Открой Tailscale и выключи «Use Tailscale DNS settings».',
      )
    } finally {
      setAction(null)
    }
  }

  const rebind = useEffectEvent(() => {
    if (!busy && !dirty) void save()
  })
  useEffect(() => {
    if (status.tailscaleMoved) rebind()
  }, [status.tailscaleMoved])

  // The color is always the app's own state, the same one the tray icon shows.
  const color = colors[status.state]
  const label = action
    ? actionLabels[action]
    : status.state === 'on'
      ? 'Выключить G Verge'
      : 'Включить G Verge'

  return (
    <Box sx={{ px: compact ? 1 : 2, pb: 2 }}>
      <Tooltip
        title={compact ? error || `${status.title}. ${label}` : ''}
        placement="right"
      >
        <ButtonBase
          onClick={() => void toggle()}
          disabled={busy}
          aria-label={label}
          sx={{
            width: '100%',
            borderRadius: 3,
            p: compact ? 1 : 1.25,
            gap: 1.25,
            justifyContent: compact ? 'center' : 'flex-start',
            color: '#fff',
            bgcolor: color,
            transition: 'background-color 0.2s, filter 0.2s',
            '&:hover': { filter: 'brightness(1.1)' },
          }}
        >
          {busy ? (
            <CircularProgress size={26} sx={{ color: '#fff', flexShrink: 0 }} />
          ) : (
            <PowerSettingsNewRounded sx={{ fontSize: 26, flexShrink: 0 }} />
          )}
          {!compact && (
            <Box sx={{ textAlign: 'left', minWidth: 0 }}>
              <Typography
                sx={{ fontWeight: 700, fontSize: 15, lineHeight: 1.25 }}
              >
                {busy ? label : status.title}
              </Typography>
              <Typography
                variant="caption"
                sx={{ display: 'block', lineHeight: 1.3, opacity: 0.9 }}
              >
                {action === 'on'
                  ? `Может появиться запрос ${deviceOs}`
                  : busy
                    ? 'Это займет несколько секунд'
                    : status.detail}
              </Typography>
            </Box>
          )}
        </ButtonBase>
      </Tooltip>
      {status.dnsLeak && !compact && (
        <Box role="alert" sx={{ mt: 1 }}>
          <Typography
            variant="caption"
            sx={{ display: 'block', color: 'warning.main' }}
          >
            Tailscale перехватывает DNS: провайдер видит, какие сайты ты
            открываешь.
          </Typography>
          <Button
            size="small"
            color="warning"
            disabled={busy}
            onClick={() => void fixDns()}
          >
            Исправить
          </Button>
        </Box>
      )}
      {error && !compact && (
        <Typography
          variant="caption"
          role="alert"
          sx={{ display: 'block', mt: 1, color: 'error.main' }}
        >
          {error}
        </Typography>
      )}
    </Box>
  )
}
