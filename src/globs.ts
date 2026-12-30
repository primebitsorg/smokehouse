import path from 'node:path';

import picomatch from 'picomatch';

export const DEFAULT_COPY_EXCLUDE: readonly string[] = [
	'node_modules',
	'.git',
	'.hg',
	'.svn',
	'.smokehouse',
];

type CompiledPattern = {
	dirOnly: boolean;
	matches(relativePath: string): boolean;
};

const compilePattern = (pattern: string): CompiledPattern => {
	const dirOnly = pattern.endsWith('/');
	const body = dirOnly ? pattern.slice(0, -1) : pattern;
	const isPath = body.includes('/');
	const matcher = picomatch(body, { dot: true });
	// A trailing globstar also excludes the directory it starts in (`dist/**` matches `dist`).
	const stemMatcher = body.endsWith('/**')
		? picomatch(body.slice(0, -3), { dot: true })
		: null;
	const matches = (relativePath: string): boolean => {
		if (stemMatcher !== null && stemMatcher(relativePath)) {
			return true;
		}
		return isPath
			? matcher(relativePath)
			: matcher(path.posix.basename(relativePath));
	};
	return { dirOnly, matches };
};

export type ExcludeMatcher = (
	relativePath: string,
	isDirectory: boolean,
) => boolean;

/**
 * Compile exclude globs for `dir` copies. Patterns without `/` match a file or
 * directory name at any depth; patterns with `/` match paths relative to the
 * copied dir (`*`/`?` stay within a segment, `**` crosses directories); a
 * trailing `/` restricts the match to directories.
 */
export const createExcludeMatcher = (
	patterns: readonly string[],
): ExcludeMatcher => {
	if (patterns.length === 0) {
		return () => false;
	}
	const compiled = patterns.map(compilePattern);
	return (relativePath, isDirectory) =>
		compiled.some(
			({ dirOnly, matches }) =>
				(!dirOnly || isDirectory) && matches(relativePath),
		);
};
