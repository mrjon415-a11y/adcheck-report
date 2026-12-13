# AdCheck Report — MVP v2 (Pro license gate)

Live (free hosting): https://mrjon415-a11y.github.io/adcheck-report/

Meta Ads Audit Report Generator. User uploads a Meta Ads Manager CSV export,
the tool audits it **entirely in the browser** (no backend, no Meta API, no
accounts) and produces a clean report that can be printed / saved as PDF.
Built 2026-12-13 following `../saas-tool-plan-2026-12-13.md`.

## How to run

Any static server works (the "Try the sample data" button fetches the sample
CSV, so use http, not file://):

```bash
cd adcheck-mvp
python3 -m http.server 8765
# open http://localhost:8765
```

Deploy-ready as-is on Cloudflare Pages / GitHub Pages (static files only).

## Files

- `index.html` — single-page UI (upload, report view, checklist, print/PDF)
- `app.js` — audit engine: CSV parser, Meta column mapping, rules, checklist.
  Runs in browser and Node (same code, testable).
- `sample-ads-manager-export.csv` — realistic **sample/fake** data, labelled
  as sample in the UI. 12 rows with planted issues (wasted spend, fatigue,
  CPA outliers) for demo/testing without a real ad account.
- `test.js` — Node tests: `node test.js`

## What works (verified 2026-12-13)

- Drag & drop / file-picker CSV upload; column names matched across common
  Ads Manager export variants (campaign/ad set/ad level).
- Audit checks: wasted spend (zero-result spend), creative fatigue
  (frequency ≥3 + CTR 30% below average), CPA outliers (2x+ average),
  budget fragmentation, winner concentration.
- Structure score 0–100, KPI tiles, per-finding fix lines.
- Pixel/CAPI checklist: 6 questions, tracking score, fix text per gap.
- **Free tier:** full sample report + CSV audit; report carries a
  "Made with AdCheck Report (free)" footer; white-label fields locked.
- **Pro gate (v2):** license key input (Polar keys, prefix `ADCHECK`,
  format-checked locally, stored in `localStorage`). Unlocked: free footer
  removed, white-label fields enabled (agency/prepared-by, client name,
  logo text shown on report header), "Pro active" badge. Key can be removed.
  Honest limit stated in UI: validation is a local format check only, not
  server-verified yet.
- **Pricing section:** Free / Pro $12/month / Pro $99/year with disabled
  "Checkout opening soon" buttons — Polar products exist but are private
  until payout setup, so no checkout link is shown yet (no fake links).
- Print stylesheet → browser Print → Save as PDF.
- Privacy: data never leaves the browser (no network calls except loading
  the sample CSV from the same site).
- Tests: Node checks pass on sample data (totals, wasted spend
  $252.10 of $1,843.30, findings, quoted-field parsing, garbage input)
  plus license-key format checks added in v2. Run `node test.js`.
  Local server smoke test: index/app.js/sample all HTTP 200; JS syntax OK.

## Honest limits of v2

- Rules-based only — no AI insights, no Meta API, no live account data.
- One CSV at a time; no month-vs-month comparison or saved history yet.
- Currency shown as $ regardless of account currency.
- Checklist is self-reported (user ticks from Events Manager), not an
  automatic URL/pixel scan.
- License check is local format validation only (no backend): it confirms
  a key looks like a Polar `ADCHECK...` key, not that a subscription is
  active. Server validation (e.g. Cloudflare Worker + Polar API) is a
  later step; the UI says this plainly.
- Checkout buttons are disabled ("opening soon") until Polar payout setup
  is done and products are made public.

## What's next (in plan order)

1. **Real CSV test** — run one genuine Ads Manager export through it
   (user/client account, with permission) and fix column-mapping gaps.
2. **Hosting** — Cloudflare Pages (free) or GitHub Pages; needs user's
   go-ahead to publish publicly.
3. **Domain** — ~$10–12/yr, user approves + pays. Required for AppSumo Radar.
4. **Polar checkout + license keys** — Pro $12/mo or $99/yr, LTD $59;
   license validation via a small Cloudflare Worker calling Polar's API.
   Polar account/KYC/bank are the user's own steps.
5. **Free/Pro gate** — free: watermark + limited reports; Pro: white-label
   (logo/colour), unlimited, history in localStorage.
6. Launch: Product Hunt, AppSumo Radar, DealMirror (per plan file).
