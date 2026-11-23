# @alion-io/n8n-nodes-alion

An [n8n](https://n8n.io) community node for [Alion](https://alion.io/developers): a live graph of companies worldwide (what each one does, where it operates, its tech stack, funding rounds and investors, how fast it hires), startup investors, verified job postings, and hiring and pay statistics.

Use it in workflows (build prospect lists, enrich leads, watch a market) or give it to an n8n AI Agent as a tool. **Most operations are free without an account.**

[Installation](#installation) · [Operations](#operations) · [Credentials](#credentials) · [Example workflows](#example-workflows) · [Compatibility](#compatibility) · [Resources](#resources)

## Installation

In n8n: **Settings → Community Nodes → Install**, enter `@alion-io/n8n-nodes-alion`. See the [n8n community nodes guide](https://docs.n8n.io/integrations/community-nodes/installation/) for self-hosted setups.

## Operations

| Resource | Operation | What it does | Needs a key |
|---|---|---|---|
| Company | Search | Companies by industry, country, size, founding year, startup or not, funding stage, recent rounds, investor, technology, ATS, hiring and growth level | No |
| Company | Get | One company in depth: funding, hiring, stack, offices, visa sponsorship | Yes |
| Company | Get Similar | Lookalikes of a company | No |
| Company | Resolve | Which company a name or a domain means | No |
| Company | Check | Whether a domain, site, email or agent is a real, verified counterparty | No |
| Job | Search | Verified job postings by role, country, city, work mode, seniority, pay, technology and visa sponsorship | No |
| Job | Get | One posting in full | No |
| Investor | Search | Funds, accelerators and angels by stage, sector, geography and activity | Yes |
| Investor | Get | One investor: portfolio, rounds, co-investors | Yes |
| Market | Get Statistics | Demand, pay percentiles, top employers and technologies of a role in a country | Yes |
| Person | Search | People by role, technologies, seniority, country, work mode, availability; each with a stable `person_id` | No |
| Person | Match to Vacancy | The best people for a vacancy: paste its text, give an Alion job ID, or set the fields | No |
| Person | Get | One open profile; contacts only where the person gave them to your account, never the email | No |
| Job Order | Get Many | The vacancies your account posted on Alion, with how many people sit at each stage | Yes |
| Job Order | Get Shortlist | The people of a job order: stage, source (applied or sourced), fit, application, contacts on a basis | Yes |
| Job Order | Add Person | A person to the shortlist of a job order | Yes |
| Job Order | Move Person | A person to another stage, or out of the shortlist | Yes |

Searches return one item per row. Use **Return All** or **Limit** (Alion stops a search at 100 rows; narrow the filters to reach further). **Simplify** (on by default) returns the compact form of each row.

The filters come from the tool schemas of the Alion server, so they always match what the API accepts.

## Trigger

**Alion Trigger** starts a workflow on Alion's events. Pick the events; when the workflow is activated the trigger subscribes its own address at Alion (it shows up on [alion.io/developers/webhooks](https://alion.io/developers/webhooks) marked n8n) and unsubscribes it when the workflow is deactivated. Every request is checked against the `X-Alion-Signature` with the secret Alion gave this trigger, and a forged one is refused.

| Event | When |
|---|---|
| Candidate Replied | A person answered in a conversation you started in Alion Messages |
| Candidate Consented | A person gave you their contacts: shared them in Messages, or applied to your vacancy |
| Candidate Consent Revoked | A person stopped sharing their contacts: remove them |
| Candidate Erased | A person your account was given asked to be forgotten: delete them |
| Shortlist Candidate Added | A person joined the shortlist of one of your job orders |
| Order New Matches | New people fit one of your live job orders (checked daily) |
| Role Became Hard | Roles of a saved Recruiting selection became hard to fill |
| Window Opened | A buying window opened at a company of your Leads list |

The trigger needs the API key credential. Each item is the event's data with `event`, `event_id` and `created` on top; a test sent from the webhooks page arrives with `test: true`.

## Credentials

Without credentials, leave **Authentication** on **None (Free Open Address)**: compact searches, lookalikes, job postings and checks are free within a daily allowance per network (300 calls a day, up to 20 rows a page).

For full company and investor profiles and pay statistics:

1. Create a key at [alion.io/developers/keys](https://alion.io/developers/keys).
2. In the node set **Authentication** to **API Key** and create an **Alion API** credential with that key.

Calls with a key are paid from the account's credits. Prices are at [alion.io/developers](https://alion.io/developers).

## Example workflows

- **Weekly startup list to a sheet.** Schedule Trigger → Alion (Company: Search, Filters: Country `DE`, Startup, Funding Stage `seed`, Raised Since `90d`) → Google Sheets (Append).
- **Check a lead before a call.** Webhook → Alion (Company: Resolve, Company `{{ $json.email.split('@')[1] }}`) → Alion (Company: Check) → Slack.
- **Candidates to your ATS.** Alion Trigger (Shortlist Candidate Added) → HTTP Request or your ATS node (create the candidate, keyed by `person_id`) → Alion Trigger (Candidate Erased) in a second workflow deletes them again.
- **Sourcing for a job order.** Schedule Trigger → Alion (Person: Match to Vacancy, the vacancy text) → Alion (Job Order: Add Person) for the ones you keep.
- **Research agent.** AI Agent with the Alion node attached as a tool: "Find fintech startups in Poland that are hiring backend engineers and list their stacks."

## Compatibility

Built with `@n8n/node-cli` 0.55 against n8n 2.x. No run-time dependencies.

## Resources

- [Alion developer docs](https://alion.io/developers)
- [n8n community nodes documentation](https://docs.n8n.io/integrations/#community-nodes)
- Other Alion clients: [`@alion-io/sdk`](https://www.npmjs.com/package/@alion-io/sdk) (JavaScript), [`alion`](https://pypi.org/project/alion/) (Python), [`@alion-io/mcp`](https://www.npmjs.com/package/@alion-io/mcp) (MCP over stdio)

## Development

```bash
npm ci
npm run build && npm run lint
npm test                      # runs the node against alion.io without a key
node scripts/generate.mjs     # refresh the filters from https://alion.io/mcp/tools
```

Releases: `npm run release` bumps the version, tags and pushes; the GitHub Actions workflow publishes to npm with provenance.

## License

[MIT](LICENSE.md)
