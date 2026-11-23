import { createHmac, timingSafeEqual } from 'crypto';
import {
	NodeConnectionTypes,
	type IDataObject,
	type IHookFunctions,
	type INodeType,
	type INodeTypeDescription,
	type IWebhookFunctions,
	type IWebhookResponseData,
} from 'n8n-workflow';

import { callApi } from '../Alion/transport';

// the events a trigger can listen to (Alion's live webhook events; https://alion.io/developers/docs#webhooks)
const EVENTS = [
	{ name: 'Candidate Consented', value: 'candidate.consented', description: 'A person gave you their contacts: shared them in Messages, or applied to your vacancy' },
	{ name: 'Candidate Consent Revoked', value: 'candidate.consent_revoked', description: 'A person stopped sharing their contacts with you: remove them' },
	{ name: 'Candidate Erased', value: 'candidate.erased', description: 'A person your account was given asked to be forgotten: delete them from your systems' },
	{ name: 'Candidate Replied', value: 'candidate.replied', description: 'A person answered in a conversation you started in Alion Messages' },
	{ name: 'Order New Matches', value: 'order.new_matches', description: 'New people fit one of your live job orders (checked daily)' },
	{ name: 'Role Became Hard', value: 'role.became_hard', description: 'Roles of a saved Recruiting selection became hard to fill' },
	{ name: 'Shortlist Candidate Added', value: 'shortlist.candidate_added', description: 'A person joined the shortlist of one of your job orders' },
	{ name: 'Window Opened', value: 'window.opened', description: 'A buying window opened at a company of your Leads list' },
];

// how far a delivery's timestamp may be from now (seconds): an older replay is refused
const TOLERANCE = 300;

export class AlionTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Alion Trigger',
		name: 'alionTrigger',
		icon: { light: 'file:../../icons/alion.svg', dark: 'file:../../icons/alion.dark.svg' },
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["events"].join(", ")}}',
		description: 'Starts the workflow on Alion events: replies, consents, shortlists, new matches for your job orders, hard-to-fill roles',
		defaults: { name: 'Alion Trigger' },
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'alionApi', required: true }],
		webhooks: [{ name: 'default', httpMethod: 'POST', responseMode: 'onReceived', path: 'webhook' }],
		properties: [
			{
				displayName: 'Events',
				name: 'events',
				type: 'multiOptions',
				required: true,
				options: EVENTS,
				default: ['candidate.replied'],
				description: 'The events that start the workflow',
			},
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				options: [
					{
						displayName: 'Verify Signature',
						name: 'verify',
						type: 'boolean',
						default: true,
						description: 'Whether to refuse a request whose X-Alion-Signature does not match the secret Alion gave this trigger',
					},
				],
			},
		],
	};

	webhookMethods = {
		default: {
			async checkExists(this: IHookFunctions): Promise<boolean> {
				const data = this.getWorkflowStaticData('node');
				if (!data.webhookId) return false;
				const url = this.getNodeWebhookUrl('default');
				const list = await callApi.call(this, 'webhook.list', {});
				const found = ((list.items as IDataObject[]) ?? []).some((h) => Number(h.id) === Number(data.webhookId) && h.url === url);
				if (!found) {
					delete data.webhookId;
					delete data.secret;
				}
				return found;
			},
			async create(this: IHookFunctions): Promise<boolean> {
				const events = this.getNodeParameter('events') as string[];
				const res = await callApi.call(this, 'webhook.subscribe', { url: this.getNodeWebhookUrl('default'), events: events.join(','), source: 'n8n' });
				if (!res.id) return false;
				const data = this.getWorkflowStaticData('node');
				data.webhookId = res.id as number;
				data.secret = res.secret as string;
				return true;
			},
			async delete(this: IHookFunctions): Promise<boolean> {
				const data = this.getWorkflowStaticData('node');
				if (data.webhookId) {
					try {
						await callApi.call(this, 'webhook.unsubscribe', { id: data.webhookId as number });
					} catch (error) {
						// (already gone at Alion - removed on the page, or switched off: nothing left to remove)
						this.logger.warn(`Alion Trigger: the webhook ${String(data.webhookId)} could not be removed at Alion: ${(error as Error).message}`);
					}
				}
				delete data.webhookId;
				delete data.secret;
				return true;
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const req = this.getRequestObject();
		const options = this.getNodeParameter('options', {}) as IDataObject;
		const secret = String(this.getWorkflowStaticData('node').secret ?? '');
		if (options.verify !== false && secret !== '') {
			const header = String(this.getHeaderData()['x-alion-signature'] ?? '');
			const raw = (req as unknown as { rawBody?: Buffer }).rawBody;
			if (!raw || !verify(raw.toString('utf8'), header, secret)) {
				const res = this.getResponseObject();
				res.status(401).send('Invalid X-Alion-Signature').end();
				return { noWebhookResponse: true };
			}
		}
		const body = this.getBodyData() as IDataObject;
		const data = (body.data ?? {}) as IDataObject;
		return {
			workflowData: [
				this.helpers.returnJsonArray([{ event: body.event, event_id: body.id, created: body.created, test: body.test === true, ...data }]),
			],
		};
	}
}

/** X-Alion-Signature: t=<unix>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">, within TOLERANCE seconds. */
export function verify(raw: string, header: string, secret: string, now = Math.floor(Date.now() / 1000)): boolean {
	const parts: Record<string, string> = {};
	for (const kv of header.split(',')) {
		const i = kv.indexOf('=');
		if (i > 0) parts[kv.slice(0, i).trim()] = kv.slice(i + 1).trim();
	}
	const t = Number(parts.t);
	if (!t || Math.abs(now - t) > TOLERANCE || !/^[0-9a-f]{64}$/.test(parts.v1 ?? '')) return false;
	const want = createHmac('sha256', secret).update(`${parts.t}.${raw}`).digest('hex');
	return timingSafeEqual(Buffer.from(want), Buffer.from(parts.v1));
}
