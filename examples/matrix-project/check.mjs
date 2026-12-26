const nodeVersion = process.env.SMOKE_NODE_VERSION;
const packageManager = process.env.SMOKE_PM;
const packageManagerVersion = process.env.SMOKE_PM_VERSION;

if (!nodeVersion || !packageManager || !packageManagerVersion) {
	throw new Error(
		'SMOKE_NODE_VERSION, SMOKE_PM and SMOKE_PM_VERSION must be set',
	);
}

console.log(
	`matrix ok: ${packageManager}@${packageManagerVersion} on node ${nodeVersion}`,
);
