export const DEFAULT_COPY_EXCLUDE: readonly string[] = [
	'node_modules',
	'.git',
	'.hg',
	'.svn',
	'.smokehouse',
];

const REGEX_SPECIAL = new Set([
	'.',
	'+',
	'^',
	'$',
	'{',
	'}',
	'(',
	')',
	'|',
	'[',
	']',
	'\\',
]);

const segmentToRegex = (segment: string): string => {
	let regex = '';
	for (const char of segment) {
		if (char === '*') {
			regex += '[^/]*';
		} else if (char === '?') {
			regex += '[^/]';
		} else {
			regex += REGEX_SPECIAL.has(char) ? `\\${char}` : char;
		}
	}
	return regex;
};

type CompiledPattern = {
	regex: RegExp;
	dirOnly: boolean;
};

const compilePattern = (pattern: string): CompiledPattern => {
	const dirOnly = pattern.endsWith('/');
	const body = dirOnly ? pattern.slice(0, -1) : pattern;
	if (!body.includes('/')) {
		const regex =
			body === '**'
				? /^.*$/
				: new RegExp(`^(?:[^/]+/)*${segmentToRegex(body)}$`);
		return { regex, dirOnly };
	}
	const parts = body.split('/');
	let source = '^';
	parts.forEach((part, index) => {
		const last = index === parts.length - 1;
		if (part === '**') {
			if (last) {
				if (source.endsWith('/')) {
					source = source.slice(0, -1);
				}
				source += source === '^' ? '.*' : '(?:/.*)?';
			} else {
				source += '(?:[^/]+/)*';
			}
			return;
		}
		source += segmentToRegex(part);
		if (!last) {
			source += '/';
		}
	});
	return { regex: new RegExp(`${source}$`), dirOnly };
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
			({ regex, dirOnly }) =>
				(!dirOnly || isDirectory) && regex.test(relativePath),
		);
};
