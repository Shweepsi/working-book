import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { sharedGrid, type GridSnapshot } from '../lib/sharedGrid';
import { useSyncStatus, type SyncSnapshot, type SyncStatus } from '../lib/sync';
import { CheckIcon, LocalIcon, OfflineIcon, RefreshIcon, UpIcon, WarnIcon } from './icons';

// One status for everything that syncs, whatever tab is showing: the app's data
// (logbook, schedule, protection…) and the shift's GridCraft workbook (Suivi,
// which Loading and Unloading read), each on its own channel. It reads as the
// state that most needs a look, with a line per channel.

const GLYPHS: Record<SyncStatus, ReactNode> = {
  idle: <CheckIcon size={14} strokeWidth={2.25} />,
  syncing: <RefreshIcon size={14} />,
  queued: <UpIcon size={14} />,
  offline: <OfflineIcon size={14} />,
  error: <WarnIcon size={14} />,
  disabled: <LocalIcon size={14} />,
};

// Worst first: the summary shows the state that most needs a look.
const RANK: Record<SyncStatus, number> = { error: 4, offline: 3, queued: 2, syncing: 1, idle: 0, disabled: -1 };

/** One channel: where it stands, what it still has to send. */
interface Channel {
  name: string;
  status: SyncStatus;
  pending: number;
  text: string;
}

const waiting = (n: number) => `${n} en attente`;

function dataChannel(s: SyncSnapshot): Channel {
  const text =
    s.status === 'idle'
      ? 'à jour'
      : s.status === 'syncing'
        ? `envoi en cours (${s.pending})`
        : s.status === 'queued'
          ? waiting(s.pending)
          : s.status === 'offline'
            ? `hors ligne${s.pending ? `, ${waiting(s.pending)}` : ''}`
            : `échec${s.pending ? `, ${waiting(s.pending)}` : ''}`;
  return { name: 'Saisies', status: s.status, pending: s.pending, text };
}

// The workbook only counts once a shift was opened in it on this device.
function gridChannel(g: GridSnapshot): Channel | null {
  if (g.status === 'disabled' || (g.templateId === null && !g.pending)) return null;
  const name = 'Classeur Suivi';
  const held = g.held ? `${g.held} saisie${g.held > 1 ? 's' : ''} refusée${g.held > 1 ? 's' : ''}, gardée${g.held > 1 ? 's' : ''} sur cet appareil` : '';
  switch (g.status) {
    case 'ready':
      if (held) return { name, status: 'error', pending: g.pending, text: held };
      return { name, status: 'idle', pending: 0, text: 'à jour' };
    case 'loading':
    case 'syncing':
      return { name, status: 'syncing', pending: g.pending, text: g.pending ? `envoi en cours (${g.pending})` : 'chargement' };
    case 'offline':
      return { name, status: 'offline', pending: g.pending, text: `hors ligne${g.pending ? `, ${waiting(g.pending)}` : ''}` };
    default:
      return { name, status: 'error', pending: g.pending, text: g.error ?? 'échec' };
  }
}

function relTime(ts: number, now: number): string {
  const sec = Math.max(0, Math.round((now - ts) / 1000));
  if (sec < 5) return 'à l’instant';
  if (sec < 60) return `il y a ${sec} s`;
  const min = Math.round(sec / 60);
  if (min < 60) return `il y a ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `il y a ${h} h`;
  return `il y a ${Math.round(h / 24)} j`;
}

export interface SyncSummary {
  status: SyncStatus;
  pending: number;
  /** The whole in one sentence. */
  text: string;
  /** Each channel's state, a line each. */
  details: string[];
}

/** Every channel together; null when nothing syncs (no Worker). */
export function useSyncSummary(): SyncSummary | null {
  const snap = useSyncStatus();
  const gridSnap = useSyncExternalStore(sharedGrid.subscribe, sharedGrid.getSnapshot);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  if (snap.status === 'disabled') return null;
  const channels = [dataChannel(snap), gridChannel(gridSnap)].filter((c): c is Channel => !!c);
  const status = channels.reduce<SyncStatus>((worst, c) => (RANK[c.status] > RANK[worst] ? c.status : worst), 'idle');
  const pending = channels.reduce((n, c) => n + c.pending, 0);
  const last = snap.lastSuccessAt ? ` · ${relTime(snap.lastSuccessAt, now)}` : '';
  const text =
    status === 'idle'
      ? `Tout est synchronisé${last}`
      : status === 'syncing'
        ? `Envoi en cours${pending ? ` (${pending})` : '…'}`
        : status === 'queued'
          ? `${pending} modification${pending > 1 ? 's' : ''} en attente`
          : status === 'offline'
            ? `Hors ligne${pending ? ` · ${waiting(pending)}` : ''} — envoi au retour du réseau`
            : `Échec de synchronisation${pending ? ` · ${waiting(pending)}` : ''}`;
  return { status, pending, text, details: channels.map((c) => `${c.name} : ${c.text}`) };
}

/** Where the sync stands, heading the settings and the header's menu. */
export default function SyncRow() {
  const s = useSyncSummary();
  if (!s) return null;
  return (
    // Focusable, so a tap or the keyboard opens the bubble as a hover does.
    <div className={`sync-row is-${s.status}`} role="status" tabIndex={0}>
      <span className="sync-glyph" aria-hidden="true">{GLYPHS[s.status]}</span>
      <span>{s.text}</span>
      <span className="sync-tip">
        {s.details.map((l) => (
          <span key={l}>{l}</span>
        ))}
      </span>
    </div>
  );
}
