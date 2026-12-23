import { createPortal } from 'react-dom';
import { useEffect, useRef, type ReactNode } from 'react';
import { X, TriangleExclamationPoint, RotateCcw } from 'lucide-react';
import type { Confidence, EventState, Provenance, RiskClass } from '../../types';
import { PROVENANCE, RISK_COLOR, RISK_LABEL, STATE } from '../../theme';

export function ProvenanceBadge({ p, compact = false }: { p: Provenance; compact?: boolean }) {
  const meta = PROVENANCE[p];
  return (
    <span className="chip" style={{ color: meta.color, height: compact ? 20 : 22, fontSize: compact ? 11 : 11.5 }} title={meta.hint}>
      {meta.label}
    </span>
  );
}

export function StateChip({ state }: { state: EventState }) {
  const s = STATE[state];
  return (
    <span className="chip" style={{ color: s.color }}>
      <span className="dot" />
      {s.label}
    </span>
  );
}

export function RiskChip({ risk, solid = false }: { risk: RiskClass; solid?: boolean }) {
  return solid ? (
    <span className="chip chip-solid" style={{ background: RISK_COLOR[risk], color: risk === 'critical' ? '#fff' : '#121416' }}>
      {RISK_LABEL[risk]}
    </span>
  ) : (
    <span className="chip" style={{ color: RISK_COLOR[risk] }}>{RISK_LABEL[risk]}</span>
  );
}

const CONF_BARS: Record<Confidence, number> = { low: 1, medium: 2, high: 3 };
export function ConfidenceChip({ c }: { c: Confidence }) {
  return (
    <span className="chip" style={{ color: '#c3cad0', borderColor: '#3a424a' }} title="Prediction confidence, shown separately from risk">
      <span className="flex items-end gap-[2px]" aria-hidden>
        {[1, 2, 3].map((i) => (
          <span key={i} className="w-[3px] rounded-[1px]" style={{ height: 3 + i * 2, background: i <= CONF_BARS[c] ? '#c3cad0' : '#3a424a' }} />
        ))}
      </span>
      Conf. {c}
    </span>
  );
}

export function Switch({ checked, onChange, label, id }: { checked: boolean; onChange: (v: boolean) => void; label: string; id: string }) {
  return (
    <span className="switch">
      <input id={id} type="checkbox" role="switch" aria-label={label} checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="track" />
      <span className="knob" />
    </span>
  );
}

export function HwSeg<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="hw-seg" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function FlatSeg<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="flat-seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Radar({ small = false, label }: { small?: boolean; label?: string }) {
  return <span className={`radar ${small ? 'radar-sm' : ''} inline-block`} role="status" aria-label={label ?? 'Loading'} />;
}

export function Skeleton({ className = '' }: { className?: string }) {
  return <div className={`skeleton ${className}`} />;
}

export function EmptyState({ icon, title, body, action }: { icon: ReactNode; title: string; body: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center text-center gap-2 px-6 py-10 text-mute animate-fade-in">
      <div className="w-11 h-11 rounded-full border border-line2 flex items-center justify-center text-dim">{icon}</div>
      <div className="text-ink font-semibold text-[14px]">{title}</div>
      <p className="text-[13px] max-w-[260px]">{body}</p>
      {action}
    </div>
  );
}

export function ErrorState({ title, detail, onRetry }: { title: string; detail: string; onRetry?: () => void }) {
  return (
    <div className="flex flex-col items-center text-center gap-2 px-6 py-10">
      <TriangleExclamationPoint size={22} className="text-amber" />
      <div className="font-semibold">{title}</div>
      <p className="text-[13px] text-mute max-w-[320px]">{detail}</p>
      {onRetry && (
        <button className="btn mt-1" onClick={onRetry}>
          <RotateCcw size={14} /> Retry
        </button>
      )}
    </div>
  );
}

export function Section({ title, aside, children, className = '' }: { title: ReactNode; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`border-b border-line px-4 py-3 ${className}`}>
      <div className="flex items-center justify-between gap-2 mb-2">
        <h3 className="panel-title">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function Meter({ value, color, label }: { value: number; color: string; label?: string }) {
  return (
    <div className="h-[6px] rounded-[1px] bg-s3 overflow-hidden" role="meter" aria-valuenow={Math.round(value * 100)} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      <div className="h-full" style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%`, background: color }} />
    </div>
  );
}

export function KV({ k, v, mono = false }: { k: ReactNode; v: ReactNode; mono?: boolean }) {
  return (
    <div className="flex flex-col gap-[2px]">
      <span className="label">{k}</span>
      <span className={`text-[13px] font-medium ${mono ? 'font-mono' : ''}`}>{v}</span>
    </div>
  );
}

/** Keyboard manners of a window on top of the page: focus goes in, Tab stays in, Escape closes it, and focus goes back to where it was. */
export function useDialog(open: boolean, onClose: () => void) {
  const box = useRef<HTMLDivElement>(null), close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open || !box.current) return;
    const el = box.current, before = document.activeElement as HTMLElement | null;
    const stops = () => [...el.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea')].filter((e) => !(e as HTMLButtonElement).disabled);
    if (el.tabIndex >= -1 && el.hasAttribute('tabindex')) el.focus(); else stops()[0]?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); close.current(); return; }
      if (e.key !== 'Tab') return;
      const all = stops(), at = document.activeElement, first = all[0], last = all[all.length - 1];
      if (!el.contains(at) || (e.shiftKey && (at === first || at === el))) { e.preventDefault(); (e.shiftKey ? last : first)?.focus(); }
      else if (!e.shiftKey && at === last) { e.preventDefault(); first?.focus(); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => { window.removeEventListener('keydown', onKey, true); before?.focus?.(); };
  }, [open]);
  return box;
}

export function Modal({ open, title, onClose, children, footer }: { open: boolean; title: string; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  const ref = useDialog(open, onClose);
  if (!open) return null;
  // at the top of the page: inside a glass panel (backdrop-filter) `fixed` would mean "fixed to the panel"
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 animate-fade-in" onMouseDown={onClose}>
      <div ref={ref} role="dialog" aria-modal="true" aria-label={title} className="w-full max-w-[460px] bg-s1 border border-line2 rounded-[6px] shadow-2xl" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-4 h-12 border-b border-line">
          <h2 className="text-[15px] font-semibold">{title}</h2>
          <button className="btn-ghost btn !px-2" onClick={onClose} aria-label="Close"><X size={16} /></button>
        </div>
        <div className="p-4">{children}</div>
        {footer && <div className="flex justify-end gap-2 px-4 py-3 border-t border-line">{footer}</div>}
      </div>
    </div>,
    document.querySelector('[data-map-root]') ?? document.body,
  );
}
