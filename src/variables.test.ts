import { describe, expect, it } from 'vitest';

import { createMemfsFs } from './__tests__/fakes.js';
import { loadConfig } from './config.js';
import {
	loadEnvSources,
	resolveConfigVariables,
	resolveTaskVariables,
	type CliEnvAssignment,
} from './variables.js';

const build = async (
	manifest: string,
	files: Record<string, string>,
	options: {
		manifestDir?: string;
		cliEnvFiles?: string[];
		cliEnv?: CliEnvAssignment[];
		ambientEnv?: Record<string, string | undefined>;
	} = {},
) => {
	const config = loadConfig(manifest);
	const { fs } = createMemfsFs(files);
	const sources = await loadEnvSources(config, {
		fs,
		manifestDir: options.manifestDir ?? '/src',
		cliEnvFiles: options.cliEnvFiles ?? [],
		cliEnv: options.cliEnv ?? [],
		ambientEnv: options.ambientEnv ?? {},
	});
	return { config, sources };
};

describe('loadEnvSources', () => {
	it('reads auto .env, manifest files relative to the manifest dir, CLI files and --env', async () => {
		const { config, sources } = await build(
			`envFile: smoke.env
tasks:
  - name: app
    run: echo hi
`,
			{
				'/repo/config/.env': 'AUTO=auto\n',
				'/repo/config/smoke.env': 'FILE=file\n',
				'/cwd/cli.env': 'CLI_FILE=cli-file\n',
			},
			{
				manifestDir: '/repo/config',
				cliEnvFiles: ['/cwd/cli.env'],
				cliEnv: [
					{ name: 'FLAG', value: 'from-flag' },
					{ name: 'AMBIENT', value: null },
				],
				ambientEnv: { AMBIENT: 'from-ambient' },
			},
		);

		expect(config.envFiles).toEqual(['smoke.env']);
		expect(sources.autoDotenv).toEqual({
			path: '/repo/config/.env',
			values: { AUTO: 'auto' },
		});
		expect(sources.manifestFiles.get('/repo/config/smoke.env')).toEqual({
			FILE: 'file',
		});
		expect(sources.cliFiles).toEqual([
			{ path: '/cwd/cli.env', values: { CLI_FILE: 'cli-file' } },
		]);
		expect(sources.cliEnv).toEqual({
			FLAG: 'from-flag',
			AMBIENT: 'from-ambient',
		});
	});

	it('treats a missing auto .env as fine and a missing explicit file as an error', async () => {
		const { sources } = await build(
			`tasks:
  - name: app
    run: echo hi
`,
			{},
		);
		expect(sources.autoDotenv).toBeNull();

		await expect(
			build(
				`envFile: missing.env
tasks:
  - name: app
    run: echo hi
`,
				{},
			),
		).rejects.toThrow('env file /src/missing.env: file not found');
	});

	it('errors when --env NAME has no ambient value', async () => {
		await expect(
			build(
				`tasks:
  - name: app
    run: echo hi
`,
				{},
				{ cliEnv: [{ name: 'MISSING', value: null }] },
			),
		).rejects.toThrow('--env: variable "MISSING" is not set in the environment');
	});
});

