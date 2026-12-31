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

const ideas = [
	{
		title: 'Stub package',
		note: 'The .tgz from npm pack — the exact bytes npm publish will upload. Injected into the example as its dependency; your source tree is never touched, and the example physically cannot import your src/.',
	},
	{
		title: 'Example',
		note: 'An ordinary npm project that consumes your package. npm install && npm test works there without smokehouse — no task API, nothing injected. That is what makes it a test and a showcase at once.',
	},
	{
		title: 'Run',
		note: 'One combination of task, Node version, package manager and peer range, executed in a fresh throwaway workspace: copy the example, inject the tarball, install, run, assert, clean up. Nothing leaks between runs.',
	},
];

const exampleCases = [
	{
		title: 'Libraries — ESM & CJS',
		note: 'Two scripts import and require the installed package under real Node resolution. Users see the correct import for both module worlds.',
		href: `${REPO}/tree/main/examples/smoke/modules`,
	},
	{
		title: 'CLIs and dev tools',
		note: 'The tarball installs globally; the bin runs from PATH with expect: asserting output and exit codes. Users see the exact install-and-run recipe.',
		href: `${REPO}/tree/main/examples/smoke/cli`,
	},
	{
		title: 'Build and lint plugins',
		note: 'The example integrates the plugin into a real build or lint run and asserts the emitted output. Users see a known-good configuration.',
	},
	{
		title: 'TypeScript packages',
		note: 'A consumer project runs tsc --noEmit against the installed tarball, then exercises the runtime with tsx. Users see a setup that works under a realistic tsconfig.',
		href: `${REPO}/tree/main/examples/smoke/typescript`,
	},
	{
		title: 'Servers and API clients',
		note: 'A server boots from the installed package; a second step probes it with fetch. Users see a minimal integration that starts and answers.',
		href: `${REPO}/tree/main/examples/smoke/express`,
	},
	{
		title: 'UI libraries and design systems',
		note: 'A page built with the package opens in Chromium; Playwright asserts the rendered DOM. Users see a demo that really builds and renders.',
		href: `${REPO}/tree/main/examples/smoke/react`,
	},
	{
		title: 'WASM modules',
		note: 'Image codecs, SVG renderers and crypto primitives compiled to WebAssembly: the example instantiates the module on fixture input and asserts the result — across the Node matrix, and in Chromium for the browser path.',
	},
	{
		title: 'Compiler binaries and native addons',
		note: 'Packages whose product is an executable: the example runs the installed bin against a fixture and asserts the output; native addons are exercised on every Node version in the matrix.',
	},
	{
		title: 'AI runtimes and tokenizers',
		note: 'The example loads a fixture model, runs one inference, asserts the output; env templates supply keys for API-backed SDKs. Missing model assets fail in the clean install, not in the wild.',
	},
	{
		title: 'Browser extensions',
		note: 'The example builds the extension from the installed package, loads it into a real Chromium with its own Playwright config, and asserts the content script and background worker on a fixture page.',
	},
];

const alternatives = [
	{
		title: 'Your CI suite',
		note: 'Tests the source tree with devDependencies and a permissive test-runner resolver; the packed artifact is never installed or executed.',
	},
	{
		title: 'npm link, workspaces, file:',
		note: 'Point at the source directory, not the tarball; files filtering and package layout are never applied.',
	},
	{
		title: 'Publishing a prerelease',
		note: 'Tests the real thing — after it is already in the registry. Needs auth, a slow round-trip, an unpublish.',
	},
	{
		title: 'publint, arethetypeswrong',
		note: 'Check static metadata; nothing is installed, imported or run. Keep them — run them as a run: step.',
	},
	{
		title: 'A local registry',
		note: 'Real tarball, plus a daemon and configuration you now own.',
	},
	{
		title: 'A hand-rolled Makefile',
		note: 'Nothing here is impossible by hand; the difference is where in the pipeline it runs and what it can see — and that you keep a harness instead of maintaining one.',
	},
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

function ThreeIdeas() {
	return (
		<Section title="Three ideas" lead="Three small ideas hold the whole model.">
			<Grid>
				{ideas.map((idea) => (
					<Entry key={idea.title} title={idea.title} note={idea.note} />
				))}
			</Grid>
		</Section>
	);
}

function WhatAnExampleCanBe() {
	return (
		<Section
			title="What an example can be"
			lead="Because an example is a real consumer, the same files are an end-to-end test of the shipped tarball and a usage scenario users can copy — and it runs before every release, so it cannot rot."
		>
			<Grid>
				{exampleCases.map((example) => (
					<Entry
						key={example.title}
						link={Boolean(example.href)}
						title={example.title}
						note={example.note}
						href={example.href}
					/>
				))}
			</Grid>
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

function WhyNotJust() {
	return (
		<Section
			title="Why not just…"
			lead="Every alternative below is worth running — and each has a structural blind spot."
		>
			<Grid>
				{alternatives.map((item) => (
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
					<ThreeIdeas />
					<WhatAnExampleCanBe />
					<RunOutput />
					<WhatItCatches />
					<WhyNotJust />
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
