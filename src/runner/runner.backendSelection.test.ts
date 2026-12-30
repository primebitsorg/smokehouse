import { describe, expect, it } from 'vitest';

import { createFakeBackendFactory } from '../__tests__/fakes';
import { createHarness } from '../__tests__/runner';
import { loadConfig } from '../config/config';
import { ConfigError } from '../system/errors';
import { runSmoke } from './runner';

describe('runSmoke — automatic default backend selection', () => {
	it('selects the preferred backend once for every implicit task', async () => {
		const fake = createFakeBackendFactory();
		const { deps, lines } = createHarness({}, { backends: fake.factory });
		const config = loadConfig(`tasks:
  - name: first
    run: echo one
  - name: second
    run: echo two
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes.map((outcome) => outcome.ok)).toEqual([true, true]);
		expect(fake.records.checked).toEqual(['host']);
		expect(fake.records.created).toEqual(['host']);
		expect(fake.records.prepared).toHaveLength(1);
		expect(fake.records.prepared[0]?.effective.name).toBe('host');
		expect(
			lines.filter((line) => line === 'backend: host (auto-selected)'),
		).toHaveLength(1);
	});

	it('selects the container backend when host is unavailable', async () => {
		const fake = createFakeBackendFactory({
			availability: (effective) =>
				effective.name === 'host'
					? {
							available: false,
							reason:
								'fnm was not found on PATH (required to install Node.js versions)',
							install:
								'https://github.com/Schniz/fnm#installation — also needs Node.js 22.12+ and bash.',
						}
					: { available: true },
		});
		const { deps, lines } = createHarness({}, { backends: fake.factory });
		const config = loadConfig(`tasks:
  - name: boxed
    run: echo hi
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes.map((outcome) => outcome.ok)).toEqual([true]);
		expect(outcomes[0]?.provenance).toMatchObject({
			backend: 'container',
			kind: 'container',
		});
		expect(fake.records.checked).toEqual(['host', 'container']);
		expect(fake.records.prepared[0]?.effective.config.type).toBe('container');
		expect(lines).toContain('backend: container (auto-selected)');
	});

	it('uses a declared container override for the selected candidate', async () => {
		const fake = createFakeBackendFactory({
			availability: (effective) =>
				effective.name === 'host'
					? { available: false, reason: 'no fnm', install: 'install fnm' }
					: { available: true },
		});
		const { deps } = createHarness({}, { backends: fake.factory });
		const config = loadConfig(`backends:
  container:
    type: container
    runtime: docker
    concurrency: 2
tasks:
  - name: boxed
    run: echo hi
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes.map((outcome) => outcome.ok)).toEqual([true]);
		expect(fake.records.prepared[0]?.effective.config).toMatchObject({
			type: 'container',
			runtime: 'docker',
			concurrency: 2,
		});
	});

	it('fails before any run when no candidate is available', async () => {
		const fake = createFakeBackendFactory({
			availability: (effective) => ({
				available: false,
				reason: `${effective.name} is unavailable`,
				install: `install ${effective.name}`,
			}),
		});
		const { deps } = createHarness({}, { backends: fake.factory });
		const config = loadConfig(`tasks:
  - name: blocked
    run: echo hi
`);

		const caught = await runSmoke(config, deps).catch(
			(error: unknown) => error,
		);

		expect(caught).toBeInstanceOf(ConfigError);
		const message = caught instanceof Error ? caught.message : '';
		expect(message).toContain(
			'no usable execution backend (checked: host, container)',
		);
		expect(message).toContain(
			'host:\n  host is unavailable\n  Install: install host',
		);
		expect(message).toContain(
			'container:\n  container is unavailable\n  Install: install container',
		);
		expect(fake.records.prepared).toEqual([]);
		expect(fake.records.executed).toEqual([]);
	});

	it('does not auto-select when a backend is selected explicitly', async () => {
		const fake = createFakeBackendFactory();
		const { deps } = createHarness({}, { backends: fake.factory });
		const config = loadConfig(`policy:
  backend: container
tasks:
  - name: boxed
    run: echo hi
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes.map((outcome) => outcome.ok)).toEqual([true]);
		expect(fake.records.checked).toEqual([]);
		expect(fake.records.created).toEqual(['container']);
		expect(fake.records.prepared).toHaveLength(1);
	});

	it('does not fall back when the selected backend fails in prepare', async () => {
		const fake = createFakeBackendFactory({
			prepare: async (_runs, effective) => {
				throw new Error(`prepare failed for ${effective.name}`);
			},
		});
		const { deps } = createHarness({}, { backends: fake.factory });
		const config = loadConfig(`tasks:
  - name: broken
    run: echo hi
`);

		await expect(runSmoke(config, deps)).rejects.toThrow(
			'prepare failed for host',
		);
		expect(fake.records.checked).toEqual(['host']);
		expect(fake.records.created).toEqual(['host']);
		expect(fake.records.executed).toEqual([]);
	});
});
