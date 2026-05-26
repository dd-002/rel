/* ══════════════════════════════════════════════════════
   tea_pemwe.js  —  TEA of PEMWE Interactive Calculator
   All formulas replicated from the Excel model (TEA_of_PEMWE.xlsx)
   ══════════════════════════════════════════════════════ */

'use strict';

/* ─────────────────────────────────────────────────────
   CONSTANTS
───────────────────────────────────────────────────── */
const USD_TO_INR     = 89.0;   // approximate exchange rate
const LHV_H2_KWH_KG = 33.33;  // kWh/kg  (LHV of hydrogen)
const HHV_H2         = 39.4;   // kWh/kg

// Bar colour palette (for breakdown charts)
const BAR_COLOURS = [
  '#00dc82', '#64b4ff', '#ffb300', '#ff6b6b',
  '#c77dff', '#7bffb2', '#ffd166', '#06d6a0'
];

/* ─────────────────────────────────────────────────────
   SHARED STATE  (populated after LCOH run)
───────────────────────────────────────────────────── */
let lcohState = null;

/* ─────────────────────────────────────────────────────
   UTILITIES
───────────────────────────────────────────────────── */
function v(id) {
  return parseFloat(document.getElementById(id).value) || 0;
}

function fmt(n, dec = 2) {
  if (!isFinite(n)) return '—';
  return n.toFixed(dec);
}

function pct(share) {
  return (share * 100).toFixed(1) + '%';
}

/* ─────────────────────────────────────────────────────
   COMPRESSION ENERGY  (backend sheet formula)
   Adds compressor work if pressure > 30 bar (ISO-like)
───────────────────────────────────────────────────── */
function compressionEnergy(sec_base, pressure, compEff_pct) {
  // Only add compression if system pressure > 30 bar
  if (pressure <= 30) return sec_base;
  const P_out = pressure;     // bar
  const P_in  = 1.0;          // bar
  const k     = 1.4;          // heat capacity ratio H2
  const T_amb = 298.15;       // K
  const cp    = 14.3;         // kJ/kgK
  const eta   = compEff_pct / 100;
  // Specific compression work (kWh/kgH2)
  const W_comp = (cp * T_amb / eta) * (Math.pow(P_out / P_in, (k - 1) / k) - 1) / 3600;
  return sec_base + W_comp;
}

/* ─────────────────────────────────────────────────────
   ANNUITY FACTOR
   AF = r(1+r)^n / ((1+r)^n − 1)
───────────────────────────────────────────────────── */
function annuityFactor(r_pct, n_years) {
  const r = r_pct / 100;
  const rn = Math.pow(1 + r, n_years);
  return (r * rn) / (rn - 1);
}

