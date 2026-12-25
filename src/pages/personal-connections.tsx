import {
  AddRounded,
  EditRounded,
  RefreshRounded,
  UploadFileRounded,
} from '@mui/icons-material'
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { useNavigate } from 'react-router'

import { BasePage } from '@/components/base'
import { AddServerForm } from '@/components/routing/add-server-form'
import { RouteChoice } from '@/components/routing/route-choice'
import { TunnelForm } from '@/components/routing/tunnel-form'
import { useRoutingWorkspace } from '@/hooks/use-routing-workspace'
import { useQuery } from '@/services/query-client'
import {
  chainedThrough,
  connectionTarget,
  connectionUsers,
  serverTarget,
  targetSource,
  type ServerMode,
} from '@/services/routing/model'
import {
  chooseWireGuardFile,
  clearPersonalVpn,
  editPersonalVpn,
  editServer,
  fetchServerEntry,
  findTailscaleInterface,
  importPersonalVpn,
  refreshPersonalVpn,
  removeConnection,
} from '@/services/routing/workspace'

type Vpn = { uid: string; name: string; empty: boolean; server: boolean }

const vpn = (source: {
  uid: string | null
  name: string | null
  empty?: boolean
  viaServer?: boolean
}): Vpn => ({
  uid: source.uid!,
  name: source.name ?? 'VPN',
  empty: !!source.empty,
  server: !!source.viaServer,
})

const serverModes: { value: ServerMode | 'vpn'; label: string }[] = [
  { value: 'auto', label: 'Сначала Tailscale, без него через интернет' },
  { value: 'tailscale', label: 'Только через Tailscale' },
  { value: 'internet', label: 'Через интернет, без Tailscale' },
  { value: 'vpn', label: 'Через другой VPN' },
]

