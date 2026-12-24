/**
 * An invented Claude Code library, for tests, screenshots and trying Sienna
 * without touching your own. Every name and text in it is made up.
 *
 *   npm run sample -- <folder>
 */
import { createHash } from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { folderName, shortScratchpadName } from '../src/core/paths.ts';
import { bell, chartOf, clockFace, displayLog, drift as driftPicture, hall, hour, phone, tideChart } from './sample-pictures.ts';

export interface Sample {
  root: string;
  home: string;
  configDir: string;
  temp: string;
  code: (name: string) => string;
  env: Record<string, string>;
}

/** `task` is what the step ran in the background; `saved` the file its long answer went to. */
type Turn = [who: 'you' | 'claude' | 'tool', text: string, result?: string, more?: { task?: string; saved?: string; failed?: boolean }];

const DAY = 86_400_000;
const NOW = Date.parse('2026-03-14T16:20:00Z');
const sessionIdFor = (name: string): string => createHash('md5').update(name).digest('hex').replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12})$/, '$1-$2-4$3-8$4-$5');

function transcript(sessionId: string, cwd: string, title: string, at: number, turns: Turn[]): string {
  const lines: object[] = [];
  let parentUuid: string | null = null;
  let step = 0;
  const add = (record: object): void => {
    const uuid = sessionIdFor(`${sessionId}${step}`);
    lines.push({ parentUuid, isSidechain: false, ...record, uuid, timestamp: new Date(at + step++ * 45_000).toISOString(), cwd, sessionId, version: '2.1.355', gitBranch: 'main' });
    parentUuid = uuid;
  };
  for (const [who, text, result, more = {}] of turns) {
    if (who === 'you') add({ type: 'user', message: { role: 'user', content: text } });
    else if (who === 'claude') add({ type: 'assistant', message: { id: `msg_${step}`, role: 'assistant', content: [{ type: 'text', text }] } });
    else {
      const [name = '', description = '', what = ''] = text.split('|');
      const input = name === 'Bash' ? { command: what || description, description } : { file_path: path.join(cwd, what) };
      const id = `toolu_${sessionId.slice(0, 8)}_${step}`;
      add({ type: 'assistant', message: { id: `msg_${step}`, role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
      const answer = more.saved ? `Output too large (61 KB). Full output saved to: ${path.join(path.dirname(cwd), sessionId, 'tool-results', more.saved)}\n\nPreview:\n${result ?? ''}` : (result ?? '');
      add({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: answer, ...(more.failed ? { is_error: true } : {}) }] }, ...(more.task ? { toolUseResult: { stdout: '', stderr: '', backgroundTaskId: more.task } } : {}) });
    }
  }
  lines.push({ type: 'ai-title', aiTitle: title, sessionId }, { type: 'bridge-session', sessionId, bridgeSessionId: `session_${sessionId.slice(0, 8)}`, lastSequenceNum: 3 });
  return `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`;
}

const note = (name: string, description: string, type: string, body: string): string => `---\nname: ${name}\ndescription: ${description}\nmetadata:\n  type: ${type}\n---\n\n${body}\n`;