/* ─────────────────────────────────────────────────────
   LCOH CALCULATOR  (LCOH CALCULATOR sheet)
───────────────────────────────────────────────────── */
function calcLCOH() {
  // ── Inputs ──
  const lifetime       = v('lifetime');
  const discRate       = v('discountRate');
  const stackLifeH     = v('stackLifetimeH');
  const flh            = v('fullLoadHours');
  const sec_base       = v('sec');
  const pressure       = v('pressure');
  const compEff        = v('compEff');
  const elecCost       = v('elecCost');
  const opexPerKWa     = v('opex');
  const stackCapex     = v('stackCapex');
  const bopCapex       = v('bopCapex');
  const epcCapex       = v('epcCapex');
  const buildingCapex  = v('buildingCapex');
  const compCapex      = v('compCapex');
  const extraCapex     = v('extraCapex');
  const o2Price        = v('o2Price');
  const heatPrice      = v('heatPrice');
  const catalystRec    = v('catalystRecovery');

  // ── Derived system params ──
  const capFactor      = flh / 8760;
  const stackLifeYears = Math.floor(stackLifeH / flh);  // stack lifetime in years
  const af_sys         = annuityFactor(discRate, lifetime);
  const af_stack       = annuityFactor(discRate, stackLifeYears);

  // Adjusted SEC for compression
  const sec_adj = compressionEnergy(sec_base, pressure, compEff);

  // ── CapEx assembly ──
  const electrolyseurCapex = stackCapex + bopCapex;               // stack + BOP
  const stackReplaceCost   = stackCapex * 0.5;                    // 50% of stack cost
  const totalCapex         = electrolyseurCapex + epcCapex + buildingCapex + extraCapex
                           + compCapex * (sec_adj - sec_base) / flh; // compressor contribution

  // For simplicity, compressor term: we scale by energy increment
  // More accurate: use user-entered compCapex as $/kW_compressor
  // Here we add a flat per-unit cost derived from compressor sizing
  // (compressor power = (sec_adj - sec_base) * H2_rate, not kW of electrolyser)
  // We approximate: compressor $/kW_el = compCapex * compEnergy / flh / sec_adj
  const compEnergy = sec_adj - sec_base;
  const compCostPerKWel = compEnergy > 0
    ? compCapex * (compEnergy / sec_adj)   // fraction of electricity that is compression
    : 0;
  const totalCapexFinal = electrolyseurCapex + epcCapex + buildingCapex + extraCapex + compCostPerKWel;

  // ── H2 production (per kW of electrolyser) ──
  // kgH2 / kW / year = FLH / SEC
  const h2PerKwYear = flh / sec_adj;   // kgH2 / kW / year

  // ── Annual costs per kW ──
  const annCapex_sys   = totalCapexFinal * af_sys;          // $/kW/yr (system without stack replacement)
  const annStack_repl  = stackReplaceCost * af_stack;       // $/kW/yr (stack annualised separately)

  // ── Cost per kgH2 ──
  // Electricity
  const C_elec = elecCost * sec_adj;                        // $/kgH2

  // CapEx depreciation (principal part of annuity)
  const deprRate = 1 / lifetime;
  const C_capex_depr = (totalCapexFinal * deprRate) / h2PerKwYear;  // $/kgH2

  // Cost of capital (interest part)
  const C_capital = (annCapex_sys - totalCapexFinal * deprRate) / h2PerKwYear; // $/kgH2

  // OPEX
  const C_opex = opexPerKWa / h2PerKwYear;                 // $/kgH2

  // Stack replacement
  const C_stack_repl = annStack_repl / h2PerKwYear;        // $/kgH2

  // ── Recovery credits ──
  // Sellable heat (kWh/kgH2): excess thermal = (V_cell - 1.23) / 1.23 * LHV approx
  const sellableHeat = Math.max(0, sec_adj - LHV_H2_KWH_KG);  // kWh/kgH2
  const C_heat_rec   = heatPrice * sellableHeat;
  // O2: ~8 kg O2 per kg H2
  const C_o2_rec     = o2Price * 8;
  const C_catalyst   = catalystRec / h2PerKwYear;
  const totalRecovery = C_heat_rec + C_o2_rec + C_catalyst;

  // ── LCOH ──
  const lcoh = C_elec + C_capex_depr + C_capital + C_opex + C_stack_repl - totalRecovery;

  // ── Return results ──
  const result = {
    lcoh,
    lcoh_inr:         lcoh * USD_TO_INR,
    lcoh_lhv:         lcoh / LHV_H2_KWH_KG,
    af_sys,
    capFactor,
    stackLifeYears,
    totalCapex:       totalCapexFinal,
    stackReplaceCost,
    sec_adj,
    // cost drivers
    C_elec,
    C_capex_depr,
    C_capital,
    C_opex,
    C_stack_repl,
    C_heat_rec,
    C_o2_rec,
    C_catalyst,
    totalRecovery,
    // for sensitivity
    inputs: {
      lifetime, discRate, stackLifeH, flh,
      sec_base, pressure, compEff,
      elecCost, opexPerKWa,
      stackCapex, bopCapex, epcCapex
    }
  };
  return result;
}

