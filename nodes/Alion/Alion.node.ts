import {
	NodeConnectionTypes,
	NodeOperationError,
	type IDataObject,
	type IExecuteFunctions,
	type INodeExecutionData,
	type INodeProperties,
	type INodeType,
	type INodeTypeDescription,
} from 'n8n-workflow';

import {
	marketStatsFilters,
	searchCompaniesFilters,
	searchInvestorsFilters,
	searchJobsFilters,
	searchCompaniesSort,
	searchInvestorsSort,
	searchJobsSort,
	similarCompaniesFilters,
} from './filters.generated';
import { callTool, identify } from './transport';

// resource:operation -> the Alion tool it calls
const TOOL: Record<string, string> = {
	'company:search': 'search_companies',
	'company:get': 'get_company',
	'company:getSimilar': 'similar_companies',
	'company:resolve': 'resolve_company',
	'company:check': 'check_counterparty',
	'job:search': 'search_jobs',
	'job:get': 'get_job',
	'investor:search': 'search_investors',
	'investor:get': 'get_investor',
	'market:getStatistics': 'market_stats',
	'person:search': 'search_people',
	'person:match': 'match_people',
	'person:get': 'get_person',
	'jobOrder:list': 'list_orders',
	'jobOrder:getShortlist': 'get_shortlist',
	'jobOrder:addPerson': 'add_to_shortlist',
	'jobOrder:movePerson': 'move_on_shortlist',
};

const PAGED = ['company:search', 'job:search', 'investor:search', 'person:search', 'person:match', 'jobOrder:list', 'jobOrder:getShortlist'];

// the people filters (search_people / match_people of the Alion server)
const peopleFilters: INodeProperties[] = [
	{ displayName: 'Active Within Days', name: 'active_within_days', type: 'number', typeOptions: { minValue: 1, maxValue: 365 }, default: 30, description: 'Only people active on Alion in this many days' },
	{ displayName: 'Availability', name: 'availability', type: 'options', options: [{ name: 'Actively Looking', value: 'actively_looking' }, { name: 'Open to Offers', value: 'open_to_offers' }], default: 'open_to_offers', description: 'Actively looking only, or everyone open to offers' },
	{ displayName: 'Budget (USD a Year)', name: 'budget_usd', type: 'number', typeOptions: { minValue: 0 }, default: 0, description: 'The most the role pays a year in USD: people who expect more are left out' },
	{ displayName: 'Can Work In', name: 'can_work_in', type: 'string', default: '', placeholder: 'e.g. DE', description: 'A country the person may work in (lives there, holds a permit or citizenship): ISO code' },
	{ displayName: 'Company', name: 'company', type: 'string', default: '', description: 'Worked (or works) at this company: name or domain' },
	{ displayName: 'Country', name: 'country', type: 'string', default: '', placeholder: 'e.g. PL', description: 'Where the person lives: ISO 3166-1 alpha-2 code' },
	{ displayName: 'Min Years', name: 'min_years', type: 'number', typeOptions: { minValue: 0, maxValue: 40 }, default: 0, description: 'Years with each named technology (or in total when none is named)' },
	{ displayName: 'Query', name: 'query', type: 'string', default: '', description: 'Free words over titles, summaries, employers and skills' },
	{ displayName: 'Role', name: 'role', type: 'string', default: '', placeholder: 'e.g. Backend', description: 'Role family or specialisation' },
	{ displayName: 'Seniority', name: 'seniority', type: 'string', default: '', placeholder: 'e.g. senior', description: 'One or a comma list: intern, junior, middle, senior, staff, principal, architect' },
	{ displayName: 'Technology', name: 'technology', type: 'string', default: '', placeholder: 'e.g. Python, PostgreSQL', description: 'Technologies, a comma list' },
	{ displayName: 'Work Mode', name: 'work_mode', type: 'options', options: [{ name: 'Hybrid', value: 'hybrid' }, { name: 'Office', value: 'office' }, { name: 'Remote', value: 'remote' }], default: 'remote', description: 'A work mode the person accepts' },
];

const STAGES = [
	{ name: 'Hired', value: 'hired' },
	{ name: 'Interview', value: 'interview' },
	{ name: 'New', value: 'new' },
	{ name: 'Offer', value: 'offer' },
	{ name: 'Rejected', value: 'rejected' },
	{ name: 'Screening', value: 'screening' },
];
const SERVER_PAGE = 50;

