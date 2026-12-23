import assert from 'node:assert/strict';
import { test } from 'node:test';
import { looksLikeLog, problemsIn, Problems, readLine } from '../src/ui/reader/levels.ts';

const level = (line: string): string | null => readLine(line).level;
const word = (line: string): string => line.slice(...(readLine(line).word ?? [0, 0]));

test('levels at the start of a line, as many programs write them', () => {
  const lines: Record<string, string[]> = {
    error: [
      '16:12:40 error sync   east hall did not answer', '2026-03-14 16:20:01 ERROR display: no answer', '2026-03-14T16:20:01.123Z ERROR no', '[2026-03-14 16:20:01] ERROR no', '[16:20:01] [worker-1/ERROR]: no', '[16:20:01] [server/ERROR]: no',
      '2026-03-14 16:20:01,123 [main] ERROR com.tide.Clock - late', '2026-03-14 16:20:01,123 - tide.import - CRITICAL - late', 'Mar 14 16:20:01 hall-01 clock[812]: ERROR late', '[ERROR] no', '[error] no', '<error> no', 'ERROR: no', 'ERROR no', 'error: no', 'Error: connect ETIMEDOUT 10.0.4.17:8080',
      'error[E0308]: mismatched types', 'error TS2304: Cannot find name', 'fatal: not a git repository', 'FATAL no', 'panic: runtime error', 'Failed to load the table', 'FAILED tests/test_tide.py::test_drift', 'FAIL src/tide.test.ts', 'npm ERR! code E404', 'npm error code E404',
      'E0314 16:20:01.123456 1 clock.go:21] late', 'E/Clock: late', '{"level":"error","msg":"late"}', '{"time":1773505201,"level":50,"msg":"late"}', 'time=2026-03-14T16:20:01Z level=error msg="late"', 'ts=1 severity=ERROR late', 'Traceback (most recent call last):', 'ValueError: no tide', 'java.lang.NullPointerException: tide', 'TypeError [ERR_INVALID]: no',
      'Uncaught TypeError: x is not a function', "thread 'main' panicked at src/main.rs:4:5:", 'E   assert 8 == 0', '✖ drift stays under a minute (12ms)',
    ],
    warn: ['16:12:31 warn import data', '2026-03-14 16:20:01 WARN  import: old', 'WARNING: old', 'warning: old', '[WARN] old', '(warn) old', 'npm WARN deprecated tide@1', 'npm warn deprecated tide@1', 'W0314 16:20:01.1 1 x.go:2] old', 'WARNING:root:old', '{"level":40,"msg":"old"}', 'level=warning msg=old', '⚠ old tables', 'warning[unused]: tide'],
    info: ['16:12:31 info clock synced', 'INFO:root:ready', '[INFO] ready', '2026-03-14 16:20:01 INFO  display: level', 'info: ready', 'I0314 16:20:01.1 1 x.go:2] ready', 'level=info msg=ready'],
    debug: ['16:12:31 debug render frame', '[DEBUG] x', 'TRACE x', 'verbose: x', 'level=trace msg=x'],
  };
  for (const [wanted, all] of Object.entries(lines)) for (const line of all) assert.equal(level(line), wanted, line);
});

test('does not cry wolf', () => {
  for (const line of [
    '0 errors', '0 errors, 0 warnings', 'error_log = /var/log/tide', 'errors: 0', 'error: 0', 'Failed: 0', 'failed 0, passed 12', 'Error handling is described below', 'error handling', 'Information about tides', 'The error was fixed', 'no error', 'warnings are shown in amber', 'errorCount = 3', 'error-page.html',
    'Information desk: open', 'debugging the clock', 'src/error.ts', 'traces of salt', 'info@harbour.example', '16:12:31 no error found', '16:12:31 display: errors 0', '12 passed, 0 failed', 'trace-id: 12', '    at Socket.onTimeout (src/fetch.ts:48:15)', 'E = mc2', '', '   ', '13:50,5.38,5.31', 'D:\\tides\\error', 'I think so', 'A failure is a lesson',
  ]) assert.equal(level(line), null, line);
});

test('nothing failed, nothing is null: that is no error', () => {
  for (const line of [
    'FAILED 0', 'FAIL 0', 'FAILED 0 of 12', '16:12:31 FAIL 0', '16:12:31 fail 0', 'ERROR 0', 'ERROR SUMMARY: 0 errors from 0 contexts', '✖ 0 problems', '❌ 0 failed', '⚠  0 warnings',
    '  error: null,', 'error: null', 'error: undefined', 'error: false', 'error: none', 'critical: false', 'failed: false,', 'Failed: none', 'warning: null }',
    'C/C++ compiler: gcc 14.2', 'F/W version: 1.2', 'I/O error, dev sda, sector 4', 'W/O a card nothing is kept', 'W: 1920 H: 1080', 'C: 5.38', '10:00:04 brightness level: 50%', 'battery level: 50', 'level: 40', 'errors: 3', '# fail 0', '"error": null,',
  ]) assert.equal(level(line), null, line);
  const answers = "GET /tides 200\n{\n  data: [ { id: 1 } ],\n  error: null,\n  status: 200\n}\n".repeat(3);
  assert.deepEqual(problemsIn(answers), { errors: [], warnings: [] });
});

