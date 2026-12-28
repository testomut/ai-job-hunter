# AI Job Hunter

[![Tests](https://github.com/testomut/ai-job-hunter/actions/workflows/test.yml/badge.svg)](https://github.com/testomut/ai-job-hunter/actions/workflows/test.yml)

A small, runnable **AI engineering portfolio prototype** for job-listing triage. It turns structured listings into an explainable shortlist and human-review queue. An optional LLM can suggest clarification questions; deterministic rules own the final triage status. This is a new AI-assisted personal prototype, not an employment-history or production deployment claim.


## Quick start (no accounts, no dependencies, no API key)

Prerequisite: Node.js 24+ with built-in SQLite. From this folder:

```bash
npm test
npm run demo
```

Open `results/report.html` in your browser. The same first-run result is included in `demo/report.html`, with JSON, CSV and review-queue files beside it. The CLI uses strictly fictional employers and reserved `.example` URLs. No listings are scraped or independently verified, and nothing is sent to recruiters.

Fancy workflow systems are useful for orchestration, but the decision logic is kept here in a single pure module so the CLI, MCP adapter and generated n8n preview can be tested consistently.

```mermaid
flowchart LR
 A[Structured listings] --> B[Validate and normalize]
 B --> C[Durable SQLite identity ledger]
 C --> D[Deterministic profile filters]
 D --> E[Audit JSON + CSV]
 D --> F[Fit and review queue]
 F --> G[Optional LLM clarification]
 G --> H[Human verifies original and chooses next step]
 F --> H
```

## Actual synthetic run

| State | Count | Interpretation |
|---|---:|---|
| Fit | 2 | Matches the configured evidence checks; manual verification still required |
| Review | 2 | Missing status, English, geography or stack evidence |
| Rejected | 3 | Hard role, geography or English mismatch |
| Duplicate | 2 | Stable identity already observed in this batch |
| Invalid | 1 | Malformed listing |
| **Total** | **10** | 7 distinct valid job records |

Those four fit/review records become the human-review queue. Running the same CLI command again with the same database returns 9 duplicates and 1 invalid, while the review queue still contains exactly 4 records.

## Data contract and customization

Use your own structured inputs only if you are authorized to process them. The demo profile is a fictional example, not a CV or someone's personal details.

```bash
node src/cli.cjs --input fixtures/listings.json --profile fixtures/profile.json --db results/jobs.sqlite --out results
```

A listing must have string `source`, `company`, `title`, and an HTTP(S) `url` without authentication. Optional fields: `requisitionId`, `countries` (array of two-letter country codes, e.g. GB), `mode` (remote/hybrid/onsite/unknown), `city`, `skills` (array of strings), `english` (A1–C2, NOT-REQUIRED, UNKNOWN), `status` (active/closed/unknown), `description`. The words "active" and "closed" are supplied by the structured source: this demo does not confirm them.

The profile contains `roleKeywords`, `countries`, `hybridCities`, `skills`, and `englishLevel`. A configured skill also matches as a whole word inside a longer listed skill, so `API` is evidenced by `REST API`, but `Java` is not evidenced by `JavaScript`. Required configured skills absent from a listing produce a review flag, not a speculative rejection. Explicit hard mismatches produce a rejection. Country codes describe the job's eligible work locations rather than candidate nationality. The sample hybrid-city rule is intentionally simple; the user must verify commuting feasibility, work authorization, and employer requirements.

Identity is a normalized company plus requisition ID where consistently supplied, otherwise a canonical URL with known tracking parameters/hash removed. Business-significant query parameters stay intact. Cross-page duplicates without a consistent requisition ID or matching URL need human resolution. SQLite uses a primary key and a transaction, with `BEGIN IMMEDIATE` serializing local writers. This is ingestion deduplication, not exactly-once employment processing. It retains the first observed listing/status; a new source revision or changed profile requires a fresh ledger (e.g. pass another database file). There is no live job refresh, auto-application, or scraping.

The CSV escapes spreadsheet formula prefixes and quotes fields; HTML escapes untrusted metadata. JSON reports contain evidence and reasons. A repeated run updates the batch report but preserves the review queue from the ledger. Malformed input has no durable ID, so it remains invalid on each run. CLI reports are projections written after the commit; rerun if a report write fails.

## n8n integration (manual, inactive)

Import `workflow/ai-job-hunter.json` into an isolated n8n instance, target **n8n 2.23.4** and Code v2. It contains three nodes:
1. Manual Trigger
2. Synthetic input (mock listing batch, config, prior keys)
3. Triage preview (generated from the same pure core)

No credentials required. No webhooks, schedules, HTTP requests, account access, or external writes. Keep it inactive. The workflow returns `counts`, `rows`, `reviewQueue`, and `nextKeys`. To demonstrate cross-run preview deduplication, copy the first result's `nextKeys` into the Synthetic input's `priorKeys` and execute again. This will return 9 duplicates and 1 invalid. Preview keys are explicitly passed, not persisted in n8n. The CLI's SQLite ledger provides durable storage; a production n8n integration would use a credential-bound database node with a unique key and appropriate idempotency strategy.

If the task-runner sandbox does not expose the standard URL constructor, the generated Code node falls back to the Node.js `url` module; allow only `url` through the isolated runner's built-in allowlist (`NODE_FUNCTION_ALLOW_BUILTIN=url`) if necessary. No other modules are needed. Do not weaken production sandbox settings.

To regenerate after changing the core or fixtures:

```bash
npm run workflow
npm test
```

To test actual n8n on a machine with n8n installed, create a **disposable** n8n user folder and run (shell example; no production credentials):

```bash
export N8N_USER_FOLDER="$(mktemp -d)"
n8n import:workflow --input="$PWD/workflow/ai-job-hunter.json"
n8n execute --id=jobHunterDemo01 --rawOutput
```

Inspect the Triage preview output; it should match the table above. A real n8n instance was not available during this project, so **import and runtime execution remain unverified**. The official workflow skill's structural checker passed and the actual generated Code node bodies were executed in a local JavaScript harness that supplies the standard URL API and mocked n8n input object.

## MCP integration (local and read-only)

A minimal, dependency-free JSON-RPC stdio adapter exposes the `triage_jobs` preview tool, targeting protocol 2025-03-26. Supply `listings` and `profile`; optional `priorKeys` carries a previously returned stable-key list. It supports the initialization, ping, tool listing and tool call subset exercised by the tests. It does not use or write the persistent CLI ledger.

Example MCP host configuration (replace the absolute path with your checkout):

```json
{
  "mcpServers": {
    "ai-job-hunter": {
      "command": "node",
      "args": ["/absolute/path/ai-job-hunter/src/mcp.cjs"]
    }
  }
}
```

Host configuration varies; the local stdio wire protocol is tested, but a specific MCP host has not been configured or verified. MCP input is untrusted data and the adapter has no network or private resources.

## Optional AI clarification mode

The default path is completely deterministic and offline. Opt in only when you have an authorized, configured OpenAI-compatible chat-completions provider and understand possible charges and data processing. Use environment variables for endpoint, model, and optionally API key, rather than storing credentials in source or workflow JSON. Prefer a local model for sensitive data.

```bash
export AI_ENDPOINT='https://your-provider.example/v1/chat/completions'
export AI_MODEL='your-model-name'
# Inject AI_API_KEY securely from your local secret manager if needed.
node src/cli.cjs --ai --input fixtures/listings.json --profile fixtures/profile.json
```

The adapter sends title, skill evidence, location/work-mode fields, review gaps, and up to 4,000 characters of description for entries marked review only. It does not send an applicant CV or the profile. A system prompt treats listing text as untrusted, asks for up to three clarification questions, and requires strict JSON `{"questions":["..."]}`. Responses are validated, timeout bounded, redirects blocked, and any provider failure leaves the deterministic decision unchanged with a review warning. A prompt alone is not protection against all injection: untrusted suggestions are **display-only**, never executable instructions. Provider behavior and data retention need separate review.

Tests cover an injected fake provider, valid/invalid JSON and transport restrictions. **No live AI provider request was made**, so actual provider compatibility and model quality are unverified.

## Test evidence

Implemented 14 automated tests:
- exact fixture branch counts, key normalization and cross-source duplicate handling
- canonical URLs, malformed input, profile validation and missing evidence handling
- hard mismatch vs unknown evidence
- common QA/SDET title variants and whole-word skill matching
- prior-key replay and separate-process durable SQLite rerun
- CSV/HTML escaping
- n8n Code-node local execution parity
- MCP initialize/list/call over local stdio
- mocked AI adapter request/response plus failure validation

GitHub Actions runs the generator and test suite on every push and pull request.

## Project structure

```text
src/core.cjs           normalization, keys & classification
src/cli.cjs            SQLite ledger + reports
src/ai.cjs             optional AI clarification adapter
src/mcp.cjs            local MCP preview endpoint
src/report.cjs         CSV and HTML rendering
fixtures/              synthetic data + generic example profile
workflow/              importable inactive n8n workflow
scripts/               reproducible workflow generation
tests/                 automated tests
demo/                  generated first-run report outputs
.github/workflows/     CI template
```

## Next steps

Real authorized ATS feeds, job freshness verification, durable n8n database integration, per-source cursors, explainable reclassification across profile versions, and model evaluation with reviewed ground truth. These are future work, not implemented product claims.
