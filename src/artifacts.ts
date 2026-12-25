import path from 'node:path';

import type { CommandRunner } from './command.js';
import type { PackageSpec } from './config.js';
import type { WorkspaceFs } from './fs.js';

export type PackageIdentity = {
	name: string;
	version: string;
};

export type ResolvedArtifact = PackageSpec &
	PackageIdentity & {
		path: string;
	};

const parseIdentity = (source: string, tgzPath: string): PackageIdentity => {
	let manifest: unknown;
	try {
		manifest = JSON.parse(source);
	} catch {
		throw new Error(`Invalid package.json inside ${tgzPath}`);
	}
	if (typeof manifest !== 'object' || manifest === null) {
		throw new Error(`Invalid package.json inside ${tgzPath}`);
	}
	const { name, version } = manifest as { name?: unknown; version?: unknown };
	if (typeof name !== 'string' || name.length === 0) {
		throw new Error(`Missing package name in ${tgzPath}`);
	}
	if (typeof version !== 'string' || version.length === 0) {
		throw new Error(`Missing package version in ${tgzPath}`);
	}
	return { name, version };
};

export async function readPackageIdentity(
	runner: CommandRunner,
	tgzPath: string,
	env: Record<string, string | undefined>,
): Promise<PackageIdentity> {
	const result = await runner.run(
		'tar',
		['-xOzf', tgzPath, 'package/package.json'],
		{ cwd: '/', env },
	);
	if (result.exitCode !== 0) {
		throw new Error(
			`Failed to read package.json from ${tgzPath} (exit code ${result.exitCode})`,
		);
	}
	return parseIdentity(result.stdout, tgzPath);
}

export async function resolveArtifacts(
	runner: CommandRunner,
	fs: WorkspaceFs,
	srcDir: string,
	packages: PackageSpec[],
	env: Record<string, string | undefined>,
): Promise<ResolvedArtifact[]> {
	const artifacts: ResolvedArtifact[] = [];
	for (const spec of packages) {
		const artifactPath = path.posix.join(srcDir, spec.file);
		if (!(await fs.exists(artifactPath))) {
			throw new Error(`Artifact not found: ${artifactPath}`);
		}
		const identity = await readPackageIdentity(runner, artifactPath, env);
		artifacts.push({ ...spec, ...identity, path: artifactPath });
	}
	return artifacts;
}
