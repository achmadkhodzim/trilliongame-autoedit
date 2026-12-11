/** The edits waiting for review (oldest first), seen from one job: the one before it, the one after it, and how many others are waiting. */
export function reviewNeighbours<T extends { id: string; created: number; status: string; ready?: number | null; has_output?: boolean }>(
  all: T[],
  current: { id: string; created: number },
): { prev: T | undefined; next: T | undefined; left: number } {
  const queue = all.filter((j) => j.status === 'done' && !j.ready && j.has_output !== false).sort((a, b) => a.created - b.created)
  const others = queue.filter((j) => j.id !== current.id)
  const next = others.find((j) => j.created > current.created) || others[0]
  const before = others.filter((j) => j.created < current.created)
  return { prev: before[before.length - 1], next, left: others.length }
}
