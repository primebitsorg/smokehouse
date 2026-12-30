export type JsonFetcher = (
	url: string,
	headers?: Record<string, string>,
) => Promise<unknown>;

export const fetchJson: JsonFetcher = async (url, headers) => {
	const response = await fetch(
		url,
		headers === undefined ? undefined : { headers },
	);
	if (!response.ok) {
		throw new Error(`GET ${url} failed with status ${response.status}`);
	}
	return response.json();
};

/**
 * Fetch the abbreviated registry packument for a package and return its
 * validated `versions` map.
 */
export async function fetchPackumentVersions(
	fetch: JsonFetcher,
	packageName: string,
): Promise<Record<string, unknown>> {
	const url = `https://registry.npmjs.org/${packageName.replace('/', '%2F')}`;
	const payload = await fetch(url, {
		accept: 'application/vnd.npm.install-v1+json',
	});
	if (
		typeof payload !== 'object' ||
		payload === null ||
		Array.isArray(payload)
	) {
		throw new Error(`Unexpected registry metadata format for ${packageName}`);
	}
	const versions = (payload as { versions?: unknown }).versions;
	if (
		typeof versions !== 'object' ||
		versions === null ||
		Array.isArray(versions)
	) {
		throw new Error(`Unexpected registry metadata format for ${packageName}`);
	}
	return versions as Record<string, unknown>;
}