describe('resolveTaskVariables', () => {
	const files = {
		'/src/.env': 'FROM_AUTO=auto\nSHARED=auto\nAMBIENT_OVERRIDE=auto\n',
		'/src/one.env': 'FROM_FILE=one\nSHARED=one\nFILE_ONLY=file\n',
		'/src/two.env': 'FROM_FILE=two\n',
		'/src/task.env': 'FROM_TASK_FILE=task-file\nTASK_VS_CLI=task-file\n',
		'/cwd/cli.env': 'FROM_CLI_FILE=cli-file\nSHARED=cli-file\nTASK_VS_CLI=cli-file\n',
	};
	const manifest = `envFile: [one.env, two.env]
env:
  LITERAL: literal
  FROM_VARS: '\${{ vars.FROM_FILE }}'
  OVERRIDE_ME: from-env
  AMBIENT_OVERRIDE: literal-default
tasks:
  - name: first
    envFile: task.env
    env:
      OVERRIDE_ME: task-env
    run: echo hi
  - name: second
    run: echo hi
`;
	const options = {
		cliEnvFiles: ['/cwd/cli.env'],
		cliEnv: [{ name: 'CLI_VAR', value: 'cli' }] as CliEnvAssignment[],
		ambientEnv: {
			AMBIENT_OVERRIDE: 'ambient',
			AMBIENT_ONLY: 'ignored',
		},
	};

	it('merges sources with the documented precedence', async () => {
		const { config, sources } = await build(manifest, files, options);
		const first = resolveTaskVariables(
			config.tasks[0] as (typeof config.tasks)[number],
			sources,
			'task "first"',
		);

		expect(first.resolved.vars).toEqual({
			FROM_AUTO: 'auto',
			SHARED: 'cli-file',
			AMBIENT_OVERRIDE: 'ambient',
			FROM_FILE: 'two',
			FILE_ONLY: 'file',
			FROM_TASK_FILE: 'task-file',
			TASK_VS_CLI: 'cli-file',
			FROM_CLI_FILE: 'cli-file',
			LITERAL: 'literal',
			FROM_VARS: 'two',
			OVERRIDE_ME: 'task-env',
			CLI_VAR: 'cli',
		});
		expect('AMBIENT_ONLY' in first.resolved.vars).toBe(false);

		expect(first.resolved.env).toEqual({
			FROM_FILE: 'two',
			SHARED: 'cli-file',
			FILE_ONLY: 'file',
			FROM_TASK_FILE: 'task-file',
			TASK_VS_CLI: 'cli-file',
			FROM_CLI_FILE: 'cli-file',
			LITERAL: 'literal',
			FROM_VARS: 'two',
			OVERRIDE_ME: 'task-env',
			AMBIENT_OVERRIDE: 'ambient',
			CLI_VAR: 'cli',
		});
		expect('FROM_AUTO' in first.resolved.env).toBe(false);
	});

	it('applies task env files and literals only to that task', async () => {
		const { config, sources } = await build(manifest, files, options);
		const second = resolveTaskVariables(
			config.tasks[1] as (typeof config.tasks)[number],
			sources,
			'task "second"',
		);

		expect('FROM_TASK_FILE' in second.resolved.env).toBe(false);
		expect('FROM_TASK_FILE' in second.resolved.vars).toBe(false);
		expect(second.resolved.env.OVERRIDE_ME).toBe('from-env');
	});

	it('resolves env: literal templates from lower layers only', async () => {
		const { config, sources } = await build(
			`env:
  A: literal-a
  B: '\${{ vars.A }}'
tasks:
  - name: app
    run: echo hi
`,
			{},
		);
		expect(() => resolveConfigVariables(config, sources)).toThrow(
			'task "app": env: B: unknown vars variable "A"',
		);
	});
});

