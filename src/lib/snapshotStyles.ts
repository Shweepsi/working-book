// A stored shift repeats a couple of dozen cell styles over a thousand cells, and
// a style is several times the rest of its cell: the snapshots kept for offline
// (lib/sharedGrid.ts) hold each style once, and their cells point at it.

type Content = Record<string, unknown>;

// The same style object is packed again every time the shift is saved.
const keys = new WeakMap<object, string>();

function keyOf(style: object): string {
  let key = keys.get(style);
  if (key === undefined) keys.set(style, (key = JSON.stringify(style)));
  return key;
}

const styled = (c: unknown): c is Content => !!c && typeof c === 'object' && 's' in c;

/** `cells` with each `c.s` replaced by its place in `styles`; the cells given are left alone. */
export function packStyles<T extends { c: unknown }>(cells: T[]): { cells: T[]; styles: unknown[] } {
  const styles: unknown[] = [];
  const places = new Map<string, number>();
  const packed = cells.map((cell) => {
    const { c } = cell;
    if (!styled(c) || !c.s || typeof c.s !== 'object') return cell;
    const key = keyOf(c.s);
    let at = places.get(key);
    if (at === undefined) places.set(key, (at = styles.push(c.s) - 1));
    return { ...cell, c: { ...c, s: at } };
  });
  return { cells: packed, styles };
}

/** The cells as they were; a snapshot without a style table is already so. */
export function unpackStyles<T extends { c: unknown }>(cells: T[], styles: unknown[] | undefined): T[] {
  if (!styles) return cells;
  return cells.map((cell) => {
    const { c } = cell;
    return styled(c) && typeof c.s === 'number' ? { ...cell, c: { ...c, s: styles[c.s] } } : cell;
  });
}
