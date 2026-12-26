import path from 'node:path';
import semver from 'semver';

import type { PackageManagerName, PackageManagerSpec } from './config.js';
import type { NodeRelease } from './nodeversions.js';

export type PackageManagerRegistryName = Exclude<PackageManagerName, 'npm'>;

export type PackageManagerRelease = {
	version: string;
	enginesNode: string | null;
};

export type ResolvedPackageManager = {
	name: PackageManagerName;
	label: string;
	version: string;
	args: string[];
	ignoreScripts: boolean;
	bin: string;
	binDir: string | null;
};

export interface PackageManagerVersionIndex {
	list(name: PackageManagerRegistryName): Promise<PackageManagerRelease[]>;
}

export type JsonFetcher = (
	url: string,
	headers?: Record<string, string>,
) => Promise<unknown>;

export const REGISTRY_PACKAGES: Record<PackageManagerRegistryName, string> = {
	pnpm: 'pnpm',
	yarn: '@yarnpkg/cli-dist',
};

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

const parsePackument = (
	payload: unknown,
	name: PackageManagerRegistryName,
): PackageManagerRelease[] => {
	if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
		throw new Error(`Unexpected ${name} registry metadata format`);
	}
	const versions = (payload as { versions?: unknown }).versions;
	if (
		typeof versions !== 'object' ||
		versions === null ||
		Array.isArray(versions)
	) {
		throw new Error(`Unexpected ${name} registry metadata format`);
	}
	const releases: PackageManagerRelease[] = [];
	for (const [version, value] of Object.entries(versions)) {
		if (semver.valid(version) === null || typeof value !== 'object' || value === null) {
			continue;
		}
		const engines = (value as { engines?: unknown }).engines;
		const enginesNode =
			typeof engines === 'object' &&
			engines !== null &&
			!Array.isArray(engines) &&
			typeof (engines as { node?: unknown }).node === 'string'
				? (engines as { node: string }).node
				: null;
		releases.push({ version, enginesNode });
	}
	if (releases.length === 0) {
		throw new Error(`${name} registry metadata contains no versions`);
	}
	return releases;
};

export class HttpPackageManagerVersionIndex
	implements PackageManagerVersionIndex
{
	constructor(private readonly fetchJson: JsonFetcher) {}

	public async list(
		name: PackageManagerRegistryName,
	): Promise<PackageManagerRelease[]> {
		const packageName = REGISTRY_PACKAGES[name];
		const url = `https://registry.npmjs.org/${packageName.replace('/', '%2F')}`;
		const payload = await this.fetchJson(url, {
			accept: 'application/vnd.npm.install-v1+json',
		});
		return parsePackument(payload, name);
	}
}

export type PackageManagerVersionResolution =
	| { kind: 'resolved'; version: string }
	| { kind: 'skipped'; reason: string };

const enginesAllowNode = (
	enginesNode: string | null,
	nodeVersion: string,
): boolean => {
	if (enginesNode === null || semver.validRange(enginesNode) === null) {
		return true;
	}
	return semver.satisfies(nodeVersion, enginesNode, {
		includePrerelease: true,
	});
};

export function resolvePackageManagerVersion(
	target: PackageManagerSpec,
	node: NodeRelease,
	releases: PackageManagerRelease[],
): PackageManagerVersionResolution {
	if (target.name === 'npm') {
		if (node.npmVersion === null) {
			throw new Error(
				`Node.js ${node.version} metadata has no bundled npm version`,
			);
		}
		return { kind: 'resolved', version: node.npmVersion };
	}
	const spec = target.version ?? 'latest';
	const range = spec.toLowerCase() === 'latest' ? null : semver.validRange(spec);
	const matching =
		range === null
			? releases.filter((release) => semver.prerelease(release.version) === null)
			: releases.filter((release) => semver.satisfies(release.version, range));
	const compatible = matching.filter((release) =>
		enginesAllowNode(release.enginesNode, node.version),
	);
	const best = [...compatible].sort((a, b) =>
		semver.rcompare(a.version, b.version),
	)[0];
	if (best === undefined) {
		const reason =
			matching.length === 0
				? `no ${target.name} release matches version "${spec}" for label ${target.label}`
				: `no ${target.name} release matching version "${spec}" supports Node ${node.version} for label ${target.label}`;
		if (target.onIncompatible === 'skip') {
			return { kind: 'skipped', reason };
		}
		throw new Error(`${reason}; set onIncompatible: skip or choose another version`);
	}
	return { kind: 'resolved', version: best.version };
}

export const packageManagerPrefix = (
	pmDir: string,
	name: PackageManagerName,
	version: string,
): string => path.posix.join(pmDir, name, version);

export const packageManagerBinDir = (
	pmDir: string,
	name: PackageManagerName,
	version: string,
): string =>
	path.posix.join(
		packageManagerPrefix(pmDir, name, version),
		'node_modules',
		'.bin',
	);

export const packageManagerBinPath = (
	pmDir: string,
	name: PackageManagerName,
	version: string,
): string => path.posix.join(packageManagerBinDir(pmDir, name, version), name);

export const packageManagerRegistrySpec = (
	name: PackageManagerRegistryName,
	version: string,
): string => `${REGISTRY_PACKAGES[name]}@${version}`;

export function createResolvedPackageManager(
	target: PackageManagerSpec,
	version: string,
	pmDir: string,
): ResolvedPackageManager {
	if (target.name === 'npm') {
		return {
			name: 'npm',
			label: target.label,
			version,
			args: target.args,
			ignoreScripts: target.ignoreScripts,
			bin: 'npm',
			binDir: null,
		};
	}
	const binDir = packageManagerBinDir(pmDir, target.name, version);
	return {
		name: target.name,
		label: target.label,
		version,
		args: target.args,
		ignoreScripts: target.ignoreScripts,
		bin: path.posix.join(binDir, target.name),
		binDir,
	};
}
