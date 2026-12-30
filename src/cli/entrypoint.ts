import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const isEntrypointPath = (
	entryArg: string | undefined,
	moduleUrl: string,
	resolveRealPath: (target: string) => string = realpathSync,
): boolean => {
	if (typeof entryArg !== 'string') {
		return false;
	}
	const realPath = (target: string): string => {
		try {
			return resolveRealPath(target);
		} catch {
			return target;
		}
	};
	const modulePath = realPath(fileURLToPath(moduleUrl));
	const entryPath = realPath(entryArg);
	return entryPath === modulePath;
};
