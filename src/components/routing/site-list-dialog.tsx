import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import { useState } from 'react'

import {
  RouteChoice,
  type VisibleSource,
} from '@/components/routing/route-choice'
import type { SiteList, Workspace } from '@/services/routing/model'
import {
  listChanges,
  readPastedSites,
  sitesCount,
} from '@/services/routing/site-lists'

const names = (items: string[]) =>
  items.length > 8
    ? `${items.slice(0, 8).join(', ')} и еще ${items.length - 8}`
    : items.join(', ')

export function SiteListDialog({
  list,
  initialText = '',
  initialTarget = 'DIRECT',
  workspace,
  sources,
  onClose,
  onSave,
  onDelete,
}: {
  /** The list being changed; a new one is created without it. */
  list: SiteList | null
  initialText?: string
  initialTarget?: string
  workspace: Workspace
  sources: VisibleSource[]
  onClose: () => void
  onSave: (list: SiteList) => void
  onDelete?: () => void
}) {
  const [name, setName] = useState(list?.name ?? '')
  const [text, setText] = useState(
    list ? list.sites.map((site) => site.name).join('\n') : initialText,
  )
  const [target, setTarget] = useState(list?.target ?? initialTarget)
  const [tried, setTried] = useState(false)
  const pasted = readPastedSites(text)
  const changes = listChanges(workspace, list?.id ?? null, pasted.sites)
  const takenName = workspace.siteLists?.some(
    (item) =>
      item.id !== list?.id &&
      item.name.trim().toLowerCase() === name.trim().toLowerCase(),
  )
  const nameProblem = !name.trim()
    ? 'Назови список, например «Работа».'
    : takenName
      ? 'Список с таким названием уже есть.'
      : ''
  const sitesProblem =
    !list && pasted.sites.length === 0 ? 'Вставь хотя бы один адрес сайта.' : ''
  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    setTried(true)
    if (nameProblem || sitesProblem) return
    onSave({
      id: list?.id ?? crypto.randomUUID(),
      name: name.trim(),
      target,
      sites: pasted.sites,
    })
  }
  const notes = [
    list && changes.added.length > 0
      ? `Добавятся: ${names(changes.added.map((site) => site.name))}.`
      : '',
    list && changes.removed.length > 0
      ? `Уберутся из списка: ${names(changes.removed.map((site) => site.name))}.`
      : '',
    changes.fromSingle.length > 0
      ? `Сейчас выбраны отдельно и перейдут в этот список: ${names(changes.fromSingle.map((site) => site.name))}.`
      : '',
    ...[...new Set(changes.fromLists.map((item) => item.list))].map(
      (from) =>
        `Перейдут сюда из списка «${from}»: ${names(
          changes.fromLists
            .filter((item) => item.list === from)
            .map((item) => item.site.name),
        )}.`,
    ),
    pasted.repeated.length > 0
      ? `Повторы оставлены один раз: ${names(pasted.repeated)}.`
      : '',
  ].filter(Boolean)
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <Box component="form" onSubmit={submit}>
        <DialogTitle>
          {list ? `Список «${list.name}»` : 'Новый список сайтов'}
        </DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            <Typography variant="body2">
              Все сайты списка открываются одинаково. Подключение потом можно
              сменить сразу для всего списка.
            </Typography>
            <TextField
              label="Название списка"
              placeholder="Например, Работа"
              size="small"
              value={name}
              onChange={(e) => setName(e.target.value)}
              error={tried && !!nameProblem}
              helperText={tried && nameProblem ? nameProblem : undefined}
              autoFocus={!list}
            />
            <TextField
              label="Сайты"
              placeholder={
                'youtube.com\nhttps://www.instagram.com/\nchatgpt.com'
              }
              multiline
              minRows={5}
              maxRows={12}
              value={text}
              onChange={(e) => setText(e.target.value)}
              error={tried && !!sitesProblem}
              helperText={
                tried && sitesProblem
                  ? sitesProblem
                  : 'Вставь адреса или ссылки: каждый с новой строки, через пробел или запятую. Поддомены входят сами.'
              }
            />
            {text.trim() && (
              <Box
                sx={{
                  border: 1,
                  borderColor: 'divider',
                  borderRadius: 1,
                  p: 1.5,
                }}
              >
                <Typography sx={{ fontWeight: 600 }}>
                  {pasted.sites.length
                    ? `В списке ${sitesCount(pasted.sites.length)}`
                    : 'Адресов сайтов не найдено'}
                </Typography>
                {notes.map((note) => (
                  <Typography
                    key={note}
                    variant="body2"
                    color="text.secondary"
                    sx={{ mt: 0.5, overflowWrap: 'anywhere' }}
                  >
                    {note}
                  </Typography>
                ))}
                {pasted.invalid.length > 0 && (
                  <Typography
                    variant="body2"
                    color="warning.main"
                    sx={{ mt: 0.5, overflowWrap: 'anywhere' }}
                  >
                    Не похоже на адрес сайта, пропущено: {names(pasted.invalid)}
                    .
                  </Typography>
                )}
              </Box>
            )}
            <RouteChoice
              label="Как открывать сайты списка"
              allowBlock
              value={target}
              sources={sources}
              onChange={setTarget}
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          {onDelete && (
            <Button color="error" onClick={onDelete} sx={{ mr: 'auto' }}>
              Удалить список
            </Button>
          )}
          <Button onClick={onClose}>Отмена</Button>
          <Button type="submit" variant="contained">
            {list ? 'Готово' : 'Создать список'}
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  )
}
