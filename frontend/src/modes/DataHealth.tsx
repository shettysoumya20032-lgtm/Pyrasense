import { useEffect, useState } from 'react';
import { CheckCircle2, Cpu, Database, HardDrive, Radio, ShieldAlert, Wifi, WifiOff } from 'lucide-react';
import { useStore } from '../state/store';
import { ProvenanceBadge } from '../components/ui';
import { C, DEVICE_STATUS, PROVENANCE } from '../theme';
import type { Dataset, Provenance, ServiceStatus } from '../types';
import { ago, hourToMs } from '../utils/format';
import { GRID, NOW_INDEX } from '../config';
import { refreshSavedRuns, sourceInfo } from '../services/source';
import { WildlifeModelSection } from './ModelResults';

const VALID: Record<Dataset['validation'], { label: string; color: string }> = {
  valid: { label: 'Valid', color: C.veg },
  warnings: { label: 'Warnings', color: C.amber },
  invalid: { label: 'Invalid', color: C.red },
  not_loaded: { label: 'Not loaded', color: C.dim },
};
const SVC: Record<ServiceStatus['status'], { label: string; color: string }> = {
  connected: { label: 'Connected', color: C.veg },
  mock: { label: 'Mock mode', color: C.amber },
  not_connected: { label: 'Not connected', color: C.dim },
  degraded: { label: 'Degraded', color: C.orange },
};