/* ─────────────────────────────────────────────────────
   RENDER LCOH RESULTS
───────────────────────────────────────────────────── */
function renderLCOH(r) {
  document.getElementById('r-lcoh').textContent      = fmt(r.lcoh);
  document.getElementById('r-lcoh-inr').textContent  = '₹' + fmt(r.lcoh_inr, 1);
  document.getElementById('r-lcoh-lhv').textContent  = fmt(r.lcoh_lhv, 4);
  document.getElementById('r-annuity').textContent   = fmt(r.af_sys, 4);
  document.getElementById('r-capfactor').textContent = fmt(r.capFactor, 3);
  document.getElementById('r-stacklife').textContent = fmt(r.stackLifeYears, 0);
  document.getElementById('r-totalcapex').textContent= fmt(r.totalCapex, 1);
  document.getElementById('r-stackreplace').textContent = fmt(r.stackReplaceCost, 1);
  document.getElementById('r-energy-adj').textContent= fmt(r.sec_adj, 2);

  // Breakdown bars
  const drivers = [
    { label: 'Electricity',    value: r.C_elec },
    { label: 'CapEx Depr.',    value: r.C_capex_depr },
    { label: 'Cost of Capital',value: r.C_capital },
    { label: 'OPEX',           value: r.C_opex },
    { label: 'Stack Replacement', value: r.C_stack_repl },
    { label: '– Recovery',     value: -r.totalRecovery }
  ].filter(d => Math.abs(d.value) > 0.0001);

  const maxVal = Math.max(...drivers.map(d => Math.abs(d.value)));
  const barsDiv = document.getElementById('cost-breakdown-bars');
  barsDiv.innerHTML = '';
  drivers.forEach((d, i) => {
    const pctWidth = Math.abs(d.value) / maxVal * 100;
    const colour = d.value < 0 ? '#ff6b6b' : BAR_COLOURS[i % BAR_COLOURS.length];
    barsDiv.innerHTML += `
      <div class="bar-row">
        <div class="bar-label" title="${d.label}">${d.label}</div>
        <div class="bar-track">
          <div class="bar-fill" style="width:${pctWidth}%;background:${colour}"></div>
        </div>
        <div class="bar-value" style="color:${colour}">${d.value < 0 ? '−' : ''}$${fmt(Math.abs(d.value))}</div>
      </div>`;
  });

  // Update comparison table
  document.getElementById('cmp-lcoh').textContent = fmt(r.lcoh) + ' $/kg';
}

/* ─────────────────────────────────────────────────────
   STACK CAPEX CALCULATOR  (Stack CapEx + Stack cost sheets)
───────────────────────────────────────────────────── */
function calcStackCapex() {
  // Inputs
  const j         = v('current-density');    // A/cm²
  const V_cell    = v('cell-voltage');       // V
  const ir_load   = v('ir-loading');         // mg/cm²
  const pt_load   = v('pt-loading');         // mg/cm²  (cathode)
  const ir_price  = v('ir-price');           // $/kg
  const pt_price  = v('pt-price');           // $/kg
  const mem_cost  = v('membrane-cost');      // $/m²
  const ptl_cost  = v('ptl-cost');           // $/m²
  const bpp_cost  = v('bpp-cost');           // $/m²
  const gdl_cost  = v('gdl-cost');           // $/m²
  const ccm_proc  = v('ccm-proc');           // $/kW
  const ptlgdl_p  = v('ptlgdl-proc');       // $/kW
  const bpp_proc  = v('bpp-proc');           // $/kW
  const seals_p   = v('seals-proc');         // $/kW

  // Power density (W/cm²)
  const PD = j * V_cell;    // W/cm²

  // Areas per kW
  const area_cm2_per_kW = 1000 / PD;         // cm²/kW
  const area_m2_per_kW  = area_cm2_per_kW / 10000;  // m²/kW

  // With 10% buffer
  const buf = 1.10;

  // CCM materials $/kW
  // IrO2 loading: mg/cm² → g/kW
  const ir_g_per_kW   = ir_load * area_cm2_per_kW * buf / 1000;  // g/kW
  const C_ir          = ir_g_per_kW / 1000 * ir_price;           // $/kW (Ir content ~85%)
  // Pt cathode
  const pt_g_per_kW   = pt_load * area_cm2_per_kW * buf / 1000;
  const C_pt          = pt_g_per_kW / 1000 * pt_price;

  // Membrane
  const C_mem = mem_cost * area_m2_per_kW * buf;

  // PTL (anode, Ti/Pt)
  const C_ptl = ptl_cost * area_m2_per_kW * buf;

  // BPP (both anode + cathode plates: ~2x area with buf)
  const C_bpp = bpp_cost * area_m2_per_kW * 2 * buf;

  // GDL (cathode carbon cloth)
  const C_gdl = gdl_cost * area_m2_per_kW * buf;

  // End units + gaskets (from Excel, relatively small)
  const C_end = 0.025 + 5.0;   // $/kW (from Excel data)

  // Processing costs
  const C_ccm_proc     = ccm_proc;
  const C_ptlgdl_proc  = ptlgdl_p;
  const C_bpp_proc     = bpp_proc;
  const C_seals_proc   = seals_p;

  const total = C_ir + C_pt + C_mem + C_ptl + C_bpp + C_gdl + C_end
              + C_ccm_proc + C_ptlgdl_proc + C_bpp_proc + C_seals_proc;

  const components = [
    { name: 'Anode Ir catalyst',   value: C_ir },
    { name: 'Cathode Pt/C',        value: C_pt },
    { name: 'Membrane (Nafion)',   value: C_mem },
    { name: 'PTL (Ti/Pt coated)',  value: C_ptl },
    { name: 'BPP (Ti, coated)',    value: C_bpp },
    { name: 'GDL (carbon cloth)',  value: C_gdl },
    { name: 'End units + seals',   value: C_end },
    { name: 'CCM processing',      value: C_ccm_proc },
    { name: 'PTL+GDL processing',  value: C_ptlgdl_proc },
    { name: 'BPP processing',      value: C_bpp_proc },
    { name: 'Seals assembly',      value: C_seals_proc },
  ].filter(c => c.value > 0.001);

  return { total, components };
}

