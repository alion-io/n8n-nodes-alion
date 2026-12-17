import {
	NodeApiError,
	NodeOperationError,
	type IDataObject,
	type IExecuteFunctions,
	type IHookFunctions,
	type IHttpRequestOptions,
	type JsonObject,
} from 'n8n-workflow';

export const BASE_URL = 'https://alion.io';
export const VERSION = '0.3.0';

function clean(args: IDataObject): IDataObject {
	const out: IDataObject = {};
	for (const [k, v] of Object.entries(args)) if (v !== undefined && v !== null && v !== '') out[k] = v;
	return out;
}

/** How a company, investor or job was named by the user: an Alion id, a url, a domain or a name. */
export function identify(value: unknown, allowName = true): IDataObject {
	const v = String(value ?? '').trim();
	if (/^\d+$/.test(v)) return { id: Number(v) };
	if (/^https?:\/\//i.test(v)) return { url: v };
	if (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(v)) return { domain: v.toLowerCase() };
	return allowName ? { name: v } : { url: v };
}

/**
 * Calls one route of Alion's REST API (/api/<route>) with the API key. The answer's envelope ({success, response} or
 * {success: false, error}) is unwrapped; a GET route takes its arguments in the query string.
 */
export async function callApi(
	this: IExecuteFunctions | IHookFunctions,
	route: string,
	body: IDataObject,
	itemIndex?: number,
	method: 'GET' | 'POST' = 'POST',
): Promise<IDataObject> {
	const args = clean(body);
	const options: IHttpRequestOptions = {
		method,
		url: `${BASE_URL}/api/${route}`,
		headers: { Accept: 'application/json', 'User-Agent': `n8n-nodes-alion/${VERSION}` },
		json: true,
		ignoreHttpStatusErrors: true,
	};
	if (method === 'GET') options.qs = args;
	else options.body = args;
	let response: IDataObject;
	try {
		response = (await this.helpers.httpRequestWithAuthentication.call(this, 'alionApi', options)) as IDataObject;
	} catch (error) {
		throw new NodeApiError(this.getNode(), error as JsonObject, { itemIndex });
	}
	if (response?.success === true) return (response.response ?? {}) as IDataObject;
	const err = (response?.error ?? {}) as IDataObject;
	const data = (err.error_data ?? {}) as IDataObject;
	const first = Array.isArray(data) ? (Object.values((data as IDataObject[])[0] ?? {})[0] as string | undefined) : undefined;
	const code = Number(err.error_code ?? 0);
	const description =
		code === 9
			? 'The account behind this key has no credits left for this call: top up at https://alion.io/developers/pricing, or use the free compact form (Simplify on, up to 10 rows)'
			: code === 7
				? 'Too many calls in a short time or the day limit of the key is spent. Wait and retry'
				: code === 2
					? 'The API key is missing, invalid or revoked: create one at https://alion.io/developers/keys'
					: `Alion error ${String(err.error_code ?? '')} on ${route}`;
	throw new NodeOperationError(this.getNode(), String(data.message ?? first ?? err.error_msg ?? `Alion refused ${route}`), { itemIndex, description });
}
