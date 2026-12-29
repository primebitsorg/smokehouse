import type { ResolvedPackage } from './artifacts.js';
import type { CommandRunner } from './command.js';
import type { StepSpec, Task } from './config.js';
import type { RunDeps } from './context.js';
import type { Logger } from './log.js';
import type { MatrixValue } from './matrix.js';
import type { ResolvedNodeVersion } from './nodeversions.js';
import type { ResolvedPackageManager } from './packagemanagers.js';
import type { ResolvedPeer } from './peers.js';
import type { EffectiveBackend } from './policy.js';
import type { ResolvedVariables } from './variables.js';

export type BackendKind = 'host' | 'container';
export type BackendRuntime = 'host' | 'podman' | 'docker';

export type BackendAvailability =
	| { available: true }
	| { available: false; reason: string; install: string };

export type BackendCapabilities = {
	kind: BackendKind;
	runtime: BackendRuntime;
	isolatesNetwork: boolean;
	isolatesFilesystem: boolean;
	isolatesProcesses: boolean;
	safeConcurrency: boolean;
	supportsCustomEnvironment: boolean;
	supportsResourceLimits: boolean;
};

export type RunRequest = {
	runSlug: string;
	task: Task;
	matrix: MatrixValue[];
	scripts: StepSpec[];
	run: StepSpec[];
	node: ResolvedNodeVersion;
	packageManager: ResolvedPackageManager;
	peers: ResolvedPeer[];
	packages: ResolvedPackage[];
	timeoutMs: number;
	environmentKey: string;
	variables: ResolvedVariables;
};

export type BackendProvenance = {
	backend: string;
	kind: BackendKind;
	runtime: BackendRuntime;
	configKey: string;
	image?: string;
	imageDigest?: string;
};

export type RunResult = {
	ok: boolean;
	error: string | null;
	provenance: BackendProvenance;
};

export type BackendPrepareOptions = {
	signal?: AbortSignal;
	log: Logger;
};

export type BackendExecuteOptions = {
	signal?: AbortSignal;
	log: Logger;
};

export interface RunnerBackend {
	readonly capabilities: BackendCapabilities;
	checkAvailability(signal?: AbortSignal): Promise<BackendAvailability>;
	prepare(
		runs: readonly RunRequest[],
		options: BackendPrepareOptions,
	): Promise<void>;
	execute(
		request: RunRequest,
		options: BackendExecuteOptions,
	): Promise<RunResult>;
	abort(): Promise<void>;
	dispose(): Promise<void>;
	cleanupStale?(): Promise<void>;
}

export type BackendFactoryContext = RunDeps & {
	runner: CommandRunner;
	now: () => number;
	availableParallelism: () => number;
	defaultTimeoutMs: number;
};

export interface BackendFactory {
	create(
		effective: EffectiveBackend,
		context: BackendFactoryContext,
	): RunnerBackend;
}
