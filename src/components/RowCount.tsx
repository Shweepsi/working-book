// The Bilan button's figure beside a shift of the header's menu: the rows it
// still has to look at. A shift is read, and followed, while its row stays in view.

import { useEffect, useRef, useState } from 'react';
import type { Partition } from '../lib/sharedGrid';
import { dwell } from '../lib/shiftMenu';
import { useValidations } from '../lib/useValidations';
import { useToCheck } from './SuiviBilan';

export default function RowCount({ date, poste }: Partition) {
  const box = useRef<HTMLSpanElement>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const see = dwell(setShown);
    const io = new IntersectionObserver((entries) => see(entries[entries.length - 1].isIntersecting), { root: el.closest('.sp-list') });
    io.observe(el);
    return () => {
      io.disconnect();
      see(false);
    };
  }, []);
  // The box keeps its width while empty, so nothing moves when the figure lands.
  return (
    <span ref={box} className="sp-count">
      {shown && <Figure date={date} poste={poste} />}
    </span>
  );
}

function Figure({ date, poste }: Partition) {
  const part = { date, poste };
  const [validations] = useValidations(part, false);
  const n = useToCheck(part, validations);
  if (!n) return null;
  const said = `${n} ligne${n > 1 ? 's' : ''} à vérifier`;
  return (
    <span className="sb-count" role="img" aria-label={said} title={said}>
      {n > 99 ? '99+' : n}
    </span>
  );
}