// the fields "Simplify" keeps of a full profile (at most 10)
const SIMPLE: Record<string, string[]> = {
	'company:get': ['id', 'name', 'domain', 'url', 'industry', 'size_band', 'founded_year', 'hq_country', 'open_jobs', 'funding'],
	'investor:get': ['id', 'name', 'domain', 'url', 'type', 'hq_country', 'portfolio', 'portfolio_rounds_90d', 'led_rounds_12m', 'status'],
};

const show = (resource: string, operation: string[]) => ({ show: { resource: [resource], operation } });

function filters(resource: string, operation: string, options: INodeProperties[]): INodeProperties {
	return {
		displayName: 'Filters',
		name: 'filters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: show(resource, [operation]),
		options,
	};
}

function sortCollection(resource: string, sort: INodeProperties): INodeProperties {
	return { ...sort, displayOptions: show(resource, ['search']) };
}

function paging(resource: string, operations: string[] = ['search']): INodeProperties[] {
	return [
		{
			displayName: 'Return All',
			name: 'returnAll',
			type: 'boolean',
			displayOptions: show(resource, operations),
			default: false,
			description: 'Whether to return all results or only up to a given limit',
		},
		{
			displayName: 'Limit',
			name: 'limit',
			type: 'number',
			displayOptions: { show: { resource: [resource], operation: operations, returnAll: [false] } },
			typeOptions: { minValue: 1, maxValue: 100 },
			default: 50,
			description: 'Max number of results to return',
		},
	];
}

function simplify(resource: string, operations: string[]): INodeProperties {
	return {
		displayName: 'Simplify',
		name: 'simplify',
		type: 'boolean',
		default: true,
		displayOptions: show(resource, operations),
		description: 'Whether to return a simplified version of the response instead of the raw data',
	};
}

