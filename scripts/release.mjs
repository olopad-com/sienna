/**
 * Makes a new version: gives it its number, commits, tags and pushes. The tag starts .github/workflows/release.yml, which tests and packages it
 * on the three systems and puts it in a draft release. Publishing that draft is what brings it to everyone.
 *
 *   npm run release              1.0.0 becomes 1.0.1
 *   npm run release -- minor     1.0.0 becomes 1.1.0
 *   npm run release -- major     1.0.0 becomes 2.0.0
 *   npm run release -- 1.2.3     this one; the first time also the one it has
 *   npm run release -- --try     says what it would do, and changes nothing. After the others: npm run release -- minor --try
 *
 *   node scripts/release.mjs --notes 1.0.1     prints what the release says
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

/** What the changelog says under a heading, or null. */
export function section(changelog, name) {
  const lines = changelog.split('\n');
  const from = lines.findIndex((line) => line.trim() === `## ${name}`);
  if (from < 0) return null;
  const next = lines.findIndex((line, i) => i > from && line.startsWith('## '));
  return lines.slice(from + 1, next < 0 ? undefined : next).join('\n').trim();
}

export function nextVersion(now, wanted) {
  const [major, minor, patch] = now.split('.').map(Number);
  if (wanted === 'major') return `${major + 1}.0.0`;
  if (wanted === 'minor') return `${major}.${minor + 1}.0`;
  if (wanted === 'patch') return `${major}.${minor}.${patch + 1}`;
  if (!/^\d+\.\d+\.\d+$/.test(wanted)) throw new Error(`“${wanted}” is no version. Say patch, minor, major, or one such as 1.2.3.`);
  // Whoever has a newer one would never hear of it.
  const [a, b] = [wanted, now].map((one) => one.split('.').map(Number));
  const differs = a.findIndex((part, i) => part !== b[i]);
  if (differs >= 0 && a[differs] < b[differs]) throw new Error(`${wanted} is older than ${now}.`);
  return wanted;
}

/** The changelog with what was under Next as this version. */
export function named(changelog, version) {
  if (section(changelog, version)) return changelog;
  if (!section(changelog, 'Next')) throw new Error(`CHANGELOG.md says nothing about ${version}. Write what is new under “## Next”, for the people who use Sienna.`);
  return changelog.replace(/^## Next[ \t]*$/m, `## ${version}`);
}

export function notes(version) {
  const said = section(fs.readFileSync('CHANGELOG.md', 'utf8'), version);
  if (!said) throw new Error(`CHANGELOG.md says nothing about ${version}.`);
  return `${said}\n\n${fs.readFileSync('docs/release-notes.md', 'utf8').trim()}\n`;
}

function run(command, ...args) {
  // npm is a script on Windows, and those need a shell. git must not have one: it would take our messages apart.
  const { status } = spawnSync(command, args, { stdio: 'inherit', shell: process.platform === 'win32' && command === 'npm' });
  if (status !== 0) throw new Error(`This went wrong: ${command} ${args.join(' ')}`);
}
function answer(...args) {
  const { status, stdout, stderr } = spawnSync('git', args, { encoding: 'utf8' });
  if (status !== 0) throw new Error(stderr.trim());
  return stdout.trim();
}

function release(wanted, trying) {
  const { version: now } = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  const version = nextVersion(now, wanted);
  const tag = `v${version}`;
  const changelog = named(fs.readFileSync('CHANGELOG.md', 'utf8'), version);

  if (answer('rev-parse', '--abbrev-ref', 'HEAD') !== 'main') throw new Error('A version is made from the branch main.');
  if (answer('status', '--porcelain')) throw new Error('There are changes that are not committed.');
  answer('fetch', '--tags', 'origin', 'main');
  if (answer('rev-list', 'HEAD..origin/main')) throw new Error('GitHub has commits that are not here. Pull them first.');
  if (answer('tag', '--list', tag)) throw new Error(`${tag} was made before.`);

  console.log(`${now === version ? `The version stays ${version}` : `${now} becomes ${version}`}. It says:\n\n${section(changelog, version)}\n`);
  if (trying) return console.log(`Nothing was changed. Without --try, ${tag} is committed, tagged and pushed, and that starts the release on GitHub.`);

  run('npm', 'run', 'check');
  run('npm', 'test');
  fs.writeFileSync('CHANGELOG.md', changelog);
  if (now !== version) run('npm', 'version', version, '--no-git-tag-version');
  if (answer('status', '--porcelain')) {
    run('git', 'add', 'CHANGELOG.md', 'package.json', 'package-lock.json');
    run('git', 'commit', '-m', `Sienna ${version}`);
  }
  run('git', 'tag', '-a', tag, '-m', `Sienna ${version}`);
  run('git', 'push', '--atomic', 'origin', 'main', tag);
  console.log(`\nGitHub is now testing and packaging ${tag}: gh run watch\nThen look at the draft and publish it: gh release view ${tag} --web, or gh release edit ${tag} --draft=false --latest\nWhoever has Sienna gets it from then on.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [first, second] = process.argv.slice(2);
  try {
    if (first === '--notes') process.stdout.write(notes(second ?? ''));
    else release(!first || first === '--try' ? 'patch' : first, [first, second].includes('--try'));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
