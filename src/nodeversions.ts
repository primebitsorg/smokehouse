export type NodeRelease = {
	version: string;
	major: number;
	codename: string | null;
	npmVersion: string | null;
	activeLts: boolean;
};

export type ResolvedNodeVersion = {
	spec: string;
	version: string;
	codename: string | null;
};

export interface NodeReleaseIndex {
	list(): Promise<NodeRelease[]>;
}

export type JsonFetcher = (url: string) => Promise<unknown>;

export const DIST_INDEX_URL = 'https://nodejs.org/dist/index.json';
export const RELEASE_SCHEDULE_URL =
	'https://raw.githubusercontent.com/nodejs/Release/main/schedule.json';

export const fetchJson: JsonFetcher = async (url) => {
	const response = await fetch(url);
	if (!response.ok) {
		throw new Error(`GET ${url} failed with status ${response.status}`);
	}
	return response.json();
};

const parseVersion = (
	value: string,
): { version: string; major: number; minor: number; patch: number } | null => {
	const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(value.trim());
	if (match === null) {
		return null;
	}
	const major = Number(match[1]);
	const minor = Number(match[2]);
	const patch = Number(match[3]);
	return { version: `${major}.${minor}.${patch}`, major, minor, patch };
};

const parseDistIndex = (
	payload: unknown,
): Array<{
	version: string;
	major: number;
	codename: string | null;
	npmVersion: string | null;
}> => {
	if (!Array.isArray(payload)) {
		throw new Error('Unexpected Node.js distribution index format');
	}
	const releases: Array<{
		version: string;
		major: number;
		codename: string | null;
		npmVersion: string | null;
	}> = [];
	for (const entry of payload) {
		if (typeof entry !== 'object' || entry === null) {
			continue;
		}
		const record = entry as { version?: unknown; lts?: unknown; npm?: unknown };
		if (typeof record.version !== 'string') {
			continue;
		}
		const parsed = parseVersion(record.version);
		if (parsed === null) {
			continue;
		}
		releases.push({
			version: parsed.version,
			major: parsed.major,
			codename:
				typeof record.lts === 'string' && record.lts.length > 0
					? record.lts
					: null,
			npmVersion:
				typeof record.npm === 'string' && record.npm.length > 0
					? record.npm
					: null,
		});
	}
	if (releases.length === 0) {
		throw new Error('Node.js distribution index contains no releases');
	}
	return releases;
};

const parseActiveLtsMajors = (
	payload: unknown,
	nowMs: number,
): Set<number> => {
	if (
		typeof payload !== 'object' ||
		payload === null ||
		Array.isArray(payload)
	) {
		throw new Error('Unexpected Node.js release schedule format');
	}
	const active = new Set<number>();
	for (const [key, value] of Object.entries(payload)) {
		const match = /^v(\d+)$/.exec(key);
		if (match === null || typeof value !== 'object' || value === null) {
			continue;
		}
		const { lts, end } = value as { lts?: unknown; end?: unknown };
		if (typeof lts !== 'string' || typeof end !== 'string') {
			continue;
		}
		const ltsMs = Date.parse(lts);
		const endMs = Date.parse(end);
		if (Number.isNaN(ltsMs) || Number.isNaN(endMs)) {
			continue;
		}
		if (ltsMs <= nowMs && nowMs < endMs) {
			active.add(Number(match[1]));
		}
	}
	return active;
};

export class HttpNodeReleaseIndex implements NodeReleaseIndex {
	constructor(
		private readonly fetchJson: JsonFetcher,
		private readonly now: () => number,
	) {}

	public async list(): Promise<NodeRelease[]> {
		const [distPayload, schedulePayload] = await Promise.all([
			this.fetchJson(DIST_INDEX_URL),
			this.fetchJson(RELEASE_SCHEDULE_URL),
		]);
		const activeMajors = parseActiveLtsMajors(schedulePayload, this.now());
		return parseDistIndex(distPayload).map((release) => ({
			...release,
			activeLts: activeMajors.has(release.major),
		}));
	}
}

const versionParts = (version: string): number[] =>
	version.split('.').map(Number);

const compareReleases = (a: NodeRelease, b: NodeRelease): number => {
	const aParts = versionParts(a.version);
	const bParts = versionParts(b.version);
	for (let index = 0; index < 3; index += 1) {
		const difference = (aParts[index] ?? 0) - (bParts[index] ?? 0);
		if (difference !== 0) {
			return difference;
		}
	}
	return 0;
};

const newest = (releases: NodeRelease[]): NodeRelease | undefined =>
	releases.reduce<NodeRelease | undefined>(
		(best, candidate) =>
			best === undefined || compareReleases(candidate, best) > 0
				? candidate
				: best,
		undefined,
	);

export function resolveNodeVersions(
	specs: string[],
	releases: NodeRelease[],
): ResolvedNodeVersion[] {
	const resolved: ResolvedNodeVersion[] = [];
	const seen = new Set<string>();
	const push = (spec: string, release: NodeRelease): void => {
		if (seen.has(release.version)) {
			return;
		}
		seen.add(release.version);
		resolved.push({
			spec,
			version: release.version,
			codename: release.codename,
		});
	};

	for (const rawSpec of specs) {
		const spec = rawSpec.trim();
		const keyword = spec.toLowerCase();
		if (keyword === 'lts') {
			const activeReleases = releases.filter((release) => release.activeLts);
			const majors = [
				...new Set(activeReleases.map((release) => release.major)),
			].sort((a, b) => b - a);
			if (majors.length === 0) {
				throw new Error('No active Node.js LTS releases found');
			}
			for (const major of majors) {
				const release = newest(
					activeReleases.filter((candidate) => candidate.major === major),
				);
				if (release !== undefined) {
					push(spec, release);
				}
			}
			continue;
		}
		if (keyword === 'latest') {
			const release = newest(releases);
			if (release === undefined) {
				throw new Error('No Node.js releases available');
			}
			push(spec, release);
			continue;
		}
		const match = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?$/.exec(spec);
		if (match === null) {
			throw new Error(`Invalid Node.js version spec: ${spec}`);
		}
		const major = Number(match[1]);
		const minor = match[2] === undefined ? null : Number(match[2]);
		const patch = match[3] === undefined ? null : Number(match[3]);
		const candidates = releases.filter((release) => {
			const [, releaseMinor, releasePatch] = versionParts(release.version);
			if (release.major !== major) {
				return false;
			}
			if (minor !== null && releaseMinor !== minor) {
				return false;
			}
			if (patch !== null && releasePatch !== patch) {
				return false;
			}
			return true;
		});
		const release = newest(candidates);
		if (release === undefined) {
			throw new Error(`No Node.js release matches "${spec}"`);
		}
		push(spec, release);
	}
	return resolved;
}
