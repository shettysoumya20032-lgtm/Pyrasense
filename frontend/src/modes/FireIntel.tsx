import { Crosshair, MapPin } from 'lucide-react';
import { useStore } from '../state/store';
import { ConfidenceChip, EmptyState, KV, ProvenanceBadge, RiskChip, Section } from '../components/ui';
import { C, LANDCOVER_LABEL, RISK_COLOR, RISK_LABEL } from '../theme';
import { cellDistanceKm, cellIndex, compass } from '../utils/geo';
import { FUEL } from '../utils/risk';
import { share } from '../utils/format';
import type { RiskClass, RiskFactor } from '../types';

const FACTOR: Record<RiskFactor, { label: string; color: string; explain: (v: string) => string }> = {
  fuel: { label: 'Fuel / vegetation', color: '#b5ad62', explain: (v) => `Vegetation here is ${v}.` },
  weather: { label: 'Weather', color: C.ink, explain: (v) => `Area-wide weather is ${v}.` },
  moisture: { label: 'Moisture (dryness)', color: C.blue, explain: (v) => `Soil moisture is ${v}.` },
  slope: { label: 'Terrain slope', color: '#8aa3b5', explain: (v) => `Slope is ${v}.` },
};

export function FireIntelPanel() {
  const { selectedCell, data, summary, hour } = useStore();
  const total = data.terrain.length;
  return (
    <div className="flex flex-col">
      <Section title="Risk distribution" aside={<ProvenanceBadge p="simulated" compact />}>
        <div className="flex h-3 rounded-[1px] overflow-hidden">
          {(['low', 'moderate', 'high', 'critical'] as RiskClass[]).map((r) => (
            <span key={r} title={`${RISK_LABEL[r]}: ${summary.counts[r]} cells`} style={{ width: `${(summary.counts[r] / total) * 100}%`, background: RISK_COLOR[r] }} />
          ))}
        </div>
        <div className="grid grid-cols-4 gap-2 mt-2">
          {(['low', 'moderate', 'high', 'critical'] as RiskClass[]).map((r) => (
            <div key={r}>
              <div className="text-[16px] font-semibold" style={{ color: r === 'low' ? undefined : RISK_COLOR[r] }}>{share(summary.counts[r], total)}</div>
              <div className="text-[11px] text-mute">{RISK_LABEL[r].replace(' risk', '')}</div>
            </div>
          ))}
        </div>
        <p className="text-[11px] text-dim mt-2">Share of the {total.toLocaleString()} cells in each ignition-risk class at the selected replay hour. Risk means how likely ignition is, not how bad the damage would be.</p>
      </Section>
      {selectedCell ? <CellExplain key={`${selectedCell}-${hour}`} cell={selectedCell} /> : (
        <EmptyState icon={<Crosshair size={18} />} title="Click any cell on the map" body="See why it received its risk class, how confident the model is, and what is nearby." />
      )}
      <Section title="Data limits">
        <ul className="text-[12px] text-mute list-disc pl-4 flex flex-col gap-1">
          <li>Weather is one hourly series for the whole area, so it raises or lowers every cell equally.</li>
          <li>Moisture is modelled soil moisture (0–7 cm), not measured fuel moisture.</li>
          <li>Vegetation is the share of each land-cover class per cell, not canopy density or fuel load.</li>
        </ul>
      </Section>
    </div>
  );
}

