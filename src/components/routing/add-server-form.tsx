import { Alert, Button, Stack, TextField, Typography } from '@mui/material'
import { useState } from 'react'

import { inTailscaleRange } from '@/services/routing/model'
import { addServerExit } from '@/services/routing/workspace'

/** The owner's own server, reached through Tailscale. */
export function AddServerForm({
  ready,
  onAdded,
}: {
  ready: boolean
  onAdded: () => void
}) {
  const [name, setName] = useState('Мой VPS')
  const [address, setAddress] = useState('')
  const [port, setPort] = useState('1080')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const add = async (event: React.FormEvent) => {
    event.preventDefault()
    setError('')
    if (
      !/^\d+\.\d+\.\d+\.\d+$/.test(address.trim()) ||
      !inTailscaleRange(address.trim())
    )
      return setError(
        'Укажи адрес сервера из приложения Tailscale. Он начинается со 100.',
      )
    if (!/^\d+$/.test(port) || +port < 1 || +port > 65535)
      return setError('Порт должен быть числом от 1 до 65535.')
    if (!name.trim() || /[,\r\n]/.test(name))
      return setError('Укажи название без запятых.')
    setBusy(true)
    try {
      await addServerExit(name.trim(), address.trim(), Number(port))
      onAdded()
    } catch {
      setError('Не удалось добавить сервер. Повтори через минуту.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Stack
      component="form"
      onSubmit={add}
      spacing={2}
      sx={{ mt: 1, maxWidth: 440 }}
    >
      <Typography variant="body2" color="text.secondary">
        Если у тебя есть свой сервер в Tailscale, выбранные программы смогут
        выходить в интернет с его адреса.
      </Typography>
      {error && <Alert severity="error">{error}</Alert>}
      <TextField
        label="Название"
        value={name}
        onChange={(e) => setName(e.target.value)}
        required
      />
      <Stack direction="row" spacing={2}>
        <TextField
          label="Адрес сервера в Tailscale"
          value={address}
          placeholder="100.101.102.103"
          onChange={(e) => setAddress(e.target.value)}
          required
          fullWidth
        />
        <TextField
          label="Порт"
          value={port}
          onChange={(e) => setPort(e.target.value)}
          required
          sx={{ width: 110 }}
          slotProps={{ htmlInput: { inputMode: 'numeric' } }}
        />
      </Stack>
      <Button type="submit" variant="outlined" disabled={busy || !ready}>
        {busy ? 'Добавляю…' : 'Добавить сервер'}
      </Button>
    </Stack>
  )
}
