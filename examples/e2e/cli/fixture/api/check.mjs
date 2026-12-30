import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
	ConfigError,
	DEFAULT_NODE_VERSION,
	createBackendFactory,
	createLogger,
	defineConfig,
	formatSummary,
	loadConfig,
	normalizeOutput,
	renderConfigSchema,
	runSmokehouse,
} from 'smokehouse';

const assert = (condition, message) => {
	if (!condition) {
		throw new Error(`api assertion failed: ${message}`);
	}
};

assert(DEFAULT_NODE_VERSION === '22', 'DEFAULT_NODE_VERSION');
assert(normalizeOutput('\u001b[31mred\u001b[0m\r\n') === 'red\n', 'normalizeOutput');
assert(formatSummary([]) === 'Summary: 0 passed, 0 failed (of 0)', 'formatSummary');
assert(renderConfigSchema().includes('"tasks"'), 'renderConfigSchema');
assert(loadConfig('tasks:\n  - name: app\n    run: echo hi\n').tasks.length === 1, 'loadConfig');
const definedConfig = { tasks: [{ name: 'defined', run: 'echo hi' }] };
assert(defineConfig(definedConfig) === definedConfig, 'defineConfig');

const tempRoot = mkdtempSync(path.join(tmpdir(), 'smokehouse-api-'));
try {
	const srcDir = path.join(tempRoot, 'src');
	const outDir = path.join(tempRoot, 'out');
	const runsDir = path.join(tempRoot, 'runs');
	mkdirSync(srcDir, { recursive: true });

	const releases = [
		{
			version: '22.20.0',
			major: 22,
			codename: 'Jod',
			npmVersion: '10.9.2',
			activeLts: true,
		},
	];
	const runner = {
		run: async (command) => ({
			exitCode: 0,
			stdout: `${command} --version\n`,
			stderr: '',
		}),
	};
	const nodevm = {
		ensure: async () => {},
		exec: async (_version, command, _args, options) => {
			const text = `api-run:${command}\n`;
			options.onOutput?.(text, 'stdout');
			return { exitCode: 0, stdout: text, stderr: '' };
		},
	};
	const manifest = `node: 22
tasks:
  - name: api
    run:
      - command: echo api
        expect:
          contains: api-run:bash
`;
	const printed = [];
	const result = await runSmokehouse({
		manifest,
		srcDir,
		outDir,
		runsDir,
		env: { HOME: tempRoot, PATH: process.env.PATH ?? '' },
		runner,
		nodevm,
		nodeReleases: { list: async () => releases },
		backends: createBackendFactory(),
		availableParallelism: () => 1,
		now: () => Date.now(),
		log: createLogger((line) => printed.push(line)),
	});

	assert(result.ok === true, 'result.ok');
	assert(result.outcomes.length === 1, 'outcome count');
	assert(result.outcomes[0]?.ok === true, 'outcome ok');
	assert(
		result.summary.startsWith('Summary: 1 passed, 0 failed (of 1) in '),
		`summary: ${result.summary}`,
	);
	assert(
		JSON.stringify(result) === JSON.stringify(JSON.parse(JSON.stringify(result))),
		'json serializable result',
	);
	assert(
		printed.some((line) => line.startsWith('PASS api @ node v22.20.0')),
		'logged PASS line',
	);

	let filtered = null;
	try {
		await runSmokehouse({
			manifest,
			srcDir,
			outDir,
			runsDir,
			task: 'missing',
			env: { HOME: tempRoot },
			log: () => undefined,
		});
	} catch (error) {
		filtered = error;
	}
	assert(
		filtered instanceof Error && filtered.message === 'No task named missing',
		'task filter error',
	);
	assert(!(filtered instanceof ConfigError), 'task filter is plain Error');

	console.log(
		`esm-ok ok=${result.ok} outcomes=${result.outcomes.length} summary=${result.summary}`,
	);
} finally {
	rmSync(tempRoot, { recursive: true, force: true });
}
