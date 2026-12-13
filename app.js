/* AdCheck Report — audit engine v2 (rules-based, no AI, no backend).
   Works in browser (window.AdCheck) and Node (module.exports) for tests.
   Privacy: all parsing happens locally; nothing is uploaded anywhere. */
(function (root) {
  'use strict';

  // ---------- CSV parsing (RFC4180-ish: quotes, commas, CRLF) ----------
  function parseCSV(text) {
    const rows = [];
    let row = [], field = '', inQuotes = false;
    text = text.replace(/^\uFEFF/, '');
    for (let i = 0; i < text.length; i++) {
      const c = text[i], n = text[i + 1];
      if (inQuotes) {
        if (c === '"' && n === '"') { field += '"'; i++; }
        else if (c === '"') inQuotes = false;
        else field += c;
      } else if (c === '"') inQuotes = true;
      else if (c === ',') { row.push(field); field = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && n === '\n') i++;
        row.push(field); field = '';
        if (row.some(f => f.trim() !== '')) rows.push(row);
        row = [];
      } else field += c;
    }
    row.push(field);
    if (row.some(f => f.trim() !== '')) rows.push(row);
    if (!rows.length) return { headers: [], records: [] };
    const headers = rows[0].map(h => h.trim());
    const records = rows.slice(1).map(r => {
      const o = {};
      headers.forEach((h, i) => { o[h] = (r[i] || '').trim(); });
      return o;
    });
    return { headers, records };
  }

  // ---------- Column mapping: Meta exports vary by settings/language ----------
  const COLUMN_ALIASES = {
    campaign: ['campaign name', 'campaign'],
    adset: ['ad set name', 'adset name', 'ad set'],
    ad: ['ad name', 'ad'],
    spend: ['amount spent', 'amount spent (usd)', 'spend', 'cost'],
    impressions: ['impressions'],
    reach: ['reach'],
    frequency: ['frequency'],
    clicks: ['link clicks', 'clicks (all)', 'clicks'],
    ctr: ['ctr (link click-through rate)', 'ctr (all)', 'ctr'],
    cpc: ['cpc (cost per link click)', 'cpc (all)', 'cpc'],
    cpm: ['cpm (cost per 1,000 impressions)', 'cpm'],
    results: ['results', 'purchases', 'website purchases', 'leads', 'conversions'],
    costPerResult: ['cost per result', 'cost per purchase', 'cost per lead'],
    resultType: ['result indicator', 'results indicator']
  };

  function normHeader(h) {
    return h.toLowerCase().replace(/\s+/g, ' ').replace(/\(usd\)|\(pkr\)|\(eur\)|\(gbp\)/g, '').trim();
  }

  function mapColumns(headers) {
    const norm = headers.map(normHeader);
    const map = {};
    for (const [key, aliases] of Object.entries(COLUMN_ALIASES)) {
      let idx = -1;
      for (const a of aliases) { idx = norm.indexOf(a); if (idx !== -1) break; }
      if (idx === -1) { // partial match fallback
        idx = norm.findIndex(h => aliases.some(a => h.startsWith(a)));
      }
      if (idx !== -1) map[key] = headers[idx];
    }
    return map;
  }

  function num(v) {
    if (v == null) return 0;
    const n = parseFloat(String(v).replace(/[^0-9.\-]/g, ''));
    return isNaN(n) ? 0 : n;
  }

  function normalizeRows(records, map) {
    return records.map(r => {
      const spend = num(r[map.spend]);
      const impressions = num(r[map.impressions]);
      const clicks = num(r[map.clicks]);
      const results = num(r[map.results]);
      return {
        campaign: map.campaign ? r[map.campaign] : '',
        adset: map.adset ? r[map.adset] : '',
        ad: map.ad ? r[map.ad] : '',
        label: (map.ad && r[map.ad]) || (map.adset && r[map.adset]) || (map.campaign && r[map.campaign]) || '(unnamed)',
        spend, impressions,
        reach: num(r[map.reach]),
        frequency: num(r[map.frequency]),
        clicks,
        ctr: map.ctr ? num(r[map.ctr]) : (impressions ? clicks / impressions * 100 : 0),
        cpc: map.cpc ? num(r[map.cpc]) : (clicks ? spend / clicks : 0),
        cpm: map.cpm ? num(r[map.cpm]) : (impressions ? spend / impressions * 1000 : 0),
        results,
        cpa: results ? spend / results : (map.costPerResult ? num(r[map.costPerResult]) : 0)
      };
    }).filter(r => r.spend > 0 || r.impressions > 0);
  }

  // ---------- Audit rules ----------
  function audit(rows) {
    const findings = [];
    const totalSpend = rows.reduce((s, r) => s + r.spend, 0);
    const totalResults = rows.reduce((s, r) => s + r.results, 0);
    const totalImpr = rows.reduce((s, r) => s + r.impressions, 0);
    const totalClicks = rows.reduce((s, r) => s + r.clicks, 0);
    const avgCPA = totalResults ? totalSpend / totalResults : 0;
    const avgCTR = totalImpr ? totalClicks / totalImpr * 100 : 0;
    const avgCPM = totalImpr ? totalSpend / totalImpr * 1000 : 0;

    // 1. Wasted spend: meaningful spend, zero results
    const wasteThreshold = Math.max(10, avgCPA || 0);
    const wasted = rows.filter(r => r.results === 0 && r.spend >= wasteThreshold)
      .sort((a, b) => b.spend - a.spend);
    const wastedTotal = wasted.reduce((s, r) => s + r.spend, 0);
    if (wasted.length) findings.push({
      id: 'wasted-spend', severity: wastedTotal / totalSpend > 0.2 ? 'high' : 'medium',
      title: 'Wasted spend: ' + money(wastedTotal) + ' with zero results',
      detail: wasted.length + ' ad set(s)/ad(s) spent at least ' + money(wasteThreshold) + ' each and produced no results (' + pct(wastedTotal, totalSpend) + ' of total spend).',
      items: wasted.slice(0, 8).map(r => r.label + ' — ' + money(r.spend) + ', 0 results'),
      fix: 'Pause or rebuild these first. Check tracking before assuming the ads failed: if Events Manager shows no matching events, fix Pixel/CAPI before spending more.'
    });

    // 2. Creative fatigue: high frequency + below-average CTR
    const fatigued = rows.filter(r => r.frequency >= 3 && avgCTR && r.ctr < avgCTR * 0.7 && r.spend >= wasteThreshold)
      .sort((a, b) => b.frequency - a.frequency);
    if (fatigued.length) findings.push({
      id: 'creative-fatigue', severity: 'medium',
      title: 'Creative fatigue signals on ' + fatigued.length + ' ad(s)',
      detail: 'Frequency 3+ with CTR at least 30% below the account average (' + avgCTR.toFixed(2) + '%). The same people keep seeing the same creative and clicking less.',
      items: fatigued.slice(0, 8).map(r => r.label + ' — frequency ' + r.frequency.toFixed(1) + ', CTR ' + r.ctr.toFixed(2) + '%'),
      fix: 'Refresh creative (new hook in first 2 seconds), widen the audience, or cap frequency. Do not just raise budget on a fatigued ad.'
    });

    // 3. Cost outliers: CPA or CPM 2x+ account average
    const outliers = rows.filter(r => r.results > 0 && avgCPA && r.cpa > avgCPA * 2 && r.spend >= wasteThreshold)
      .sort((a, b) => b.cpa - a.cpa);
    if (outliers.length) findings.push({
      id: 'cpa-outliers', severity: 'medium',
      title: outliers.length + ' ad(s) costing 2x+ the average per result',
      detail: 'Account average cost per result is ' + money(avgCPA) + '. These are well above it and drag the average up.',
      items: outliers.slice(0, 8).map(r => r.label + ' — ' + money(r.cpa) + '/result (' + (r.cpa / avgCPA).toFixed(1) + 'x average), ' + r.results + ' result(s)'),
      fix: 'Cut budget here and move it to proven winners, or fix the angle/landing page before scaling. Set a cost cap rule so this is caught early next time.'
    });

    // 4. Budget fragmentation / learning limited risk
    const small = rows.filter(r => r.spend > 0 && r.spend < 20);
    if (rows.length >= 8 && small.length / rows.length > 0.5) findings.push({
      id: 'fragmentation', severity: 'low',
      title: 'Budget looks fragmented across ' + rows.length + ' rows',
      detail: small.length + ' of ' + rows.length + ' rows spent under $20 in this period. Too many small ad sets stay in Learning Limited and never gather enough data.',
      items: [],
      fix: 'Consolidate into fewer ad sets with enough budget each (aim for ~50 optimization events/week per ad set), and kill duplicates.'
    });

    // 5. Winner concentration
    const byResults = [...rows].filter(r => r.results > 0).sort((a, b) => b.results - a.results);
    let concentration = null;
    if (byResults.length >= 5 && totalResults) {
      const topCount = Math.max(1, Math.round(byResults.length * 0.2));
      const topResults = byResults.slice(0, topCount).reduce((s, r) => s + r.results, 0);
      concentration = { topCount, share: topResults / totalResults * 100 };
      findings.push({
        id: 'concentration', severity: concentration.share > 80 ? 'medium' : 'low',
        title: 'Top ' + topCount + ' ad(s) produce ' + concentration.share.toFixed(0) + '% of results',
        detail: concentration.share > 80
          ? 'Results depend heavily on very few ads. If one fatigues or gets rejected, performance drops off a cliff.'
          : 'Results are reasonably spread. Keep testing new creative so winners can be replaced when they fatigue.',
        items: byResults.slice(0, topCount).map(r => r.label + ' — ' + r.results + ' results at ' + money(r.cpa) + ' each'),
        fix: 'Protect winners (do not edit them), duplicate into a scaling campaign to raise budget, and always have 2–3 challenger creatives in test.'
      });
    }

    // Structure score 0–100
    let score = 100;
    if (totalSpend) score -= Math.min(40, wastedTotal / totalSpend * 100 * 0.8);
    score -= Math.min(15, fatigued.length * 5);
    score -= Math.min(15, outliers.length * 5);
    if (findings.some(f => f.id === 'fragmentation')) score -= 10;
    if (concentration && concentration.share > 80) score -= 10;
    if (!totalResults) score = Math.min(score, 30);
    score = Math.max(0, Math.round(score));

    return {
      totals: { rows: rows.length, spend: totalSpend, results: totalResults, impressions: totalImpr, clicks: totalClicks, avgCPA, avgCTR, avgCPM },
      wastedTotal, score, findings
    };
  }

  // ---------- Pixel / CAPI checklist ----------
  const CHECKLIST = [
    { id: 'events-fire', q: 'Events Manager Test Events shows PageView, ViewContent, AddToCart and Purchase/Lead firing once each (not twice)?', fix: 'Duplicate events usually mean Pixel + CAPI both send without a shared event_id. Add the same eventID (browser) / event_id (server) to deduplicate.' },
    { id: 'capi-on', q: 'Conversions API is connected (server events visible in Events Manager, not browser-only)?', fix: 'Turn on CAPI via your platform integration (Shopify/WooCommerce native), GTM server-side, or direct API. Browser-only tracking loses events to ad blockers and iOS limits.' },
    { id: 'emq', q: 'Event Match Quality for Purchase/Lead is 7.0 or higher?', fix: 'Send more customer parameters with events (email, phone, name, city — hashed) and make sure they are actually populated, not empty.' },
    { id: 'diagnostics', q: 'Diagnostics tab in Events Manager shows no active errors or warnings?', fix: 'Work through each diagnostic: missing parameters, invalid values, and domain issues silently reduce optimization quality.' },
    { id: 'domain', q: 'Domain is verified in Business Settings and events are prioritized correctly?', fix: 'Verify your domain and check Aggregated Events / prioritization so the right conversion event wins attribution.' },
    { id: 'numbers-match', q: 'Ads Manager results roughly match your store/CRM orders for the same period (within ~20%)?', fix: 'A big gap means over- or under-counting. Compare day by day, check attribution settings, and confirm no test orders are inflating numbers.' }
  ];

  function checklistScore(answers) {
    const total = CHECKLIST.length;
    const yes = CHECKLIST.filter(c => answers[c.id] === true).length;
    return { yes, total, score: Math.round(yes / total * 100),
             fixes: CHECKLIST.filter(c => answers[c.id] !== true) };
  }

  function money(n) { return '$' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function pct(part, whole) { return whole ? (part / whole * 100).toFixed(1) + '%' : '0%'; }

  function analyze(csvText) {
    const { headers, records } = parseCSV(csvText);
    const map = mapColumns(headers);
    const rows = normalizeRows(records, map);
    return { headers, map, rows, report: audit(rows) };
  }

  // ---------- Pro license key format check ----------
  // Polar issues keys with prefix ADCHECK (e.g. ADCHECK-XXXX-XXXX-XXXX).
  // This is a LOCAL format check only — no server validation in this version,
  // so it confirms the key looks right, not that a subscription is active.
  function isValidLicenseKey(key) {
    if (typeof key !== 'string') return false;
    const k = key.trim().toUpperCase();
    return k.length >= 12 && k.startsWith('ADCHECK') && /^[A-Z0-9][A-Z0-9\-_]*$/.test(k);
  }

  const api = { parseCSV, mapColumns, normalizeRows, audit, analyze, CHECKLIST, checklistScore, money, isValidLicenseKey };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.AdCheck = api;
})(typeof window !== 'undefined' ? window : globalThis);
