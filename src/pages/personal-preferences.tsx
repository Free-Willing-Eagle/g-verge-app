import {
  Alert,
  Box,
  Button,
  Divider,
  FormControlLabel,
  LinearProgress,
  Link,
  Stack,
  Switch,
  Typography,
} from '@mui/material'
import { useState } from 'react'

import { BasePage } from '@/components/base'
import { useAppUpdate } from '@/hooks/use-app-update'
import { useRoutingWorkspace } from '@/hooks/use-routing-workspace'
import { useVerge } from '@/hooks/use-verge'
import { installUpdate, restartApp } from '@/services/cmds'
import { deviceOs, isWindows } from '@/services/routing/platform'
import { openExternalUrl } from '@/utils/open-external-url'
import { version } from '@root/package.json'

function AppUpdate() {
  const { data: update, error, isFetching, refetch } = useAppUpdate()
  const [progress, setProgress] = useState<number | null>(null)
  const [failure, setFailure] = useState('')
  const install = async () => {
    if (!update) return
    setFailure('')
    setProgress(0)
    let total = 0
    let received = 0
    try {
      const outcome = await installUpdate(update.version, (event) => {
        if (event.event === 'Started') total = event.data.contentLength ?? 0
        if (event.event === 'Progress') {
          received += event.data.chunkLength
          if (total) setProgress(Math.min(100, (received / total) * 100))
        }
      })
      if (outcome === 'installed') await restartApp()
      // A newer version appeared while this one was downloading; it is offered instead.
      else if (outcome === 'update_changed') await refetch()
    } catch {
      setFailure(
        isWindows
          ? 'Не удалось установить обновление. Проверь интернет и повтори.'
          : 'Не удалось установить обновление. Проверь, что G Verge лежит в папке «Программы», и повтори.',
      )
    } finally {
      setProgress(null)
    }
  }
  return (
    <Box>
      <Typography variant="h6" component="h2">
        Обновление G Verge
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
        Установлена версия {version}.{' '}
        {isFetching
          ? 'Проверяю, есть ли новая…'
          : error
            ? 'Не удалось проверить обновления. Проверь интернет и повтори.'
            : update
              ? `Вышла версия ${update.version}.`
              : 'Это последняя версия.'}
      </Typography>
      {failure && (
        <Alert severity="error" sx={{ mt: 2 }}>
          {failure}
        </Alert>
      )}
      {progress !== null ? (
        <Stack spacing={1} sx={{ mt: 2, maxWidth: 440 }}>
          <LinearProgress
            variant={progress ? 'determinate' : 'indeterminate'}
            value={progress}
          />
          <Typography variant="body2" color="text.secondary">
            Скачиваю обновление. Потом G Verge сама перезапустится.
            {isWindows ? ' Если Windows спросит разрешение, ответь «Да».' : ''}
          </Typography>
        </Stack>
      ) : update ? (
        <Stack spacing={1} sx={{ mt: 2, alignItems: 'flex-start' }}>
          <Button variant="contained" onClick={() => void install()}>
            Обновить до {update.version}
          </Button>
          <Typography variant="body2" color="text.secondary">
            VPN, выбор программ и сайтов сохранятся.
          </Typography>
        </Stack>
      ) : (
        <Button
          sx={{ mt: 1 }}
          disabled={isFetching}
          onClick={() => void refetch()}
        >
          Проверить еще раз
        </Button>
      )}
    </Box>
  )
}

export default function PersonalPreferencesPage() {
  const { verge, patchVerge } = useVerge()
  const { data, loadError, isPending } = useRoutingWorkspace()
  const [error, setError] = useState('')
  return (
    <BasePage title="Настройки">
      <Stack spacing={3} sx={{ maxWidth: 900, mx: 'auto', pb: 4 }}>
        {error && <Alert severity="error">{error}</Alert>}
        {isPending && <Typography>Загружаю настройки…</Typography>}
        {loadError && (
          <Alert severity="error">
            Не удалось загрузить подключения. Перезапусти G Verge и повтори.
          </Alert>
        )}
        <Typography variant="body2" color="text.secondary">
          G Verge включается и выключается кнопкой слева, она видна в любом
          разделе.{' '}
          {isWindows
            ? 'При первом включении Windows может спросить разрешение, ответь «Да».'
            : 'При первом включении macOS попросит пароль администратора. Вводи его только в системном окне macOS.'}
        </Typography>
        <Divider />
        <AppUpdate />
        <Divider />
        <Box>
          <Typography variant="h6" component="h2">
            {isWindows ? 'Запуск вместе с Windows' : 'Запуск вместе с Mac'}
          </Typography>
          <FormControlLabel
            label={`Открывать G Verge после входа в ${isWindows ? 'Windows' : 'Mac'}`}
            control={
              <Switch
                checked={verge?.enable_auto_launch ?? false}
                onChange={async (e) => {
                  try {
                    await patchVerge({ enable_auto_launch: e.target.checked })
                  } catch {
                    setError('Не удалось изменить автозапуск. Повтори позже.')
                  }
                }}
              />
            }
          />
          <Typography variant="body2" color="text.secondary">
            Это открывает приложение. Включение выбранных подключений зависит от
            сохраненного состояния G Verge.
          </Typography>
        </Box>
        <Box>
          <Typography variant="h6" component="h2">
            Внешний вид
          </Typography>
          <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
            {[
              ['system', `Как в ${deviceOs}`],
              ['light', 'Светлый'],
              ['dark', 'Темный'],
            ].map(([mode, label]) => (
              <Button
                key={mode}
                variant={verge?.theme_mode === mode ? 'contained' : 'outlined'}
                onClick={async () => {
                  try {
                    await patchVerge({ theme_mode: mode })
                  } catch {
                    setError('Не удалось изменить оформление. Повтори позже.')
                  }
                }}
              >
                {label}
              </Button>
            ))}
          </Stack>
        </Box>
        <Divider />
        <Box>
          <Typography variant="h6" component="h2">
            Где хранятся подключения
          </Typography>
          <Typography
            variant="body2"
            color="text.secondary"
            sx={{ mt: 1, maxWidth: '70ch' }}
          >
            Ссылки VPN и настройки сохраняются на этом компьютере. G Verge не
            отправляет их внешним сервисам для преобразования. При обновлении
            VPN приложение обращается к адресу из твоей подписки.
          </Typography>
        </Box>
        {data && !data.sources.length && (
          <Alert severity="info">
            VPN еще не добавлены. Сначала вставь свою ссылку в разделе «Мои
            VPN».
          </Alert>
        )}
        <Typography variant="caption" color="text.secondary">
          Основано на{' '}
          <Link
            component="button"
            variant="caption"
            onClick={() =>
              void openExternalUrl(
                'https://github.com/clash-verge-rev/clash-verge-rev',
              ).catch(() => undefined)
            }
          >
            Clash Verge Rev
          </Link>
          , лицензия GPL-3.0
        </Typography>
      </Stack>
    </BasePage>
  )
}
