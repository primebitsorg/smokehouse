import Layout from '@theme/Layout';

import Button from '../components/landing/Button';
import CodeBlock from '../components/landing/CodeBlock';
import Entry from '../components/landing/Entry';
import Footer from '../components/landing/Footer';
import Grid from '../components/landing/Grid';
import Section, { SectionAccent, SectionLink, SectionRow } from '../components/landing/Section';
import '../components/landing/landing.css';

const REPO = 'https://github.com/primebitsorg/smokehouse';

// Token helpers keep the code samples readable at a glance.
const com = (t) => ({ t, k: 'comment' });
const key = (t) => ({ t, k: 'key' });
const val = (t) => ({ t, k: 'str' });
const prompt = () => ({ t: '$ ', k: 'prompt' });
const txt = (t) => ({ t });

const quickStart = [
	[prompt(), txt('npm install --save-dev smokehouse')],
	[prompt(), txt('npx smokehouse init'), com('      # writes smoke.config.yml')],
	[prompt(), txt('npm pack'), com('                 # → my-lib-1.2.3.tgz')],
	[prompt(), txt('npx smokehouse')],
];

const exampleTree = [
	[txt('.')],
	[txt('├── smoke.config.yml')],
	[txt('└── smoke/')],
	[txt('    ├── artifacts/my-lib-1.2.3.tgz'), com('   # what npm pack produced')],
	[txt('    └── project/'), com('                   # an ordinary npm project')],
	[txt('        ├── package.json')],
	[txt('        └── tests/')],
	[txt('            ├── esm.mjs'), com('            # imports the installed package')],
	[txt('            └── legacy.cjs'), com('         # require()s it')],
];

const manifest = [
	[key('node: '), com('                    # numeric, "lts" (every active LTS line) or "latest"')],
	[val('  - lts')],
	[val('  - 22')],
	[],
	[key('packages: '), com('                # installed into every run')],
	[val('  - smoke/artifacts/my-lib-1.2.3.tgz')],
	[],
	[key('tasks:')],
	[key('  - name: '), val('modules')],
	[key('    dir: '), val('smoke/project'), com('       # copied into a fresh workspace for every run')],
	[key('    scripts: '), com('              # npm run <name> steps, in order')],
	[val('      - esm')],
	[val('      - cjs')],
	[key('    run:')],
	[key('      - command: '), val('node tests/esm.mjs')],
	[key('        expect:')],
	[key('          contains: '), val('"ok"')],
];

const runOutput = [
	[txt('backend: host (auto-selected)')],
	[],
	[txt('==> modules @ node v22.20.0 (Jod) · npm@10.9.2')],
	[txt('  '), prompt(), txt('node tests/esm.mjs')],
	[txt('    │ ok: my-lib works')],
	[val('    ✓ contains "ok"')],
	[val('PASS modules @ node v22.20.0 (Jod) · npm@10.9.2 (0.3s)')],
	[],
	[val('Summary: 1 passed, 0 failed (of 1) in 0.4s')],
];

const catches = [
	{
		title: 'A file missing from the tarball',
		note: 'A template, locale file or WASM binary loaded at runtime works from your repo but breaks in a clean install — the example exercises it against the packed archive.',
	},
	{
		title: 'An exports condition only bundlers forgive',
		note: 'Test runners resolve directories and extensionless imports more permissively than Node; the example runs under the real Node binary.',
	},
	{
		title: 'An undeclared dependency hidden by hoisting',
		note: 'Your repo’s flat node_modules supplies it silently. The fresh workspace installs only what the example declares plus your tarball.',
	},
	{
		title: 'An API newer than your engines claim',
		note: 'node: lts runs the scenario under every active LTS line, so a newer runtime API fails on the versions you claim to support.',
	},
	{
		title: 'A bin that works only from the repo',
		note: 'The example installs the tarball and invokes the command the way a user does — from a fresh workspace, not from your checkout.',
	},
	{
		title: 'Hoisting pnpm and Yarn will not replicate',
		note: 'pm: [npm, pnpm] re-runs the same scenario under strict node_modules layouts, where the undeclared import fails.',
	},
];

