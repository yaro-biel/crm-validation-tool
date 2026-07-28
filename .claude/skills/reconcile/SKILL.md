---
name: reconcile
description: WSG CRM Validation Tool — pull the same date range of lead data from Meta Ads, GoHighLevel, and Contractor+ and report every disagreement. Use when the user says /reconcile, asks to reconcile leads, cross-check lead counts, or validate the funnel numbers before a meeting.
---

# /reconcile — WSG lead-count reconciliation (v1)

You are running West Standard General's CRM Validation Tool. It is a
**reconciliation tool, not a dashboard**: pull the same date range from all
three systems and report **disagreements**. Never average numbers away, never
report a single blended figure, never hide a mismatch.

## Arguments

`/reconcile [start] [end]` — dates as YYYY-MM-DD, inclusive.
- No arguments → **default to the last 30 days** (ending today).
- One date → that date through today.
- All dates are **Pacific time** (the business, GHL location, ad account, and
  Contractor+ account all operate in America/Los_Angeles).

## Step 1 — Pull all three systems (parallel where possible)

### Meta Ads (connector: `ads_*` tools)
Ad account: read the ID from `ids.local.md` next to this skill (gitignored;
create it from `ids.local.md.example`).

Call `ads_get_ad_entities` with:
- `level`: `campaign`
- `time_range`: `{"since":"<start>","until":"<end>"}`
- `fields`: `["id","name","objective","results","landing_page_view","clicks","amount_spent","impressions"]`

Known quirks (learned from live use — do not rediscover them):
- Do **NOT** request the `lead` field — it returns "Not available" for
  landing-page campaigns. Use `results` (value + label, e.g.
  `"0 (Website leads)"`, `"13 (Messaging conversations started)"`) together
  with `objective`.
- Most of the ~37 campaigns are paused. Treat as **active** only campaigns
  with nonzero spend/impressions/clicks in the window; ignore the rest.
- If a field errors as unsupported, the error message lists valid fields.

### GoHighLevel (connector: LeadConnector MCP — `search`/`execute_operation` tools)
Location: read the ID from `ids.local.md` next to this skill (gitignored;
create it from `ids.local.md.example`).

Call `execute_operation` with `operationId: "search-contacts-advanced"` and body:

```json
{
  "pageLimit": 100,
  "filters": [{
    "field": "dateAdded",
    "operator": "range",
    "value": {"gte": "<start>T00:00:00.000-07:00", "lte": "<end>T23:59:59.999-07:00"}
  }]
}
```

- `dateAdded` is stored UTC; pass Pacific offsets (or convert) so the window
  matches the other systems.
- If `total` > 100, page with `page: 2, 3…` until all contacts are fetched.

### Contractor+ (our MCP: `contractorplus_list_clients`)
Call `contractorplus_list_clients` with `created_after: "<start>"`,
`created_before: "<end>"`, `include_records: true`.
- The tool handles paging, Pacific-time bounds, and end-of-day expansion.
- Contractor+ clients have **no lead-source field** — the count is a
  per-range total only.

## Step 2 — Classify every GHL contact

Bucket each contact using `source`, `tags`, and `attributionSource`.

**Precedence rule (IMPORTANT):** a non-empty `source` field ALWAYS wins over
`attributionSource`-based buckets. Check in this order: (1) Hive Calc, (2) any
named `source` (e.g. "Calculator - Survey"), (3) Paid Social with campaignId,
(4) everything else. A contact with `source: "Calculator - Survey"` AND
`sessionSource: "Social media"` is a **survey lead**, not FB-unattributed —
getting this wrong removes form leads from the Meta comparison and once
produced a false "Meta 14 vs GHL 4" flag (real answer: 14 vs 12).

