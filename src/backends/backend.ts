import type { ResolvedPackage } from '../system/artifacts';
import type { CommandRunner } from '../system/command';
import type { StepSpec, Task } from '../config/config';
import type { RunDeps } from '../runner/context';
import type { Logger } from '../system/log';
import type { MatrixValue } from '../config/matrix';
import type { ResolvedNodeVersion } from '../toolchain/nodeversions';
import type { ResolvedPackageManager } from '../toolchain/packagemanagers';
import type { ResolvedPeer } from '../toolchain/peers';
import type { EffectiveBackend } from './policy';
import type { ResolvedVariables } from '../config/variables';
import type { RunFailureInfo } from '../runner/failure';
import type { RunReporter } from '../runner/reporter';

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
	/** Structured failure details for the reporter; null when the run passed or was not structured. */
	failure: RunFailureInfo | null;
	provenance: BackendProvenance;
};

export type BackendPrepareOptions = {
	signal?: AbortSignal;
	log: Logger;
};

export type BackendExecuteOptions = {
	signal?: AbortSignal;
	log: Logger;
	/** Output reporter shared by the invocation; backends build a compact one over `log` when omitted. */
	reporter?: RunReporter;
	/**
	 * Pre-formatted run tag prefix (e.g. `[app@node22.20.0]`, padded to a common
	 * width) used for run-scoped log lines when runs can overlap; null for
	 * serial runs.
	 */
	runTag?: string | null;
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
