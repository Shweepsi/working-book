/** The left margin that brings an item of `width` to the middle of a line of
 *  `room`, given what is already taken on that line before and after it; as
 *  near as the two sides allow when the middle isn't free. */
export function centerShift(room: number, before: number, width: number, after: number): number {
  return Math.max(0, Math.min((room - width) / 2 - before, room - before - width - after));
}
