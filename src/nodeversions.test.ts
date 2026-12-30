import { describe, expect, it } from 'vitest';

import {
	DIST_INDEX_URL,
	HttpNodeReleaseIndex,
	RELEASE_SCHEDULE_URL,
	resolveNodeVersions,
	type NodeRelease,
} from './nodeversions.js';
import type { JsonFetcher } from './registry.js';

const RELEASES: NodeRelease[] = [
	{
		version: '26.4.1',
		major: 26,
		codename: 'Lithium',
		npmVersion: '11.9.0',
		activeLts: true,
	},
	{
		version: '26.4.0',
		major: 26,
		codename: 'Lithium',
		npmVersion: '11.9.0',
		activeLts: true,
	},
	{
		version: '25.9.0',
		major: 25,
		codename: null,
		npmVersion: '11.8.0',
		activeLts: false,
	},
	{
		version: '24.12.0',
		major: 24,
		codename: 'Krypton',
		npmVersion: '11.4.0',
		activeLts: true,
	},
	{
		version: '24.11.2',
		major: 24,
		codename: 'Krypton',
		npmVersion: '11.4.0',
		activeLts: true,
	},
	{
		version: '22.20.0',
		major: 22,
		codename: 'Jod',
		npmVersion: '10.9.2',
		activeLts: true,
	},
	{
		version: '20.19.4',
		major: 20,
		codename: 'Iron',
		npmVersion: '10.8.2',
		activeLts: false,
	},
];

describe('resolveNodeVersions', () => {
	it('expands lts to the newest patch of every active LTS line', () => {
		expect(resolveNodeVersions(['lts'], RELEASES)).toEqual([
			{ spec: 'lts', version: '26.4.1', codename: 'Lithium' },
			{ spec: 'lts', version: '24.12.0', codename: 'Krypton' },
			{ spec: 'lts', version: '22.20.0', codename: 'Jod' },
		]);
	});

	it('resolves latest to the single newest release', () => {
		expect(resolveNodeVersions(['latest'], RELEASES)).toEqual([
			{ spec: 'latest', version: '26.4.1', codename: 'Lithium' },
		]);
	});

	it('resolves partial and full versions to concrete releases', () => {
		expect(
			resolveNodeVersions(['24', '22.20', '20.19.4'], RELEASES),
		).toEqual([
			{ spec: '24', version: '24.12.0', codename: 'Krypton' },
			{ spec: '22.20', version: '22.20.0', codename: 'Jod' },
			{ spec: '20.19.4', version: '20.19.4', codename: 'Iron' },
		]);
	});

	it('dedupes specs that resolve to the same version, keeping first occurrence', () => {
		expect(resolveNodeVersions(['latest', 'lts'], RELEASES)).toEqual([
			{ spec: 'latest', version: '26.4.1', codename: 'Lithium' },
			{ spec: 'lts', version: '24.12.0', codename: 'Krypton' },
			{ spec: 'lts', version: '22.20.0', codename: 'Jod' },
		]);
		expect(
			resolveNodeVersions(['22', 'lts'], RELEASES).map(
				(node) => node.version,
			),
		).toEqual(['22.20.0', '26.4.1', '24.12.0']);
	});

	it('throws when no release matches a spec', () => {
		expect(() => resolveNodeVersions(['18'], RELEASES)).toThrow(
			'No Node.js release matches "18"',
		);
		expect(() => resolveNodeVersions(['lts', '21'], RELEASES)).toThrow(
			'No Node.js release matches "21"',
		);
	});

	it('throws when there are no active LTS releases', () => {
		expect(() => resolveNodeVersions(['lts'], [])).toThrow(
			'No active Node.js LTS releases found',
		);
		expect(() => resolveNodeVersions(['latest'], [])).toThrow(
			'No Node.js releases available',
		);
	});
});

describe('HttpNodeReleaseIndex', () => {
	const fetchWith =
		(payloads: Record<string, unknown>): JsonFetcher =>
		async (url) => {
			if (url in payloads) {
				return payloads[url];
			}
			throw new Error(`Unexpected URL: ${url}`);
		};

	it('marks majors active when the release schedule covers now', async () => {
		const index = new HttpNodeReleaseIndex(
			fetchWith({
				[DIST_INDEX_URL]: [
					{ version: 'v26.4.1', lts: 'Lithium', npm: '11.9.0' },
					{ version: 'v25.9.0', lts: false, npm: '11.8.0' },
					{ version: 'v24.12.0', lts: 'Krypton', npm: '11.4.0' },
					{ version: 'v22.20.0', lts: 'Jod', npm: '10.9.2' },
					{ version: 'v20.19.4', lts: 'Iron', npm: '10.8.2' },
				],
				[RELEASE_SCHEDULE_URL]: {
					v26: { lts: '2026-10-28', end: '2029-04-30' },
					v24: { lts: '2025-10-28', end: '2028-04-30' },
					v22: { lts: '2024-10-29', end: '2027-04-30' },
					v20: { lts: '2023-10-24', end: '2026-04-30' },
				},
			}),
			() => Date.parse('2026-12-26T00:00:00Z'),
		);

		expect(await index.list()).toEqual([
			{
				version: '26.4.1',
				major: 26,
				codename: 'Lithium',
				npmVersion: '11.9.0',
				activeLts: true,
			},
			{
				version: '25.9.0',
				major: 25,
				codename: null,
				npmVersion: '11.8.0',
				activeLts: false,
			},
			{
				version: '24.12.0',
				major: 24,
				codename: 'Krypton',
				npmVersion: '11.4.0',
				activeLts: true,
			},
			{
				version: '22.20.0',
				major: 22,
				codename: 'Jod',
				npmVersion: '10.9.2',
				activeLts: true,
			},
			{
				version: '20.19.4',
				major: 20,
				codename: 'Iron',
				npmVersion: '10.8.2',
				activeLts: false,
			},
		]);
	});

	it('rejects unexpected payloads', async () => {
		const index = new HttpNodeReleaseIndex(
			fetchWith({
				[DIST_INDEX_URL]: { not: 'an array' },
				[RELEASE_SCHEDULE_URL]: {},
			}),
			() => Date.now(),
		);
		await expect(index.list()).rejects.toThrow(
			'Unexpected Node.js distribution index format',
		);
	});
});
