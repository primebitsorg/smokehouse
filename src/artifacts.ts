import path from 'node:path';

import type { CommandRunner } from './command.js';
import type { PackageSpec } from './config.js';
import type { WorkspaceFs } from './fs.js';

export type PackageIdentity = {
	name: string;
	version: string;
};

export type ResolvedPackage = PackageSpec &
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

export async function resolvePackages(
	runner: CommandRunner,
	fs: WorkspaceFs,
	srcDir: string,
	packages: PackageSpec[],
	env: Record<string, string | undefined>,
): Promise<ResolvedPackage[]> {
	const resolved: ResolvedPackage[] = [];
	const names = new Set<string>();
	for (const spec of packages) {
		const packagePath = path.posix.join(srcDir, spec.file);
		if (!(await fs.exists(packagePath))) {
			throw new Error(`Package tarball not found: ${packagePath}`);
		}
		const identity = await readPackageIdentity(runner, packagePath, env);
		if (names.has(identity.name)) {
			throw new Error(`Duplicate stub package: ${identity.name}`);
		}
		names.add(identity.name);
		resolved.push({ ...spec, ...identity, path: packagePath });
	}
	return resolved;
}

export function mergeStubs(
	globalPackages: ResolvedPackage[],
	taskPackages: ResolvedPackage[],
): ResolvedPackage[] {
	const overrides = new Map(taskPackages.map((pkg) => [pkg.name, pkg]));
	const merged: ResolvedPackage[] = [];
	const used = new Set<string>();
	for (const pkg of globalPackages) {
		const override = overrides.get(pkg.name);
		if (override !== undefined) {
			merged.push(override);
			used.add(override.name);
		} else {
			merged.push(pkg);
		}
	}
	for (const pkg of taskPackages) {
		if (!used.has(pkg.name)) {
			merged.push(pkg);
		}
	}
	return merged;
}
