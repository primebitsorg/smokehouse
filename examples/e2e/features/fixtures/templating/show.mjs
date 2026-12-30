const script = process.argv[2] ?? '<missing>';
console.log(
	`script=${script} shape=${process.env.E2E_SHAPE ?? '<unset>'} global=${process.env.E2E_GLOBAL ?? '<unset>'} task=${process.env.E2E_TASK ?? '<unset>'}`,
);