function CellExplain({ cell }: { cell: [number, number] }) {
  const { data, risks, hour } = useStore();
  const i = cellIndex(cell[0], cell[1]);
  const r = risks[i];
  const t = data.terrain[i];
  const w = data.weather[hour];
  const desc = {
    fuel: `${LANDCOVER_LABEL[t.land_cover].toLowerCase()} (fuel index ${FUEL[t.land_cover].toFixed(2)})`,
    weather: `${w.temperature_c} °C, ${w.relative_humidity_pct}% humidity, wind ${w.wind_speed_m_s} m/s`,
    moisture: `${Number(t.soil_moisture.toFixed(2))} m³/m³ (${t.soil_moisture < 0.12 ? 'dry' : t.soil_moisture < 0.2 ? 'damp' : 'wet'}) on ${compass(t.aspect_deg).startsWith('W') ? 'a' : 'an'} ${compass(t.aspect_deg)}-facing slope`,
    slope: `${Math.round(t.slope_deg)}° (${t.slope_deg > 20 ? 'steep: fire runs uphill faster' : t.slope_deg > 10 ? 'moderate' : 'gentle'})`,
  };
  const factors = (Object.entries(r.factors) as [RiskFactor, number][]).sort((a, b) => b[1] - a[1]);
  const nearest = data.assets
    .map((a) => ({ a, d: Math.min(...a.cells.map((c) => cellDistanceKm(c, cell))) }))
    .sort((x, y) => x.d - y.d)[0];

  return (
    <>
      <Section title={<span className="flex items-center gap-2"><MapPin size={13} className="text-amber" /> Cell {cell[0]}, {cell[1]}</span>} aside={<span className="font-mono text-[11px] text-dim">score {r.score.toFixed(2)}</span>}>
        <div className="flex gap-2 flex-wrap"><RiskChip risk={r.risk} solid /><ConfidenceChip c={r.confidence} /></div>
        <p className="text-[13px] mt-2">
          <span className="font-semibold">{RISK_LABEL[r.risk]}</span> mainly because {FACTOR[factors[0][0]].explain(desc[factors[0][0]]).replace(/^\w/, (x) => x.toLowerCase())} {FACTOR[factors[1][0]].explain(desc[factors[1][0]])}
        </p>
        {r.confidence !== 'high' && (
          <p className="text-[12px] text-amber mt-1">Confidence is {r.confidence}: this cell is {t.tree_fraction + t.shrub_fraction + t.grass_fraction < 0.9 || Math.max(t.tree_fraction, t.shrub_fraction, t.grass_fraction) < 0.6 ? 'a mix of vegetation types' : 'far from the weather station'}.</p>
        )}
      </Section>
      <Section title="Why this class: factor contributions">
        <ul className="flex flex-col gap-2.5">
          {factors.map(([k, v]) => (
            <li key={k}>
              <div className="flex justify-between text-[12px]"><span>{FACTOR[k].label}</span><span className="font-medium">{Math.round(v * 100)}%</span></div>
              <div className="h-[6px] bg-s3 rounded-[1px] mt-1 overflow-hidden"><div className="h-full" style={{ width: `${v * 100}%`, background: FACTOR[k].color }} /></div>
              <div className="text-[11px] text-dim mt-0.5">{desc[k]}</div>
            </li>
          ))}
        </ul>
      </Section>
      <Section title="Terrain">
        <div className="grid grid-cols-2 gap-3">
          <KV k="Land cover" v={LANDCOVER_LABEL[t.land_cover]} />
          <KV k="Elevation" v={`${Math.round(t.elevation_m).toLocaleString()} m`} />
          <KV k="Slope / aspect" v={`${Math.round(t.slope_deg)}°, faces ${compass(t.aspect_deg)}`} />
          <KV k="Soil moisture (modelled)" v={`${Number(t.soil_moisture.toFixed(2))} m³/m³`} />
          <div className="col-span-2">
            <div className="label mb-1">Vegetation share</div>
            <div className="flex h-2 rounded-[1px] overflow-hidden bg-s3">
              <span style={{ width: `${t.tree_fraction * 100}%`, background: '#2f5d3a' }} />
              <span style={{ width: `${t.shrub_fraction * 100}%`, background: '#6f8f4e' }} />
              <span style={{ width: `${t.grass_fraction * 100}%`, background: '#b5ad62' }} />
            </div>
            <div className="text-[11px] text-dim mt-1">Tree {Math.round(t.tree_fraction * 100)}%, shrub {Math.round(t.shrub_fraction * 100)}%, grass {Math.round(t.grass_fraction * 100)}%</div>
          </div>
        </div>
      </Section>
      {nearest && (
        <Section title="Consequence (shown separately)">
          <p className="text-[12px] text-mute">Nearest asset: <span className="text-asset font-medium">{nearest.a.name}</span>, {nearest.d.toFixed(1)} km away. Risk class says how likely ignition is here. It does not include what would be lost.</p>
        </Section>
      )}
    </>
  );
}
