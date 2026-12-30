import { runAsReaper } from './reaper';

// Dedicated bundle entry point spawned by `launchReaper`; kept separate so the
// reaper check never runs when the library or CLI bundle is imported.
runAsReaper();
