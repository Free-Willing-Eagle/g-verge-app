import {
  Alert,
  Box,
  Button,
  FormControlLabel,
  Switch,
  Typography,
} from '@mui/material'
import { useState } from 'react'

import { guardState, setGuard } from '@/services/cmds'
import { setCacheData, useQuery } from '@/services/query-client'
import type {
  WholeChoice,
  WholeService,
  Workspace,
} from '@/services/routing/model'
import { guardKey, onlyLabels } from '@/services/routing/workspace'

const who: Record<WholeService, string> = {
  claude: 'приложение Claude выйдет',
  openai: 'ChatGPT и Codex выйдут',
}

const problems = (service: WholeService): Record<string, string> => ({
  absent: `Запрет в macOS не включен: без G Verge ${who[service]} в интернет напрямую. Включи запрет, Mac может спросить пароль.`,
  foreign:
    service === 'openai'
      ? 'Запрет в macOS не работает: в папке /etc/resolver уже лежит чужая настройка для сайтов OpenAI. Убери ее и включи запрет снова.'
      : 'Запрет в macOS не работает: другая программа заменила системные правила фильтра. Выключи ее защиту от утечек и включи запрет снова.',
  daemon: 'Mac не запустил сторожа запрета. Включи запрет еще раз.',
  failed: `Запрет в macOS не работает: без G Verge ${who[service]} в интернет напрямую. Включи запрет снова, Mac может спросить пароль.`,
})

const hints: Record<WholeService, { mac: string; other?: string }> = {
  claude: {
    mac: 'Mac не выпустит Claude в интернет мимо G Verge, даже когда она выключена или закрыта и после перезагрузки. Пароль Mac нужен один раз, при первом включении.',
    other:
      'Claude Code и команды, которые он запускает, выходят в интернет только через это подключение. Пока G Verge выключена, Claude Code в интернет не выйдет. Открытый Claude Code после сохранения запусти заново.',
  },
  openai: {
    mac: 'Mac не выпустит ChatGPT и Codex в интернет мимо G Verge, даже когда она выключена или закрыта и после перезагрузки. Пароль Mac нужен один раз, при первом включении. Открытые ChatGPT и Codex после сохранения запусти заново.',
  },
}

const warnings: Record<WholeService, string> = {
  claude:
    'В macOS включен запрет: Claude не выходит в интернет мимо G Verge, хотя здесь это выключено.',
  openai:
    'В macOS включен запрет: ChatGPT и Codex не выходят в интернет мимо G Verge, хотя здесь это выключено.',
}

type Props = {
  service: WholeService
  choice: Workspace[WholeService]
  /** The switch as it stands in the saved choice. */
  saved: boolean
  onChange: (choice: WholeChoice) => void
}

export function WholeOnly({ service, choice, saved, onChange }: Props) {
  const key = guardKey(service)
  const { data } = useQuery({
    queryKey: key,
    queryFn: () => guardState(service),
    refetchInterval: 15000,
  })
  const [busy, setBusy] = useState(false)
  const [refused, setRefused] = useState('')
  if (!data) return null
  const system = data !== 'unsupported'
  const hint = system ? hints[service].mac : hints[service].other
  const state = data.replace('outdated:', '')
  const on = !!choice?.code
  const problem = problems(service)
  const set = async (enabled: boolean) => {
    setBusy(true)
    setRefused('')
    try {
      await setCacheData(key, await setGuard(service, enabled))
    } catch (reason) {
      // Closing the password window is a decision, not a failure.
      if (reason !== 'canceled')
        setRefused(problem[String(reason)] ?? problem.failed)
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
      {choice && hint && (
        <>
          <FormControlLabel
            label={
              system ? onlyLabels[service] : 'Claude Code только через G Verge'
            }
            control={
              <Switch
                checked={on}
                onChange={(_, code) => onChange({ ...choice, code })}
              />
            }
          />
          <Typography variant="body2" color="text.secondary">
            {hint}
          </Typography>
        </>
      )}
      {system && saved && on && state !== 'on' && (
        <Alert
          severity="error"
          sx={{ mt: 1 }}
          action={action('Включить запрет', true)}
        >
          {refused || (problem[state] ?? problem.absent)}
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
          {warnings[service]}{' '}
          {choice
            ? 'Включи переключатель и сохрани выбор'
            : `Выбери подключение для ${service === 'openai' ? 'ChatGPT и Codex' : 'Claude'}`}{' '}
          либо сними запрет.
        </Alert>
      )}
    </Box>
  )
}
