/** Levenshtein distance over two already-lowercased names. */
const editDistance = (left: string, right: string): number => {
	let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
	for (let row = 1; row <= left.length; row += 1) {
		const current = new Array<number>(right.length + 1);
		current[0] = row;
		for (let column = 1; column <= right.length; column += 1) {
			const cost = left[row - 1] === right[column - 1] ? 0 : 1;
			current[column] = Math.min(
				(previous[column] ?? 0) + 1,
				(current[column - 1] ?? 0) + 1,
				(previous[column - 1] ?? 0) + cost,
			);
		}
		previous = current;
	}
	return previous[right.length] ?? 0;
};

/**
 * Nearest known name for a mistyped one (case-insensitive), or null when
 * nothing is close enough to suggest confidently.
 */
export const suggestName = (
	value: string,
	candidates: readonly string[],
): string | null => {
	const needle = value.toLowerCase();
	let best: { candidate: string; distance: number } | null = null;
	for (const candidate of candidates) {
		const distance = editDistance(needle, candidate.toLowerCase());
		if (best === null || distance < best.distance) {
			best = { candidate, distance };
		}
	}
	if (best === null) {
		return null;
	}
	const threshold = Math.min(
		2,
		Math.max(1, Math.floor(best.candidate.length / 3)),
	);
	return best.distance <= threshold ? best.candidate : null;
};
