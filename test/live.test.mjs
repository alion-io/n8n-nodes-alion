// Runs the built node's execute() against Alion's REST API with a key (ALION_API_KEY; skipped without one), through a
// stand-in for n8n's IExecuteFunctions (the parts the node uses). ALION_BASE overrides https://alion.io for a local server.
// npm run build && ALION_API_KEY=... node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { Alion } = require('../dist/nodes/Alion/Alion.node.js');
const KEY = process.env.ALION_API_KEY || '';
const BASE = process.env.ALION_BASE || '';
const live = { skip: KEY ? false : 'ALION_API_KEY is not set' };

function context(params, { continueOnFail = false, items = [{ json: {} }], key = KEY } = {}) {
	return {
		getInputData: () => items,
		getNodeParameter: (name, i, fallback) => (name in params ? params[name] : fallback),
		getNode: () => ({ name: 'Alion', type: '@alion-io/n8n-nodes-alion.alion', typeVersion: 1, parameters: params }),
		continueOnFail: () => continueOnFail,
		helpers: {
			httpRequestWithAuthentication: async (credential, o) => {
				assert.equal(credential, 'alionApi');
				// (named a test run, so Alion's admin does not count CI as new users of the node)
				const headers = { ...o.headers, 'Content-Type': 'application/json', Authorization: `Bearer ${key}`, 'User-Agent': `${o.headers['User-Agent']} n8n-nodes-alion-tests` };
				const url = new URL(BASE ? o.url.replace('https://alion.io', BASE) : o.url);
				if (o.qs) for (const [k, v] of Object.entries(o.qs)) url.searchParams.set(k, String(v));
				const res = await fetch(url, { method: o.method, headers, body: o.method === 'GET' ? undefined : JSON.stringify(o.body ?? {}) });
				return res.json();
			},
		},
	};
}

test('the User-Agent version follows package.json', async () => {
	const { readFileSync } = await import('node:fs');
	const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
	const src = readFileSync(new URL('../nodes/Alion/transport.ts', import.meta.url), 'utf8');
	assert.ok(src.includes(`const VERSION = '${pkg.version}';`));
});

const run = (params, opts) => new Alion().execute.call(context(params, opts));

test('the node calls the REST API only (n8n verification: no MCP endpoint)', async () => {
	const { readFileSync } = await import('node:fs');
	for (const f of ['../nodes/Alion/transport.ts', '../nodes/Alion/Alion.node.ts', '../credentials/AlionApi.credentials.ts']) {
		const src = readFileSync(new URL(f, import.meta.url), 'utf8');
		assert.ok(!/['"`]\/mcp|alion\.io\/mcp|tools\/(call|list)/.test(src), f);
	}
});

test('company search: rows as items, limit honoured across pages', live, async () => {
	const [out] = await run({ resource: 'company', operation: 'search', returnAll: false, limit: 3, filters: { query: 'stripe' }, sort: {}, simplify: true });
	assert.ok(out.length > 0 && out.length <= 3);
	assert.ok(out.some((r) => r.json.domain === 'stripe.com'));
	assert.deepEqual(out[0].pairedItem, { item: 0 });
});

test('company search with filters and a sort', live, async () => {
	const [out] = await run({ resource: 'company', operation: 'search', returnAll: false, limit: 5, filters: { country: 'DE', startup: true, industry: 'Fintech' }, sort: { order: 'recent_funding' }, simplify: true });
	assert.ok(out.length > 0 && out.length <= 5);
	assert.ok(out.every((r) => r.json.name));
});

test('job search, then the first posting in full', live, async () => {
	const [jobs] = await run({ resource: 'job', operation: 'search', returnAll: false, limit: 2, filters: { query: 'engineer', work_mode: 'remote' }, sort: {}, simplify: true });
	assert.equal(jobs.length, 2);
	const [one] = await run({ resource: 'job', operation: 'get', job: jobs[0].json.id, jobOptions: {} });
	assert.equal(one[0].json.id, jobs[0].json.id);
	assert.ok(one[0].json.title);
});

test('company profile, similar companies and resolve', live, async () => {
	const [profile] = await run({ resource: 'company', operation: 'get', company: 'stripe.com', simplify: true });
	assert.equal(profile[0].json.domain, 'stripe.com');
	const [similar] = await run({ resource: 'company', operation: 'getSimilar', company: 'stripe.com', similarLimit: 3, filters: {}, simplify: true });
	assert.ok(similar.length > 0 && similar.length <= 3);
	const [resolved] = await run({ resource: 'company', operation: 'resolve', company: 'openai.com' });
	assert.equal(resolved[0].json.match.name, 'OpenAI');
});

test('check a counterparty, an investor, a market', live, async () => {
	const [check] = await run({ resource: 'company', operation: 'check', target: 'stripe.com' });
	assert.equal(check[0].json.target, 'stripe.com');
	const [inv] = await run({ resource: 'investor', operation: 'get', investor: 'ycombinator.com', simplify: true });
	assert.equal(inv[0].json.domain, 'ycombinator.com');
	const [market] = await run({ resource: 'market', operation: 'getStatistics', role: 'Backend', filters: { country: 'DE' } });
	assert.ok(market[0].json.filters_applied);
});

test('people search: cards with person_id', live, async () => {
	const [out] = await run({ resource: 'person', operation: 'search', returnAll: false, limit: 3, filters: { role: 'Backend', technology: 'Python' } });
	assert.ok(out.length > 0 && out.length <= 3);
	assert.ok(out.every((r) => /^p_[0-9a-f]{16}$/.test(r.json.person_id)));
});

test('a bad key: a clear message, or an error item with continueOnFail', async () => {
	const bad = { key: 'invalid-key' };
	await assert.rejects(new Alion().execute.call(context({ resource: 'company', operation: 'resolve', company: 'stripe.com' }, bad)), (e) => {
		assert.match(e.description || '', /API key/);
		return true;
	});
	const [out] = await new Alion().execute.call(context({ resource: 'company', operation: 'resolve', company: 'stripe.com' }, { ...bad, continueOnFail: true }));
	assert.ok(out[0].json.error);
});