const readNext = [
	{
		title: 'Getting started',
		note: 'Install, first manifest, first example, first run.',
		to: '/docs/getting-started',
	},
	{ title: 'Concepts', note: 'Stubs, runs, the matrix, backends and isolation.', to: '/docs/concepts' },
	{ title: 'Manifest reference', note: 'Every field and its default.', to: '/docs/reference/manifest' },
	{ title: 'Examples', note: 'Runnable scenarios in the repository.', href: `${REPO}/tree/main/examples` },
];

function Hero() {
	return (
		<Section
			titleAs="h1"
			hero
			title={
				<>
					Test <SectionAccent>the tarball</SectionAccent> your users will install.
				</>
			}
			lead="Your CI tests the repository. Users install the tarball — and the two don't fail together. smokehouse installs the exact .tgz that npm pack builds into a fresh example project, then runs your install, import and CLI scenarios on every Node.js version and package manager you claim to support — before you publish."
		>
			<SectionRow>
				<Button primary to="/docs/getting-started">
					Get started
				</Button>
				<Button to="/docs/">Read the docs</Button>
				<Button href={REPO}>GitHub</Button>
			</SectionRow>
			<CodeBlock file="terminal" lines={quickStart} />
		</Section>
	);
}

function TheBug() {
	return (
		<Section
			muted
			title="The bug it exists for"
			lead="transly@2.0.0 shipped an ESM entry that imported a dependency's directory subpath. CommonJS allowed it. Bundlers and test-runner resolvers allowed it. Native Node ESM does not. Every test, typecheck and lint passed — a clean install of the published tarball crashed with ERR_UNSUPPORTED_DIR_IMPORT. That class of bug survives green pipelines because your repo's node_modules — hoisted, resolved through permissive loaders — is not what users install."
		>
			<SectionRow trailing>
				<SectionLink to="/docs/philosophy">Why smokehouse exists →</SectionLink>
			</SectionRow>
		</Section>
	);
}

function HowItWorks() {
	return (
		<Section
			title="How it works"
			lead="Copy an example, patch its dependencies with the given tarballs, install, run the example's commands, collect declared artifacts, clean up. An example is an ordinary npm project that consumes your package the way a user would — smokehouse never injects anything into it."
		>
			<CodeBlock file="example project" lines={exampleTree} />
			<CodeBlock file="smoke.config.yml" lines={manifest} />
		</Section>
	);
}

function RunOutput() {
	return (
		<Section
			title="What a run looks like"
			lead="One block per combination of task, Node version and package manager, then a summary. A failed run prints the failing step, the assertion and a transcript: path with the full output."
		>
			<CodeBlock file="npx smokehouse" lines={runOutput} />
		</Section>
	);
}

function WhatItCatches() {
	return (
		<Section title="What it catches">
			<Grid>
				{catches.map((item) => (
					<Entry key={item.title} title={item.title} note={item.note} />
				))}
			</Grid>
		</Section>
	);
}

function ReadNext() {
	return (
		<Section title="Read next">
			<Grid>
				{readNext.map((page) => (
					<Entry key={page.title} link title={page.title} note={page.note} to={page.to} href={page.href} />
				))}
			</Grid>
		</Section>
	);
}

export default function Home() {
	return (
		<Layout
			title="smokehouse"
			description="Clean-room smoke tests for npm packages before publish"
		>
			<div className="landing">
				<main>
					<Hero />
					<TheBug />
					<HowItWorks />
					<RunOutput />
					<WhatItCatches />
					<ReadNext />
				</main>
				<Footer
					note="smokehouse · Apache-2.0"
					link={{ href: REPO, label: 'github.com/primebitsorg/smokehouse' }}
				/>
			</div>
		</Layout>
	);
}
