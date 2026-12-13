import { useEffect, useRef, useState } from 'react';
import type { Density, Look, Theme } from '../types';
import { fmtStamp } from '../lib/format';
import { applyUpdate, checkForUpdate, useUpdateWaiting } from '../lib/pwa';
import { useToast } from '../lib/toast';
import { ADVANCED, IS_DEV_BUILD, SHOWS_ADVANCED, setAdvanced } from '../lib/channel';
import SyncRow, { useSyncSummary } from './SyncIndicator';
import { SettingsIcon, ThemeAutoIcon, ThemeDarkIcon, ThemeLightIcon } from './icons';

// The build stamp, formatted once: it is a compile-time constant, and the
// popover re-renders on every theme or density press. Empty when the build had
// no git to ask (see vite.config.ts) — better a missing line than a bad date.
const BUILT_AT = __APP_BUILT_AT__ ? fmtStamp(__APP_BUILT_AT__) : '';

const THEMES = [
  { key: 'auto', label: 'Auto', Glyph: ThemeAutoIcon },
  { key: 'light', label: 'Clair', Glyph: ThemeLightIcon },
  { key: 'dark', label: 'Sombre', Glyph: ThemeDarkIcon },
] as const satisfies readonly { key: Theme; label: string; Glyph: unknown }[];

const DENSITIES = [
  { key: 'compact', label: 'Compact' },
  { key: 'normal', label: 'Normal' },
  { key: 'advanced', label: 'Avancé' },
] as const satisfies readonly { key: Density; label: string }[];

const LOOKS = [
  { key: 'papier', label: 'Papier' },
  { key: 'verre', label: 'Verre' },
  { key: 'ceramique', label: 'Céramique' },
] as const satisfies readonly { key: Look; label: string }[];

export interface SettingsPanelProps {
  theme: Theme;
  onThemeChange: (theme: Theme) => void;
  density: Density;
  onDensityChange: (density: Density) => void;
  look: Look;
  onLookChange: (look: Look) => void;
  /** Closes whatever shows the panel (the gear's popover, the header's menu). */
  onClose: () => void;
}

interface SettingsProps extends Omit<SettingsPanelProps, 'onClose'> {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** The settings themselves: theme, style, density, version. */
export function SettingsPanel({ theme, onThemeChange, density, onDensityChange, look, onLookChange }: SettingsPanelProps) {
  const toast = useToast();
  // Mirrors the service worker's "a new version is parked and waiting" state,
  // so the button can promise an update rather than only a search for one.
  const updateWaiting = useUpdateWaiting();
  const [checking, setChecking] = useState(false);

  // Seven quick taps on the version toggle mode Avancé (Android-style). A Dev
  // build already shows everything, so it has nothing to toggle.
  const taps = useRef({ n: 0, at: 0 });
  function tapVersion() {
    if (IS_DEV_BUILD) return;
    const now = Date.now();
    const t = taps.current;
    t.n = now - t.at < 600 ? t.n + 1 : 1;
    t.at = now;
    if (t.n >= 7) {
      t.n = 0;
      setAdvanced(!ADVANCED);
    } else if (t.n >= 4) {
      toast.show({ message: `Encore ${7 - t.n} pour ${ADVANCED ? 'quitter' : 'activer'} le mode avancé` });
    }
  }

  // One button, one meaning: « mets-moi à jour ». A version already parked is
  // reported as `ready` on the spot; otherwise we go look for one and apply
  // whatever we find, because someone who pressed this didn't press it to be
  // told a version exists. `unsupported` — no service worker at all — joins
  // that path: applyUpdate() answers it with a plain reload, which is exactly
  // what an update means there. The two outcomes that stop here, "rien de
  // neuf" and "pas de réseau", say so out loud.
  async function update() {
    setChecking(true);
    try {
      const result = await checkForUpdate();
      if (result === 'ready' || result === 'unsupported') {
        applyUpdate();
      } else if (result === 'offline') {
        toast.show({ message: 'Hors ligne — impossible de vérifier' });
      } else if (result === 'error') {
        toast.show({ message: 'Vérification impossible — réseau ?' });
      } else {
        toast.show({ message: 'Application à jour' });
      }
    } finally {
      setChecking(false);
    }
  }

  return (
    <>
      <div>
        <h4>Thème</h4>
        <div className="seg" role="group" aria-label="Thème">
          {THEMES.map((t) => (
            <button
              key={t.key}
              type="button"
              className={theme === t.key ? 'active' : ''}
              onClick={() => onThemeChange(t.key)}
              aria-pressed={theme === t.key}
            >
              <span className="glyph" aria-hidden="true"><t.Glyph size={14} /></span>
              {t.label}
            </button>
          ))}
        </div>
      </div>
      {SHOWS_ADVANCED && (
      <div>
        <h4>Style</h4>
        <div className="seg" role="group" aria-label="Style">
          {LOOKS.map((l) => (
            <button
              key={l.key}
              type="button"
              className={look === l.key ? 'active' : ''}
              onClick={() => onLookChange(l.key)}
              aria-pressed={look === l.key}
            >
              {l.label}
            </button>
          ))}
        </div>
      </div>
      )}
      <div>
        <h4>Densité</h4>
        <div className="seg" role="group" aria-label="Densité">
          {DENSITIES.map((d) => (
            <button
              key={d.key}
              type="button"
              className={density === d.key ? 'active' : ''}
              onClick={() => onDensityChange(d.key)}
              aria-pressed={density === d.key}
            >
              {d.label}
            </button>
          ))}
        </div>
      </div>
      <div>
        <h4>Version</h4>
        <div className="popover-help popover-version mono" onClick={tapVersion}>
          {__APP_VERSION__} · {__APP_COMMIT__}
          {ADVANCED && ' · avancé'}
          {BUILT_AT && (
            <>
              <br />
              {BUILT_AT}
            </>
          )}
        </div>
        <button
          type="button"
          className={`btn popover-action${updateWaiting ? ' accent' : ''}`}
          onClick={() => void update()}
          disabled={checking}
        >
          {checking ? 'Recherche…' : updateWaiting ? 'Mettre à jour' : 'Rechercher une mise à jour'}
        </button>
        {updateWaiting && (
          <div className="popover-help">Une nouvelle version est prête — le bouton recharge l’application.</div>
        )}
      </div>
    </>
  );
}

export default function Settings({ open, onOpenChange, ...panel }: SettingsProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  // The sync has no place of its own in the header: a dot on the gear while it
  // has something to say, the whole of it at the top of the popover.
  const sync = useSyncSummary();
  const alert = sync && sync.status !== 'idle' ? sync : null;

  useEffect(() => {
    if (!open) return;
    function onDoc(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) onOpenChange(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onOpenChange(false);
    }
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, onOpenChange]);

  return (
    <div className="settings-wrap" ref={wrapRef}>
      <button
        type="button"
        className="btn gear"
        onClick={() => onOpenChange(!open)}
        aria-expanded={open}
        aria-label={alert ? `Paramètres, ${alert.text}` : 'Paramètres'}
        title={sync ? `Paramètres\n${sync.text}` : 'Paramètres'}
      >
        <SettingsIcon />
        {alert && <span className={`hdr-dot is-${alert.status}`} aria-hidden="true" />}
      </button>
      {open && (
        <div className="popover" role="dialog" aria-label="Paramètres">
          <SyncRow />
          <SettingsPanel {...panel} onClose={() => onOpenChange(false)} />
        </div>
      )}
    </div>
  );
}
