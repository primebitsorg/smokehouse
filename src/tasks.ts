import path from 'node:path';

import type { CommandTask, PageTask, ProjectTask } from './config.js';
import type { RunContext } from './context.js';
import { startStaticServer } from './http.js';
import {
	fixtureEnv,
	prepareFixture,
	runShell,
	slugify,
} from './workspace.js';

export async function executeCommandTask(
	ctx: RunContext,
	task: CommandTask,
): Promise<void> {
	for (const command of task.run) {
		ctx.log.line(`$ ${command}`);
		await runShell(ctx, command, ctx.runDir);
	}
}

export async function executeProjectTask(
	ctx: RunContext,
	task: ProjectTask,
): Promise<void> {
	const fixtureDir = await prepareFixture(ctx, task.dir, true);
	const env = fixtureEnv(ctx, fixtureDir);

	for (const script of task.scripts) {
		ctx.log.line(`$ npm run ${script}`);
		const result = await ctx.deps.nodevm.exec(
			ctx.nodeVersion,
			'npm',
			['run', script],
			{
				cwd: fixtureDir,
				env,
				timeoutMs: task.timeoutMs,
				onOutput: (chunk) => ctx.log.line(chunk),
			},
		);
		if (result.exitCode !== 0) {
			throw new Error(
				`npm run ${script} failed (exit code ${result.exitCode})`,
			);
		}
	}

	for (const command of task.run) {
		ctx.log.line(`$ ${command}`);
		await runShell(ctx, command, fixtureDir, env);
	}
}

export async function executePageTask(
	ctx: RunContext,
	task: PageTask,
): Promise<void> {
	const fixtureDir = await prepareFixture(ctx, task.dir, false);
	const env = fixtureEnv(ctx, fixtureDir);

	if (task.build !== null) {
		ctx.log.line(`$ ${task.build}`);
		await runShell(ctx, task.build, fixtureDir, env);
	}

	const fixtureNodeModules = path.posix.join(fixtureDir, 'node_modules');
	const nodeModulesDir = (await ctx.deps.fs.exists(fixtureNodeModules))
		? fixtureNodeModules
		: path.posix.join(ctx.runDir, 'node_modules');

	const server = await startStaticServer({
		fs: ctx.deps.fs,
		rootDir: path.posix.join(fixtureDir, task.serve),
		nodeModulesDir,
	});

	try {
		const entry = task.entry.replace(/^\/+/, '');
		const url = `${server.url}/${entry}`;
		const screenshotPath = path.posix.join(
			ctx.deps.paths.outDir,
			`${slugify(task.name)}-node${ctx.nodeVersion}.png`,
		);
		ctx.log.line(`opening ${url}`);
		const pageResult = await ctx.deps.pages.openPage({
			url,
			timeoutMs: task.timeoutMs,
			screenshotPath,
			onLog: (line) => ctx.log.line(line),
		});
		if (!pageResult.ok) {
			throw new Error(`Page check failed: ${pageResult.message}`);
		}
	} finally {
		await server.close();
	}
}
