// The shift's closed gaps: one synced partition per (date, poste), like the
// protection plates (`/api/validations`, last write wins, offline queue).

import type { Partition } from './sharedGrid';
import { load } from './storage';
import { useSyncedState } from './sync';
import { normalizeValidations, type ValidationState } from './validation';

/** `live` follows the other devices: while the bilan is open. */
export function useValidations(part: Partition | null, live: boolean): [ValidationState, (next: (prev: ValidationState) => ValidationState) => void] {
  const key = part ? `wb.validations.${part.date}.${part.poste}` : 'wb.validations.none';
  const [value, setValue] = useSyncedState<ValidationState>(
    key,
    part ? { domain: 'validations', params: { date: part.date, poste: part.poste } } : null,
    () => normalizeValidations(load<unknown>(key, null)),
    { live },
  );
  return [normalizeValidations(value), (next) => setValue((p) => next(normalizeValidations(p)))];
}