export async function makeSample(root: string): Promise<Sample> {
  const home = path.join(root, 'home', 'anna');
  const configDir = path.join(home, '.claude');
  const temp = path.join(root, 'temp');
  const code = (name: string): string => path.join(home, 'code', name);
  const tempRoot = path.join(temp, process.getuid ? `claude-${process.getuid()}` : 'claude');
  const write = async (file: string, content: string | Buffer, at = NOW): Promise<void> => {
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await fsp.writeFile(file, content);
    await fsp.utimes(file, new Date(at), new Date(at));
  };
  const project = (folder: string): string => path.join(configDir, 'projects', folderName(folder));
  const memory = async (folder: string, notes: [file: string, title: string, hook: string, type: string, body: string, daysAgo: number][]): Promise<void> => {
    for (const [file, , hook, type, body, ago] of notes) await write(path.join(project(folder), 'memory', file), note(file.replace('.md', ''), hook, type, body), NOW - ago * DAY);
    await write(path.join(project(folder), 'memory', 'MEMORY.md'), `${notes.map(([file, title, hook]) => `- [${title}](${file}) — ${hook}`).join('\n')}\n`, NOW - (notes[0]?.[5] ?? 0) * DAY);
  };
  const talk = async (folder: string, name: string, title: string, daysAgo: number, turns: Turn[]): Promise<string> => {
    const id = sessionIdFor(name);
    const at = NOW - daysAgo * DAY;
    await write(path.join(project(folder), `${id}.jsonl`), transcript(id, folder, title, at, turns), at + 3_000_000);
    return id;
  };
  const scratch = (folder: string, id: string, file: string, content: string | Buffer, at = NOW): Promise<void> => write(path.join(tempRoot, folderName(folder), id, 'scratchpad', file), content, at);

  // The renamed project: its folder is now called harbour-clock.
  const tide = code('tide-clock');
  await memory(tide, [
    ['tide-tables-source.md', 'Tide tables come from the harbour office', 'The CSV is exact, the public API rounds to 10 minutes', 'project', `The public API rounds to 10 minutes. The harbour office CSV is exact, so the importer in \`${tide}/src/import.ts\` uses it and falls back to the API only when the file is older than a year.\n\n**Why:** in March the clock was 8 minutes late at spring tide, and the visitor centre noticed.\n\n**How to apply:** never replace the CSV importer with the API client, even if it looks simpler. See [[drift-at-spring-tide]].`, 1],
    ['read-from-six-metres.md', 'Visitors read it from 6 metres', 'Minimum digit height and contrast for the hall', 'project', 'The screen hangs above the entrance. Digits are at least 90 px high, and the contrast is checked in daylight.\n\n| Element | Smallest size |\n| --- | --- |\n| Next high tide | 90 px |\n| Countdown | 64 px |\n| Date | 32 px |', 4],
    ['deploy-before-nine.md', 'Deploy only before 9:00', 'The centre opens at 9:30 and a restart blanks the screen', 'feedback', 'A deploy restarts the display for about a minute.\n\n**How to apply:** offer to prepare the release in the afternoon, then deploy the next morning.', 8],
    ['who-signs-off.md', 'Marta signs off the design', 'By email, with a photo of the real screen', 'reference', 'Send Marta a photo taken in the hall, not a screenshot. She answers within a day.', 12],
    ['drift-at-spring-tide.md', 'Test at spring tide', 'Drift only shows above 5 m', 'project', 'The rounding error is only visible when the range is above 5 m. Use the week of 2 March as the test case.', 16],
    ['old-clock-live.md', 'The old clock is still live', 'Do not reuse its hostname', 'project', 'The previous version still runs in the east hall until the summer.', 21],
  ]);
  const drift = await talk(tide, 'drift', 'Fix the spring tide drift', 1, [
    ['you', 'The clock was 8 minutes late this morning. Can you find out why?'],
    ['claude', 'I’ll compare what the clock showed with the published tables for the same day.'],
    ['tool', 'Read|Read the importer|src/import.ts', 'export async function importTides(year: number) {\n  return fetchTides(year);\n}'],
    ['tool', 'Bash|Compare both sources for 9 March|node check/compare.mjs --day 2026-03-09 --sources api,harbour-office', 'high tide   api 13:50   harbour office 13:58\nlow tide    api 20:10   harbour office 20:09'],
    ['claude', 'Found it. The public API **rounds to 10 minutes**, so I compared it with the harbour office CSV:\n\n| | API | Harbour office |\n| --- | --- | --- |\n| High tide | 13:50 | 13:58 |\n| Low tide | 20:10 | 20:09 |\n\nThe error only shows at spring tide, when the curve is steepest. I suggest importing the CSV and keeping the API as a fallback.'],
    ['you', 'Do that, and draw me both curves so I can show Marta.'],
    ['tool', 'Write|Save the chart|chart.svg', 'Saved'],
    ['tool', 'Bash|Download the tables of the harbour office|curl -s https://harbour-office.example/tides/2026.csv | head -400', 'date,high,low', { saved: 'b4tables1.txt' }],
    ['tool', 'Bash|Check the drawing|npx svg-lint chart.svg', 'chart.svg:1: no title for screen readers', { failed: true }],
    ['tool', 'Bash|Watch the display for an hour|timeout 3600 node src/display.ts --log', 'Command running in background with ID: bw7display', { task: 'bw7display' }],
    ['claude', 'Done. The importer reads the CSV first, and the chart with both curves is in the scratchpad.'],
  ]);
  await talk(tide, 'import-year', 'Import a year of tide tables', 5, [
    ['you', 'Import the 2026 tables. The file from the harbour office is in data/.'],
    ['tool', 'Read|Read the table|data/2026.csv', 'date,high,low\n2026-01-01,05:12,11:31'],
    ['claude', 'All 1,411 tides of 2026 are imported. Two rows had the clock change applied twice, and I corrected them.'],
  ]);
  await talk(tide, 'digits', 'Make the digits readable from the door', 9, [['you', 'Nobody can read the time from the door.'], ['claude', 'The digits are 48 px. At 6 metres they need to be at least 90 px, so I raised them and shortened the label.']]);
  await scratch(tide, drift, 'spring-tide.svg', tideChart('#5fb3c8', 'Harbour office, 9 March'), NOW - DAY);
  await scratch(tide, drift, 'spring-tide-api.svg', tideChart('#d9a441', 'Public API, 9 March'), NOW - DAY - 60_000);
  await scratch(tide, drift, 'clock-face-day.svg', clockFace('#f3efe6', '#1d2b36'), NOW - DAY - 120_000);
  await scratch(tide, drift, 'clock-face-night.svg', clockFace('#0f1a22', '#e8eef1'), NOW - DAY - 180_000);
  await scratch(tide, drift, 'compare.csv', 'time,api,harbour_office\n13:50,5.38,5.31\n13:58,5.38,5.41\n14:06,5.36,5.38\n', NOW - DAY - 240_000);
  await scratch(tide, drift, 'notes-for-marta.md', '# Before and after\n\nThe clock now follows the harbour office tables. The difference at spring tide went from **8 minutes** to under **one**.\n', NOW - DAY - 300_000);
  await scratch(tide, drift, 'check/node_modules/left-pad/index.js', 'module.exports = 1;\n', NOW - DAY);
  await scratch(tide, drift, 'check/drift.ts', `import { readFile } from 'node:fs/promises';\n\n/** Minutes between what the clock shows and what the harbour office says. */\nexport async function drift(day: string): Promise<number> {\n  const rows = (await readFile(\`data/\${day}.csv\`, 'utf8')).split('\\n').slice(1);\n  const [shown = 0, real = 0] = rows.map((row) => Number(row.split(',')[1]));\n  if (Number.isNaN(shown)) throw new Error(\`No tide on \${day}\`); // The file is empty on 29 February.\n  return Math.abs(shown - real);\n}\n`, NOW - DAY - 30_000);
  await scratch(tide, drift, 'check/result.json', '{\n  "day": "2026-03-09",\n  "drift": 8,\n  "passed": false\n}\n', NOW - DAY - 20_000);
  for (let i = 0; i < 24; i++) await scratch(tide, drift, `frames/hour-${String(i).padStart(2, '0')}.svg`, hour(i), NOW - DAY - 900_000 + i * 1000);
  await scratch(tide, drift, 'hall-display.svg', hall, NOW - DAY - 200_000);
  await scratch(tide, drift, 'phone.svg', phone, NOW - DAY - 210_000);
  await scratch(tide, drift, 'drift-by-hour.png', driftPicture(), NOW - DAY - 220_000);
  await scratch(tide, drift, 'tide-bell.wav', bell(), NOW - DAY - 230_000);
  await scratch(tide, drift, 'a-day.webm', await fsp.readFile(new URL('./sample-day.webm', import.meta.url)), NOW - DAY - 235_000);
  await write(path.join(tempRoot, folderName(tide), drift, 'tasks', 'bw7display.output'), displayLog(1200, NOW - DAY - 8_400_000), NOW - DAY + 60_000);
  await write(path.join(project(tide), drift, 'tool-results', 'b4tables1.txt'), `date,high,low\n${Array.from({ length: 365 }, (_, i) => `2026-${String(1 + Math.floor(i / 31)).padStart(2, '0')}-${String(1 + (i % 31)).padStart(2, '0')},05:${String(i % 60).padStart(2, '0')},11:${String((i * 7) % 60).padStart(2, '0')}`).join('\n')}\n`, NOW - DAY);
  for (const file of ['src/import.ts', 'data/2026.csv', 'chart.svg', 'package.json']) await write(path.join(code('harbour-clock'), file), '\n');
  // Folders below a project are filed on their own.
  await talk(path.join(tide, 'kiosk'), 'kiosk', 'Lock the kiosk browser', 11, [['you', 'Visitors keep closing the browser.'], ['claude', 'Kiosk mode is on, and the close shortcut is disabled.']]);
  await fsp.mkdir(path.join(code('harbour-clock'), 'kiosk'), { recursive: true });

  const harbour = code('harbour-map');
  await memory(harbour, [
    ['buoys-contact.md', 'Who to ask about buoys', 'Call the harbour office before noon', 'reference', 'The harbour office answers the phone from 8 to 12. Ask for the charts desk.', 2],
    ['chart-licence.md', 'The sea chart may not be redistributed', 'Show it, never export it', 'project', 'The licence covers display on our own site. The download button must stay off.', 6],
    ['plain-labels.md', 'Labels in plain words', 'Say “shallow at low tide”, not “drying height”', 'feedback', 'Most visitors are not sailors.', 10],
  ]);
  const moorings = await talk(harbour, 'moorings', 'Map the old moorings', 0, [['you', 'Add the moorings from the 1962 scan.'], ['claude', 'I matched the scan sent by the harbour office to today’s coordinates. 31 of 34 moorings are placed, three need your eye.']]);
  await write(path.join(tempRoot, 's', shortScratchpadName(moorings), 'scratchpad', 'moorings-1962.svg'), chartOf('#d9cfb4', '#b9a77c', 31), NOW - 7_200_000);
  await write(path.join(tempRoot, 's', shortScratchpadName(moorings), 'scratchpad', 'moorings-today.svg'), chartOf('#2c6173', '#e7e0cf', 34), NOW - 7_150_000);
  await write(path.join(tempRoot, 's', shortScratchpadName(moorings), 'scratchpad', 'unplaced.json'), '[\n  { "id": 7, "reason": "outside the chart" },\n  { "id": 19, "reason": "two candidates" }\n]\n', NOW - 7_100_000);

  const orchard = path.join(home, 'work', 'orchard-api');
  await memory(orchard, [['harvest-week.md', 'No releases in harvest week', 'The pickers use it from 5:00', 'project', 'Harvest is the last week of September.', 3], ['units.md', 'Weights are in kilograms, always', 'The old export used crates', 'feedback', 'One crate is 18 kg.', 14]]);
  await talk(orchard, 'crates', 'Replace crates with kilograms', 3, [['you', 'Finish the unit change.'], ['claude', 'Every endpoint now returns kilograms. The crate field is gone from the schema.']]);

  const app = code('field-app');
  await memory(app, [['offline-first.md', 'It has to work without a signal', 'Half the fields have none', 'project', 'Save on the phone first, send later.', 2], ['photo-size.md', 'Photos at 1600 px', 'Larger ones never finish uploading', 'project', 'Resize before saving.', 7]]);
  await talk(app, 'offline', 'Queue photos while offline', 2, [['you', 'Photos vanish when the signal drops.'], ['claude', 'They are now queued on the phone and sent when it reconnects.']]);
  const notes = code('field-notes');
  await fsp.mkdir(project(notes), { recursive: true });
  await fsp.symlink(path.join(project(app), 'memory'), path.join(project(notes), 'memory'), process.platform === 'win32' ? 'junction' : 'dir');

  const small: [string, string, string, number, string?][] = [
    ['paper-boats', 'Fold steps as pictures', 'Children can’t read yet', 7], ['night-bus', 'Times after midnight belong to the day before', 'The timetable says so', 35], ['postcards', 'Anna prints at home, on A4', 'The printer leaves a white border of 4 mm', 60, 'user'],
  ];
  for (const [name, title, hook, ago, type = 'project'] of small) {
    await memory(code(name), [[`${name}.md`, title, hook, type, `${hook}.`, ago]]);
    await talk(code(name), name, `Start ${name.replace('-', ' ')}`, ago, [['you', `Let’s start ${name.replace('-', ' ')}.`], ['claude', 'The first version is running.']]);
  }
  for (const folder of [harbour, orchard, app, notes, ...small.map(([name]) => code(name))]) await fsp.mkdir(folder, { recursive: true });

  await write(path.join(configDir, 'CLAUDE.md'), '# My rules\n\nPlain words. Small changes.\n');
  await write(path.join(configDir, 'settings.json'), '{\n  "cleanupPeriodDays": 365\n}\n');
  await write(path.join(configDir, '.credentials.json'), '{"secret":"never-in-a-backup"}\n');
  await write(path.join(configDir, 'history.jsonl'), `${JSON.stringify({ display: 'why is it late', timestamp: NOW, project: tide })}\n${JSON.stringify({ display: 'add moorings', timestamp: NOW, project: harbour })}\n`);
  const settings = (extra: object = {}): object => ({ allowedTools: [], mcpServers: {}, enabledMcpjsonServers: [], hasTrustDialogAccepted: true, ...extra });
  await write(path.join(configDir, '.claude.json'), JSON.stringify({
    numStartups: 41, oauthAccount: { emailAddress: 'never-in-a-backup' },
    projects: { [tide]: settings({ allowedTools: ['Bash(npm test)'], mcpServers: { tides: { command: 'tides-mcp' } } }), [harbour]: settings(), [orchard]: settings(), [app]: settings(), [notes]: settings() },
    githubRepoPaths: { 'anna/tide-clock': [tide] },
  }, null, 2));
  return { root, home, configDir, temp, code, env: { HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: configDir, CLAUDE_CODE_TMPDIR: temp } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = path.resolve(process.argv[2] ?? 'sample-library');
  if (await fsp.stat(root).catch(() => null)) throw new Error(`${root} already exists. Choose a folder that does not.`);
  const sample = await makeSample(root);
  console.log(`Sample library made. Start Sienna with:\n${Object.entries(sample.env).map(([key, value]) => `${key}="${value}"`).join(' ')} npm start`);
}
