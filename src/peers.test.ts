import { describe, expect, it } from 'vitest';

import {
	formatPeersLabel,
	HttpPeerVersionIndex,
	peerPathSuffix,
	peerSlug,
	resolvePeerCombinations,
} from './peers.js';
import type { JsonFetcher } from './packagemanagers.js';

describe('resolvePeerCombinations', () => {
	const versions = new Map<string, string[]>([
		['react', ['18.2.0', '18.3.1', '19.0.0', '19.1.0-rc.1']],
		['react-dom', ['18.2.0', '18.3.1', '19.0.0']],
		['ms', ['1.0.0', '2.1.3']],
	]);

	it('returns a single empty combination for no peers', () => {
		expect(resolvePeerCombinations([], versions)).toEqual([[]]);
	});

	it('resolves each range to the highest matching stable version', () => {
		expect(
			resolvePeerCombinations(
				[{ name: 'react', ranges: ['^18', '^19'] }],
				versions,
			),
		).toEqual([
			[{ name: 'react', version: '18.3.1' }],
			[{ name: 'react', version: '19.0.0' }],
		]);
	});

	it('builds the cartesian product in declaration order', () => {
		expect(
			resolvePeerCombinations(
				[
					{ name: 'react', ranges: ['^18', '^19'] },
					{ name: 'react-dom', ranges: ['^18', '^19'] },
				],
				versions,
			),
		).toEqual([
			[
				{ name: 'react', version: '18.3.1' },
				{ name: 'react-dom', version: '18.3.1' },
			],
			[
				{ name: 'react', version: '18.3.1' },
				{ name: 'react-dom', version: '19.0.0' },
			],
			[
				{ name: 'react', version: '19.0.0' },
				{ name: 'react-dom', version: '18.3.1' },
			],
			[
				{ name: 'react', version: '19.0.0' },
				{ name: 'react-dom', version: '19.0.0' },
			],
		]);
	});

	it('deduplicates ranges that resolve to the same version', () => {
		expect(
			resolvePeerCombinations(
				[{ name: 'react', ranges: ['^18', '>=18 <19'] }],
				versions,
			),
		).toEqual([[{ name: 'react', version: '18.3.1' }]]);
	});

	it('throws when no release matches a range', () => {
		expect(() =>
			resolvePeerCombinations([{ name: 'ms', ranges: ['^99'] }], versions),
		).toThrow('No ms release matches peer range "^99"');
	});
});

describe('peer labels and slugs', () => {
	it('formats labels and path suffixes', () => {
		const peers = [
			{ name: 'react', version: '18.3.1' },
			{ name: 'react-dom', version: '18.3.1' },
		];
		expect(formatPeersLabel(peers)).toBe('react@18.3.1 react-dom@18.3.1');
		expect(peerSlug(peers)).toBe('react-18.3.1_react-dom-18.3.1');
		expect(peerPathSuffix(peers)).toBe('-react-18.3.1_react-dom-18.3.1');
		expect(peerPathSuffix([])).toBe('');
		expect(peerSlug([{ name: '@scope/pkg', version: '1.2.3' }])).toBe(
			'scope-pkg-1.2.3',
		);
	});
});

describe('HttpPeerVersionIndex', () => {
	const fetchWith =
		(payload: unknown, calls: string[]): JsonFetcher =>
		async (url) => {
			calls.push(url);
			return payload;
		};

	it('reads versions from registry metadata and encodes scoped names', async () => {
		const calls: string[] = [];
		const index = new HttpPeerVersionIndex(
			fetchWith(
				{ versions: { '1.0.0': {}, '2.1.3': {}, 'not-semver': {} } },
				calls,
			),
		);
		expect(await index.listVersions('@scope/pkg')).toEqual(['1.0.0', '2.1.3']);
		expect(calls).toEqual(['https://registry.npmjs.org/@scope%2Fpkg']);
	});

	it('rejects malformed or empty metadata', async () => {
		await expect(
			new HttpPeerVersionIndex(fetchWith([], [])).listVersions('ms'),
		).rejects.toThrow('Unexpected registry metadata format for ms');
		await expect(
			new HttpPeerVersionIndex(fetchWith({ versions: {} }, [])).listVersions(
				'ms',
			),
		).rejects.toThrow('Registry metadata for ms contains no versions');
	});
});