function renderStackCapex(r) {
  document.getElementById('r-stack-total').textContent = fmt(r.total, 1);

  // Update LCOH tab's stack capex display
  document.getElementById('stackCapex').value = fmt(r.total, 2);
  document.getElementById('cmp-stack').textContent = '~' + fmt(r.total, 0);

  // Breakdown bars
  const maxVal = Math.max(...r.components.map(c => c.value));
  const barsDiv = document.getElementById('stack-breakdown-bars');
  barsDiv.innerHTML = '';
  r.components.forEach((c, i) => {
    const pctWidth = c.value / maxVal * 100;
    const colour = BAR_COLOURS[i % BAR_COLOURS.length];
    barsDiv.innerHTML += `
      <div class="bar-row">
        <div class="bar-label" title="${c.name}">${c.name}</div>
        <div class="bar-track">
          <div class="bar-fill" style="width:${pctWidth}%;background:${colour}"></div>
        </div>
        <div class="bar-value" style="color:${colour}">${fmt(c.value, 2)}</div>
      </div>`;
  });

  // Detail table
  const tbody = document.querySelector('#stack-detail-table tbody');
  tbody.innerHTML = '';
  const total = r.total;
  r.components.forEach(c => {
    const row = document.createElement('tr');
    row.innerHTML = `<td>${c.name}</td><td>${fmt(c.value, 2)}</td><td>${pct(c.value / total)}</td>`;
    tbody.appendChild(row);
  });
  // Total row
  const totRow = document.createElement('tr');
  totRow.innerHTML = `<td><strong>TOTAL</strong></td><td><strong>${fmt(total, 2)}</strong></td><td><strong>100%</strong></td>`;
  totRow.style.borderTop = '2px solid var(--accent)';
  tbody.appendChild(totRow);
}

