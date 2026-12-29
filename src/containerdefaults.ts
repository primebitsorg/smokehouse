// Defaults shared by the manifest normalizer (`config.ts`) and the built-in
// `container` backend (`policy.ts`). Kept in a leaf module so both can read the
// same values without a config <-> policy import cycle.
export const DEFAULT_CONTAINER_IMAGE =
	'ghcr.io/primebitsorg/smokehouse-worker:latest';

export const DEFAULT_CONTAINER_CACHE_PATHS = {
	fnm: '/var/cache/smokehouse/fnm',
	pm: '/var/cache/smokehouse/pm',
	npm: '/var/cache/smokehouse/npm',
	xdg: '/var/cache/smokehouse/xdg',
	browsers: '/var/cache/smokehouse/browsers',
};
