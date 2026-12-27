import type { ResolvedPackage } from './artifacts.js';
import type { Transcript } from './assertions.js';
import type { CommandRunner } from './command.js';
import type { Task } from './config.js';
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

export type RunnerPaths = {
	srcDir: string;
	outDir: string;
	runsDir: string;
	pmDir: string;
};

export type RunnerDeps = {
	fs: WorkspaceFs;
	runner: CommandRunner;
	nodevm: NodeVersionManager;
	nodeReleases: NodeReleaseIndex;
	packageManagerVersions: PackageManagerVersionIndex;
	peerVersions: PeerVersionIndex;
	paths: RunnerPaths;
	baseEnv: Record<string, string | undefined>;
	log: Logger;
	now: () => number;
	keepRuns: boolean;
	signal?: AbortSignal;
};

export type RunContext = {
	deps: RunnerDeps;
	task: Task;
	matrix: MatrixValue[];
	transcript: Transcript;
	nodeVersion: string;
	packageManager: ResolvedPackageManager;
	peers: ResolvedPeer[];
	runDir: string;
	env: Record<string, string | undefined>;
	log: Logger;
	packages: ResolvedPackage[];
};
