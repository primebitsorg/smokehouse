import { describe, expect, it } from 'vitest';

import { createHarness } from './__tests__/runner.js';
import { loadConfig } from './config.js';
import { runSmoke } from './runner.js';

describe('runSmoke — node matrix', () => {
	it('runs each task on the resolved node versions unless overridden', async () => {
		const { deps, nodevm } = createHarness({});
		const config = loadConfig(`node: [20, 22]
tasks:
  - name: many
    run: echo one
  - name: pinned
    node: 20
    run: echo two
`);

		const outcomes = await runSmoke(config, deps);

		expect(
			outcomes.map((outcome) => `${outcome.taskName}@${outcome.nodeVersion}`),
		).toEqual(['many@20.19.4', 'many@22.20.0', 'pinned@20.19.4']);
		expect(outcomes[0]?.nodeCodename).toBe('Iron');
		expect(nodevm.ensured).toEqual(['20.19.4', '22.20.0']);
	});

	it('expands lts into every active LTS line with codenames in run labels', async () => {
		const { deps, lines } = createHarness({});
		const config = loadConfig(`tasks:
  - name: lts
    node: lts
    run: echo hi
`);

		const outcomes = await runSmoke(config, deps);

		expect(
			outcomes.map((outcome) => `${outcome.nodeVersion} ${outcome.nodeCodename}`),
		).toEqual(['26.4.1 Lithium', '24.12.0 Krypton', '22.20.0 Jod']);
		expect(
			lines.some((line) => line.includes('==> lts @ node v26.4.1 (Lithium)')),
		).toBe(true);
		expect(lines).toContain(
			'PASS lts @ node v22.20.0 (Jod) · npm@10.9.2 (1.0s)',
		);
		expect(lines.some((line) => line.includes('[lts @ node'))).toBe(false);
	});

	it('resolves latest to one version and dedupes overlapping specs', async () => {
		const { deps, nodevm } = createHarness({});
		const config = loadConfig(`tasks:
  - name: dedup
    node: [latest, lts]
    run: echo hi
`);

		const outcomes = await runSmoke(config, deps);

		expect(outcomes.map((outcome) => outcome.nodeVersion)).toEqual([
			'26.4.1',
			'24.12.0',
			'22.20.0',
		]);
		expect(nodevm.ensured).toEqual(['26.4.1', '24.12.0', '22.20.0']);
		expect(
			nodevm.execs.some(
				(exec) =>
					exec.options.cwd === '/runs/dedup@node26.4.1-npm/workdir',
			),
		).toBe(true);
	});

	it('ensures shared versions once across tasks', async () => {
		const { deps, nodevm } = createHarness({});
		const config = loadConfig(`tasks:
  - name: first
    node: latest
    run: echo one
  - name: second
    node: lts
    run: echo two
`);

		const outcomes = await runSmoke(config, deps);

		expect(
			outcomes.map((outcome) => `${outcome.taskName}@${outcome.nodeVersion}`),
		).toEqual([
			'first@26.4.1',
			'second@26.4.1',
			'second@24.12.0',
			'second@22.20.0',
		]);
		expect(nodevm.ensured).toEqual(['26.4.1', '24.12.0', '22.20.0']);
	});

	it('fails before ensuring when a node spec has no matching release', async () => {
		const { deps, nodevm } = createHarness({});
		const config = loadConfig(`tasks:
  - name: missing
    node: 18
    run: echo hi
`);

		await expect(runSmoke(config, deps)).rejects.toThrow(
			'No Node.js release matches "18"',
		);
		expect(nodevm.ensured).toEqual([]);
	});
});
