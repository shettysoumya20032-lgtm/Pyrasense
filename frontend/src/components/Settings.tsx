// Settings, shared by the first page and the command centre. For now: the language.
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Languages, Settings as Gear, X } from 'lucide-react';
import { LANGS, setLanguage } from '../i18n';
import { useLanguage } from '../i18n/useLanguage';

/** Opens the settings. `where`: a round button in the command centre's bar, or the current language in the first page's bar. */
export function SettingsButton({ where }: { where: 'command' | 'story' }) {
  const [open, setOpen] = useState(false), code = useLanguage(), l = LANGS.find((x) => x.code === code) ?? LANGS[0];
  return (
    <>
      {where === 'command' ? (
        <button type="button" className="icon-btn set-btn" aria-label="Settings and language" title="Settings and language" aria-haspopup="dialog" onClick={() => setOpen(true)}><Gear size={17} /><span translate="no" lang={l.code} className="hidden 2xl:inline">{l.own}</span></button>
      ) : (
        <button type="button" className="bar-lang" aria-label="Settings and language" title="Settings and language" aria-haspopup="dialog" onClick={() => setOpen(true)}><Languages size={17} strokeWidth={1.9} aria-hidden /><span translate="no" lang={l.code}>{l.own}</span></button>
      )}
      {open && <Settings onClose={() => setOpen(false)} />}
    </>
  );
}

function Settings({ onClose }: { onClose: () => void }) {
  const code = useLanguage(), box = useRef<HTMLDivElement>(null), [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current?.querySelector<HTMLElement>('input:checked')?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
      if (e.key !== 'Tab') return;
      const all = [...box.current!.querySelectorAll<HTMLElement>('button, input:checked')], i = all.indexOf(document.activeElement as HTMLElement);
      e.preventDefault(); all[(i + (e.shiftKey ? all.length - 1 : 1)) % all.length]?.focus();
    };
    window.addEventListener('keydown', key, true);
    return () => { window.removeEventListener('keydown', key, true); before?.focus?.(); };
  }, [onClose]);
  return createPortal(
    <div className="set-back" onMouseDown={onClose} data-lenis-prevent>
      <div ref={box} className="set-box" role="dialog" aria-modal="true" aria-label="Settings" onMouseDown={(e) => e.stopPropagation()}>
        <header><h2>Settings</h2><button type="button" className="set-x" aria-label="Close" onClick={onClose}><X size={18} /></button></header>
        <fieldset>
          <legend><Languages size={19} aria-hidden /><span>Language</span></legend>
          <div className="set-langs" translate="no">
            {LANGS.map((l) => (
              <label key={l.code} data-on={l.code === code || undefined} data-busy={l.code === busy || undefined}>
                <input type="radio" name="language" value={l.code} checked={l.code === code} onChange={() => { setBusy(l.code); void setLanguage(l.code).finally(() => setBusy(null)); }} />
                <b lang={l.code}>{l.own}</b><small lang="en">{l.name}</small><Check size={16} strokeWidth={3} aria-hidden />
              </label>
            ))}
          </div>
        </fieldset>
        {code !== 'en' && <p>Written by AI and not yet checked by a native speaker. Text without a translation stays in English.</p>}
      </div>
    </div>,
    document.body,
  );
}