export class Alion implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Alion',
		name: 'alion',
		icon: { light: 'file:../../icons/alion.svg', dark: 'file:../../icons/alion.dark.svg' },
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description: 'Companies, startups, investors, job postings, pay statistics, people and job orders from Alion',
		defaults: { name: 'Alion' },
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'alionApi', required: true, displayOptions: { show: { authentication: ['apiKey'] } } }],
		properties: [
			{
				displayName: 'Authentication',
				name: 'authentication',
				type: 'options',
				options: [
					{ name: 'None (Free Open Address)', value: 'none' },
					{ name: 'API Key', value: 'apiKey' },
				],
				default: 'none',
				description: 'Without a key: compact company and job searches, lookalikes, job postings and checks, free within a daily allowance. With a key: full profiles, investors and pay statistics.',
			},
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{ name: 'Company', value: 'company' },
					{ name: 'Investor', value: 'investor' },
					{ name: 'Job', value: 'job' },
					{ name: 'Job Order', value: 'jobOrder' },
					{ name: 'Market', value: 'market' },
					{ name: 'Person', value: 'person' },
				],
				default: 'company',
			},

			// operations
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['company'] } },
				options: [
					{ name: 'Check', value: 'check', action: 'Check a company or counterparty', description: 'Check whether a domain, site, email or agent is a real, verified counterparty' },
					{ name: 'Get', value: 'get', action: 'Get a company', description: 'Get the full profile of a company: funding, hiring, stack, offices, visa' },
					{ name: 'Get Similar', value: 'getSimilar', action: 'Get similar companies', description: 'Get companies like a given company' },
					{ name: 'Resolve', value: 'resolve', action: 'Resolve a company', description: 'Find which company a name or a domain means' },
					{ name: 'Search', value: 'search', action: 'Search companies', description: 'Search companies by industry, country, size, funding, technology and hiring' },
				],
				default: 'search',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['job'] } },
				options: [
					{ name: 'Get', value: 'get', action: 'Get a job posting', description: 'Get one job posting in full' },
					{ name: 'Search', value: 'search', action: 'Search job postings', description: 'Search verified job postings by role, country, work mode, pay and technology' },
				],
				default: 'search',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['investor'] } },
				options: [
					{ name: 'Get', value: 'get', action: 'Get an investor', description: 'Get the profile of a fund, accelerator or angel network' },
					{ name: 'Search', value: 'search', action: 'Search investors', description: 'Search funds, accelerators and angels by stage, sector, geography and activity' },
				],
				default: 'search',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['market'] } },
				options: [
					{ name: 'Get Statistics', value: 'getStatistics', action: 'Get hiring and pay statistics', description: 'Get demand, pay percentiles, top employers and technologies of a role in a country' },
				],
				default: 'getStatistics',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['person'] } },
				options: [
					{ name: 'Get', value: 'get', action: 'Get a person', description: "Get a person's open profile; contacts only where the person gave them to your account" },
					{ name: 'Match to Vacancy', value: 'match', action: 'Match people to a vacancy', description: "Get the best people for a vacancy: its own text, an Alion job ID or its fields" },
					{ name: 'Search', value: 'search', action: 'Search people', description: 'Search people by role, technologies, seniority, country, work mode and availability' },
				],
				default: 'search',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['jobOrder'] } },
				options: [
					{ name: 'Add Person', value: 'addPerson', action: 'Add a person to a shortlist', description: 'Add a person to the shortlist of one of your job orders' },
					{ name: 'Get Many', value: 'list', action: 'Get many job orders', description: 'Get the vacancies your account posted on Alion with their stage counts' },
					{ name: 'Get Shortlist', value: 'getShortlist', action: 'Get the shortlist of a job order', description: 'Get the people of a job order: stage, source, fit, application, contacts on a basis' },
					{ name: 'Move Person', value: 'movePerson', action: 'Move a person on a shortlist', description: 'Move a person to another stage, or remove one you added' },
				],
				default: 'list',
			},
			{
				displayName: 'This operation needs an Alion API key: set Authentication to API Key',
				name: 'keyNoticeJobOrder',
				type: 'notice',
				default: '',
				displayOptions: { show: { authentication: ['none'], resource: ['jobOrder'] } },
			},
			{
				displayName: 'This operation needs an Alion API key: set Authentication to API Key',
				name: 'keyNoticeCompany',
				type: 'notice',
				default: '',
				displayOptions: { show: { authentication: ['none'], resource: ['company'], operation: ['get'] } },
			},
			{
				displayName: 'This operation needs an Alion API key: set Authentication to API Key',
				name: 'keyNoticeInvestor',
				type: 'notice',
				default: '',
				displayOptions: { show: { authentication: ['none'], resource: ['investor'] } },
			},
			{
				displayName: 'This operation needs an Alion API key: set Authentication to API Key',
				name: 'keyNoticeMarket',
				type: 'notice',
				default: '',
				displayOptions: { show: { authentication: ['none'], resource: ['market'] } },
			},

			// company
			{
				displayName: 'Query',
				name: 'query',
				type: 'string',
				default: '',
				placeholder: 'e.g. acme',
				displayOptions: show('company', ['search']),
				description: 'Name prefix ("Acme") or domain prefix ("acme."); leave empty to search by filters only',
			},
			...paging('company'),
			filters('company', 'search', searchCompaniesFilters),
			sortCollection('company', searchCompaniesSort),
			{
				displayName: 'Company',
				name: 'company',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'e.g. stripe.com',
				displayOptions: show('company', ['get', 'getSimilar', 'resolve']),
				description: 'The company domain (most exact), any URL on its site, its name or its Alion ID',
			},
			{
				displayName: 'Limit',
				name: 'similarLimit',
				type: 'number',
				typeOptions: { minValue: 1, maxValue: 25 },
				default: 10,
				displayOptions: show('company', ['getSimilar']),
				description: 'Max number of results to return',
			},
			filters('company', 'getSimilar', similarCompaniesFilters),
			{
				displayName: 'Target',
				name: 'target',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'e.g. acme.com',
				displayOptions: show('company', ['check']),
				description: 'A domain, a URL (a site, an MCP or A2A endpoint), an email address or a wallet address',
			},
			simplify('company', ['search', 'get', 'getSimilar']),

			// job
			{
				displayName: 'Query',
				name: 'query',
				type: 'string',
				default: '',
				placeholder: 'e.g. python backend kubernetes',
				displayOptions: show('job', ['search']),
				description: 'Words over titles and descriptions; leave empty to search by filters only',
			},
			...paging('job'),
			filters('job', 'search', searchJobsFilters),
			sortCollection('job', searchJobsSort),
			{
				displayName: 'Job',
				name: 'job',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'e.g. https://alion.io/job/...',
				displayOptions: show('job', ['get']),
				description: 'The Alion job ID, its alion.io link or the original posting URL',
			},
			{
				displayName: 'Options',
				name: 'jobOptions',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				displayOptions: show('job', ['get']),
				options: [
					{
						displayName: 'Description Format',
						name: 'description_format',
						type: 'options',
						options: [
							{ name: 'HTML', value: 'html' },
							{ name: 'Plain Text', value: 'text' },
						],
						default: 'text',
						description: "The posting description as plain text or as the employer's HTML",
					},
					{
						displayName: 'Max Characters',
						name: 'max_chars',
						type: 'number',
						typeOptions: { minValue: 200, maxValue: 12000 },
						default: 12000,
						description: 'Cut the plain-text description to this many characters',
					},
				],
			},
			simplify('job', ['search']),

			// investor
			{
				displayName: 'Query',
				name: 'query',
				type: 'string',
				default: '',
				placeholder: 'e.g. sequoia',
				displayOptions: show('investor', ['search']),
				description: "Words of the investor's name; leave empty to search by filters only",
			},
			...paging('investor'),
			filters('investor', 'search', searchInvestorsFilters),
			sortCollection('investor', searchInvestorsSort),
			{
				displayName: 'Investor',
				name: 'investor',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'e.g. sequoiacap.com',
				displayOptions: show('investor', ['get']),
				description: 'The investor domain, any URL on its site, its name or its Alion ID',
			},
			simplify('investor', ['search', 'get']),

			// market
			{
				displayName: 'Role',
				name: 'role',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'e.g. Data Engineer',
				displayOptions: show('market', ['getStatistics']),
				description: 'A role or role family by name',
			},
			{
				displayName: 'Country',
				name: 'country',
				type: 'string',
				default: '',
				placeholder: 'e.g. DE',
				displayOptions: show('market', ['getStatistics']),
				description: 'ISO 3166-1 alpha-2 code or country name; leave empty for the whole world',
			},
			filters('market', 'getStatistics', marketStatsFilters),

			// person
			{
				displayName: 'Vacancy Text',
				name: 'vacancy',
				type: 'string',
				typeOptions: { rows: 6 },
				default: '',
				displayOptions: show('person', ['match']),
				description: "The vacancy's own text (a job order, a posting from anywhere): its role, technologies, level, years and work mode are read from it. Leave empty to match an Alion job by ID, or by the filters only.",
			},
			{
				displayName: 'Alion Job ID',
				name: 'jobId',
				type: 'number',
				default: 0,
				displayOptions: show('person', ['match']),
				description: 'An Alion vacancy to match instead of a text (0: none)',
			},
			...paging('person', ['search', 'match']),
			filters('person', 'search', peopleFilters),
			filters('person', 'match', peopleFilters),
			{
				displayName: 'Person',
				name: 'person',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'e.g. p_3f9a1c2e7b6d4a80',
				displayOptions: show('person', ['get']),
				description: 'The person_id (p_...), the Alion handle or the alion.io/user/... link.',
			},

			// job order
			{
				displayName: 'Status',
				name: 'orderStatus',
				type: 'options',
				options: [
					{ name: 'All', value: 'all' },
					{ name: 'Closed', value: 'closed' },
					{ name: 'Draft', value: 'draft' },
					{ name: 'Live', value: 'live' },
					{ name: 'Paused', value: 'paused' },
				],
				default: 'live',
				displayOptions: show('jobOrder', ['list']),
			},
			{
				displayName: 'Job Order ID',
				name: 'orderId',
				type: 'number',
				required: true,
				default: 0,
				displayOptions: show('jobOrder', ['getShortlist', 'addPerson', 'movePerson']),
				description: 'The ID of one of your job orders (Get Many lists them)',
			},
			...paging('jobOrder', ['list', 'getShortlist']),
			{
				displayName: 'Shortlist Filters',
				name: 'shortlistFilters',
				type: 'collection',
				placeholder: 'Add Filter',
				default: {},
				displayOptions: show('jobOrder', ['getShortlist']),
				options: [
					{ displayName: 'Source', name: 'source', type: 'options', options: [{ name: 'Applied', value: 'applied' }, { name: 'Sourced', value: 'sourced' }], default: 'applied', description: 'Applied: the person applied. Sourced: your account added them.' },
					{ displayName: 'Stage', name: 'stage', type: 'options', options: STAGES, default: 'new' },
				],
			},
			{
				displayName: 'Person',
				name: 'orderPerson',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'e.g. p_3f9a1c2e7b6d4a80',
				displayOptions: show('jobOrder', ['addPerson', 'movePerson']),
				description: 'The person_id (p_...), the Alion handle or the alion.io/user/... link.',
			},
			{
				displayName: 'Stage',
				name: 'stage',
				type: 'options',
				options: STAGES,
				default: 'screening',
				displayOptions: { show: { resource: ['jobOrder'], operation: ['movePerson'], remove: [false] } },
			},
			{
				displayName: 'Remove',
				name: 'remove',
				type: 'boolean',
				default: false,
				displayOptions: show('jobOrder', ['movePerson']),
				description: 'Whether to remove a person your account added instead of moving them (an application stays: move it to Rejected)',
			},
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const out: INodeExecutionData[] = [];

		for (let i = 0; i < items.length; i++) {
			try {
				const resource = this.getNodeParameter('resource', i) as string;
				const operation = this.getNodeParameter('operation', i) as string;
				const key = `${resource}:${operation}`;
				const tool = TOOL[key];
				const args = buildArgs.call(this, i, key);

				if (PAGED.includes(key)) {
					const returnAll = this.getNodeParameter('returnAll', i) as boolean;
					const max = returnAll ? Infinity : (this.getNodeParameter('limit', i) as number);
					let cursor: string | undefined;
					let seen = 0;
					for (;;) {
						const want = Math.min(SERVER_PAGE, max - seen);
						const page = await callTool.call(this, i, tool, { ...args, limit: want, ...(cursor ? { cursor } : {}) });
						const rows = (page.items as IDataObject[]) ?? [];
						for (const row of rows) {
							out.push({ json: row, pairedItem: { item: i } });
							if (++seen >= max) break;
						}
						cursor = page.next_cursor as string | undefined;
						if (seen >= max || !cursor || page.has_more === false || rows.length === 0) break;
					}
					continue;
				}

				const result = await callTool.call(this, i, tool, args);
				if (key === 'company:getSimilar') {
					for (const row of (result.items as IDataObject[]) ?? []) out.push({ json: row, pairedItem: { item: i } });
					continue;
				}
				let json = result;
				if (SIMPLE[key] && (this.getNodeParameter('simplify', i) as boolean)) {
					json = {};
					for (const f of SIMPLE[key]) if (result[f] !== undefined) json[f] = result[f];
				}
				out.push({ json, pairedItem: { item: i } });
			} catch (error) {
				if (this.continueOnFail()) {
					out.push({ json: { error: (error as Error).message }, pairedItem: { item: i } });
					continue;
				}
				throw new NodeOperationError(this.getNode(), error as Error, { itemIndex: i });
			}
		}
		return [out];
	}
}

