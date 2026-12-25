import {
  CloseRounded,
  ContentCopyRounded,
  EditRounded,
  ExpandMoreRounded,
  PlaylistAddRounded,
} from '@mui/icons-material'
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Divider,
  FormControlLabel,
  IconButton,
  Stack,
  Switch,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material'
import { useState } from 'react'
import { useNavigate } from 'react-router'

import { BasePage } from '@/components/base'
import { RouteChoice } from '@/components/routing/route-choice'
import { RussianSitesDialog } from '@/components/routing/russian-sites-dialog'
import { SaveChoiceButton } from '@/components/routing/save-choice-button'
import { SiteListDialog } from '@/components/routing/site-list-dialog'
import { useRoutingWorkspace } from '@/hooks/use-routing-workspace'
import { useVerge } from '@/hooks/use-verge'
import {
  type AppRoute,
  isSubdomain,
  type SiteList,
  siteAddress,
} from '@/services/routing/model'
import {
  readPastedSites,
  saveSingleSite,
  saveSiteList,
  siteOwner,
  sitesCount,
} from '@/services/routing/site-lists'

const readAddress = (input: string) => {
  try {
    return siteAddress(input)
  } catch {
    return null
  }
}

export default function PersonalSitesPage() {
  const {
    data,
    draft,
    busy,
    dirty,
    error,
    message,
    change,
    isPending,
    loadError,
  } = useRoutingWorkspace()
  const { verge } = useVerge()
  const navigate = useNavigate()
  const [site, setSite] = useState('')
  const [siteTarget, setSiteTarget] = useState('DIRECT')
  const [invalid, setInvalid] = useState(false)
  const [dialog, setDialog] = useState<{
    list: SiteList | null
    text?: string
    target?: string
  } | null>(null)
  const [russian, setRussian] = useState(false)
  const [expanded, setExpanded] = useState<string[]>([])
  const [copied, setCopied] = useState('')
  if (isPending || !draft || !data)
    return (
      <BasePage title="Интернет для сайтов">
        {loadError ? (
          <Alert severity="error">
            Не удалось загрузить подключения. Перезапусти G Verge.
          </Alert>
        ) : (
          <CircularProgress aria-label="Загружаю сайты" />
        )}
      </BasePage>
    )
  const sources = data.sources
  const sites = draft.routes.filter((route) => route.match === 'domain')
  const lists = [...(draft.siteLists ?? [])].sort((a, b) =>
    a.name.localeCompare(b.name, 'ru'),
  )
  const chosen = [
    ...sites.map((route) => ({ ...route, list: '' })),
    ...lists.flatMap((list) =>
      list.sites.map((site) => ({ ...site, list: list.name })),
    ),
  ]
  const parentOf = (route: AppRoute) =>
    chosen
      .filter((item) => isSubdomain(route.value, item.value))
      .sort((a, b) => b.value.length - a.value.length)[0]
  const rootOf = (route: AppRoute) =>
    sites
      .filter((item) => isSubdomain(route.value, item.value))
      .sort((a, b) => a.value.length - b.value.length)[0] ?? route
  const path = (route: AppRoute) => route.value.split('.').reverse().join('.')
  // A subdomain is listed right under the site it refines.
  const listed = [...sites].sort(
    (a, b) =>
      rootOf(a).name.localeCompare(rootOf(b).name, 'ru') ||
      (path(a) < path(b) ? -1 : 1),
  )
  const russianChanges =
    (draft.russia?.add?.length ?? 0) + (draft.russia?.skip?.length ?? 0)
  const typed = readAddress(site)
  const typedOwner = typed && siteOwner(draft, typed.value)
  // Several addresses typed into the one-site field become a list.
  const several = /[\s,;]/.test(site.trim())
    ? readPastedSites(site).sites.length
    : 0
  const addSite = (event: React.FormEvent) => {
    event.preventDefault()
    if (several > 1) {
      setDialog({ list: null, text: site, target: siteTarget })
      setSite('')
      return
    }
    if (!typed) {
      setInvalid(true)
      return
    }
    change(saveSingleSite(draft, typed, siteTarget))
    setSite('')
    setInvalid(false)
  }
  const changeList = (id: string, patch: Partial<SiteList>) =>
    change({
      siteLists: draft.siteLists?.map((list) =>
        list.id === id ? { ...list, ...patch } : list,
      ),
    })
  const toggle = (id: string) =>
    setExpanded((open) =>
      open.includes(id) ? open.filter((item) => item !== id) : [...open, id],
    )
  const copy = (list: SiteList) =>
    navigator.clipboard
      .writeText(list.sites.map((item) => item.name).join('\n'))
      .then(() => {
        setCopied(list.id)
        setTimeout(() => setCopied(''), 2000)
      })
      .catch(() => undefined)
  return (
    <BasePage title="Интернет для сайтов" header={<SaveChoiceButton />}>
      <Stack spacing={3} inert={busy} sx={{ maxWidth: 960, mx: 'auto', pb: 4 }}>
        <Box>
          <Typography>
            Выбери, как открывается сайт. Выбор действует в любом браузере и
            программе и важнее выбора для программы. Сайты с одним подключением
            можно собрать в список и менять подключение всем сразу.
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            {dirty
              ? 'Есть несохраненные изменения. Они сохранятся только после нажатия «Сохранить выбор».'
              : 'Выбор для сайта распространяется на все его поддомены: google.com включает mail.google.com и store.google.com.'}
          </Typography>
        </Box>
        {error && <Alert severity="error">{error}</Alert>}
        {message && <Alert severity="success">{message}</Alert>}
        {!verge?.enable_tun_mode && (
          <Alert severity="info">
            G Verge пока выключен, поэтому сайты открываются как обычно. Сохрани
            выбор и нажми красную кнопку слева.
          </Alert>
        )}
        <Box
          component="form"
          onSubmit={addSite}
          sx={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 2,
            alignItems: 'flex-start',
          }}
        >
          <TextField
            label="Адрес сайта"
            placeholder="google.com или ссылка на страницу"
            size="small"
            value={site}
            onChange={(e) => {
              setSite(e.target.value)
              setInvalid(false)
            }}
            error={invalid}
            helperText={
              several > 1
                ? `Здесь ${sitesCount(several)}. «Добавить» соберет их в список.`
                : invalid
                  ? 'Нужен полный адрес, например google.com.'
                  : !typed
                    ? ' '
                    : !typedOwner
                      ? `${typed.name} и все его поддомены`
                      : 'single' in typedOwner
                        ? `${typed.name} уже добавлен, выбор для него изменится`
                        : `${typed.name} сейчас в списке «${typedOwner.list.name}», станет отдельным сайтом`
            }
            sx={{ flex: '1 1 260px' }}
          />
          <Box sx={{ flex: '0 1 260px', minWidth: 200 }}>
            <RouteChoice
              label="Как открывать"
              allowBlock
              value={siteTarget}
              sources={sources}
              onChange={setSiteTarget}
            />
          </Box>
          <Button type="submit" variant="outlined" sx={{ height: 40 }}>
            Добавить
          </Button>
          <Button
            startIcon={<PlaylistAddRounded />}
            onClick={() => setDialog({ list: null, target: siteTarget })}
            sx={{ height: 40 }}
          >
            Создать список
          </Button>
        </Box>
        {lists.length > 0 && (
          <Box component="section">
            {listed.length > 0 && (
              <Typography variant="subtitle2" color="text.secondary">
                Списки
              </Typography>
            )}
            {lists.map((list) => {
              const open = expanded.includes(list.id)
              return (
                <Box
                  key={list.id}
                  sx={{ py: 1.5, borderBottom: 1, borderColor: 'divider' }}
                >
                  <Box
                    sx={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      gap: 2,
                      alignItems: 'center',
                    }}
                  >
                    <Box
                      onClick={() => toggle(list.id)}
                      sx={{
                        flex: '1 1 160px',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 1,
                        cursor: 'pointer',
                        minWidth: 0,
                      }}
                    >
                      <IconButton
                        size="small"
                        aria-label={
                          open
                            ? `Свернуть список ${list.name}`
                            : `Показать сайты списка ${list.name}`
                        }
                        aria-expanded={open}
                        sx={{
                          ml: -1,
                          transform: open ? 'rotate(180deg)' : 'none',
                          transition: 'transform 150ms',
                        }}
                      >
                        <ExpandMoreRounded />
                      </IconButton>
                      <Box sx={{ minWidth: 0 }}>
                        <Typography
                          sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}
                        >
                          {list.name}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          {list.sites.length
                            ? `Список, ${sitesCount(list.sites.length)}`
                            : 'Список пуст'}
                        </Typography>
                      </Box>
                    </Box>
                    <Box
                      sx={{
                        display: 'flex',
                        gap: 1,
                        alignItems: 'center',
                        ml: 'auto',
                      }}
                    >
                      <Box sx={{ width: 260 }}>
                        <RouteChoice
                          label={`Как открывать список ${list.name}`}
                          allowBlock
                          value={list.target}
                          sources={sources}
                          onChange={(target) => changeList(list.id, { target })}
                        />
                      </Box>
                      <Tooltip title="Изменить список">
                        <IconButton
                          aria-label={`Изменить список ${list.name}`}
                          onClick={() => setDialog({ list })}
                        >
                          <EditRounded />
                        </IconButton>
                      </Tooltip>
                    </Box>
                  </Box>
                  {open && (
                    <Box sx={{ pl: { sm: 4 }, pt: 1.5 }}>
                      {list.sites.length === 0 ? (
                        <Typography variant="body2" color="text.secondary">
                          В списке нет сайтов. Добавь их через «Изменить
                          список».
                        </Typography>
                      ) : (
                        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
                          {list.sites.map((item) => (
                            <Chip
                              key={item.value}
                              size="small"
                              label={item.name}
                              onDelete={() =>
                                changeList(list.id, {
                                  sites: list.sites.filter(
                                    (other) => other.value !== item.value,
                                  ),
                                })
                              }
                            />
                          ))}
                        </Box>
                      )}
                      {list.sites.length > 0 && (
                        <Button
                          size="small"
                          startIcon={<ContentCopyRounded />}
                          onClick={() => void copy(list)}
                          sx={{ mt: 1 }}
                        >
                          {copied === list.id
                            ? 'Адреса скопированы'
                            : 'Скопировать адреса'}
                        </Button>
                      )}
                    </Box>
                  )}
                </Box>
              )
            })}
          </Box>
        )}
        <Box component="section">
          {lists.length > 0 && listed.length > 0 && (
            <Typography variant="subtitle2" color="text.secondary">
              Отдельные сайты
            </Typography>
          )}
          {listed.length === 0 && lists.length === 0 && (
            <Typography color="text.secondary" sx={{ py: 2 }}>
              Пока сайты открываются так же, как программа, в которой их
              открыли.
            </Typography>
          )}
          {listed.map((route) => {
            const parent = parentOf(route)
            return (
              <Box
                key={route.id}
                sx={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: 2,
                  alignItems: 'center',
                  py: 1.5,
                  pl: parent && !parent.list ? { sm: 3 } : 0,
                  borderBottom: 1,
                  borderColor: 'divider',
                }}
              >
                <Box sx={{ flex: '1 1 160px' }}>
                  <Typography
                    sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}
                  >
                    {route.name}
                  </Typography>
                  {parent && (
                    <Typography variant="caption" color="text.secondary">
                      Важнее выбора для {parent.name}
                      {parent.list && ` из списка «${parent.list}»`}
                    </Typography>
                  )}
                </Box>
                <Box
                  sx={{
                    display: 'flex',
                    gap: 1,
                    alignItems: 'center',
                    ml: 'auto',
                  }}
                >
                  <Box sx={{ width: 260 }}>
                    <RouteChoice
                      label={`Как открывать ${route.name}`}
                      allowBlock
                      value={route.target}
                      sources={sources}
                      onChange={(target) =>
                        change({
                          routes: draft.routes.map((item) =>
                            item.id === route.id ? { ...item, target } : item,
                          ),
                        })
                      }
                    />
                  </Box>
                  <Tooltip title="Убрать сайт из списка">
                    <IconButton
                      aria-label={`Убрать ${route.name} из списка`}
                      onClick={() =>
                        change({
                          routes: draft.routes.filter(
                            (item) => item.id !== route.id,
                          ),
                        })
                      }
                    >
                      <CloseRounded />
                    </IconButton>
                  </Tooltip>
                </Box>
              </Box>
            )
          })}
        </Box>
        {sources.length === 0 && (
          <Alert
            severity="info"
            action={
              <Button onClick={() => navigate('/my-connections')}>
                Добавить VPN
              </Button>
            }
          >
            Чтобы открывать сайт через VPN, сначала добавь свой VPN.
          </Alert>
        )}
        <Divider />
        <Box>
          <FormControlLabel
            label="Российские сайты без VPN"
            control={
              <Switch
                checked={draft.russiaDirect ?? false}
                onChange={(e) => change({ russiaDirect: e.target.checked })}
              />
            }
          />
          <Typography variant="body2" color="text.secondary">
            Банки, Госуслуги и многие российские сервисы не открываются через
            зарубежный VPN. Пока переключатель включен, такие сайты всегда
            открываются напрямую, даже в программах с VPN. Сайты из списка выше
            важнее.
          </Typography>
          {draft.russiaDirect && (
            <Button
              size="small"
              variant="outlined"
              onClick={() => setRussian(true)}
              sx={{ mt: 1.5 }}
            >
              Открыть список
              {russianChanges > 0 && `, твоих изменений ${russianChanges}`}
            </Button>
          )}
        </Box>
      </Stack>
      {russian && (
        <RussianSitesDialog
          workspace={draft}
          onChange={change}
          onClose={() => setRussian(false)}
        />
      )}
      {dialog && (
        <SiteListDialog
          list={dialog.list}
          initialText={dialog.text}
          initialTarget={dialog.target}
          workspace={draft}
          sources={sources}
          onClose={() => setDialog(null)}
          onSave={(list) => {
            change(saveSiteList(draft, list))
            setDialog(null)
          }}
          onDelete={
            dialog.list
              ? () => {
                  change({
                    siteLists: draft.siteLists?.filter(
                      (item) => item.id !== dialog.list!.id,
                    ),
                  })
                  setDialog(null)
                }
              : undefined
          }
        />
      )}
    </BasePage>
  )
}
