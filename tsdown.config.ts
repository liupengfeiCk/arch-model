import { clientBundle } from '../../client/tsdown.client.ts'

export default clientBundle(
  'dsh-harness-arch-model-bundle',
  ['lib/types/index.js'],
  { hostPhase: true, clientDir: 'ui' },
)
