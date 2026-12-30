'use strict';

const assert = require('node:assert/strict');
const { mkdirSync, mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');

const {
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
} = require('smokehouse');

assert.equal(DEFAULT_NODE_VERSION, '22');
assert.equal(normalizeOutput('\u001b[31mred\u001b[0m\r\n'), 'red\n');
assert.equal(formatSummary([]), 'Summary: 0 passed, 0 failed (of 0)');
assert.ok(renderConfigSchema().includes('"tasks"'));
assert.equal(
	loadConfig('tasks:\n  - name: app\n    run: echo hi\n').tasks.length,
	1,
);
const definedConfig = { tasks: [{ name: 'defined', run: 'echo hi' }] };
assert.equal(defineConfig(definedConfig), definedConfig);

const main = async () => {
	const tempRoot = mkdtempSync(path.join(tmpdir(), 'smokehouse-cjs-'));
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
				const text = `cjs-run:${command}\n`;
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
          contains: cjs-run:bash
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

		assert.equal(result.ok, true);
		assert.equal(result.outcomes.length, 1);
		assert.equal(result.outcomes[0]?.ok, true);
		assert.ok(
			result.summary.startsWith('Summary: 1 passed, 0 failed (of 1) in '),
			result.summary,
		);
		assert.ok(
			printed.some((line) => line.startsWith('PASS api @ node v22.20.0')),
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
		assert.ok(filtered instanceof Error);
		assert.equal(filtered.message, 'No task named missing');
		assert.ok(!(filtered instanceof ConfigError));

		console.log(
			`cjs-ok ok=${result.ok} outcomes=${result.outcomes.length} summary=${result.summary}`,
		);
	} finally {
		rmSync(tempRoot, { recursive: true, force: true });
	}
};

main().catch((error) => {
	console.error(error);
	process.exitCode = 1;
});