/* ─────────────────────────────────────────────────────
   COST DRIVERS WATERFALL CHART
───────────────────────────────────────────────────── */
function renderDrivers(r) {
  // Table
  const drivers = [
    { name: 'Electricity',     value: r.C_elec },
    { name: 'CapEx Deprec.',   value: r.C_capex_depr },
    { name: 'Cost of Capital', value: r.C_capital },
    { name: 'OPEX',            value: r.C_opex },
    { name: 'Stack Replcmt.',  value: r.C_stack_repl },
    { name: 'Recovery Credits',value: -r.totalRecovery },
    { name: 'LCOH (Total)',    value: r.lcoh, isTotal: true },
  ].filter(d => Math.abs(d.value) > 0.0001);

  const tbody = document.querySelector('#drivers-table tbody');
  tbody.innerHTML = '';
  drivers.forEach(d => {
    const row = document.createElement('tr');
    const share = d.isTotal ? '' : pct(Math.abs(d.value) / r.lcoh);
    row.innerHTML = `
      <td>${d.isTotal ? '<strong>' + d.name + '</strong>' : d.name}</td>
      <td>${d.isTotal ? '<strong>' + fmt(d.value) + '</strong>' : fmt(d.value)}</td>
      <td>${share}</td>`;
    if (d.isTotal) row.style.borderTop = '2px solid var(--accent)';
    tbody.appendChild(row);
  });

  // Waterfall SVG
  renderWaterfall(drivers, r.lcoh);

  document.getElementById('drivers-placeholder').style.display = 'none';
  document.getElementById('drivers-content').style.display = 'block';
}

function renderWaterfall(drivers, lcoh) {
  const W = 460, H = 280;
  const ml = 10, mr = 10, mt = 30, mb = 60;
  const chartW = W - ml - mr;
  const chartH = H - mt - mb;

  const bars = drivers.filter(d => !d.isTotal);
  const N = bars.length + 1; // +1 for total
  const barW = (chartW / N) * 0.6;
  const gap  = chartW / N;

  const allVals = [0, lcoh, ...bars.map(d => d.value)];
  const maxY = Math.max(...allVals) * 1.1;
  const minY = Math.min(0, ...bars.map(d => d.value)) * 1.1;
  const yRange = maxY - minY;

  const yScale = val => chartH - ((val - minY) / yRange) * chartH;
  const xScale = i => ml + i * gap + (gap - barW) / 2;

  let running = 0;
  let svg = `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">`;

  // Y-axis grid lines
  [0, 0.25, 0.5, 0.75, 1].forEach(f => {
    const yv = minY + f * yRange;
    const ys = mt + yScale(yv);
    svg += `<line x1="${ml}" y1="${ys}" x2="${W - mr}" y2="${ys}" stroke="var(--border)" stroke-width="0.5"/>`;
    svg += `<text x="${ml + 2}" y="${ys - 3}" font-size="9" fill="var(--text-light)">${fmt(yv, 2)}</text>`;
  });

  // Bars
  bars.forEach((d, i) => {
    const x      = xScale(i);
    const base   = running;
    const top    = running + d.value;
    const y1     = mt + Math.min(yScale(base), yScale(top));
    const h      = Math.abs(yScale(base) - yScale(top));
    const colour = d.value >= 0 ? 'var(--accent)' : '#ff6b6b';

    svg += `<rect x="${x}" y="${y1}" width="${barW}" height="${h}" fill="${colour}" rx="2"/>`;
    const valY = y1 - 4;
    svg += `<text x="${x + barW / 2}" y="${Math.max(mt + 12, valY)}" text-anchor="middle" font-size="9" font-weight="700" fill="var(--text-primary)">${d.value >= 0 ? '+' : ''}${fmt(d.value, 2)}</text>`;

    // Connector to next
    if (i < bars.length - 1) {
      const nextX = xScale(i + 1);
      const connY = mt + yScale(top);
      svg += `<line x1="${x + barW}" y1="${connY}" x2="${nextX}" y2="${connY}" stroke="var(--border)" stroke-dasharray="3 3" stroke-width="0.8"/>`;
    }

    // X label
    svg += `<text x="${x + barW / 2}" y="${H - mb + 18}" text-anchor="middle" font-size="10" fill="var(--text-secondary)">${d.name}</text>`;

    running = top;
  });

  // Total bar
  const totalX = xScale(bars.length);
  const totalY = mt + yScale(lcoh);
  const totalH = Math.abs(yScale(0) - yScale(lcoh));
  svg += `<rect x="${totalX}" y="${totalY}" width="${barW}" height="${totalH}" fill="var(--accent-alt)" rx="2" opacity="0.9"/>`;
  svg += `<text x="${totalX + barW / 2}" y="${totalY - 4}" text-anchor="middle" font-size="9" font-weight="700" fill="var(--accent-alt)">${fmt(lcoh, 2)}</text>`;
  svg += `<text x="${totalX + barW / 2}" y="${H - mb + 18}" text-anchor="middle" font-size="10" fill="var(--text-secondary)">LCOH Total</text>`;

  // Zero line
  const z0 = mt + yScale(0);
  svg += `<line x1="${ml}" y1="${z0}" x2="${W - mr}" y2="${z0}" stroke="rgba(255,255,255,0.3)" stroke-width="1.5"/>`;

  // Title
  svg += `<text x="${W / 2}" y="15" text-anchor="middle" font-size="11" font-weight="700" font-family="Syne,sans-serif" fill="var(--text-primary)">LCOH Cost Waterfall ($/kgH₂)</text>`;

  svg += '</svg>';
  document.getElementById('waterfall-chart').innerHTML = svg;
}