export default function PersonalConnectionsPage() {
  const {
    data,
    draft,
    busy,
    dirty,
    save,
    saveIfClean,
    change,
    refetch,
    error: saveError,
    loadError,
    isPending,
  } = useRoutingWorkspace()
  const navigate = useNavigate()
  const [adding, setAdding] = useState(false)
  // The add form doubles as the edit form; editing keeps the VPN's place for its programs.
  const [editing, setEditing] = useState<Vpn | null>(null)
  const [removing, setRemoving] = useState<Vpn | null>(null)
  const [name, setName] = useState('')
  const [link, setLink] = useState('')
  const [file, setFile] = useState<{ name: string; text: string } | null>(null)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [serverOpen, setServerOpen] = useState(false)
  // Shown right beside the «Получить» button, so a press never ends in silence.
  const [entry, setEntry] = useState<
    Record<string, { kind: 'info' | 'success' | 'error'; text: string }>
  >({})
  const [chaining, setChaining] = useState<string[]>([])
  const vpns = data?.sources
  const { data: tailscale } = useQuery({
    queryKey: ['tailscale-interface'],
    queryFn: findTailscaleInterface,
    refetchInterval: 5000,
    retry: false,
  })
  const fetchEntry = async (uid: string) => {
    const show = (kind: 'info' | 'success' | 'error', text: string) =>
      setEntry((old) => ({ ...old, [uid]: { kind, text } }))
    show('info', 'Получаю данные входа с сервера…')
    try {
      await fetchServerEntry(uid)
      await refetch()
      show(
        'success',
        (await saveIfClean())
          ? 'Запасной вход сохранен и уже работает.'
          : 'Запасной вход сохранен. Нажми «Сохранить выбор», чтобы он заработал.',
      )
    } catch (caught) {
      show('error', failure(caught, 'Не удалось получить данные входа.'))
    }
  }
  // The server gives its entry link only inside Tailscale, so it is taken once while Tailscale works.
  const askedRef = useRef(new Set<string>())
  const fetchOnce = useEffectEvent((uid: string) => void fetchEntry(uid))
  useEffect(() => {
    if (!draft) return
    for (const source of data?.sources ?? []) {
      if (
        !source.viaServer ||
        source.internet ||
        askedRef.current.has(source.uid!)
      )
        continue
      askedRef.current.add(source.uid!)
      fetchOnce(source.uid!)
    }
  }, [data, draft])
  const setServerMode = (uid: string, mode: ServerMode | 'vpn') => {
    const others = Object.fromEntries(
      Object.entries(draft?.chains ?? {}).filter(([id]) => id !== uid),
    )
    if (mode === 'vpn') {
      const exclude = chainedThrough(uid, draft?.chains)
      const first = data?.sources.find(
        (item) => !exclude.has(item.uid!) && !item.viaServer && !item.empty,
      )
      if (!first)
        return setError('Сначала добавь VPN, через который подключаться.')
      return change({
        chains: { ...others, [uid]: connectionTarget(first.uid!) },
      })
    }
    change({
      chains: others,
      serverModes: { ...draft?.serverModes, [uid]: mode },
    })
  }
  const users = (uid: string) =>
    draft && data ? connectionUsers(uid, draft, data.sources) : []
  const failure = (caught: unknown, fallback: string) =>
    typeof caught === 'string'
      ? caught
      : caught instanceof Error
        ? caught.message
        : fallback
  const openForm = (vpn: Vpn | null) => {
    setError('')
    setMessage('')
    setEditing(vpn)
    setName(vpn?.name ?? '')
    setLink('')
    setFile(null)
    setAdding(true)
  }
  // The engine keeps the old servers until the rules are rebuilt; unsaved choices are not saved behind the user's back.
  const apply = async () => !dirty && (await save())
  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setWorking(true)
    setError('')
    try {
      const newLink = file?.text ?? link
      if (editing?.server) {
        await editServer(editing.uid, name, newLink)
        await refetch()
        setMessage(
          newLink.trim()
            ? (await apply())
              ? `Данные входа для ${name.trim()} сохранены и уже применены.`
              : `Данные входа для ${name.trim()} сохранены. Нажми «Сохранить выбор», чтобы они начали работать.`
            : `Название изменено на «${name.trim()}».`,
        )
      } else if (!editing) {
        await importPersonalVpn(name, newLink)
        await refetch()
        setMessage(
          'VPN добавлен. Теперь его можно выбрать для любой программы.',
        )
      } else {
        await editPersonalVpn(editing.uid, name, newLink)
        const fresh = (await refetch()).data?.sources.find(
          (item) => item.uid === editing.uid,
        )
        if (!newLink.trim()) {
          setMessage(`Название изменено на «${name.trim()}».`)
        } else {
          const lost = [
            ...(draft?.routes ?? []),
            ...(draft?.siteLists ?? []).map((list) => ({
              ...list,
              name: `список «${list.name}»`,
            })),
          ]
            .filter(
              (route) =>
                route.target.startsWith(
                  `${connectionTarget(editing.uid)}/node/`,
                ) &&
                !fresh?.nodes.some(
                  (node) => serverTarget(editing.uid, node) === route.target,
                ),
            )
            .map((route) => route.name)
          const applied = await apply()
          setMessage(
            [
              applied
                ? `Новая ссылка ${name.trim()} сохранена, программы уже работают через нее.`
                : `Новая ссылка ${name.trim()} сохранена. Нажми «Сохранить выбор», чтобы программы начали ее использовать.`,
              lost.length
                ? `Прежней страны больше нет для: ${lost.join(', ')}. Они идут через страну, выбранную у этого VPN.`
                : '',
            ]
              .filter(Boolean)
              .join(' '),
          )
        }
      }
      setAdding(false)
      setLink('')
      setFile(null)
      setName('')
    } catch (caught) {
      setError(
        failure(caught, 'Не удалось сохранить VPN. Проверь ссылку и повтори.'),
      )
    } finally {
      setWorking(false)
    }
  }
  const remove = async (chosen: Vpn) => {
    setWorking(true)
    setError('')
    setMessage('')
    try {
      // The server has no link to paste back later, so it is deleted only when nothing uses it.
      if (!chosen.server && users(chosen.uid).length) {
        await clearPersonalVpn(chosen.uid)
        await refetch()
        setMessage(
          (await apply())
            ? `Ссылка ${chosen.name} удалена. Его программы остались без интернета, пока ты не вставишь новую ссылку.`
            : `Ссылка ${chosen.name} удалена. Нажми «Сохранить выбор», чтобы программы перестали использовать прежний VPN.`,
        )
      } else {
        await removeConnection(chosen.uid, draft!)
        await refetch()
        setMessage(`${chosen.name} удален.`)
      }
      setRemoving(null)
    } catch (caught) {
      setRemoving(null)
      setError(failure(caught, 'Не удалось удалить VPN.'))
    } finally {
      setWorking(false)
    }
  }
  const pickFile = async () => {
    setError('')
    try {
      const chosen = await chooseWireGuardFile()
      if (!chosen) return
      setFile(chosen)
      if (!name.trim()) setName(chosen.name)
    } catch {
      setError('Не удалось прочитать файл. Скачай его заново и повтори.')
    }
  }
  const setChain = (uid: string, via: string) => {
    const chains = Object.fromEntries(
      Object.entries(draft?.chains ?? {}).filter(([id]) => id !== uid),
    )
    change({ chains: via === 'DIRECT' ? chains : { ...chains, [uid]: via } })
  }
  return (
    <BasePage
      title="Мои VPN"
      header={
        <Button
          variant="contained"
          startIcon={<AddRounded />}
          onClick={() => openForm(null)}
        >
          Добавить VPN
        </Button>
      }
    >
      <Stack spacing={3} sx={{ maxWidth: 960, mx: 'auto', pb: 4 }}>
        <Typography>
          Здесь хранятся твои VPN. У каждого можно выбрать страну, а затем
          использовать его для нужных программ. Если провайдер блокирует VPN,
          его можно подключать через другой.
        </Typography>
        {saveError && <Alert severity="error">{saveError}</Alert>}
        {error && !adding && <Alert severity="error">{error}</Alert>}
        {message && <Alert severity="success">{message}</Alert>}
        {dirty && (
          <Alert
            severity="info"
            action={
              <Button disabled={busy} onClick={() => void save()}>
                Сохранить выбор
              </Button>
            }
          >
            Страна или подключения изменены. Сохрани выбор, чтобы программы
            начали его использовать.
          </Alert>
        )}
        {isPending && <Typography>Загружаю твои VPN…</Typography>}
        {loadError && (
          <Alert
            severity="error"
            action={<Button onClick={() => void refetch()}>Повторить</Button>}
          >
            Не удалось загрузить VPN. Проверь, запущено ли G Verge, и повтори.
          </Alert>
        )}
        {vpns && !vpns.length && (
          <Box sx={{ py: 4 }}>
            <Typography variant="h6" component="h2">
              Добавь свой VPN-сервис
            </Typography>
            <Typography color="text.secondary" sx={{ mt: 1, mb: 2 }}>
              Скопируй ссылку подписки в своем VPN-сервисе и вставь ее сюда.
              Настройки вручную вводить не нужно.
            </Typography>
            <Button variant="outlined" onClick={() => openForm(null)}>
              Вставить ссылку на VPN
            </Button>
          </Box>
        )}
        {vpns?.map((source) => (
          <Box
            key={source.uid}
            component="section"
            sx={{ py: 2, borderBottom: 1, borderColor: 'divider' }}
          >
            <Stack
              direction="row"
              spacing={2}
              sx={{ alignItems: 'center', justifyContent: 'space-between' }}
            >
              <Typography variant="h6" component="h2" sx={{ flex: 1 }}>
                {source.name}
              </Typography>
              {source.subscription && !source.viaServer && (
                <Button
                  disabled={working}
                  startIcon={<RefreshRounded />}
                  onClick={async () => {
                    setWorking(true)
                    setError('')
                    try {
                      await refreshPersonalVpn(source.uid!)
                      await refetch()
                      setMessage(
                        (await apply())
                          ? `Список стран для ${source.name} обновлен и уже применен.`
                          : `Список стран для ${source.name} обновлен. Сохрани выбор на экране «Программы», чтобы использовать изменения.`,
                      )
                    } catch (caught) {
                      setError(
                        failure(
                          caught,
                          'Не удалось обновить VPN. Повтори позже.',
                        ),
                      )
                    } finally {
                      setWorking(false)
                    }
                  }}
                >
                  Обновить страны
                </Button>
              )}
              {!source.empty && (
                <Button
                  disabled={working || busy}
                  startIcon={<EditRounded />}
                  onClick={() => openForm(vpn(source))}
                >
                  Изменить
                </Button>
              )}
              {!(source.empty && users(source.uid!).length) && (
                <Button
                  color="error"
                  disabled={working || busy || !draft}
                  onClick={() => setRemoving(vpn(source))}
                >
                  Удалить
                </Button>
              )}
            </Stack>
            {source.viaServer ? (
              <Stack spacing={1} sx={{ mt: 2, maxWidth: 440 }}>
                {!source.internet && (
                  <Alert
                    severity="info"
                    action={
                      <Button
                        disabled={entry[source.uid!]?.kind === 'info'}
                        onClick={() => void fetchEntry(source.uid!)}
                        sx={{ whiteSpace: 'nowrap' }}
                      >
                        {entry[source.uid!]?.kind === 'info'
                          ? 'Получаю…'
                          : 'Получить'}
                      </Button>
                    }
                  >
                    Чтобы подключаться к серверу без Tailscale, G Verge нужно
                    один раз получить данные входа. Для этого включи Tailscale.
                  </Alert>
                )}
                {entry[source.uid!] && (
                  <Alert severity={entry[source.uid!].kind} role="status">
                    {entry[source.uid!].text}
                  </Alert>
                )}
                <TextField
                  select
                  label="Как подключаться к серверу"
                  value={
                    draft?.chains?.[source.uid!]
                      ? 'vpn'
                      : (draft?.serverModes?.[source.uid!] ?? 'auto')
                  }
                  disabled={busy || !draft}
                  onChange={(event) =>
                    setServerMode(
                      source.uid!,
                      event.target.value as ServerMode | 'vpn',
                    )
                  }
                >
                  {serverModes.map((mode) => (
                    <MenuItem
                      key={mode.value}
                      value={mode.value}
                      disabled={
                        !source.internet &&
                        mode.value !== 'auto' &&
                        mode.value !== 'tailscale'
                      }
                    >
                      {mode.label}
                    </MenuItem>
                  ))}
                </TextField>
                {draft?.chains?.[source.uid!] && (
                  <RouteChoice
                    label="Через какой VPN"
                    directLabel="Напрямую"
                    size="medium"
                    value={draft.chains[source.uid!]}
                    sources={data!.sources.filter((item) => !item.viaServer)}
                    exclude={chainedThrough(source.uid!, draft.chains)}
                    onChange={(target) =>
                      target === 'DIRECT'
                        ? setServerMode(source.uid!, 'internet')
                        : change({
                            chains: {
                              ...draft.chains,
                              [source.uid!]: target,
                            },
                          })
                    }
                  />
                )}
                <Typography variant="body2" color="text.secondary">
                  {draft?.chains?.[source.uid!]
                    ? 'Провайдер видит только подключение к этому VPN, а не к Tailscale и не к серверу. Сам Tailscale на Mac идет мимо G Verge.'
                    : (draft?.serverModes?.[source.uid!] ?? 'auto') === 'auto'
                      ? source.internet
                        ? 'Пока Tailscale работает, G Verge идет к серверу через него. Если Tailscale выключен или не проходит, G Verge за полминуты сама перейдет на прямой вход через интернет.'
                        : 'Пока запасного входа нет, сервер работает только через Tailscale.'
                      : (draft?.serverModes?.[source.uid!] ?? 'auto') ===
                          'tailscale'
                        ? 'Без Tailscale программы, выбранные для сервера, останутся без интернета.'
                        : 'Tailscale для сервера не нужен. Если провайдер начнет блокировать вход, выбери «Через другой VPN».'}
                </Typography>
              </Stack>
            ) : source.empty ? (
              <Alert
                severity="warning"
                sx={{ mt: 2 }}
                action={
                  <Button
                    disabled={working || busy}
                    onClick={() => openForm(vpn(source))}
                    sx={{ whiteSpace: 'nowrap' }}
                  >
                    Вставить ссылку
                  </Button>
                }
              >
                {users(source.uid!).length
                  ? `Ссылки нет. Сейчас без интернета: ${users(source.uid!).join(', ')}. Вставь новую ссылку, и они заработают снова. Чтобы убрать ${source.name} совсем, выбери для них другой VPN.`
                  : 'Ссылки нет. Этот VPN ни для чего не выбран, его можно удалить.'}
              </Alert>
            ) : source.problem ? (
              <Alert severity="error">
                Не удалось прочитать это подключение. Добавь ссылку VPN заново.
              </Alert>
            ) : source.nodes.length > 0 ? (
              <Stack spacing={1} sx={{ mt: 2, maxWidth: 440 }}>
                <TextField
                  select
                  label="Страна для этого VPN"
                  value={(() => {
                    const chosen = draft?.serverDefaults?.[source.uid!]
                    return chosen && source.nodes.includes(chosen)
                      ? chosen
                      : source.nodes[0]
                  })()}
                  disabled={busy}
                  onChange={(event) => {
                    const serverDefaults = {
                      ...draft?.serverDefaults,
                      [source.uid!]: event.target.value,
                    }
                    change({ serverDefaults })
                  }}
                >
                  {source.nodes.map((node) => (
                    <MenuItem key={node} value={node}>
                      {node}
                    </MenuItem>
                  ))}
                </TextField>
                <Typography variant="body2" color="text.secondary">
                  На экране «Программы» можно выбрать другую страну отдельно для
                  каждой программы.
                </Typography>
              </Stack>
            ) : (
              <Typography color="text.secondary" sx={{ mt: 1 }}>
                Это подключение добавлено в старом формате. Добавь VPN заново по
                ссылке, чтобы выбирать страны в простом интерфейсе.
              </Typography>
            )}
            {(() => {
              if (source.problem || source.empty || source.viaServer || !data)
                return null
              const exclude = chainedThrough(source.uid!, draft?.chains)
              if (data.sources.every((item) => exclude.has(item.uid!)))
                return null
              const via = draft?.chains?.[source.uid!]
              if (!via && !chaining.includes(source.uid!))
                return (
                  <Button
                    size="small"
                    onClick={() => setChaining([...chaining, source.uid!])}
                    sx={{ mt: 1 }}
                  >
                    Подключать через другой VPN
                  </Button>
                )
              const hop = data.sources.find(
                (item) => via && item.uid === targetSource(via),
              )
              return (
                <Stack spacing={1} sx={{ mt: 2, maxWidth: 440 }}>
                  <RouteChoice
                    label="Как подключаться к этому VPN"
                    directLabel="Напрямую"
                    size="medium"
                    value={via ?? 'DIRECT'}
                    sources={data.sources}
                    exclude={exclude}
                    onChange={(target) => setChain(source.uid!, target)}
                  />
                  <Typography variant="body2" color="text.secondary">
                    {hop
                      ? `Сначала подключается ${hop.name}, а уже через него ${source.name}.`
                      : `Выбери VPN, который работает у тебя без блокировок. ${source.name} будет подключаться через него.`}
                  </Typography>
                </Stack>
              )
            })()}
          </Box>
        ))}
        {!!vpns?.length && (
          <Button variant="outlined" onClick={() => navigate('/')}>
            Выбрать VPN для программ
          </Button>
        )}
        <Divider />
        <Box component="section">
          <Typography variant="h6" component="h2">
            Мой сервер
          </Typography>
          {tailscale === null &&
            vpns?.some((item) => item.viaServer && !item.internet) && (
              <Alert severity="warning" sx={{ mt: 2 }}>
                Tailscale сейчас не подключен. Программы, выбранные для сервера,
                не смогут выйти в интернет, пока G Verge не получит данные входа
                через Tailscale.
              </Alert>
            )}
          {vpns && !vpns.some((item) => item.viaServer) && (
            <AddServerForm ready={!!draft} onAdded={() => void refetch()} />
          )}
          <Box component="details" sx={{ mt: 2 }}>
            <Typography
              component="summary"
              sx={{ cursor: 'pointer', fontWeight: 600, py: 1 }}
            >
              У меня другой сервер: SOCKS5, HTTP или SSH
            </Typography>
            <Button
              variant="outlined"
              sx={{ mt: 1 }}
              onClick={() => setServerOpen(true)}
            >
              Ввести данные сервера
            </Button>
          </Box>
        </Box>
      </Stack>
      <Dialog
        open={adding}
        onClose={working ? undefined : () => setAdding(false)}
        fullWidth
        maxWidth="sm"
      >
        <Box component="form" onSubmit={submit}>
          <DialogTitle>
            {!editing
              ? 'Добавить VPN'
              : editing.empty
                ? `Новая ссылка для ${editing.name}`
                : `Изменить ${editing.name}`}
          </DialogTitle>
          <DialogContent>
            <Stack spacing={2} sx={{ pt: 1 }}>
              <Typography variant="body2">
                {editing?.server
                  ? 'Обычно данные входа G Verge получает с сервера сама через Tailscale. Если это не удалось, вставь ссылку vless:// от своего сервера.'
                  : editing
                    ? 'Вставь новую ссылку от VPN-сервиса. Программы и сайты, выбранные для этого VPN, сразу начнут работать через нее.'
                    : 'Скопируй ссылку подписки в кабинете или боте своего VPN-сервиса. Можно использовать ту же ссылку, которую ты добавлял в Happ. Если сервис выдает файл WireGuard, выбери его вместо ссылки.'}
              </Typography>
              {error && <Alert severity="error">{error}</Alert>}
              <TextField
                label="Название VPN"
                placeholder="Например, VPN 1"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                autoFocus={!editing}
              />
              {file ? (
                <Stack
                  direction="row"
                  spacing={1}
                  sx={{ alignItems: 'center' }}
                >
                  <Typography sx={{ flex: 1, overflowWrap: 'anywhere' }}>
                    Файл WireGuard: {file.name}.conf
                  </Typography>
                  <Button onClick={() => setFile(null)} disabled={working}>
                    Убрать
                  </Button>
                </Stack>
              ) : (
                <TextField
                  label={editing ? 'Новая ссылка' : 'Ссылка от VPN-сервиса'}
                  type="password"
                  value={link}
                  onChange={(e) => setLink(e.target.value)}
                  required={!editing || editing.empty}
                  autoFocus={!!editing}
                  autoComplete="off"
                  helperText={
                    editing && !editing.empty
                      ? 'Прежняя ссылка заменится новой. Оставь поле пустым, если меняешь только название.'
                      : 'Ссылка сохраняется только на этом компьютере. Она дает доступ к твоему VPN, не пересылай ее другим.'
                  }
                />
              )}
              {!file && !editing?.server && (
                <Button
                  startIcon={<UploadFileRounded />}
                  onClick={() => void pickFile()}
                  sx={{ alignSelf: 'flex-start' }}
                >
                  Выбрать файл WireGuard
                </Button>
              )}
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setAdding(false)} disabled={working}>
              Отмена
            </Button>
            <Button type="submit" variant="contained" disabled={working}>
              {working
                ? 'Загружаю VPN…'
                : editing
                  ? 'Сохранить'
                  : 'Добавить VPN'}
            </Button>
          </DialogActions>
        </Box>
      </Dialog>
      <Dialog
        open={!!removing}
        onClose={working ? undefined : () => setRemoving(null)}
        fullWidth
        maxWidth="sm"
      >
        <DialogTitle>Удалить {removing?.name}?</DialogTitle>
        <DialogContent>
          {removing?.server && users(removing.uid).length ? (
            <Typography>
              Сервер выбран для: {users(removing.uid).join(', ')}. Сначала
              выбери для них другое подключение и сохрани выбор.
            </Typography>
          ) : removing && users(removing.uid).length ? (
            <Stack spacing={2}>
              <Typography>
                {removing.name} выбран для: {users(removing.uid).join(', ')}.
              </Typography>
              <Typography>
                После удаления ссылки они останутся без интернета. На другой VPN
                они сами не переключатся. Вставь в {removing.name} новую ссылку,
                и они заработают снова, или выбери для них другой VPN.
              </Typography>
            </Stack>
          ) : (
            <Typography>Ссылка удалится с этого компьютера.</Typography>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRemoving(null)} disabled={working}>
            Отмена
          </Button>
          <Button
            color="error"
            variant="contained"
            disabled={
              working || !!(removing?.server && users(removing.uid).length)
            }
            onClick={() => removing && void remove(removing)}
          >
            {removing && !removing.server && users(removing.uid).length
              ? 'Удалить ссылку'
              : 'Удалить'}
          </Button>
        </DialogActions>
      </Dialog>
      {serverOpen && (
        <TunnelForm
          onClose={() => setServerOpen(false)}
          onAdded={() => void refetch()}
        />
      )}
    </BasePage>
  )
}
