import {
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import { useMemo, useState } from 'react'

import {
  type Site,
  siteAddress,
  type Workspace,
} from '@/services/routing/model'
import {
  russianSites,
  russianStatus,
  setRussianSite,
  zoneOf,
} from '@/services/routing/russian-sites'
import { sitesCount } from '@/services/routing/site-lists'

const readAddress = (input: string) => {
  try {
    return siteAddress(input)
  } catch {
    return null
  }
}

const shown = 60

function Sites({
  title,
  note,
  items,
  onDelete,
}: {
  title: string
  note?: string
  items: Site[]
  onDelete: (site: Site) => void
}) {
  return (
    <Box component="section">
      <Typography variant="subtitle2">{title}</Typography>
      {note && (
        <Typography variant="body2" color="text.secondary">
          {note}
        </Typography>
      )}
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, mt: 1 }}>
        {items.map((site) => (
          <Chip
            key={site.value}
            size="small"
            label={site.name}
            onDelete={() => onDelete(site)}
          />
        ))}
      </Box>
    </Box>
  )
}

/** What opens without VPN as Russian: the owner can search it, add a site or take one out. */
export function RussianSitesDialog({
  workspace,
  onChange,
  onClose,
}: {
  workspace: Workspace
  onChange: (patch: Pick<Workspace, 'russia'>) => void
  onClose: () => void
}) {
  const [text, setText] = useState('')
  const [all, setAll] = useState(false)
  const { add = [], skip = [] } = workspace.russia ?? {}
  const query = text.trim().toLowerCase()
  const typed = readAddress(text)
  const status = typed && russianStatus(workspace, typed.value)
  const known = useMemo(
    () =>
      russianSites.filter(
        (value) => !workspace.russia?.skip?.some((s) => s.value === value),
      ),
    [workspace.russia],
  )
  // A pasted link is searched by its address, a few letters as they are.
  const found = known.filter(
    (value) => !query || value.includes(typed?.value ?? query),
  )
  const set = (site: Site, direct: boolean) =>
    onChange(setRussianSite(workspace, site, direct))
  const why = !status
    ? ''
    : status.by === 'added'
      ? 'открывается без VPN, ты добавил его сам'
      : status.by === 'zone'
        ? `открывается без VPN, как все сайты ${zoneOf(typed.value)}`
        : status.by === 'list'
          ? 'открывается без VPN, он есть в готовом списке'
          : status.by === 'removed'
            ? 'убран из списка и открывается так же, как программа'
            : 'в списке нет, он открывается так же, как программа'
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>Российские сайты без VPN</DialogTitle>
      <DialogContent>
        <Stack spacing={2.5} sx={{ pt: 1 }}>
          <TextField
            label="Найти, добавить или убрать сайт"
            placeholder="Например, ozon.com или ссылка на страницу"
            size="small"
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && typed && status && !status.direct)
                set(typed, true)
            }}
          />
          {typed && status && (
            <Box
              role="status"
              sx={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                gap: 1.5,
                border: 1,
                borderColor: 'divider',
                borderRadius: 1,
                p: 1.5,
              }}
            >
              <Typography
                variant="body2"
                sx={{ flex: '1 1 220px', overflowWrap: 'anywhere' }}
              >
                <b>{typed.name}</b> {why}.
              </Typography>
              <Button
                size="small"
                variant="outlined"
                onClick={() => set(typed, !status.direct)}
              >
                {status.direct ? 'Убрать из списка' : 'Открывать без VPN'}
              </Button>
            </Box>
          )}
          {add.length > 0 && (
            <Sites
              title="Добавлены тобой"
              items={add}
              onDelete={(site) =>
                onChange({
                  russia: {
                    add: add.filter((item) => item.value !== site.value),
                    skip,
                  },
                })
              }
            />
          )}
          {skip.length > 0 && (
            <Sites
              title="Убраны тобой"
              note="Открываются так же, как программа. Крестик вернет сайт в список."
              items={skip}
              onDelete={(site) =>
                onChange({
                  russia: {
                    add,
                    skip: skip.filter((item) => item.value !== site.value),
                  },
                })
              }
            />
          )}
          <Box component="section">
            <Typography variant="subtitle2">Целиком</Typography>
            <Typography variant="body2" color="text.secondary">
              Все сайты с адресами на .ru, .рф и .su, а также сайты, чей сервер
              стоит в России.
            </Typography>
          </Box>
          {found.length > 0 ? (
            <Box>
              <Sites
                title={
                  query
                    ? `В готовом списке ${sitesCount(found.length)}`
                    : `Готовый список с другими адресами, ${sitesCount(found.length)}`
                }
                note={
                  query
                    ? undefined
                    : 'Российские сервисы на .com, .net и других. Крестик убирает сайт из списка.'
                }
                items={(all ? found : found.slice(0, shown)).map((value) => ({
                  name: value,
                  value,
                }))}
                onDelete={(site) => set(site, false)}
              />
              {!all && found.length > shown && (
                <Button
                  size="small"
                  onClick={() => setAll(true)}
                  sx={{ mt: 1 }}
                >
                  Показать все
                </Button>
              )}
            </Box>
          ) : (
            <Typography variant="body2" color="text.secondary">
              В готовом списке такого сайта нет.
            </Typography>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        {(add.length > 0 || skip.length > 0) && (
          <Button
            onClick={() => onChange({ russia: undefined })}
            sx={{ mr: 'auto' }}
          >
            Вернуть как было
          </Button>
        )}
        <Button variant="contained" onClick={onClose}>
          Готово
        </Button>
      </DialogActions>
    </Dialog>
  )
}
