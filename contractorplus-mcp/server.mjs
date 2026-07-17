import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

// ---------------------------------------------------------------------------
// Config (loaded from environment; see .env.example)
// ---------------------------------------------------------------------------
const BASE_URL = process.env.CONTRACTORPLUS_BASE_URL || "https://api.contractorplus.app";
const TOKEN = process.env.CONTRACTORPLUS_TOKEN;
const ALLOW_WRITES = /^(1|true|yes)$/i.test(process.env.CONTRACTORPLUS_ALLOW_WRITES || "");

// Contractor+ auth is this custom header (NOT Authorization: Bearer, and NOT the
// "X-Third-Party-Token" the published docs claim — the real header is below).
const AUTH_HEADER = "third-party-api-token";

// This API uses POST for list/search endpoints (Laravel-style), so a GET-only
// policy is unworkable. We block the unambiguously mutating verbs by default;
// GET and POST are allowed so reads/searches work.
const MUTATING = new Set(["PUT", "PATCH", "DELETE"]);

// ---------------------------------------------------------------------------
// Core HTTP helper.
// ---------------------------------------------------------------------------
async function cpFetch(method, path, query, body) {
  if (!TOKEN) {
    throw new Error(
      "CONTRACTORPLUS_TOKEN is not set. Add it to your .env file next to server.mjs."
    );
  }
  if (!path.startsWith("/")) path = "/" + path;

  const m = method.toUpperCase();
  if (MUTATING.has(m) && !ALLOW_WRITES) {
    throw new Error(
      `Method ${m} is blocked. This server blocks PUT/PATCH/DELETE by default. ` +
        `Set CONTRACTORPLUS_ALLOW_WRITES=true in .env to enable them.`
    );
  }

  const url = new URL(BASE_URL + path);
  if (query && typeof query === "object") {
    for (const [k, v] of Object.entries(query)) {
      if (v === undefined || v === null) continue;
      url.searchParams.set(k, String(v));
    }
  }

  const headers = { [AUTH_HEADER]: TOKEN, Accept: "application/json" };
  const init = { method: m, headers };
  if (m !== "GET" && m !== "HEAD") {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body || {});
  }

  const res = await fetch(url, init);
  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text; // non-JSON response; return raw
  }
  return { status: res.status, ok: res.ok, url: url.toString(), data };
}

function asToolResult(payload) {
  return { content: [{ type: "text", text: JSON.stringify(payload, null, 2) }] };
}

// Parse Contractor+ "raw_datecreated" ("YYYY-MM-DD HH:MM:SS") into a Date.
// No timezone suffix => interpreted in the host's local time (the account's tz).
function parseRaw(raw) {
  if (!raw || typeof raw !== "string") return null;
  const d = new Date(raw.replace(" ", "T"));
  return isNaN(d.getTime()) ? null : d;
}

// Parse a filter bound consistently with parseRaw (local time). A date-only
// string is expanded to start- or end-of-day so calendar-date filtering is
// intuitive and matches how raw_datecreated (local, no tz) is parsed.
function parseBound(s, endOfDay) {
  if (!s || typeof s !== "string") return null;
  let str = s.trim().replace(" ", "T");
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) str += endOfDay ? "T23:59:59.999" : "T00:00:00.000";
  const d = new Date(str);
  return isNaN(d.getTime()) ? null : d;
}

// ---------------------------------------------------------------------------
// MCP server + tools
// ---------------------------------------------------------------------------
const server = new McpServer({ name: "contractorplus", version: "0.2.0" });

// Generic passthrough — full reach across all Contractor+ endpoints.
server.tool(
  "contractorplus_request",
  "Call any Contractor+ Public API endpoint. Auth header and base URL are added automatically. GET and POST allowed (this API uses POST for list/search); PUT/PATCH/DELETE blocked unless writes are enabled. `path` starts with /api/v2/app/ (e.g. /api/v2/app/clients).",
  {
    method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]).default("GET"),
    path: z.string().describe("Endpoint path, e.g. /api/v2/app/clients"),
    query: z.record(z.any()).optional().describe("Query params object, e.g. { page: 2 }"),
    body: z.record(z.any()).optional().describe("JSON body (list endpoints accept {} or filters)"),
  },
  async ({ method, path, query, body }) => {
    const r = await cpFetch(method, path, query, body);
    return asToolResult(r);
  }
);

// Convenience read tool for the CRM reconciliation use case.
// Pages through POST /api/v2/app/clients (15/page, newest-first) and filters by
// raw_datecreated. Because results are sorted newest-first, paging stops early
// once a page is entirely older than `created_after`.
server.tool(
  "contractorplus_list_clients",
  "Count/list Contractor+ clients created in a date range (this is where GHL leads land). Pages the clients list and filters by creation date. Returns a count plus lightweight records for matching. NOTE: Contractor+ clients carry no lead-source field, so this is a total per range, not a per-source breakdown.",
  {
    created_after: z
      .string()
      .optional()
      .describe("Inclusive lower bound, ISO-ish e.g. 2026-07-01 or 2026-07-01T00:00:00"),
    created_before: z
      .string()
      .optional()
      .describe("Inclusive upper bound, e.g. 2026-07-16 or 2026-07-16T23:59:59"),
    include_records: z
      .boolean()
      .default(true)
      .describe("Include per-client id/name/phone/email/date for matching"),
    max_pages: z.number().int().positive().default(50).describe("Safety cap on pages fetched"),
  },
  async ({ created_after, created_before, include_records, max_pages }) => {
    const after = parseBound(created_after, false);
    const before = parseBound(created_before, true);
    const matched = [];
    let page = 1;
    let lastPage = null;
    let scanned = 0;

    while (page <= max_pages) {
      const r = await cpFetch("POST", "/api/v2/app/clients", { page }, {});
      if (!r.ok) return asToolResult({ error: true, status: r.status, data: r.data });
      const data = (r.data && r.data.data) || [];
      const meta = (r.data && r.data.meta) || {};
      lastPage = meta.last_page ?? lastPage;
      scanned += data.length;

      let pageAllOlder = data.length > 0;
      for (const c of data) {
        const d = parseRaw(c.raw_datecreated);
        if (after && d && d >= after) pageAllOlder = false;
        if (after && d && d < after) continue;
        if (before && d && d > before) continue;
        matched.push(
          include_records
            ? {
                id: c.client_id ?? c.id,
                name: c.client_name ?? c.name,
                phone: c.full_phone_number || null,
                email: c.email || null,
                created: c.raw_datecreated,
              }
            : { id: c.client_id ?? c.id }
        );
      }

      // Newest-first: if this whole page is older than the lower bound, stop.
      if (after && pageAllOlder) break;
      if (lastPage && page >= lastPage) break;
      if (data.length === 0) break;
      page++;
    }

    return asToolResult({
      source: "contractorplus",
      module: "clients",
      created_after: created_after || null,
      created_before: created_before || null,
      count: matched.length,
      pages_scanned: page,
      records_scanned: scanned,
      note: "Contractor+ clients have no lead-source field; count is a per-range total.",
      records: include_records ? matched : undefined,
    });
  }
);

const transport = new StdioServerTransport();
await server.connect(transport);
console.error(
  `[contractorplus-mcp] running — mutatingBlocked=${!ALLOW_WRITES}, base=${BASE_URL}, token=${
    TOKEN ? "set" : "MISSING"
  }`
);
