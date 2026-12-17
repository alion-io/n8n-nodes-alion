# Changelog

## 0.3.0

- The operations now call Alion's REST API (`https://alion.io/api/...`): company.search, company.profile, company.similar, company.resolve, company.check, job.search, job.get, investor.search, investor.get, market.stats, people.search, people.match, people.get, order.list, shortlist.get, shortlist.add, shortlist.stage, shortlist.remove. Same arguments and answers as before.
- An Alion API key is now required (the keyless open address was an MCP endpoint, and a verified n8n node may not use one). A free key gives a monthly free quota and daily free compact reads.
- The optional fields moved into collections: Query into Filters (company, job and investor search), Country into Filters (market statistics), Vacancy Text and Alion Job ID into Filters (Match to Vacancy). The fields that stay on top are marked required.
- Job: Get no longer has Max Characters (the REST route returns the full description).

## 0.2.1

- Fix: a field filled by an expression that gives a number (an ID from a previous node, e.g. Job: Get after Job: Search) failed with "value.trim is not a function". Every free-text field (company, target, job, investor, person) is now read as a string.

## 0.2.0

- Alion Trigger: starts a workflow on Alion's webhook events (candidate replied, consented, consent revoked, erased; shortlist candidate added; order new matches; role became hard; window opened). Subscribes and unsubscribes itself through Alion's REST hooks and checks every request's X-Alion-Signature.
- Person: Search, Match to Vacancy (its own text, an Alion job ID or fields), Get - free without a key within the daily limits.
- Job Order: Get Many, Get Shortlist, Add Person, Move Person - with an API key, for the vacancies your account posted on Alion.

## 0.1.1

- Published from GitHub Actions with an npm provenance statement (required for n8n verification). No change in behaviour.

## 0.1.0

- First release: Company (Search, Get, Get Similar, Resolve, Check), Job (Search, Get), Investor (Search, Get), Market (Get Statistics). Free open address without a key, API key credential for everything else. Usable as an AI Agent tool.
