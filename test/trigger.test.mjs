// The Alion Trigger: the signature check always; the whole life of a trigger (subscribe, check, receive, unsubscribe) against a
// local Alion when ALION_TEST_BASE and ALION_TEST_KEY are set (a stand-in for n8n's IHookFunctions / IWebhookFunctions).
// npm run build && node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { AlionTrigger, verify } = require('../dist/nodes/AlionTrigger/AlionTrigger.node.js');

const sign = (raw, secret, t = Math.floor(Date.now() / 1000)) => `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex')}`;

test('the signature: right, wrong secret, tampered body, old timestamp, garbage', () => {
	const raw = '{"event":"candidate.replied"}';
	assert.equal(verify(raw, sign(raw, 'whsec_a'), 'whsec_a'), true);
	assert.equal(verify(raw, sign(raw, 'whsec_b'), 'whsec_a'), false);
	assert.equal(verify(raw + ' ', sign(raw, 'whsec_a'), 'whsec_a'), false);
	assert.equal(verify(raw, sign(raw, 'whsec_a', Math.floor(Date.now() / 1000) - 3600), 'whsec_a'), false);
	assert.equal(verify(raw, 't=1,v1=zz', 'whsec_a'), false);
	assert.equal(verify(raw, '', 'whsec_a'), false);
});

const BASE = process.env.ALION_TEST_BASE;
const KEY = process.env.ALION_TEST_KEY;

test('a trigger subscribes, receives a signed event, refuses a forged one and unsubscribes', { skip: !BASE || !KEY }, async () => {
	const staticData = {};
	const hookUrl = `https://example.com/n8n-alion-trigger-${Date.now()}`;
	let response = null;
	const ctx = (extra = {}) => ({
		getNode: () => ({ name: 'Alion Trigger', type: '@alion-io/n8n-nodes-alion.alionTrigger', typeVersion: 1, parameters: {} }),
		getNodeParameter: (name, fallback) => ({ events: ['shortlist.candidate_added', 'candidate.replied'], options: {} })[name] ?? fallback,
		getWorkflowStaticData: () => staticData,
		getNodeWebhookUrl: () => hookUrl,
		logger: { warn: () => {} },
		helpers: {
			httpRequestWithAuthentication: async (cred, o) => {
				const res = await fetch(o.url.replace('https://alion.io', BASE), { method: o.method, headers: { ...o.headers, Authorization: `Bearer ${KEY}` }, body: JSON.stringify(o.body) });
				return res.json();
			},
			returnJsonArray: (rows) => rows.map((json) => ({ json })),
		},
		...extra,
	});
	const node = new AlionTrigger();
	const hooks = node.webhookMethods.default;
	assert.equal(await hooks.checkExists.call(ctx()), false);
	assert.equal(await hooks.create.call(ctx()), true);
	assert.ok(staticData.webhookId > 0 && String(staticData.secret).startsWith('whsec_'));
	assert.equal(await hooks.checkExists.call(ctx()), true);

	const body = { id: 'evt_x', event: 'shortlist.candidate_added', created: '2026-11-23T12:00:00Z', data: { order: { id: 7 }, person: { person_id: 'p_3f9a1c2e7b6d4a80' }, source: 'applied' } };
	const raw = JSON.stringify(body);
	const hook = (signature) => ctx({
		getRequestObject: () => ({ rawBody: Buffer.from(raw) }),
		getHeaderData: () => ({ 'x-alion-signature': signature }),
		getBodyData: () => body,
		getResponseObject: () => ({ status: (code) => ({ send: (text) => ({ end: () => { response = { code, text }; } }) }) }),
	});
	const ok = await node.webhook.call(hook(sign(raw, staticData.secret)));
	assert.equal(ok.workflowData[0][0].json.event, 'shortlist.candidate_added');
	assert.equal(ok.workflowData[0][0].json.source, 'applied');
	const forged = await node.webhook.call(hook(sign(raw, 'whsec_forged')));
	assert.equal(forged.noWebhookResponse, true);
	assert.equal(response.code, 401);

	assert.equal(await hooks.delete.call(ctx()), true);
	assert.equal(staticData.webhookId, undefined);
});
