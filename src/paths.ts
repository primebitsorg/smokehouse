import { ConfigError } from './errors.js';
import type { WorkspaceFs } from './fs.js';

export type CreatableDirHint = {
	/** Human label used in the error message (e.g. `output directory`). */
	label: string;
	/** CLI flag that overrides the directory (e.g. `--out`). */
	flag: string;
	/** Environment variable that overrides the directory (e.g. `SMOKE_OUT`). */
	envName: string;
};

/**
 * Create a host directory the runner writes to, failing with a config error
 * that names the path and the inputs that can change it instead of a raw
 * filesystem error (`EACCES`, `ENOTDIR`) with no context.
 */
export const ensureCreatableDir = async (
	fs: WorkspaceFs,
	dir: string,
	hint: CreatableDirHint,
): Promise<void> => {
	try {
		await fs.mkdirp(dir);
	} catch (error) {
		const detail = error instanceof Error ? error.message : String(error);
		throw new ConfigError(
			`cannot create ${hint.label} ${dir}: ${detail} (set ${hint.flag} or ${hint.envName})`,
		);
	}
};
