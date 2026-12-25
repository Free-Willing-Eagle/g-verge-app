// The Russian list shown in the app: `node scripts/russian-sites.mjs` rewrites src/services/routing/russian-sites.json.
// The core itself reads the same category from geosite.dat; this copy only lets the owner see and search it.
import { writeFileSync } from 'node:fs'

const source =
  'https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/category-ru.list'
const response = await fetch(source)
if (!response.ok) throw new Error(`${source}: ${response.status}`)
const sites = new Set(
  (await response.text())
    .split('\n')
    .map((line) => line.trim().replace(/^\+\./, ''))
    .filter((line) => line.includes('.') && !/\.(ru|su|xn--p1ai)$/.test(line)),
)
const covered = (site) => {
  for (let at = site.indexOf('.'); at > 0; at = site.indexOf('.', at + 1))
    if (sites.has(site.slice(at + 1))) return true
  return false
}
const list = [...sites].filter((site) => !covered(site)).sort()
if (list.length < 300) throw new Error(`too few sites: ${list.length}`)
writeFileSync(
  new URL('../src/services/routing/russian-sites.json', import.meta.url),
  `${JSON.stringify(list, null, 2)}\n`,
)
console.log(list.length)
