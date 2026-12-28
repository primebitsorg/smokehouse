import { describe, expect, it } from 'vitest';

import { isEntrypointPath } from './entrypoint.js';

describe('isEntrypointPath', () => {
	it('matches the real path behind a symlink', () => {
		const links: Record<string, string> = {
			'/usr/local/bin/smokehouse': '/app/dist/cli.js',
			'/app/dist/cli.js': '/app/dist/cli.js',
		};
		const resolveRealPath = (target: string): string =>
			links[target] ?? target;

		expect(
			isEntrypointPath(
				'/usr/local/bin/smokehouse',
				'file:///app/dist/cli.js',
				resolveRealPath,
			),
		).toBe(true);
	});

	it('returns false for a different script or missing entry argument', () => {
		const identity = (target: string): string => target;

		expect(
			isEntrypointPath(
				'/other/script.js',
				'file:///app/dist/cli.js',
				identity,
			),
		).toBe(false);
		expect(
			isEntrypointPath(undefined, 'file:///app/dist/cli.js', identity),
		).toBe(false);
	});

	it('falls back to raw paths when realpath resolution throws', () => {
		const throwing = (): string => {
			throw new Error('realpath failed');
		};

		expect(
			isEntrypointPath(
				'/app/dist/cli.js',
				'file:///app/dist/cli.js',
				throwing,
			),
		).toBe(true);
	});
});