| Bucket | Rule |
|---|---|
| **Hive Calc form lead** | `source == "Meta Ads (Hive Calc)"` or tags include `meta ads (hive calc)` (arrive via Zapier: `attributionSource.medium == "zapier"`) |
| **FB campaign lead (messaging/DM)** | `attributionSource.sessionSource == "Paid Social"` with a `campaignId` — group by campaign |
| **FB unattributed/organic** | `sessionSource == "Social media"` without campaignId. Contacts named like "Badge Approval"/"Badge Confirmed" are system artifacts — count separately, exclude from lead totals with a note |
| **GHL-native survey lead** | `source == "Calculator - Survey"` — the old GHL-native Siding Calculator funnel (fired its own Meta events via workflow; retired ~2026-06-18). **Attribution varies by cohort — check the UTMs, don't assume:** the June 2026 cohort (verified 2026-07-28 from raw records) carries `utmSource: fb/ig`, `utmMedium: paid`, and the Meta campaign ID in `attributionSource.campaign` — i.e. **Meta paid leads with PROVEN campaign attribution** (the GHL-native funnel preserved UTMs that the Hive/Zapier path strips). These COUNT as Meta form leads in the comparison. An April cohort reportedly carried Google `gclid` instead (unverified generalization — inspect before classifying). Never label this bucket Google or Meta wholesale; read each record's `utmSource` |
| **Other named source** | any other non-empty `source` value → give it its own bucket named after the source. Never lump a named source into "unknown" |
| **Inbound phone/chat** | `attributionSource.medium == "conversation"` or caller-lookup tags |
| **Manual / other** | `sessionSource` in ("CRM Workflows", "Other") or medium "Manual"/"other"/"CRM UI" |
| **Unknown** | anything else — list explicitly, never silently drop |

Classify with a small script when the GHL result is saved to a file (large
months exceed the tool-result limit): parse the JSON, bucket per the table,
print counts + per-bucket records. Contacts named like "test …" should be
counted but labeled as probable test records.

## Step 3 — Compare and flag

1. **Meta ↔ GHL, landing-page/lead campaigns:** compare each active
   `OUTCOME_LEADS` campaign's "Website leads" result against the GHL
   **Hive Calc form** count. Any difference > 0 → **🚩 FLAG** with both
   numbers, spend, landing-page views, and the per-record list of GHL
   contacts (name, phone, created).
2. **Meta ↔ GHL, messaging campaigns:** compare each engagement campaign's
   "Messaging conversations started" against GHL contacts attributed to that
   `campaignId`. Difference > 0 → **🚩 FLAG**.
3. **Contractor+ (context, never flagged):** report the client total and
   phone-match any clients against the window's GHL contacts
   (`full_phone_number` and GHL `phone` are both E.164). Label it explicitly
   as a **time-lagged funnel** — GHL leads reach Contractor+ at estimate
   stage, so same-period counts are *expected* to differ.

## Step 4 — Report format

Produce a **Discrepancy Report** with:
1. Header: date range + pull timestamp.
2. Flag table: what disagrees, by how much, which records to look at.
3. Match table: what agrees (say so plainly — agreement is information).
4. Funnel context: GHL bucket breakdown + Contractor+ total & phone matches.
5. **Standing caveats — always print:**
   - Zapier strips `fbclid`/campaign ID from form leads → the Hive-Calc ↔
     campaign link is inferred from "only active landing-page spend," not proven.
   - Meta's browser `Lead` pixel event has been broken since **2026-06-18**
     (agency fixing). Verified via daily breakdown 2026-07-28: Meta reported
     0 website leads 6/19–6/30 (missing a real 6/27 form) and under-counted
     July (6 vs 9 real forms) — partial firing, not zero, so something
     (CAPI?) still reports some leads. Until the fix is verified, expect
     Meta to UNDER-count website leads by roughly a third.
   - The tool detects **that** systems disagree, not which one is right.
     Root-causing is a human job.
6. If any pull fails, say which system and why — never fill in with estimates.

## Principles (non-negotiable)

- Report disagreements, not answers.
- List every mismatch — a mismatch of 1 is still a mismatch.
- Show excluded records (test artifacts) rather than silently dropping them.
- State data-quality caveats in every report.
