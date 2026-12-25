import path from 'node:path';

import type { ResolvedArtifact } from './artifacts.js';
import type { SmokeConfig } from './config.js';
import type { RunContext, RunnerDeps } from './context.js';
import { copyDir, type WorkspaceFs } from './fs.js';
import type { Logger } from './log.js';

export const slugify = (value: string): string =>
	value.replace(/[^a-zA-Z0-9._-]+/g, '-');

export function createRunEnv(
	deps: RunnerDeps,
	runDir: string,
): Record<string, string | undefined> {
	const binDirs = [
		path.posix.join(runDir, 'node_modules', '.bin'),
		path.posix.join(runDir, 'global', 'bin'),
	];
	const basePath = deps.baseEnv.PATH ?? '';
	return {
		...deps.baseEnv,
		PATH: [...binDirs, basePath].filter((part) => part.length > 0).join(':'),
		SMOKE_SRC: deps.paths.srcDir,
		SMOKE_WORK: runDir,
		SMOKE_OUT: deps.paths.outDir,
	};
}

export const fixtureEnv = (
	ctx: RunContext,
	fixtureDir: string,
): Record<string, string | undefined> => ({
	...ctx.env,
	PATH: [
		path.posix.join(fixtureDir, 'node_modules', '.bin'),
		ctx.env.PATH ?? '',
	]
		.filter((part) => part.length > 0)
		.join(':'),
});

const outputLogger =
	(log: Logger) =>
	(chunk: string): void => {
		log.line(chunk);
	};

export async function runNpm(
	ctx: RunContext,
	args: string[],
	cwd: string,
	env: Record<string, string | undefined>,
	failureLabel: string,
): Promise<void> {
	const result = await ctx.deps.nodevm.exec(ctx.nodeVersion, 'npm', args, {
		cwd,
		env,
		timeoutMs: ctx.task.timeoutMs,
		onOutput: outputLogger(ctx.log),
	});
	if (result.exitCode !== 0) {
		throw new Error(`${failureLabel} (exit code ${result.exitCode})`);
	}
}

export async function runShell(
	ctx: RunContext,
	script: string,
	cwd: string,
	env: Record<string, string | undefined> = ctx.env,
): Promise<void> {
	const result = await ctx.deps.nodevm.exec(ctx.nodeVersion, 'bash', ['-c', script], {
		cwd,
		env,
		timeoutMs: ctx.task.timeoutMs,
		onOutput: outputLogger(ctx.log),
	});
	if (result.exitCode !== 0) {
		throw new Error(
			`Command failed (exit code ${result.exitCode}): ${script}`,
		);
	}
}

const toRecord = (value: unknown): Record<string, string> => {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) {
		return {};
	}
	const record: Record<string, string> = {};
	for (const [key, entry] of Object.entries(value)) {
		if (typeof entry === 'string') {
			record[key] = entry;
		}
	}
	return record;
};

async function writeConsumerManifest(
	fs: WorkspaceFs,
	runDir: string,
	artifacts: ResolvedArtifact[],
): Promise<void> {
	const dependencies: Record<string, string> = {};
	const overrides: Record<string, string> = {};
	for (const artifact of artifacts) {
		if (artifact.install !== 'local') {
			continue;
		}
		const spec = `file:${artifact.path}`;
		dependencies[artifact.name] = spec;
		overrides[artifact.name] = spec;
	}

	const manifest: Record<string, unknown> = {
		name: 'smokehouse-run',
		private: true,
	};
	if (Object.keys(dependencies).length > 0) {
		manifest.dependencies = dependencies;
		manifest.overrides = overrides;
	}
	await fs.writeText(
		path.posix.join(runDir, 'package.json'),
		`${JSON.stringify(manifest, null, '\t')}\n`,
	);
}

export async function prepareWorkspace(
	config: SmokeConfig,
	ctx: RunContext,
): Promise<void> {
	await writeConsumerManifest(ctx.deps.fs, ctx.runDir, ctx.artifacts);

	const localArtifacts = ctx.artifacts.filter(
		(artifact) => artifact.install === 'local',
	);
	if (localArtifacts.length > 0) {
		await runNpm(
			ctx,
			['install', '--no-audit', '--no-fund'],
			ctx.runDir,
			ctx.env,
			'Artifact install failed',
		);
	}

	for (const artifact of ctx.artifacts.filter(
		(entry) => entry.install === 'global',
	)) {
		await runNpm(
			ctx,
			['install', '-g', '--no-audit', '--no-fund', artifact.path],
			ctx.runDir,
			{
				...ctx.env,
				npm_config_prefix: path.posix.join(ctx.runDir, 'global'),
			},
			`Global install of ${artifact.name} failed`,
		);
	}

	const smokeDir = path.posix.join(ctx.deps.paths.srcDir, 'smoke');
	if (await ctx.deps.fs.exists(smokeDir)) {
		await copyDir(ctx.deps.fs, smokeDir, path.posix.join(ctx.runDir, 'smoke'));
	}

	for (const line of config.setup) {
		ctx.log.line(`$ ${line}`);
		await runShell(ctx, line, ctx.runDir);
	}
}

async function injectArtifacts(
	ctx: RunContext,
	fixtureDir: string,
): Promise<boolean> {
	const manifestPath = path.posix.join(fixtureDir, 'package.json');
	if (!(await ctx.deps.fs.exists(manifestPath))) {
		return false;
	}

	const manifest = JSON.parse(
		await ctx.deps.fs.readText(manifestPath),
	) as Record<string, unknown>;
	const dependencies = toRecord(manifest.dependencies);
	const overrides = toRecord(manifest.overrides);

	for (const artifact of ctx.artifacts) {
		if (artifact.install !== 'local') {
			continue;
		}
		const spec = `file:${artifact.path}`;
		dependencies[artifact.name] = spec;
		overrides[artifact.name] = spec;
	}

	manifest.dependencies = dependencies;
	if (Object.keys(overrides).length > 0) {
		manifest.overrides = overrides;
	}
	await ctx.deps.fs.writeText(
		manifestPath,
		`${JSON.stringify(manifest, null, '\t')}\n`,
	);
	return true;
}

export async function prepareFixture(
	ctx: RunContext,
	dir: string,
	required: boolean,
): Promise<string> {
	const fixtureDir = path.posix.join(ctx.runDir, 'fixture');
	await copyDir(
		ctx.deps.fs,
		path.posix.join(ctx.deps.paths.srcDir, dir),
		fixtureDir,
	);
	const hasManifest = await injectArtifacts(ctx, fixtureDir);
	if (!hasManifest && required) {
		throw new Error(`Fixture project ${dir} has no package.json`);
	}
	if (hasManifest) {
		ctx.log.line(`$ npm install (${dir})`);
		await runNpm(
			ctx,
			['install', '--no-audit', '--no-fund'],
			fixtureDir,
			fixtureEnv(ctx, fixtureDir),
			`npm install failed in ${dir}`,
		);
	}
	return fixtureDir;
}