/* ─────────────────────────────────────────────────────
   SENSITIVITY / TORNADO CHART
───────────────────────────────────────────────────── */
function runSensitivity() {
  if (!lcohState) {
    alert('Please run the LCOH Calculator first.');
    return;
  }
  const range = v('sens-range') / 100;

  const params = [
    { id: 'elecCost',      label: 'Electricity Cost' },
    { id: 'sec',           label: 'SEC (kWh/kgH₂)' },
    { id: 'discountRate',  label: 'Discount Rate' },
    { id: 'stackCapex',    label: 'Stack CapEx' },
    { id: 'bopCapex',      label: 'BOP CapEx' },
    { id: 'lifetime',      label: 'System Lifetime' },
    { id: 'fullLoadHours', label: 'Full Load Hours' },
    { id: 'opex',          label: 'OPEX' },
  ];

  const base = lcohState.lcoh;
  const results = [];

  params.forEach(p => {
    const el = document.getElementById(p.id);
    const orig = parseFloat(el.value);

    el.value = orig * (1 + range);
    const high = calcLCOH().lcoh;

    el.value = orig * (1 - range);
    const low  = calcLCOH().lcoh;

    el.value = orig; // restore
    results.push({ label: p.label, low, high, base });
  });

  // Sort by swing width
  results.sort((a, b) => (Math.abs(b.high - b.low)) - (Math.abs(a.high - a.low)));

  renderTornado(results, base);
  document.getElementById('sensitivity-placeholder').style.display = 'none';
  document.getElementById('tornado-chart').style.display = 'block';
}