test('what stands close to that is still an error', () => {
  for (const line of [
    'ERROR no', 'ERROR: no', 'error: no such file or directory', 'error: none of the selected packages contains this feature: tides', 'error: null pointer in the display', 'error: false start of the pump', 'SEVERE: null', '16:12:31 ERROR null', '16:12:31 ERROR 0 of 3 halls answered', '[ERROR] 0 halls answered', 'ERROR 0x80070005: access denied', 'Error: null',
    'ERROR SUMMARY: 3 errors from 1 contexts', 'FAILED 3 tests', 'FAILED (failures=1)', 'FAILED 01-tides.test', '✖ 2 problems (2 errors, 0 warnings)', '❌ east hall', 'Failed: 2', 'E: Unable to locate package tide', 'C: disk full', '{"level":50,"msg":"late"}', '{"time":1,"level": 60}', '{"severity":"ERROR","msg":"late"}',
    'error[E0425]: cannot find value `tide` in this scope', 'error: could not compile `tide` (bin "tide") due to 2 previous errors', "src/tide.ts(3,1): error TS2304: Cannot find name 'tide'.".slice(18), 'npm error code ELIFECYCLE', 'npm ERR! 0 halls', 'FAILED tests/test_tide.py::test_drift - assert 8 == 0', 'E       assert 8 == 0', 'Exception in thread "main" java.lang.IllegalStateException: null', 'ValueError: 0 is not a tide',
  ]) assert.equal(level(line), 'error', line);
  assert.equal(level('{"level":40,"msg":"old"}'), 'warn');
  const trace = 'java.lang.IllegalStateException: null\n\tat com.tide.Clock.main(Clock.java:4)\nCaused by: java.io.IOException: gone\n\t... 1 more\n0 errors\n';
  assert.equal(problemsIn(trace).errors.length, 1);
});

test('says where the time, the word and the message are', () => {
  const line = '2026-03-14 16:20:01 WARN  import: tables are old';
  const seen = readLine(line);
  assert.equal(line.slice(0, seen.time), '2026-03-14 16:20:01');
  assert.equal(word(line), 'WARN');
  assert.equal(line.slice(seen.text), 'import: tables are old');
  assert.equal(word('[16:20:01] [server/ERROR]: no'), 'ERROR');
  assert.equal(word('{"time":1,"level":"error","msg":"late"}'), 'error');
  assert.equal(readLine('16:20:01 the tide turns').time, 8);
  assert.equal(readLine('[   12.345678] usb 1-1: new device').time, 0, 'padding inside the bracket is not a time we know');
});

test('a trace belongs to the error above it, and counts once', () => {
  const text = [
    '16:12:31 info  import using data/2026.csv', '16:12:40 error sync  east hall did not answer', 'Error: connect ETIMEDOUT', '    at Display.connect (src/sync.ts:48:11)', '16:12:45 warn  sync  2 s late', '16:12:50 info  sync  answered',
    'Traceback (most recent call last):', '  File "tide.py", line 3, in <module>', 'ValueError: no tide', 'npm ERR! code 1', 'npm ERR! path /tide', 'done', 'npm ERR! again', '',
  ].join('\n');
  const { errors, warnings } = problemsIn(text);
  assert.deepEqual(errors.map((at) => text.slice(at).split('\n')[0]), ['16:12:40 error sync  east hall did not answer', 'Traceback (most recent call last):', 'npm ERR! again']);
  assert.equal(warnings.length, 1);
  const log = new Problems();
  assert.deepEqual(text.split('\n').slice(0, 6).map((line) => log.next(line).level), ['info', 'error', 'error', 'error', 'warn', 'info']);
});

test('knows a log under another name', () => {
  assert.ok(looksLikeLog('16:00:01 info a\n16:00:02 info b\n16:00:03 warn c\n16:00:04 info d\n'));
  assert.ok(!looksLikeLog('Dear Marta,\n\nthe clock is right again.\n\nError: none that I know of.\nBest wishes\nAnna\n'));
  assert.ok(!looksLikeLog('time,api\n13:50,5.38\n13:58,5.38\n14:06,5.36\n14:10,5.36\n14:15,5.36\n'));
});
