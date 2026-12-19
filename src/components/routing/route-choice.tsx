import { MenuItem, Stack, TextField } from '@mui/material'

import { connectionTarget, serverTarget } from '@/services/routing/model'

export type VisibleSource = {
  uid: string | null
  name: string | null
  nodes?: string[]
  viaServer?: boolean
  /** The link was deleted; the VPN keeps its programs offline until a new one is added. */
  empty?: boolean
}

export function RouteChoice({
  label,
  value,
  onChange,
  sources,
  inherit = false,
  allowBlock = false,
  directLabel = 'Без VPN',
  exclude,
  size = 'small',
}: {
  label: string
  value: string
  onChange: (value: string) => void
  sources: VisibleSource[]
  inherit?: boolean | string
  allowBlock?: boolean
  directLabel?: string
  /** Connections that must not be offered, for example the one being configured. */
  exclude?: Set<string>
  size?: 'small' | 'medium'
}) {
  const selected = sources.find(
    (source) =>
      source.uid &&
      (value === connectionTarget(source.uid) ||
        value.startsWith(`${connectionTarget(source.uid)}/node/`)),
  )
  const primary = selected?.uid ? connectionTarget(selected.uid) : value
  const choices = [
    ...(inherit
      ? [
          {
            value: 'DEFAULT',
            name:
              typeof inherit === 'string' ? inherit : 'Как остальные программы',
          },
        ]
      : []),
    { value: 'DIRECT', name: directLabel },
    ...(allowBlock ? [{ value: 'REJECT', name: 'Без интернета' }] : []),
    ...sources
      .filter((source) => !exclude?.has(source.uid!))
      .map((source) => ({
        value: connectionTarget(source.uid!),
        name: source.viaServer
          ? (source.name ?? 'Мой сервер')
          : source.empty
            ? `${source.name ?? 'VPN'} (нет ссылки)`
            : (source.name ?? 'Мое подключение'),
      })),
  ]
  const nodes = selected?.nodes ?? []
  return (
    <Stack spacing={1}>
      <TextField
        select
        fullWidth
        size={size}
        label={label}
        value={primary}
        onChange={(e) => onChange(e.target.value)}
      >
        {!choices.some((item) => item.value === primary) && (
          <MenuItem value={primary} disabled>
            {value === 'REJECT'
              ? 'Интернет заблокирован в старых настройках'
              : 'VPN больше недоступен'}
          </MenuItem>
        )}
        {choices.map((item) => (
          <MenuItem key={item.value} value={item.value}>
            {item.name}
          </MenuItem>
        ))}
      </TextField>
      {selected?.uid && nodes.length > 1 && (
        <TextField
          select
          fullWidth
          size={size}
          label="Страна и подключение"
          value={value}
          onChange={(e) => onChange(e.target.value)}
        >
          <MenuItem value={connectionTarget(selected.uid)}>
            Как выбрано в «Мои VPN»
          </MenuItem>
          {value !== connectionTarget(selected.uid) &&
            !nodes.some(
              (name) => serverTarget(selected.uid!, name) === value,
            ) && (
              <MenuItem value={value} disabled>
                Прежней страны нет, работает как в «Мои VPN»
              </MenuItem>
            )}
          {nodes.map((name) => (
            <MenuItem key={name} value={serverTarget(selected.uid!, name)}>
              {name}
            </MenuItem>
          ))}
        </TextField>
      )}
    </Stack>
  )
}
