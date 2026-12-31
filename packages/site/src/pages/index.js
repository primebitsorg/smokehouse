import Link from '@docusaurus/Link';
import Layout from '@theme/Layout';
import styles from './index.module.css';

const steps = [
	{ cmd: 'npm install --save-dev smokehouse', note: 'or install globally' },
	{ cmd: 'npx smokehouse init', note: 'starter smoke.config.yml + editor schema' },
	{ cmd: 'npm pack', note: 'the tarball you are about to publish' },
	{ cmd: 'npx smokehouse', note: 'run your examples on every configured target' },
];

const features = [
	{
		title: 'Tests the tarball, not the repo',
		body: 'Installs the exact file npm publish uploads into a fresh consumer project. A file missing from files, a wrong exports condition, a broken bin or an undeclared dependency fails before release.',
	},
	{
		title: 'Smoke tests are examples',
		body: 'Every task is a small runnable consumer scenario — a CLI call, an import, a server, a browser page — so verification doubles as usage documentation that cannot rot.',
	},
	{
		title: 'Ephemeral clean room per run',
		body: 'Fresh workspace, fresh install, deleted afterwards. Nothing leaks between runs or Node.js versions; --keep lets you look inside a workspace.',
	},
	{
		title: 'Real matrix in one invocation',
		body: 'Node versions (lts expands to every active LTS line), npm, pnpm, Yarn 4, peer dependency ranges and your own matrix dimensions, with one summary and one exit code.',
	},
	{
		title: 'Two backends, auto-selected',
		body: 'The host backend needs only fnm; the container backend runs each task in its own ephemeral rootless Podman or Docker container with isolated filesystem, network and processes.',
	},
	{
		title: 'No test framework API',
		body: 'Examples are ordinary projects, scripts, servers and Playwright tests. Nothing is injected into your code; the manifest only says where, what to patch, what to run and what to keep.',
	},
];

const examples = [
	{
		name: 'cli',
		note: 'globally installed CLI (Prettier)',
		href: 'https://github.com/primebitsorg/smokehouse/tree/main/examples/smoke/cli',
	},
	{
		name: 'modules',
		note: 'ESM and CommonJS entries of one package',
		href: 'https://github.com/primebitsorg/smokehouse/tree/main/examples/smoke/modules',
	},
	{
		name: 'typescript',
		note: 'tsc --noEmit plus a tsx program',
		href: 'https://github.com/primebitsorg/smokehouse/tree/main/examples/smoke/typescript',
	},
	{
		name: 'express',
		note: 'a real server plus a separate fetch client',
		href: 'https://github.com/primebitsorg/smokehouse/tree/main/examples/smoke/express',
	},
	{
		name: 'react',
		note: 'React + Vite build tested in Chromium by Playwright',
		href: 'https://github.com/primebitsorg/smokehouse/tree/main/examples/smoke/react',
	},
];

function Hero() {
	return (
		<header className={styles.hero}>
			<div className={`container ${styles.heroContent}`}>
				<p className={styles.brand}>smokehouse</p>
				<h1 className={styles.title}>
					Test the tarball,
					<br />
					not the repo.
				</h1>
				<p className={styles.subtitle}>
					Installs the <strong>packed tarball</strong> — the exact file <code>npm publish</code>{' '}
					uploads — into a fresh consumer project, then runs your examples on every Node.js version,
					package manager, peer range and matrix combination you claim to support.
				</p>
				<div className={styles.actions}>
					<Link className={`button button--lg ${styles.primaryButton}`} to="/docs/getting-started">
						Get started
					</Link>
					<Link className={`button button--lg ${styles.secondaryButton}`} to="/docs/">
						Read the docs
					</Link>
					<Link className={styles.textLink} href="https://github.com/primebitsorg/smokehouse">
						GitHub
					</Link>
				</div>
				<div className={styles.terminal}>
					{steps.map((step) => (
						<div key={step.cmd} className={styles.termRow}>
							<span className={styles.prompt}>$</span>
							<span className={styles.cmd}>{step.cmd}</span>
							<span className={styles.note}># {step.note}</span>
						</div>
					))}
				</div>
			</div>
		</header>
	);
}

function Problem() {
	return (
		<section className={styles.problem}>
			<div className="container">
				<p className={styles.statement}>Your CI tests the repository. Users install the tarball.</p>
				<p className={styles.problemBody}>
					In that gap live the classic “green CI, broken release” bugs: a file missing from{' '}
					<code>files</code>, a wrong <code>exports</code> condition, a broken <code>bin</code>, an
					undeclared dependency hidden by hoisting, a runtime API newer than <code>engines</code>.
				</p>
				<Link className={styles.textLink} to="/docs/philosophy">
					Why smokehouse exists →
				</Link>
			</div>
		</section>
	);
}

function Features() {
	return (
		<section className={styles.section}>
			<div className="container">
				<h2 className={styles.sectionTitle}>Why smokehouse</h2>
				<div className={styles.grid}>
					{features.map((feature) => (
						<article key={feature.title} className={styles.card}>
							<h3>{feature.title}</h3>
							<p>{feature.body}</p>
						</article>
					))}
				</div>
			</div>
		</section>
	);
}

function Examples() {
	return (
		<section className={styles.section}>
			<div className="container">
				<h2 className={styles.sectionTitle}>Examples in the repository</h2>
				<p className={styles.lead}>
					Every example is an ordinary npm project that consumes its stub tarball the way a consumer
					would; each manifest shows which fields declare the scenario.
				</p>
				<div className={styles.exampleGrid}>
					{examples.map((example) => (
						<Link key={example.name} className={styles.exampleCard} href={example.href}>
							<code>{example.name}</code>
							<span>{example.note}</span>
						</Link>
					))}
				</div>
				<p className={styles.more}>
					<Link href="https://github.com/primebitsorg/smokehouse/tree/main/examples">
						Browse all examples on GitHub →
					</Link>
				</p>
			</div>
		</section>
	);
}

function NextSteps() {
	return (
		<section className={styles.section}>
			<div className="container">
				<h2 className={styles.sectionTitle}>Start reading</h2>
				<div className={styles.nextGrid}>
					<Link className={styles.nextCard} to="/docs/getting-started">
						<span>Getting started</span>
						<small>Install, first manifest, first example, first run</small>
					</Link>
					<Link className={styles.nextCard} to="/docs/concepts">
						<span>Concepts</span>
						<small>Stub packages, runs, matrix, backends and isolation</small>
					</Link>
					<Link className={styles.nextCard} to="/docs/reference/manifest">
						<span>Reference</span>
						<small>Manifest fields, expect, environment, CLI, API</small>
					</Link>
					<Link className={styles.nextCard} to="/docs/contributing/">
						<span>Contributing</span>
						<small>Setup, architecture internals, testing, release</small>
					</Link>
				</div>
			</div>
		</section>
	);
}

export default function Home() {
	return (
		<Layout
			title="smokehouse"
			description="Clean-room smoke tests for npm packages before publish"
		>
			<Hero />
			<main>
				<Problem />
				<Features />
				<Examples />
				<NextSteps />
			</main>
		</Layout>
	);
}
