import path from 'node:path';

import type { WorkspaceFs } from '../system/fs';
import { PACKAGE_VERSION } from '../version';
import { schemaDirectiveForVersion } from './schemafile';

export const MANIFEST_FILE_NAME = 'smoke.config.yml';

const INIT_MANIFEST_BODY = `# smoke.config.yml — clean-room smoke tests against the exact tarball you publish.
# Reference: https://github.com/primebitsorg/smokehouse#readme

# Node.js versions to test (a version, "lts" for every active LTS line, or "latest").
node: ["lts"]

# Package managers to run each task with.
pm: [npm, pnpm]

# Stub tarballs (npm pack output) installed into every run:
# packages:
#   - smoke/artifacts/my-lib-1.2.3.tgz
#   - file: smoke/artifacts/my-cli-1.0.0.tgz
#     install: global

tasks:
  # Replace with real consumer scenarios: one task per usage path you ship.
  - name: smoke
    # dir: smoke/project        # fixture project copied into each run workspace
    # scripts: [build, test]    # npm run <name> steps before \`run\`
    run:
      - command: node --version
        expect:
          contains: "v"
`;

export const renderStarterManifest = (version: string): string =>
	`${schemaDirectiveForVersion(version)}\n${INIT_MANIFEST_BODY}`;

export const INIT_MANIFEST = renderStarterManifest(PACKAGE_VERSION);

export const writeStarterManifest = async (
	fs: Pick<WorkspaceFs, 'createExclusive' | 'mkdirp'>,
	target: string,
	version: string = PACKAGE_VERSION,
): Promise<boolean> => {
	// `dirname` is `.` for a bare file name; recursive mkdir on an existing
	// directory is a no-op, so this also covers the current directory.
	await fs.mkdirp(path.dirname(target));
	return fs.createExclusive(target, renderStarterManifest(version));
};
