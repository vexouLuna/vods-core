import { ref, shallowRef } from 'vue'
import type { GamePlayed } from '../../index'
import { useVodsContext } from '../../vue/index'
import { loadGamesPlayed } from '../lib/gamesPlayed'

/** Every game in the archive (null until loaded), and what went wrong; `fetchGames(true)` tries again. */
export function useGamesPlayed() {
  const { client } = useVodsContext()
  const games = shallowRef<GamePlayed[] | null>(null)
  const gamesError = ref<string | null>(null)
  function fetchGames(retry = false) {
    gamesError.value = null
    loadGamesPlayed(client, retry)
      .then((g) => (games.value = g))
      .catch((e: Error) => (gamesError.value = e.message || 'Something went wrong'))
  }
  fetchGames()
  return { games, gamesError, fetchGames }
}
