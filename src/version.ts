import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const readTextFile = (manifestPath: string): string =>
	readFileSync(manifestPath, 'utf8');

/**
 * Package version read from the `package.json` next to the module. `src/` in
 * development and the bundled `dist/` both sit one level below the package
 * root, so the same lookup works from the source tree and the published
 * tarball.
 */
export const readPackageVersion = (
	readText: (manifestPath: string) => string = readTextFile,
): string => {
	const manifestPath = path.resolve(
		path.dirname(fileURLToPath(import.meta.url)),
		'../package.json',
	);
	let parsed: unknown;
	try {
		parsed = JSON.parse(readText(manifestPath));
	} catch (error) {
		const reason = error instanceof Error ? error.message : String(error);
		throw new Error(
			`Cannot read the smokehouse version from ${manifestPath}: ${reason}`,
		);
	}
	if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
		throw new Error(`Invalid smokehouse package manifest: ${manifestPath}`);
	}
	const version = (parsed as { version?: unknown }).version;
	if (typeof version !== 'string' || version.length === 0) {
		throw new Error(`Missing "version" in ${manifestPath}`);
	}
	return version;
};
