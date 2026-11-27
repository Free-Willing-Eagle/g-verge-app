import { useQuery } from '@/services/query-client'
import { checkUpdateSafe } from '@/services/update'

/** Asks the public release page; failures stay quiet in the sidebar and are explained in «Настройки». */
export function useAppUpdate() {
  return useQuery({
    queryKey: ['g-verge-update'],
    queryFn: async () => {
      const update = await checkUpdateSafe()
      return update ? { version: update.version } : null
    },
    retry: false,
    staleTime: 6 * 60 * 60 * 1000,
    refetchInterval: 24 * 60 * 60 * 1000,
    refetchOnWindowFocus: false,
  })
}
