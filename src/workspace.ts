import path from 'node:path';

import type { ResolvedPackage } from './artifacts.js';
import { CANCELLED_EXIT_CODE } from './command.js';
import type { RunContext, RunnerDeps } from './context.js';
import { copyDir } from './fs.js';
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
		signal: ctx.deps.signal,
	});
	if (result.exitCode === CANCELLED_EXIT_CODE) {
		throw new Error('cancelled');
	}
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
	const result = await ctx.deps.nodevm.exec(
		ctx.nodeVersion,
		'bash',
		['-c', script],
		{
			cwd,
			env,
			timeoutMs: ctx.task.timeoutMs,
			onOutput: outputLogger(ctx.log),
			signal: ctx.deps.signal,
		},
	);
	if (result.exitCode === CANCELLED_EXIT_CODE) {
		throw new Error('cancelled');
	}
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

export async function copyExample(ctx: RunContext): Promise<void> {
	if (ctx.task.dir === null) {
		return;
	}
	const source = path.posix.join(ctx.deps.paths.srcDir, ctx.task.dir);
	if (!(await ctx.deps.fs.exists(source))) {
		throw new Error(`Example directory not found: ${source}`);
	}
	await copyDir(ctx.deps.fs, source, ctx.runDir);
}

export async function injectStubManifest(
	ctx: RunContext,
	packages: ResolvedPackage[],
): Promise<void> {
	const localPackages = packages.filter((pkg) => pkg.install === 'local');
	if (localPackages.length === 0) {
		return;
	}

	const manifestPath = path.posix.join(ctx.runDir, 'package.json');
	let manifest: Record<string, unknown> = {
		name: 'smokehouse-run',
		private: true,
	};
	if (await ctx.deps.fs.exists(manifestPath)) {
		let parsed: unknown;
		try {
			parsed = JSON.parse(await ctx.deps.fs.readText(manifestPath));
		} catch {
			throw new Error(`Invalid package.json in example: ${manifestPath}`);
		}
		if (
			typeof parsed !== 'object' ||
			parsed === null ||
			Array.isArray(parsed)
		) {
			throw new Error(`Invalid package.json in example: ${manifestPath}`);
		}
		manifest = parsed as Record<string, unknown>;
	}

	const dependencies = toRecord(manifest.dependencies);
	const overrides = toRecord(manifest.overrides);
	for (const pkg of localPackages) {
		const spec = `file:${pkg.path}`;
		dependencies[pkg.name] = spec;
		overrides[pkg.name] = spec;
	}
	manifest.dependencies = dependencies;
	manifest.overrides = overrides;

	await ctx.deps.fs.writeText(
		manifestPath,
		`${JSON.stringify(manifest, null, '\t')}\n`,
	);
}

export async function installGlobalPackages(
	ctx: RunContext,
	packages: ResolvedPackage[],
): Promise<void> {
	for (const pkg of packages.filter((entry) => entry.install === 'global')) {
		await runNpm(
			ctx,
			['install', '-g', '--no-audit', '--no-fund', pkg.path],
			ctx.runDir,
			{
				...ctx.env,
				npm_config_prefix: path.posix.join(ctx.runDir, 'global'),
			},
			`Global install of ${pkg.name} failed`,
		);
	}
}

export async function installDependencies(ctx: RunContext): Promise<void> {
	const manifestPath = path.posix.join(ctx.runDir, 'package.json');
	if (!(await ctx.deps.fs.exists(manifestPath))) {
		return;
	}
	ctx.log.line('$ npm install');
	await runNpm(
		ctx,
		['install', '--no-audit', '--no-fund'],
		ctx.runDir,
		ctx.env,
		'Dependency install failed',
	);
}

export async function runScripts(ctx: RunContext): Promise<void> {
	for (const script of ctx.task.scripts) {
		ctx.log.line(`$ npm run ${script}`);
		const result = await ctx.deps.nodevm.exec(
			ctx.nodeVersion,
			'npm',
			['run', script],
			{
				cwd: ctx.runDir,
				env: ctx.env,
				timeoutMs: ctx.task.timeoutMs,
				onOutput: outputLogger(ctx.log),
				signal: ctx.deps.signal,
			},
		);
		if (result.exitCode === CANCELLED_EXIT_CODE) {
			throw new Error('cancelled');
		}
		if (result.exitCode !== 0) {
			throw new Error(
				`npm run ${script} failed (exit code ${result.exitCode})`,
			);
		}
	}
}

export async function runCommands(ctx: RunContext): Promise<void> {
	for (const command of ctx.task.run) {
		ctx.log.line(`$ ${command}`);
		await runShell(ctx, command, ctx.runDir);
	}
}

const copyEntry = async (
	ctx: RunContext,
	from: string,
	to: string,
	directory: boolean,
): Promise<void> => {
	if (directory) {
		await copyDir(ctx.deps.fs, from, to);
		return;
	}
	await ctx.deps.fs.mkdirp(path.posix.dirname(to));
	await ctx.deps.fs.writeBytes(to, await ctx.deps.fs.readBytes(from));
};

export async function collectArtifacts(ctx: RunContext): Promise<void> {
	const targetRoot = path.posix.join(
		ctx.deps.paths.outDir,
		`${slugify(ctx.task.name)}@node${ctx.nodeVersion}`,
	);
	for (const relative of ctx.task.artifacts) {
		const source = path.posix.join(ctx.runDir, relative);
		try {
			const stat = await ctx.deps.fs.stat(source);
			if (stat === null) {
				ctx.log.line(`artifacts: ${relative} not found, skipped`);
				continue;
			}
			const destination = path.posix.join(targetRoot, relative);
			await copyEntry(ctx, source, destination, stat.directory);
			ctx.log.line(`artifacts: ${relative} saved to ${destination}`);
		} catch (error) {
			ctx.log.line(
				`artifacts: failed to copy ${relative}: ${error instanceof Error ? error.message : String(error)}`,
			);
		}
	}
}

export async function cleanupWorkspace(ctx: RunContext): Promise<void> {
	if (ctx.deps.keepRuns) {
		return;
	}
	await ctx.deps.fs.rmrf(ctx.runDir);
}
