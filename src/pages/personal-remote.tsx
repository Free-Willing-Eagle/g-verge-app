import {
  Alert,
  Box,
  Button,
  Divider,
  FormControlLabel,
  Link,
  Stack,
  Switch,
  Typography,
} from '@mui/material'
import { useState } from 'react'
import { Link as RouterLink } from 'react-router'

import { BasePage } from '@/components/base'
import { useRoutingWorkspace } from '@/hooks/use-routing-workspace'
import { openRemoteApplication } from '@/services/cmds'

export default function PersonalRemotePage() {
  const { draft, change, save, busy, error, message } = useRoutingWorkspace()
  const [openError, setOpenError] = useState('')
  const open = async (app: 'tailscale' | 'windows') => {
    try {
      await openRemoteApplication(app)
    } catch {
      setOpenError(
        'Не удалось открыть приложение. Проверь, установлено ли оно на Mac.',
      )
    }
  }
  return (
    <BasePage
      title="Удаленные компьютеры"
      header={
        <Button variant="contained" onClick={() => void save()} disabled={busy}>
          Сохранить выбор
        </Button>
      }
    >
      <Stack spacing={3} sx={{ maxWidth: 900, mx: 'auto', pb: 4 }}>
        {error && <Alert severity="error">{error}</Alert>}
        {message && <Alert severity="success">{message}</Alert>}
        {openError && <Alert severity="error">{openError}</Alert>}
        <Box>
          <Typography variant="h6" component="h2">
            Подключение через Tailscale
          </Typography>
          <Typography sx={{ mt: 1, maxWidth: '70ch' }}>
            Tailscale связывает твой Mac с удаленными компьютерами. Для обычного
            доступа к рабочему столу его достаточно оставить включенным.
          </Typography>
          <Button
            variant="outlined"
            sx={{ mt: 2 }}
            onClick={() => void open('tailscale')}
          >
            Открыть Tailscale
          </Button>
        </Box>
        <Box>
          <Typography variant="h6" component="h2">
            Рабочий стол другого компьютера
          </Typography>
          <Typography sx={{ mt: 1, maxWidth: '70ch' }}>
            Windows App показывает экран удаленного компьютера и позволяет
            работать на нем. Сначала подключи Tailscale, затем открой нужный
            компьютер в Windows App.
          </Typography>
          <Button
            variant="outlined"
            sx={{ mt: 2 }}
            onClick={() => void open('windows')}
          >
            Открыть Windows App
          </Button>
        </Box>
        <Divider />
        <Typography>
          Выход в интернет через свой сервер настраивается в разделе{' '}
          <Link component={RouterLink} to="/my-connections">
            «Мои VPN»
          </Link>
          .
        </Typography>
        <Divider />
        <Box>
          <FormControlLabel
            label="Не мешать доступу к компьютерам через Tailscale"
            control={
              <Switch
                checked={draft?.preserveTailscale ?? true}
                disabled={!draft || busy}
                onChange={(e) =>
                  change({ preserveTailscale: e.target.checked })
                }
              />
            }
          />
          <Typography
            variant="body2"
            color="text.secondary"
            sx={{ maxWidth: '70ch' }}
          >
            Включено (так и оставь): G Verge не трогает адреса твоих компьютеров
            в Tailscale, рабочий стол и файлы на них открываются как обычно.
            Выключено: с этими адресами G Verge поступает как со всеми
            остальными, и если для остальных программ выбран VPN, удаленные
            компьютеры перестанут открываться. Выключать нужно, только если ты
            не пользуешься Tailscale, а адреса, которые начинаются со 100, нужны
            другой сети. После изменения нажми «Сохранить выбор».
          </Typography>
        </Box>
        <Alert severity="info">
          Программа, открытая на удаленном рабочем столе, выходит в интернет
          так, как настроен тот компьютер. VPN, выбранный здесь, действует
          только на программы этого Mac.
        </Alert>
      </Stack>
    </BasePage>
  )
}