describe('resolveConfigVariables — validation', () => {
	it('rejects unknown env variables with a vars hint when not forwarded', async () => {
		const { config, sources } = await build(
			`tasks:
  - name: app
    run: echo \${{ env.FROM_AUTO }}
`,
			{ '/src/.env': 'FROM_AUTO=auto\n' },
		);
		expect(() => resolveConfigVariables(config, sources)).toThrow(
			'task "app": run[0]: unknown env variable "FROM_AUTO"',
		);
		expect(() => resolveConfigVariables(config, sources)).toThrow(
			'available in vars: use ${{ vars.FROM_AUTO }}',
		);
	});

	it('accepts forwarded env and vars in steps and expect', async () => {
		const { config, sources } = await build(
			`env:
  API_URL: http://api
tasks:
  - name: app
    matrix:
      flavor: [alpha]
    expect:
      contains: 'url=\${{ vars.API_URL }} env=\${{ env.API_URL }}'
    run:
      - echo \${{ vars.API_URL }} \${{ env.API_URL }} \${{ env.SMOKE_NODE_VERSION }} \${{ matrix.flavor }}
`,
			{},
		);
		const variables = resolveConfigVariables(config, sources);
		expect(variables.get('app')?.vars.API_URL).toBe('http://api');
		expect(variables.get('app')?.env.API_URL).toBe('http://api');
	});

	it('reports unknown vars and env names at their matcher paths', async () => {
		const unknownVars = await build(
			`tasks:
  - name: app
    run: echo \${{ vars.NOPE }}
`,
			{},
		);
		expect(() =>
			resolveConfigVariables(unknownVars.config, unknownVars.sources),
		).toThrow('task "app": run[0]: unknown vars variable "NOPE"');

		const unknownExpect = await build(
			`tasks:
  - name: app
    expect:
      all:
        - contains: '\${{ env.MISSING }}'
    run: echo hi
`,
			{},
		);
		expect(() =>
			resolveConfigVariables(unknownExpect.config, unknownExpect.sources),
		).toThrow('task "app": expect.all[0].contains: unknown env variable "MISSING"');
	});

	it('validates templates inside streamed matcher leaves', async () => {
		const streamed = await build(
			`tasks:
  - name: app
    run:
      - command: echo hi
        expect:
          contains: '\${{ env.MISSING }}'
          stream: stderr
`,
			{},
		);
		expect(() =>
			resolveConfigVariables(streamed.config, streamed.sources),
		).toThrow(
			'task "app": run[0].expect.contains: unknown env variable "MISSING"',
		);
	});

	it('removes null env entries from env and vars across files, ambient and defaults', async () => {
		const built = await build(
			`envFile: smoke.env
env:
  UNSET_ME: null
  KEEP: keep
tasks:
  - name: app
    env:
      UNSET_FILE: null
    run: echo hi
`,
			{
				'/src/smoke.env':
					'UNSET_ME=file\nUNSET_FILE=file\nKEEP=file\nAMBIENT_UNSET=file\n',
			},
			{
				ambientEnv: {
					UNSET_ME: 'ambient',
					UNSET_FILE: 'ambient',
					AMBIENT_UNSET: 'ambient',
				},
			},
		);
		const task = built.config.tasks[0] as (typeof built.config.tasks)[number];
		const resolved = resolveTaskVariables(task, built.sources, 'task "app"');

		expect(resolved.resolved.env).toEqual({
			KEEP: 'keep',
			AMBIENT_UNSET: 'ambient',
		});
		expect(resolved.resolved.vars).toEqual({
			KEEP: 'keep',
			AMBIENT_UNSET: 'ambient',
		});
		expect(resolved.resolved.unset).toEqual(['UNSET_ME', 'UNSET_FILE']);
		expect(resolved.envNames.has('UNSET_ME')).toBe(false);

		const templated = await build(
			`env:
  UNSET_ME: null
tasks:
  - name: app
    run: echo '\${{ env.UNSET_ME }}'
`,
			{},
		);
		expect(() =>
			resolveConfigVariables(templated.config, templated.sources),
		).toThrow('unknown env variable "UNSET_ME"');

		const readded = await build(
			`env:
  UNSET_ME: null
tasks:
  - name: app
    run: echo hi
`,
			{},
			{ cliEnv: [{ name: 'UNSET_ME', value: 'from-cli' }] },
		);
		const readdedTask =
			readded.config.tasks[0] as (typeof readded.config.tasks)[number];
		const readdedResolved = resolveTaskVariables(
			readdedTask,
			readded.sources,
			'task "app"',
		);
		expect(readdedResolved.resolved.env.UNSET_ME).toBe('from-cli');
		expect(readdedResolved.resolved.unset).toBeUndefined();
	});

	it('lets declared SMOKE_ names override ambient SMOKE_ defaults', async () => {
		const built = await build(
			`envFile: smoke.env
env:
  SMOKE_OUT: /from-literal
  SMOKE_NODE_VERSION: from-literal
tasks:
  - name: app
    env:
      SMOKE_PM: from-task
    run: echo hi
`,
			{
				'/src/smoke.env': 'SMOKE_PM=from-file\nSMOKE_SRC=from-file\n',
			},
			{
				ambientEnv: {
					SMOKE_OUT: '/ambient-default',
					SMOKE_NODE_VERSION: 'ambient',
					SMOKE_PM: 'ambient',
					SMOKE_SRC: '/ambient-default',
				},
			},
		);
		const task = built.config.tasks[0] as (typeof built.config.tasks)[number];
		const resolved = resolveTaskVariables(task, built.sources, 'task "app"');

		expect(resolved.resolved.env).toEqual({
			SMOKE_OUT: '/from-literal',
			SMOKE_NODE_VERSION: 'from-literal',
			SMOKE_PM: 'from-task',
			SMOKE_SRC: 'from-file',
		});
		expect(resolved.resolved.vars.SMOKE_OUT).toBe('/from-literal');
	});

	it('lets every env source declare SMOKE_ names as run-env overrides', async () => {
		const manifest = `tasks:
  - name: app
    run: echo hi
`;
		const firstTask = (
			config: Awaited<ReturnType<typeof build>>['config'],
			sources: Awaited<ReturnType<typeof build>>['sources'],
		) =>
			resolveTaskVariables(
				config.tasks[0] as (typeof config.tasks)[number],
				sources,
				'task "app"',
			);

		const auto = await build(manifest, {
			'/src/.env': 'SMOKE_SRC=/custom\n',
		});
		const autoTask = firstTask(auto.config, auto.sources);
		expect(autoTask.resolved.vars.SMOKE_SRC).toBe('/custom');
		expect('SMOKE_SRC' in autoTask.resolved.env).toBe(false);

		const manifestFile = await build(
			`envFile: smoke.env
tasks:
  - name: app
    run: echo hi
`,
			{ '/src/smoke.env': 'SMOKE_PM=npm\n' },
		);
		expect(
			firstTask(manifestFile.config, manifestFile.sources).resolved.env
				.SMOKE_PM,
		).toBe('npm');

		const cliFile = await build(
			manifest,
			{ '/cwd/cli.env': 'SMOKE_OUT=/out\n' },
			{ cliEnvFiles: ['/cwd/cli.env'] },
		);
		expect(
			firstTask(cliFile.config, cliFile.sources).resolved.env,
		).toMatchObject({ SMOKE_OUT: '/out' });

		const flag = await build(manifest, {}, {
			cliEnv: [{ name: 'SMOKE_NODE_VERSION', value: 'overridden' }],
		});
		const flagTask = firstTask(flag.config, flag.sources);
		expect(flagTask.resolved.env.SMOKE_NODE_VERSION).toBe('overridden');
		expect(flagTask.envNames.has('SMOKE_NODE_VERSION')).toBe(true);
		expect(() =>
			resolveConfigVariables(flag.config, flag.sources),
		).not.toThrow();
	});
});
