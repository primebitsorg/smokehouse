// Paths and path rules for task containers.
//
// Nothing lives in the filesystem root: per-run scratch state is under `/tmp`
// (the UNIX idiom for ephemeral data) and persistent caches are under
// `/var/cache` (FHS cache location).
export const CONTAINER_WORKSPACE_ROOT = '/tmp/smokehouse';
export const CONTAINER_WORK_DIR = `${CONTAINER_WORKSPACE_ROOT}/work`;
export const CONTAINER_STUBS_DIR = `${CONTAINER_WORKSPACE_ROOT}/stubs`;
export const CONTAINER_GLOBAL_DIR = `${CONTAINER_WORKSPACE_ROOT}/global`;
export const CONTAINER_OUT_DIR = `${CONTAINER_WORKSPACE_ROOT}/out`;
export const CONTAINER_HOME_DIR = `${CONTAINER_WORKSPACE_ROOT}/home`;
export const CONTAINER_SRC_DIR = CONTAINER_WORK_DIR;
export const CONTAINER_TMP_DIR = '/tmp';
export const CONTAINER_PATH_FALLBACK =
	'/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';

// Top-level directories user-supplied container paths (`cache.paths`,
// `mounts[].path`) may live under.
export const IDIOMATIC_CONTAINER_ROOTS = new Set([
	'tmp',
	'var',
	'home',
	'root',
	'srv',
	'mnt',
	'opt',
	'etc',
	'usr',
	'run',
]);

export const normalizeContainerPath = (value: string): string => {
	const trimmed = value.replace(/\/+$/, '');
	return trimmed.length === 0 ? '/' : trimmed;
};

export const containerPathsOverlap = (left: string, right: string): boolean => {
	const a = normalizeContainerPath(left);
	const b = normalizeContainerPath(right);
	if (a === b) {
		return true;
	}
	return a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
};

export const isIdiomaticContainerPath = (value: string): boolean => {
	const normalized = normalizeContainerPath(value);
	if (normalized === '/') {
		return false;
	}
	const root = normalized.slice(1).split('/')[0];
	return root !== undefined && IDIOMATIC_CONTAINER_ROOTS.has(root);
};

export const isReservedContainerPath = (value: string): boolean =>
	containerPathsOverlap(value, CONTAINER_WORKSPACE_ROOT);
