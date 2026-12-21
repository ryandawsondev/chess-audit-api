/**
 * Win chance from an engine score: Lichess's curve, a port of scalachess `eval.scala`
 * (MIT licence, copyright Thibault Duplessis and the lichess contributors). It turns a score into
 * a number from 0 to 100 and judges nothing: what a change in it means is up to the client.
 */

/** Win chance, 0 to 100, for the side whose view `cp` is from. Scores past ±1000 count as ±1000. */
export function winChanceFromCp(cp: number): number {
  const clamped = Math.max(-1000, Math.min(1000, cp))
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * clamped)) - 1)
}

/** From a score with `cp` or `mate`. A forced mate counts as certain. Null if it has neither. */
export function winChance(score: { cp?: number | null; mate?: number | null }): number | null {
  const value = score.mate !== null && score.mate !== undefined ? (score.mate > 0 ? 100 : 0)
    : score.cp !== null && score.cp !== undefined ? winChanceFromCp(score.cp) : null
  return value === null ? null : Math.round(value * 100) / 100
}
