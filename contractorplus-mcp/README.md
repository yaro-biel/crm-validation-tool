# contractorplus-mcp

A lightweight MCP server wrapping the [Contractor+ Public API](https://developer.contractorplus.app/).
Gives Claude read access (writes are opt-in) to all Contractor+ endpoints via one generic tool,
plus a convenience tool for the CRM reconciliation use case.

## Tools

- **`contractorplus_request`** — call any endpoint: `{ method, path, query, body }`.
  `method` defaults to `GET`. Non-GET is blocked unless writes are enabled.
- **`contractorplus_list_clients`** — GET `/api/v2/app/clients` with `page` / `limit` and
  passthrough `query` for date filters (this is where GHL leads land in Contractor+).

Auth is the `X-Third-Party-Token` header (added automatically). Base URL:
`https://api.contractorplus.app`, paths under `/api/v2/app/`.

## Setup

1. **Add your token** (kept out of git and out of any chat transcript):
   ```sh
   cd "contractorplus-mcp"
   cp .env.example .env
   # then edit .env and set CONTRACTORPLUS_TOKEN=<your token>
   ```
2. **Register with Claude Code** — already done via the project `../.mcp.json`. Reconnect /
   restart Claude Code so it loads the server (you'll be asked to approve the project MCP server).
3. **Verify** manually if you like:
   ```sh
   npm run start   # prints: [contractorplus-mcp] running — token=set
   ```

## Safety

- **Read-only by default.** GET only. To allow writes, set `CONTRACTORPLUS_ALLOW_WRITES=true` in `.env`.
- The `.env` file is gitignored. Never commit your token.