export function DataHealthPage() {
  const { data, devices } = useStore();
  const groups: { p: Provenance; title: string }[] = [
    { p: 'observed', title: 'Observed (real data)' },
    { p: 'modelled', title: 'Modelled (reanalysis)' },
    { p: 'historical', title: 'Imported historical data' },
    { p: 'simulated', title: 'Synthetic demonstration data' },
  ];
  const src = sourceInfo();
  // Saved simulation runs change while the site is open; re-read them when this page opens.
  const [runs, setRuns] = useState(() => ({ runs: src.runs, comparisons: src.comparisons }));
  useEffect(() => {
    let live = true;
    void refreshSavedRuns().then(() => { if (live) setRuns({ runs: sourceInfo().runs, comparisons: sourceInfo().comparisons }); });
    return () => { live = false; };
  }, []);
  const now = hourToMs(NOW_INDEX) + 20 * 60_000;
  return (
    <div className="absolute inset-0 overflow-auto scroll-thin bg-bg z-10">
      <div className="max-w-[1180px] mx-auto px-4 md:px-6 py-5 flex flex-col gap-6">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-[22px] font-semibold">Data and system health</h1>
            <p className="text-[13px] text-mute">Where every number on screen comes from, and what is connected right now.</p>
          </div>
          <span className="chip" style={{ color: src.kind === 'database' ? C.veg : C.amber }}><span className="dot" />{src.kind === 'database' ? `Database, ${src.dbFile}` : 'Built-in demo data'}</span>
        </header>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-px bg-line border border-line rounded-[10px] overflow-hidden">
          {groups.map((g) => {
            const n = data.datasets.filter((d) => d.provenance === g.p).length;
            return (
              <div key={g.p} className="bg-s1 px-4 py-3">
                <div className="flex items-center justify-between"><span className="text-[13px] font-medium">{g.title}</span><ProvenanceBadge p={g.p} compact /></div>
                <div className="text-[26px] font-semibold mt-1" style={{ color: n ? PROVENANCE[g.p].color : C.dim }}>{n}</div>
                <div className="text-[12px] text-dim">{n === 0 ? 'none in this build' : `dataset${n === 1 ? '' : 's'}`}, {PROVENANCE[g.p].hint.toLowerCase()}</div>
              </div>
            );
          })}
        </div>

        <section>
          <h2 className="panel-title mb-2 flex items-center gap-2"><HardDrive size={14} /> Database</h2>
          {src.kind === 'database' ? (
            <div className="border border-line rounded-[10px] bg-s1 px-4 py-3 text-[12px] flex flex-col gap-3">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <Fact k="File" v={src.dbFile ?? '—'} mono />
                <Fact k="Scenario" v={src.scenarioName ?? '—'} />
                <Fact k="Schema revision" v={src.alembicRevision ?? '—'} mono />
                <Fact k="Saved simulation runs" v={`${runs.runs.length} runs, ${runs.comparisons.length} comparisons`} />
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-mute">
                {['terrain_cells', 'weather_hours', 'cameras', 'units', 'wildlife_herds', 'wildlife_anomalies', 'sim_configs', 'sim_runs', 'sim_frames', 'sim_events']
                  .filter((t) => t in src.counts)
                  .map((t) => <span key={t}><span className="font-mono text-ink">{t}</span> {src.counts[t].toLocaleString('en-IN')}</span>)}
              </div>
              <p className="text-dim">{src.savesIn === 'browser'
                ? 'Row counts of the database file this site was published with. There is no database server online, so a summary of each run you finish in Live simulation, and of each strategy comparison, is saved in this browser only. Nobody else can see it.'
                : 'Row counts as loaded. Every run you finish in Live simulation, and every strategy comparison, is saved to the sim_* tables of the working copy (database/pyrasense_local.db); the shipped file is never changed.'}</p>
              {runs.runs.length > 0 && (
                <div className="overflow-x-auto border border-line rounded-[10px]">
                  <table className="w-full text-[12px] min-w-[620px]">
                    <thead className="bg-s2 text-mute text-left"><tr>{['Saved run', 'Scenario', 'Seed', 'Burned', 'First alert', 'Verified', 'Saved at'].map((h) => <th key={h} className="font-medium px-3 py-1.5">{h}</th>)}</tr></thead>
                    <tbody>
                      {runs.runs.slice(0, 6).map((r) => (
                        <tr key={r.id} className="border-t border-line">
                          <td className="px-3 py-1.5 font-mono">{r.id.slice(0, 8)}</td>
                          <td className="px-3 py-1.5">{r.config_name}</td>
                          <td className="px-3 py-1.5 font-mono text-mute">{r.seed}</td>
                          <td className="px-3 py-1.5 text-mute">{r.final_area_ha === null ? '—' : `${r.final_area_ha} ha`}</td>
                          <td className="px-3 py-1.5 text-mute">{r.first_alert_min === null ? 'none' : `${r.first_alert_min} min`}</td>
                          <td className="px-3 py-1.5 text-mute">{r.verified_min === null ? '—' : `${r.verified_min} min`}</td>
                          <td className="px-3 py-1.5 text-mute">{r.created_at ? new Date(r.created_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="text-dim px-3 py-1.5 border-t border-line">Times are minutes after the fire started.</p>
                </div>
              )}
            </div>
          ) : (
            <div className="border rounded-[10px] px-4 py-3 text-[12px]" style={{ borderColor: C.amber, color: C.amber }}>
              Not connected: showing the built-in demo data. {src.reason}
            </div>
          )}
        </section>

        <section>
          <h2 className="panel-title mb-2 flex items-center gap-2"><ShieldAlert size={14} /> Data check on load</h2>
          <div className="border border-line rounded-[10px] bg-s1 px-4 py-3 text-[12px]">
            <p className="text-mute">
              Grid {GRID.rows} × {GRID.cols} cells of {GRID.cellMeters} m. Every dataset is checked before use: land, unit and camera
              types are matched to known names, gaps are filled and anything outside the study area is left out.
            </p>
            {(data.warnings ?? []).length === 0 ? (
              <p className="mt-2 flex items-center gap-2" style={{ color: C.veg }}><CheckCircle2 size={14} /> No repairs needed. The data matched the expected format.</p>
            ) : (
              <ul className="mt-2 flex flex-col gap-1">
                {data.warnings.map((w) => <li key={w} className="flex gap-2" style={{ color: C.amber }}><span>•</span><span>{w}</span></li>)}
              </ul>
            )}
          </div>
        </section>

        <section>
          <h2 className="panel-title mb-2 flex items-center gap-2"><Database size={14} /> Datasets</h2>
          <div className="overflow-x-auto border border-line rounded-[10px]">
            <table className="w-full text-[12px] min-w-[880px]">
              <thead className="bg-s1 text-mute text-left">
                <tr>{['Dataset', 'Origin', 'Source', 'Timestamp', 'CRS', 'Units', 'Validation', 'Missing data'].map((h) => <th key={h} className="font-medium px-3 py-2">{h}</th>)}</tr>
              </thead>
              <tbody>
                {data.datasets.map((d) => (
                  <tr key={d.id} className="border-t border-line align-top">
                    <td className="px-3 py-2"><div className="font-medium text-[13px]">{d.name}</div><div className="text-dim">{d.note}</div></td>
                    <td className="px-3 py-2"><ProvenanceBadge p={d.provenance} compact /></td>
                    <td className="px-3 py-2 text-mute">{d.source}</td>
                    <td className="px-3 py-2 text-mute">{d.timestamp}</td>
                    <td className="px-3 py-2 font-mono text-mute">{d.crs}</td>
                    <td className="px-3 py-2 text-mute">{d.units}</td>
                    <td className="px-3 py-2"><span className="chip" style={{ color: VALID[d.validation].color }}>{VALID[d.validation].label}</span></td>
                    <td className="px-3 py-2 text-mute">{d.missing}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section>
            <h2 className="panel-title mb-2 flex items-center gap-2"><Cpu size={14} /> APIs, models and feeds</h2>
            <ul className="border border-line rounded-[10px] divide-y divide-line">
              {data.services.map((s) => (
                <li key={s.name} className="px-3 py-2.5 flex items-start gap-3">
                  {s.status === 'connected' ? <Wifi size={15} className="text-veg mt-[2px]" /> : <WifiOff size={15} className="mt-[2px]" style={{ color: SVC[s.status].color }} />}
                  <div className="flex-1">
                    <div className="text-[13px] font-medium">{s.name} <span className="text-[12px] text-dim font-normal">({s.kind})</span></div>
                    <div className="text-[12px] text-mute">{s.detail}</div>
                  </div>
                  <span className="chip" style={{ color: SVC[s.status].color }}>{SVC[s.status].label}</span>
                </li>
              ))}
            </ul>
          </section>
          <section>
            <h2 className="panel-title mb-2 flex items-center gap-2"><Radio size={14} /> Camera connectivity <span className="text-[11px] text-amber font-normal">simulated</span></h2>
            <div className="border border-line rounded-[10px] overflow-x-auto">
              <table className="w-full text-[12px] min-w-[420px]">
                <thead className="bg-s1 text-mute text-left"><tr>{['Device', 'Type', 'Status', 'Battery', 'Last packet'].map((h) => <th key={h} className="font-medium px-3 py-2">{h}</th>)}</tr></thead>
                <tbody>
                  {devices.map((d) => (
                    <tr key={d.id} className="border-t border-line">
                      <td className="px-3 py-1.5 font-mono">{d.id}</td>
                      <td className="px-3 py-1.5 text-mute">{d.kind.replace('_', ' ')}</td>
                      <td className="px-3 py-1.5"><span className="flex items-center gap-1.5" style={{ color: DEVICE_STATUS[d.status].color }}><span className="dot" />{DEVICE_STATUS[d.status].label}</span></td>
                      <td className="px-3 py-1.5 text-mute">{d.battery_pct === null ? 'Mains / unknown' : `${d.battery_pct}%`}</td>
                      <td className="px-3 py-1.5 text-mute">{ago(d.last_packet_utc, now)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>

        <WildlifeModelSection />
      </div>
    </div>
  );
}

function Fact({ k, v, mono }: { k: string; v: string; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <div className="label">{k}</div>
      <div className={`text-[13px] truncate ${mono ? 'font-mono' : ''}`} title={v}>{v}</div>
    </div>
  );
}
