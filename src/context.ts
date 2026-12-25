import type { ResolvedArtifact } from './artifacts.js';
import type { PageDriver } from './browser.js';
import type { CommandRunner } from './command.js';
import type { Task } from './config.js';
import type { WorkspaceFs } from './fs.js';
import type { Logger } from './log.js';
import type { NodeVersionManager } from './nodevm.js';

export type RunnerPaths = {
	srcDir: string;
	outDir: string;
	runsDir: string;
};

export type RunnerDeps = {
	fs: WorkspaceFs;
	runner: CommandRunner;
	nodevm: NodeVersionManager;
	pages: PageDriver;
	paths: RunnerPaths;
	baseEnv: Record<string, string | undefined>;
	log: Logger;
	now: () => number;
	keepRuns: boolean;
};

export type RunContext = {
	deps: RunnerDeps;
	task: Task;
	nodeVersion: string;
	runDir: string;
	env: Record<string, string | undefined>;
	log: Logger;
	artifacts: ResolvedArtifact[];
};
