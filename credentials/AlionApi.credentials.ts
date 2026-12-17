import type {
	IAuthenticateGeneric,
	Icon,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class AlionApi implements ICredentialType {
	name = 'alionApi';

	displayName = 'Alion API';

	icon: Icon = { light: 'file:../icons/alion.svg', dark: 'file:../icons/alion.dark.svg' };

	documentationUrl = 'https://github.com/alion-io/n8n-nodes-alion#credentials';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			description: 'A free key from https://alion.io/developers/keys: a monthly free quota of company and job rows, then the credits of the account behind it.',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				Authorization: '=Bearer {{$credentials.apiKey}}',
			},
		},
	};

	// a key that the server does not know answers 401 here (the list of the key's own webhook subscriptions)
	test: ICredentialTestRequest = {
		request: {
			baseURL: 'https://alion.io',
			url: '/api/webhook.list',
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
			body: {},
		},
	};
}
