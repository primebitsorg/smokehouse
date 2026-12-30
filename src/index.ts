// Curated public surface of the smokehouse package. Only the contracts listed
// here (and the types they reference) are part of the programmatic API;
// workspace/session/reaper and CLI internals stay private.

export {
	runSmokehouse,
	type EnvAssignment,
	type RunSmokehouseCommonOptions,
	type RunSmokehouseConfigInput,
	type RunSmokehouseLog,
	type RunSmokehouseOptions,
	type RunSmokehouseResult,
} from './facade';

export {
	DEFAULT_CONTAINER_IMAGE,
	DEFAULT_NODE_VERSION,
	DEFAULT_TIMEOUT_MS,
	LOG_LEVELS,
	defineConfig,
	loadConfig,
	type LogLevel,
	type BackendConfig,
	type ConfigEnvironment,
	type BackendOverride,
	type BackendPolicySpec,
	type ContainerBackendConfig,
	type ContainerCacheConfig,
	type ContainerCachePaths,
	type ContainerEnvironment,
	type ContainerLimits,
	type ContainerMount,
	type ContainerNetwork,
	type ExitCodeExpectation,
	type ExpectExpr,
	type ExpectLeaf,
	type ExpectStream,
	type HostBackendConfig,
	type TaskExpectExpr,
	type MatrixSpec,
	type PackageInstallMode,
	type PackageManagerName,
	type PackageManagerOnIncompatible,
	type PackageManagerSpec,
	type PackageSpec,
	type PeerSpec,
	type RegexSpec,
	type SmokeConfig,
	type SmokeConfigFactory,
	type SmokeConfigInput,
	type StepSpec,
	type Task,
} from './config/config';
export type { ContainerRuntime as ContainerRuntimePreference } from './config/config';
export type { ConfigModuleLoader, ConfigFormat } from './config/configloader';

export { ConfigError } from './system/errors';

export {
	formatSummary,
	runSmoke,
	type FormatSummaryOptions,
	type RunOutcome,
} from './runner/runner';
export type {
	RunFailureInfo,
	RunFailureStep,
	RunStepKind,
} from './runner/failure';
export type {
	RunEndEvent,
	RunLineOptions,
	RunReporter,
	RunReporterOptions,
	StepResultEvent,
} from './runner/reporter';

export {
	createBackendFactory,
	DEFAULT_BACKEND_PREFERENCE,
} from './backends/backendfactory';
export type { BackendFactoryOptions } from './container/containerbackend';
export type {
	BackendAvailability,
	BackendCapabilities,
	BackendExecuteOptions,
	BackendFactory,
	BackendFactoryContext,
	BackendKind,
	BackendPrepareOptions,
	BackendProvenance,
	BackendRuntime,
	RunRequest,
	RunResult,
	RunnerBackend,
} from './backends/backend';
export type {
	ContainerBuildSpec,
	ContainerCreateSpec,
	ContainerExecOptions,
	ContainerMountSpec,
	ContainerOperationOptions,
	ContainerRuntime,
	ContainerRuntimeFactory,
	ContainerRuntimeName,
	ImageInfo,
	RuntimeProbe,
} from './container/containerruntime';

export { SpawnCommandRunner } from './system/command';
export type {
	CommandOptions,
	CommandResult,
	CommandRunner,
	OutputHandler,
	OutputStream,
} from './system/command';
export { createNodeFs } from './system/fs';
export type {
	DirEntry,
	FileStat,
	MkdirOptions,
	WorkspaceFs,
} from './system/fs';
export { createLogger } from './system/log';
export type { Logger } from './system/log';

export type {
	RunDeps,
	RunnerDeps,
	RunnerPaths,
} from './runner/context';
export type { ConfigVariables, ResolvedVariables } from './config/variables';

export { FnmNodeVersionManager } from './toolchain/nodevm';
export type {
	EnsureOptions,
	NodeVersionManager,
} from './toolchain/nodevm';
export { HttpNodeReleaseIndex } from './toolchain/nodeversions';
export type {
	NodeRelease,
	NodeReleaseIndex,
	ResolvedNodeVersion,
} from './toolchain/nodeversions';
export { HttpPackageManagerVersionIndex } from './toolchain/packagemanagers';
export type {
	PackageManagerRegistryName,
	PackageManagerRelease,
	PackageManagerVersionIndex,
	ResolvedPackageManager,
} from './toolchain/packagemanagers';
export { HttpPeerVersionIndex } from './toolchain/peers';
export type { PeerVersionIndex, ResolvedPeer } from './toolchain/peers';
export type { MatrixValue } from './config/matrix';

export {
	createTranscript,
	evaluateExpect,
	normalizeOutput,
} from './config/assertions';
export type {
	AssertionFailure,
	ExpectTarget,
	ExpectTemplateView,
	OutputBuffers,
	Transcript,
} from './config/assertions';

export {
	mergeStubs,
	readPackageIdentity,
	resolvePackages,
} from './system/artifacts';
export type { PackageIdentity, ResolvedPackage } from './system/artifacts';

export { renderConfigSchema } from './cli/schema';
