import packageJson from '../package.json' with { type: 'json' };

/**
 * Package version of the running build, inlined from `package.json` at build
 * time (no filesystem access, no path assumptions).
 */
export const PACKAGE_VERSION: string = packageJson.version;

