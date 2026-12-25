import { isSubdomain, type Site, type Workspace } from './model'
import known from './russian-sites.json'

/** Sites of the built-in list outside the Russian zones, which are covered whole. */
export const russianSites: string[] = known

const zones = { ru: '.ru', su: '.su', 'xn--p1ai': '.рф' } as const

export const zoneOf = (value: string) =>
  zones[value.split('.').pop() as keyof typeof zones] ?? ''

const within = (value: string, parent: string) =>
  value === parent || isSubdomain(value, parent)

/** Why the Russian list opens or does not open this site directly. The closest choice of the owner wins. */
export function russianStatus(
  workspace: Workspace,
  value: string,
): { direct: boolean; by: 'added' | 'removed' | 'zone' | 'list' | 'none' } {
  const { add = [], skip = [] } = workspace.russia ?? {}
  const own = [
    ...add.map((site) => ({ value: site.value, by: 'added' as const })),
    ...skip.map((site) => ({ value: site.value, by: 'removed' as const })),
  ]
    .filter((site) => within(value, site.value))
    .sort((a, b) => b.value.length - a.value.length)[0]
  if (own) return { direct: own.by === 'added', by: own.by }
  if (zoneOf(value)) return { direct: true, by: 'zone' }
  if (russianSites.some((site) => within(value, site)))
    return { direct: true, by: 'list' }
  return { direct: false, by: 'none' }
}

const without = (sites: Site[] | undefined, value: string) =>
  (sites ?? []).filter((site) => site.value !== value)

/** Opens the site directly, or takes it out of the Russian list so it follows its program again. */
export function setRussianSite(
  workspace: Workspace,
  site: Site,
  direct: boolean,
): Pick<Workspace, 'russia'> {
  const cleared: Workspace = {
    ...workspace,
    russia: {
      add: without(workspace.russia?.add, site.value),
      skip: without(workspace.russia?.skip, site.value),
    },
  }
  const list = direct ? 'add' : 'skip'
  // The built-in list may already do what is asked; then nothing of the owner's has to be kept.
  if (russianStatus(cleared, site.value).direct !== direct)
    cleared.russia![list] = [...cleared.russia![list]!, site]
  const { add, skip } = cleared.russia!
  return { russia: add!.length || skip!.length ? { add, skip } : undefined }
}
