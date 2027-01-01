// Joins truthy class names into one string; keeps BEM composition terse
// without pulling in an extra dependency.
export const cx = (...names: Array<string | false | null | undefined>): string =>
	names.filter(Boolean).join(' ');
