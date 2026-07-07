import { useEffect } from 'react'
import { MapScreen } from '@/components/MapScreen'
import { PlayScreen } from '@/components/PlayScreen'
import { decodeStageData, SHARE_PARAM } from '@/stages'
import { useGame } from '@/state/store'

export default function App() {
  const view = useGame((s) => s.view)

  // Shared stage (phase 7 B-2): if the URL carries an encoded stage, decode and
  // open it (in sandbox mode, so an untrusted stage can't touch progression),
  // then strip the param so reloads/navigation don't re-trigger it.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const token = params.get(SHARE_PARAM)
    if (!token) return
    try {
      useGame.getState().loadSharedStage(decodeStageData(token))
    } catch {
      // Malformed/old share link — ignore and start at the map.
    }
    params.delete(SHARE_PARAM)
    const qs = params.toString()
    window.history.replaceState(
      null,
      '',
      window.location.pathname + (qs ? `?${qs}` : '') + window.location.hash,
    )
  }, [])

  return view === 'map' ? <MapScreen /> : <PlayScreen />
}
