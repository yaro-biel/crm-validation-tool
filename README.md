# CRM Validation Tool

A reconciliation tool that cross-checks lead data between Meta Ads, our CRM (GoHighLevel), and our estimating software (Contractor+), and flags disagreements between them before they reach a business decision.

Built for West Standard General, the residential exterior contracting company I co-own, after we discovered we'd been reallocating ad spend based on numbers that didn't agree with each other.

## The problem

Our three owners were making real decisions — which ad campaigns to cut, which to fund — off a dashboard I'd built. Then the numbers stopped agreeing between systems. Lead counts didn't match, and lead sources in the dashboard didn't match where leads had actually come from. The causes: each system defined and tagged a "lead" differently, source data didn't survive transfer between systems, and there were duplicate records. Across a 676-lead funnel, we also found fake phone numbers on roughly one in five lost leads and an outside agency's reporting inflated by roughly 35%.

The dashboard wasn't wrong because it was badly built. It was wrong because I had trusted its inputs without validating them. This tool is the fix — and the lesson.

## What it does

v1 is count reconciliation: the tool pulls the same date range of lead records from all three systems and compares the counts three ways:

1. **Meta vs CRM** — Meta campaign "results" (the campaign's objective outcome, e.g. website leads or messaging conversations) against GoHighLevel contacts created in the same window, classified by their `source` and attribution data.
2. **Messaging campaigns** — Meta messaging-conversation counts against GHL contacts attributed to those campaigns.
3. **Funnel context** — Contractor+ new-client totals for the window. Clients there have no source field and lag behind the CRM, so this is context on whether leads are becoming clients, not a strict same-period match.

Every mismatch above zero gets listed, not averaged away. Output is a discrepancy report: what disagrees, by how much, and where to look.

## How it works

It runs as a Claude workflow — I invoke a `/reconcile` skill (defined in `.claude/skills/reconcile/SKILL.md`) and Claude pulls from all three systems live and runs the comparison.

```
Meta Ads ──(Meta Ads MCP)──────────┐
                                    ├──► Claude ──► discrepancy report
GoHighLevel ──(LeadConnector MCP)──┤
                                    │
Contractor+ ──(custom MCP server)──┘
```

- **Meta Ads and GoHighLevel** are queried through their existing MCP connectors, which let Claude pull live data from both directly.
- **Contractor+** had no MCP server, so I built a lightweight one: a Node.js server, under 200 lines, that runs locally (in `contractorplus-mcp/`). Getting it working meant reverse-engineering the vendor's API documentation — which turned out to be incorrect — against a working request example. It's read-safe by default and exposes a generic API passthrough tool plus a date-filtered client-list tool.
- **Claude** runs the comparison logic and produces the report.

### Example of a real catch

First live run, July 1–16, 2026: Meta reported **0 "Website leads"** on a landing-page campaign that had spent **$772.50** and logged 112 landing-page views. GoHighLevel had received **7 real Hive Calc form leads** in the same window. The cause, confirmed in the pixel data: Meta's `Lead` pixel event stopped firing on **June 18, 2026** — the same day the old GHL-native calculator funnel (whose workflow reported conversions to Meta) took its last lead. The funnel that replaced it sends leads landing page → Zapier → GHL, bypassing Meta's tracking entirely, so Meta had been reporting a working campaign as producing nothing. Meanwhile the messaging path matched exactly: 13 conversations in Meta, 13 attributed contacts in GHL — so that path tracks correctly.

Without the flag, a working $772 campaign looked like a cut candidate.

![Flagged discrepancy report](screenshots/discrepancy-example.png)
*Redacted output of a real run for June 1–30, 2026: Meta claimed 14 website leads for a $1,509 campaign; the CRM held 12 form leads — one of them a test record the pixel had counted — and every record behind the mismatch is listed. Same tool, different month than the July catch described above.*

## What didn't work / current limitations

- **Meta↔GHL reconciles at the totals level, not per-campaign.** Zapier strips the Meta campaign ID from form leads, so the CRM can't say which campaign a form lead came from. Matching individual records by phone number is phase 2.
- **Contractor+ has no lead-source field**, so it contributes only totals per date range, never a per-source breakdown.
- **GHL→Contractor+ is a time-lagged funnel** — leads become clients days or weeks later — so those counts are context, not discrepancy flags.
- **The tool detects that systems disagree, not which one is right.** Root-causing is still a human job. (The pixel diagnosis above was manual follow-up work the flag triggered, not something the tool did.)
- **The obvious fix didn't work.** GHL's native Facebook Conversion API action can't send the missing Lead events for this funnel — it requires either a Facebook lead_id or a GHL funnel session, and leads delivered through Zapier from an external form have neither. Tested live, ruled out. The tracking fix is a separate problem, still open.

## Built with

GoHighLevel, Meta Ads, Contractor+ API, Claude (via MCP servers).

Claude is part of the workflow itself, not just how this document was drafted — the comparison runs through it.

---
*Part of the internal tooling I've built for West Standard General.*
