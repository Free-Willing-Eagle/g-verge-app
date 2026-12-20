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

const KEY = 'claude-guard'

const problems: Record<string, string> = {
  foreign:
    'Запрет не работает: другая программа заменила системные правила фильтра macOS. Выключи ее защиту от утечек и включи запрет снова.',
  daemon: 'Mac не запустил сторожа запрета. Включи запрет еще раз.',
  failed: 'Запрет не работает. Включи его снова, Mac спросит пароль.',
}

export function ClaudeGuard() {
  const { data = 'unsupported' } = useQuery({
    queryKey: KEY,
    queryFn: claudeGuardState,
    refetchInterval: 15000,
  })
  const [busy, setBusy] = useState(false)
  const [refused, setRefused] = useState('')
  if (data === 'unsupported') return null
  const outdated = data.startsWith('outdated:')
  const state = data.replace('outdated:', '')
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
  const problem = refused || problems[state]
  return (
    <Box sx={{ mt: 1 }}>
      <FormControlLabel
        label="Запрет на выход Claude мимо G Verge"
        control={
          <Switch
            checked={state === 'on'}
            disabled={busy}
            onChange={(_, enabled) => set(enabled)}
          />
        }
      />
      <Typography variant="body2" color="text.secondary">
        Сам Mac перестает пускать программы и браузеры к серверам Anthropic
        напрямую. Запрет действует, когда G Verge выключена или закрыта, и после
        перезагрузки. Остальной интернет он не трогает. Пока запрет включен,
        Claude работает только через VPN или свой сервер в G Verge. Пароль Mac
        нужен один раз, при первом включении.
      </Typography>
      {problem && (
        <Alert severity="warning" sx={{ mt: 1 }}>
          {problem}
        </Alert>
      )}
      {outdated && state === 'on' && (
        <Alert
          severity="info"
          sx={{ mt: 1 }}
          action={
            <Button color="inherit" disabled={busy} onClick={() => set(true)}>
              Обновить
            </Button>
          }
        >
          Запрет поставлен прошлой версией G Verge и работает по ее списку
          адресов. Обнови его, Mac спросит пароль.
        </Alert>
      )}
    </Box>
  )
}