function renderTornado(results, base) {
  const W = 460, H = results.length * 38 + 60;
  const ml = 130, mr = 20, mt = 30, mb = 30;
  const chartW = W - ml - mr;

  const allVals = results.flatMap(r => [r.low, r.high]);
  const globalMin = Math.min(...allVals);
  const globalMax = Math.max(...allVals);
  const pad = (globalMax - globalMin) * 0.05;
  const xMin = globalMin - pad;
  const xMax = globalMax + pad;
  const xRange = xMax - xMin;

  const xScale = val => ml + ((val - xMin) / xRange) * chartW;
  const xBase = xScale(base);

  let svg = `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">`;
  svg += `<text x="${W / 2}" y="18" text-anchor="middle" font-size="11" font-weight="700" font-family="Syne,sans-serif" fill="var(--text-primary)">Sensitivity Tornado — LCOH ($/kgH₂)</text>`;

  // Grid lines
  [0, 0.25, 0.5, 0.75, 1].forEach(f => {
    const xv = xMin + f * xRange;
    const xp = xScale(xv);
    svg += `<line x1="${xp}" y1="${mt}" x2="${xp}" y2="${H - mb}" stroke="var(--border)" stroke-width="0.5"/>`;
    svg += `<text x="${xp}" y="${H - mb + 14}" text-anchor="middle" font-size="9" fill="var(--text-light)">${fmt(xv, 2)}</text>`;
  });

  // Baseline
  svg += `<line x1="${xBase}" y1="${mt}" x2="${xBase}" y2="${H - mb}" stroke="rgba(255,255,255,0.45)" stroke-width="1.5" stroke-dasharray="4 3"/>`;

  results.forEach((r, i) => {
    const y = mt + i * 38 + 8;
    const barH = 16;
    const xLow  = xScale(Math.min(r.low, r.high));
    const xHigh = xScale(Math.max(r.low, r.high));

    // Bars coloured by direction vs base
    const leftVal  = r.low;
    const rightVal = r.high;
    const xL = xScale(leftVal);
    const xR = xScale(rightVal);

    // left side relative to base
    if (xL < xBase) {
      const colour = leftVal < base ? '#ff6b6b' : 'var(--accent)';
      svg += `<rect x="${xL}" y="${y}" width="${xBase - xL}" height="${barH}" fill="${colour}" rx="2" opacity="0.85"/>`;
    }
    if (xR > xBase) {
      const colour = rightVal > base ? 'var(--accent)' : '#ff6b6b';
      svg += `<rect x="${xBase}" y="${y}" width="${xR - xBase}" height="${barH}" fill="${colour}" rx="2" opacity="0.85"/>`;
    }

    // Labels
    svg += `<text x="${ml - 5}" y="${y + barH / 2 + 4}" text-anchor="end" font-size="11" fill="var(--text-secondary)" font-family="DM Sans,sans-serif">${r.label}</text>`;
    svg += `<text x="${xL - 3}" y="${y + barH / 2 + 4}" text-anchor="end" font-size="9" fill="#ff6b6b">${fmt(r.low, 2)}</text>`;
    svg += `<text x="${xR + 3}" y="${y + barH / 2 + 4}" text-anchor="start" font-size="9" fill="var(--accent)">${fmt(r.high, 2)}</text>`;
  });

  svg += `<text x="${xBase}" y="${H - mb + 14}" text-anchor="middle" font-size="9" fill="rgba(255,255,255,0.5)">base</text>`;
  svg += '</svg>';
  document.getElementById('tornado-chart').innerHTML = svg;
}

/* ─────────────────────────────────────────────────────
   COMPARISON TABLE  (dynamic PEM column)
───────────────────────────────────────────────────── */
function updateComparisonTable() {
  const sec    = v('sec');
  const stack  = v('stackCapex');
  const bop    = v('bopCapex');
  const epc    = v('epcCapex');
  const syscap = stack + bop + epc;
  document.getElementById('cmp-sec').textContent    = sec.toFixed(0) + ' kWh/kg';
  document.getElementById('cmp-stack').textContent  = '~' + stack.toFixed(0);
  document.getElementById('cmp-syscapex').textContent = '~' + syscap.toFixed(0);
}

/* ─────────────────────────────────────────────────────
   EVENT LISTENERS
───────────────────────────────────────────────────── */
document.addEventListener('DOMContentLoaded', () => {

  // ── Tab switching ──
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById('tab-' + btn.dataset.tab).classList.add('active');
    });
  });

  // ── LCOH Calculator ──
  document.getElementById('calcLCOH').addEventListener('click', () => {
    const r = calcLCOH();
    lcohState = r;
    renderLCOH(r);
    updateComparisonTable();

    // If driver tab was already shown, update it too
    if (document.getElementById('drivers-content').style.display !== 'none') {
      renderDrivers(r);
    }
  });

  // ── Stack CapEx Calculator ──
  document.getElementById('calcStack').addEventListener('click', () => {
    const r = calcStackCapex();
    renderStackCapex(r);
  });

  // ── Cost Drivers (shows after LCOH run) ──
  document.querySelector('[data-tab="drivers"]').addEventListener('click', () => {
    if (lcohState) {
      renderDrivers(lcohState);
    }
  });

  // ── Sensitivity ──
  document.getElementById('calcSensitivity').addEventListener('click', runSensitivity);

  // ── Live comparison update on any input change ──
  ['sec', 'stackCapex', 'bopCapex', 'epcCapex'].forEach(id => {
    document.getElementById(id).addEventListener('input', updateComparisonTable);
  });

  // ── Auto-run on load to populate with defaults ──
  const r = calcLCOH();
  lcohState = r;
  renderLCOH(r);
  updateComparisonTable();

  const sr = calcStackCapex();
  renderStackCapex(sr);
});