function buildArgs(this: IExecuteFunctions, i: number, key: string): IDataObject {
	const param = (name: string, fallback: unknown = undefined) => this.getNodeParameter(name, i, fallback);
	// an expression may hand a number (an id from a previous node): read every free-text field as a string
	const text = (name: string) => String(param(name, '') ?? '').trim();
	const compact = () => ((param('simplify', true) as boolean) ? 'compact' : 'standard');
	const sortOrder = () => ((param('sort', {}) as IDataObject).order as string | undefined);
	switch (key) {
		case 'company:search':
		case 'job:search':
		case 'investor:search':
			return { query: param('query', ''), ...(param('filters', {}) as IDataObject), sort: sortOrder(), detail: compact() };
		case 'company:get':
			return identify(text('company'));
		case 'company:getSimilar':
			return { company: text('company'), limit: param('similarLimit', 10), ...(param('filters', {}) as IDataObject), detail: compact() };
		case 'company:resolve':
			return { query: text('company') };
		case 'company:check':
			return { target: text('target') };
		case 'job:get':
			return { ...identify(text('job'), false), ...(param('jobOptions', {}) as IDataObject) };
		case 'investor:get':
			return identify(text('investor'));
		case 'market:getStatistics':
			return { role: param('role'), country: param('country', ''), ...(param('filters', {}) as IDataObject) };
		case 'person:search':
			return { ...(param('filters', {}) as IDataObject) };
		case 'person:match':
			return { vacancy: param('vacancy', ''), job_id: (param('jobId', 0) as number) || undefined, ...(param('filters', {}) as IDataObject) };
		case 'person:get':
			return { person: text('person') };
		case 'jobOrder:list':
			return { status: param('orderStatus', 'live') };
		case 'jobOrder:getShortlist':
			return { order_id: param('orderId'), ...(param('shortlistFilters', {}) as IDataObject) };
		case 'jobOrder:addPerson':
			return { order_id: param('orderId'), person: text('orderPerson') };
		case 'jobOrder:movePerson':
			return (param('remove', false) as boolean)
				? { order_id: param('orderId'), person: text('orderPerson'), remove: true }
				: { order_id: param('orderId'), person: text('orderPerson'), stage: param('stage') };
		default:
			return {};
	}
}

