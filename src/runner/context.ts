import type { ResolvedPackage } from '../system/artifacts';
import type { Transcript } from '../config/assertions';
import type { BackendFactory } from '../backends/backend';
import type { CommandRunner } from '../system/command';
import type { Task } from '../config/config';
import type { Debug } from '../system/debug';
import type { WorkspaceFs } from '../system/fs';
import type { Logger } from '../system/log';
import type { MatrixValue } from '../config/matrix';
import type {
	PackageManagerVersionIndex,
	ResolvedPackageManager,
} from '../toolchain/packagemanagers';
import type { PeerVersionIndex, ResolvedPeer } from '../toolchain/peers';
import type { NodeReleaseIndex } from '../toolchain/nodeversions';
import type { NodeVersionManager } from '../toolchain/nodevm';
import type { ConfigVariables, ResolvedVariables } from '../config/variables';
import type { LogLevel } from '../config/config';
import type { RunReporter } from './reporter';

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
	/** Manifest file the runs came from; null/omitted when unknown (inline config). */
	configPath?: string | null;
	/** CLI flag / `SMOKE_LOG` run-log override; null/omitted falls back to the manifest. */
	logLevel?: LogLevel | null;
	/** Manifest global `log:` level (default `compact`). */
	configLogLevel?: LogLevel;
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
	/** Output reporter; a compact plain reporter over `log` is built when omitted. */
	reporter?: RunReporter;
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
	reporter: RunReporter;
	/** Pre-formatted run tag prefix (`[task@node22.20.0]`, padded) when runs can overlap; null for serial runs. */
	runTag: string | null;
	/** Effective run-log level for this run (header, result line, install steps). */
	logLevel: LogLevel;
	/** Level for the run frame and task-level checks: `compact` when a quiet run escalates a step. */
	frameLogLevel: LogLevel;
	packages: ResolvedPackage[];
};
