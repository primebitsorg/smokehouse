import semver from 'semver';

import type { PeerSpec } from '../config/config';
import { fetchPackumentVersions, type JsonFetcher } from './registry';

export type PeerVersionIndex = {
	listVersions(packageName: string): Promise<string[]>;
};

export type ResolvedPeer = {
	name: string;
	version: string;
};

export class HttpPeerVersionIndex implements PeerVersionIndex {
	constructor(private readonly fetchJson: JsonFetcher) {}

	public async listVersions(packageName: string): Promise<string[]> {
		const versions = await fetchPackumentVersions(this.fetchJson, packageName);
		const result = Object.keys(versions).filter(
			(version) => semver.valid(version) !== null,
		);
		if (result.length === 0) {
			throw new Error(`Registry metadata for ${packageName} contains no versions`);
		}
		return result;
	}
}

export function resolvePeerCombinations(
	specs: PeerSpec[],
	versionsByPackage: Map<string, string[]>,
): ResolvedPeer[][] {
	let combinations: ResolvedPeer[][] = [[]];
	for (const spec of specs) {
		const versions = versionsByPackage.get(spec.name) ?? [];
		const choices: ResolvedPeer[] = [];
		for (const range of spec.ranges) {
			const version = semver.maxSatisfying(versions, range);
			if (version === null) {
				throw new Error(
					`No ${spec.name} release matches peer range "${range}"`,
				);
			}
			choices.push({ name: spec.name, version });
		}
		const next: ResolvedPeer[][] = [];
		const seen = new Set<string>();
		for (const combination of combinations) {
			for (const choice of choices) {
				const candidate = [...combination, choice];
				const key = formatPeersLabel(candidate);
				if (seen.has(key)) {
					continue;
				}
				seen.add(key);
				next.push(candidate);
			}
		}
		combinations = next;
	}
	return combinations;
}

export const formatPeersLabel = (peers: ResolvedPeer[]): string =>
	peers.map((peer) => `${peer.name}@${peer.version}`).join(' ');

export const peerSlug = (peers: ResolvedPeer[]): string =>
	peers
		.map(
			(peer) =>
				`${peer.name.replace(/^@/, '').replace(/[^A-Za-z0-9._-]+/g, '-')}-${peer.version}`,
		)
		.join('_');

export const peerPathSuffix = (peers: ResolvedPeer[]): string =>
	peers.length === 0 ? '' : `-${peerSlug(peers)}`;