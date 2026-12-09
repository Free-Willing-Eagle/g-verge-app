import {
  type AppRoute,
  type Site,
  type SiteList,
  siteAddress,
  type Workspace,
} from './model'

/** «1 сайт», «3 сайта», «12 сайтов». */
export const sitesCount = (count: number) => {
  const tens = count % 100
  const ones = count % 10
  const word =
    tens > 10 && tens < 20
      ? 'сайтов'
      : ones === 1
        ? 'сайт'
        : ones > 1 && ones < 5
          ? 'сайта'
          : 'сайтов'
  return `${count} ${word}`
}

export type PastedSites = {
  sites: Site[]
  /** Sites written more than once; each is kept once. */
  repeated: string[]
  /** Pieces that are not a site address, apart from list numbering and bullets. */
  invalid: string[]
}

const wrapping = /^["'«»“”„‘’`(<[{]+|["'«»“”„‘’`)>\]}.,;:!?]+$/g
// Numbering and bullets of a pasted list.
const marker = /^(?:\d+[.)]?|[-–—•*#№]+)$/

/** Reads sites from pasted links and addresses separated by line breaks, spaces, commas or semicolons. */
export function readPastedSites(text: string): PastedSites {
  const sites = new Map<string, Site>()
  const repeated = new Set<string>()
  const invalid = new Set<string>()
  for (const piece of text.split(/[\s,;]+/)) {
    const token = piece.replace(wrapping, '')
    if (!token || marker.test(token)) continue
    let site: Site
    try {
      site = siteAddress(token)
    } catch {
      invalid.add(token)
      continue
    }
    const known = sites.get(site.value)
    if (known) repeated.add(known.name)
    else sites.set(site.value, site)
  }
  return {
    sites: [...sites.values()],
    repeated: [...repeated],
    invalid: [...invalid],
  }
}

/** Where a site is chosen now: alone, in a list, or nowhere. */
export function siteOwner(
  workspace: Workspace,
  value: string,
): { single: AppRoute } | { list: SiteList } | null {
  const single = workspace.routes.find(
    (route) => route.match === 'domain' && route.value === value,
  )
  if (single) return { single }
  const list = workspace.siteLists?.find((item) =>
    item.sites.some((site) => site.value === value),
  )
  return list ? { list } : null
}

export type ListChanges = {
  /** Sites chosen alone now that move into the list. */
  fromSingle: Site[]
  /** Sites that move here from other lists. */
  fromLists: { site: Site; list: string }[]
  added: Site[]
  removed: Site[]
}

/** What saving the list changes, shown before anything is saved. */
export function listChanges(
  workspace: Workspace,
  listId: string | null,
  sites: Site[],
): ListChanges {
  const before =
    workspace.siteLists?.find((list) => list.id === listId)?.sites ?? []
  const fromSingle: Site[] = []
  const fromLists: { site: Site; list: string }[] = []
  for (const site of sites) {
    const owner = siteOwner(workspace, site.value)
    if (!owner) continue
    if ('single' in owner) fromSingle.push(site)
    else if (owner.list.id !== listId)
      fromLists.push({ site, list: owner.list.name })
  }
  const values = new Set(sites.map((site) => site.value))
  return {
    fromSingle,
    fromLists,
    added: sites.filter(
      (site) => !before.some((item) => item.value === site.value),
    ),
    removed: before.filter((site) => !values.has(site.value)),
  }
}

/** Saves the list; its sites leave any other place, so every site has exactly one choice. */
export function saveSiteList(
  workspace: Workspace,
  list: SiteList,
): Pick<Workspace, 'routes' | 'siteLists'> {
  const values = new Set(list.sites.map((site) => site.value))
  const lists = (workspace.siteLists ?? []).map((item) =>
    item.id === list.id
      ? list
      : {
          ...item,
          sites: item.sites.filter((site) => !values.has(site.value)),
        },
  )
  return {
    routes: workspace.routes.filter(
      (route) => !(route.match === 'domain' && values.has(route.value)),
    ),
    siteLists: lists.some((item) => item.id === list.id)
      ? lists
      : [...lists, list],
  }
}

/** Chooses a connection for one site; a site taken from a list stays alone with the new choice. */
export function saveSingleSite(
  workspace: Workspace,
  site: Site,
  target: string,
): Pick<Workspace, 'routes' | 'siteLists'> {
  const existing = workspace.routes.find(
    (route) => route.match === 'domain' && route.value === site.value,
  )
  return {
    routes: existing
      ? workspace.routes.map((route) =>
          route.id === existing.id ? { ...route, target } : route,
        )
      : [
          ...workspace.routes,
          {
            id: crypto.randomUUID(),
            name: site.name,
            match: 'domain',
            value: site.value,
            target,
            enabled: true,
          },
        ],
    siteLists: workspace.siteLists?.map((list) => ({
      ...list,
      sites: list.sites.filter((item) => item.value !== site.value),
    })),
  }
}
