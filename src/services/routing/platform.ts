import getSystem from '@/utils/get-system'

export const isWindows = getSystem() === 'windows'

export const deviceOs = isWindows ? 'Windows' : 'macOS'
