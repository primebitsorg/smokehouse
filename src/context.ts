import type { ResolvedPackage } from './artifacts.js';
import type { Transcript } from './assertions.js';
import type { BackendFactory } from './backend.js';
import type { CommandRunner } from './command.js';
import type { Task } from './config.js';
import type { Debug } from './debug.js';
import type { WorkspaceFs } from './fs.js';
import type { Logger } from './log.js';
import type { MatrixValue } from './matrix.js';
import type {
	PackageManagerVersionIndex,
	ResolvedPackageManager,
} from './packagemanagers.js';
import type { PeerVersionIndex, ResolvedPeer } from './peers.js';
import type { NodeReleaseIndex } from './nodeversions.js';
import type { NodeVersionManager } from './nodevm.js';
import type { ConfigVariables, ResolvedVariables } from './variables.js';

export type RunnerPaths = {
	srcDir: string;
	/** Persistent output directory, or null when output is disabled (`--no-output`). */
	outDir: string | null;
	runsDir: string;
	pmDir: string;
};

export type RunDeps = {
	fs: WorkspaceFs;
	nodevm: NodeVersionManager;
	paths: RunnerPaths;
	baseEnv: Record<string, string | undefined>;
	log: Logger;
	keepRuns: boolean;
	signal?: AbortSignal;
	/** Verbose timing logger (`--debug`); no-op when omitted. */
	debug?: Debug;
};

export type RunnerDeps = RunDeps & {
	runner: CommandRunner;
	nodeReleases: NodeReleaseIndex;
	packageManagerVersions: PackageManagerVersionIndex;
	peerVersions: PeerVersionIndex;
	backends: BackendFactory;
	availableParallelism: () => number;
	now: () => number;
	/** Resolved per-task `vars` / forwarded `env` maps (defaults to empty maps). */
	variables?: ConfigVariables;
};

export type RunExecPaths = {
	workDir: string;
	stubsDir: string;
	globalDir: string;
	outDir: string;
	srcDir: string;
};

export type RunPaths = {
	runDir: string;
	workDir: string;
	stubsDir: string;
	logsDir: string;
	/** Host dir collecting this run's artifacts; the throwaway out dir when output is disabled. */
	artifactRoot: string;
	/** True when persistent output is disabled (`--no-output`): skip artifact collection. */
	outputDisabled: boolean;
	exec: RunExecPaths;
};

export type RunContext = {
	deps: RunDeps;
	task: Task;
	matrix: MatrixValue[];
	transcript: Transcript;
	nodeVersion: string;
	nodeCodename: string | null;
	packageManager: ResolvedPackageManager;
	peers: ResolvedPeer[];
	paths: RunPaths;
	env: Record<string, string | undefined>;
	variables: ResolvedVariables;
	log: Logger;
	packages: ResolvedPackage[];
};
