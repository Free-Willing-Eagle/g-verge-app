import {
  Alert,
  Box,
  Button,
  FormControlLabel,
  Switch,
  Typography,
} from '@mui/material'
import { useState } from 'react'

import { claudeGuardState, setClaudeGuard } from '@/services/cmds'
import { setCacheData, useQuery } from '@/services/query-client'
import type { Workspace } from '@/services/routing/model'

const KEY = 'claude-guard'

const problems: Record<string, string> = {
  absent:
    'Запрет в macOS не включен: без G Verge приложение Claude выйдет в интернет напрямую. Включи запрет, Mac может спросить пароль.',
  foreign:
    'Запрет в macOS не работает: другая программа заменила системные правила фильтра. Выключи ее защиту от утечек и включи запрет снова.',
  daemon: 'Mac не запустил сторожа запрета. Включи запрет еще раз.',
  failed:
    'Запрет в macOS не работает: без G Verge приложение Claude выйдет в интернет напрямую. Включи запрет снова, Mac может спросить пароль.',
}

type Props = {
  claude: Workspace['claude']
  /** The switch as it stands in the saved choice. */
  saved: boolean
  onChange: (code: boolean) => void
}

export function ClaudeOnly({ claude, saved, onChange }: Props) {
  const { data } = useQuery({
    queryKey: KEY,
    queryFn: claudeGuardState,
    refetchInterval: 15000,
  })
  const [busy, setBusy] = useState(false)
  const [refused, setRefused] = useState('')
  if (!data) return null
  const system = data !== 'unsupported'
  const state = data.replace('outdated:', '')
  const on = !!claude?.code
  const set = async (enabled: boolean) => {
    setBusy(true)
    setRefused('')
    try {
      await setCacheData(KEY, await setClaudeGuard(enabled))
    } catch (reason) {
      // Closing the password window is a decision, not a failure.
      if (reason !== 'canceled')
        setRefused(problems[String(reason)] ?? problems.failed)
    } finally {
      setBusy(false)
    }
  }
  const action = (label: string, enabled: boolean) => (
    <Button color="inherit" disabled={busy} onClick={() => set(enabled)}>
      {label}
    </Button>
  )
  return (
    <Box sx={{ mt: 1 }}>
      {claude && (
        <>
          <FormControlLabel
            label={
              system
                ? 'Claude только через G Verge'
                : 'Claude Code только через G Verge'
            }
            control={
              <Switch checked={on} onChange={(_, code) => onChange(code)} />
            }
          />
          <Typography variant="body2" color="text.secondary">
            {system
              ? 'Mac не выпустит Claude в интернет мимо G Verge, даже когда она выключена или закрыта и после перезагрузки. Пароль Mac нужен один раз, при первом включении.'
              : 'Claude Code и команды, которые он запускает, выходят в интернет только через это подключение. Пока G Verge выключена, Claude Code в интернет не выйдет. Открытый Claude Code после сохранения запусти заново.'}
          </Typography>
        </>
      )}
      {system && saved && on && state !== 'on' && (
        <Alert
          severity="error"
          sx={{ mt: 1 }}
          action={action('Включить запрет', true)}
        >
          {refused || (problems[state] ?? problems.absent)}
        </Alert>
      )}
      {saved && on && data === 'outdated:on' && (
        <Alert severity="info" sx={{ mt: 1 }} action={action('Обновить', true)}>
          Запрет в macOS поставлен прошлой версией G Verge и работает по ее
          списку адресов. Обнови его, Mac спросит пароль.
        </Alert>
      )}
      {!saved && !on && state === 'on' && (
        <Alert
          severity="warning"
          sx={{ mt: 1 }}
          action={action('Снять запрет', false)}
        >
          В macOS включен запрет: Claude не выходит в интернет мимо G Verge,
          хотя здесь это выключено.{' '}
          {claude
            ? 'Включи переключатель и сохрани выбор'
            : 'Выбери подключение для Claude'}{' '}
          либо сними запрет.
        </Alert>
      )}
    </Box>
  )
}
