import { useEffect } from 'react'

import { useQuery } from '@/services/query-client'
import type { Workspace } from '@/services/routing/model'
import {
  applyWorkspace,
  loadWorkspace,
  reconcileWholeOnly,
  WholeOnlyRefused,
} from '@/services/routing/workspace'
import { routingDraft, useRoutingDraft } from '@/store/routing-draft'

export function useRoutingWorkspace() {
  const query = useQuery({
    queryKey: ['personal-routing-workspace'],
    queryFn: loadWorkspace,
    retry: false,
  })
  const state = useRoutingDraft()
  useEffect(() => {
    if (!query.data) return
    routingDraft.hydrate(query.data.workspace)
    reconcileWholeOnly({
      ...query.data.workspace,
      sourceIds: query.data.sources.map((source) => source.uid!),
    })
      .then((changed) => changed && routingDraft.adopt(changed))
      .catch(() => undefined)
  }, [query.data])
  const save = async (patch: Partial<Workspace> = {}) => {
    if (!state.draft || !query.data) return false
    const workspace = {
      ...state.draft,
      ...patch,
      sourceIds: query.data.sources.map((source) => source.uid!),
    }
    const saved = query.data.workspace
    const wasOnly = {
      claude: !!saved.claude?.code,
      openai: !!saved.openai?.code,
    }
    routingDraft.start()
    try {
      await applyWorkspace(workspace, wasOnly)
      routingDraft.success(workspace)
      return true
    } catch (error) {
      routingDraft.fail(
        error instanceof Error
          ? error.message
          : 'Не удалось сохранить выбор. Проверь подключения и повтори.',
      )
      // The switch does not stay on when the system guard did not stand behind it.
      if (error instanceof WholeOnlyRefused) {
        const choice = workspace[error.service]
        if (choice)
          routingDraft.change({
            [error.service]: { ...choice, code: wasOnly[error.service] },
          })
      }
      return false
    }
  }
  // For saves after a wait: edits the owner made meanwhile are never saved behind their back.
  const saveIfClean = async () => {
    const now = routingDraft.current()
    if (!now.draft || now.saved !== JSON.stringify(now.draft)) return false
    return save(now.draft)
  }
  return {
    ...query,
    ...state,
    loadError: query.error,
    dirty: !!state.draft && state.saved !== JSON.stringify(state.draft),
    save,
    saveIfClean,
    change: routingDraft.change,
  }
}
