import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { busiest, close, closeLimitMs, inspect, launch } from './launch';

// The package exports the binary's path; the app's spawnfile is the shell on Windows, where the app is started through one.
const electronBinary = String(createRequire(import.meta.url)('electron'));

test('fails a close that hangs within the limit, attaches what the app was doing, stops the app and removes the profile', async () => {
  const launched = await launch([], undefined, { preload: join(import.meta.dirname, 'quit-blocker.js') });
  const child = launched.app.process();
  // Not the app's processes, so the stop must leave them alone: the app's own binary naming the profile in another way, and another program naming it exactly.
  // Each ends by itself after a minute, so an interrupted run leaves none behind.
  const idle = ['-e', "process.stdout.write('running'); setTimeout(() => undefined, 60_000)", '--'];
  const decoys: ChildProcess[] = [
    ...[`--user-data-dir=${launched.userData}-other`, `--user-data-dir=${launched.userData}/nested`, launched.userData].map((arg) =>
      spawn(electronBinary, [...idle, arg], { stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }),
    ),
    spawn(process.execPath, [...idle, `note --user-data-dir=${launched.userData}`], { stdio: ['ignore', 'pipe', 'ignore'] }),
  ];
  const born = performance.now();
  const lifetimes = new Map<ChildProcess, number>();
  for (const decoy of decoys) decoy.once('exit', () => lifetimes.set(decoy, performance.now() - born));
  const fate = (decoy: ChildProcess): string =>
    decoy.exitCode === null && decoy.signalCode === null
      ? 'alive'
      : `exited with code ${String(decoy.exitCode)}, signal ${String(decoy.signalCode)}, after ${String(Math.round(lifetimes.get(decoy) ?? -1))} ms`;
  await Promise.all(decoys.map((decoy) => new Promise((resolve) => decoy.stdout?.once('data', resolve).once('end', resolve))));
  const before = decoys.map(fate);
  let survived: string[] = [];
  const started = performance.now();
  const error = await close(launched)
    .then(
      () => undefined,
      (reason: unknown) => reason,
    )
    .finally(() => {
      survived = decoys.map(fate);
      for (const decoy of decoys) decoy.kill();
    });
  // Without this, a decoy that never ran would read as one the stop ended.
  expect(before, 'every decoy runs its script before the close').toEqual(['alive', 'alive', 'alive', 'alive']);
  // The collection and the stop add a few seconds at most; a hang past this would also outlast the test timeout.
  expect(performance.now() - started).toBeLessThan(closeLimitMs + 10_000);
  expect(error).toBeInstanceOf(Error);
  expect(String(error)).toContain(`did not close within ${String(closeLimitMs)} ms`);
  // The time of each step tells a slow stop or removal from a slow report.
  const steps = /report taken after \d+ ms, stop took \d+ ms, wait for the close took \d+ ms, removal took \d+ ms \(removed\); stopped by /;
  expect(String(error)).toMatch(steps);
  const attachment = test.info().attachments.find(({ name }) => name === 'close hang');
  const report = attachment?.body?.toString() ?? '';
  expect(report).toMatch(steps);
  expect(report).toContain(`main process ${String(child.pid)}: alive`);
  expect(report).toMatch(/before-quit[\s\S]*window close[\s\S]*window closed[\s\S]*will-quit held/);
  expect(report).toContain('settings.json');
  expect(child.exitCode !== null || child.signalCode !== null).toBe(true);
  expect(survived, 'every decoy is outside the app and outlives its stop').toEqual(['alive', 'alive', 'alive', 'alive']);
  await expect(access(launched.userData)).rejects.toThrow();
});

for (const status of ['failed', 'timedOut'] as const) {
  test(`attaches the state of the app, taken before the close, and keeps the status when the test has ${status}`, async () => {
    const launched = await launch();
    const { pid } = launched.app.process();
    // Another process of the same binary, as a test app left from an earlier test would be; its arguments must not be printed.
    const other = spawn(electronBinary, ['-e', 'setTimeout(() => undefined, 60_000)', '--', `--user-data-dir=${launched.userData}-other`, 'not-for-the-report'], {
      stdio: 'ignore',
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    });
    const info = test.info();
    // Stands in for a failed body, which a passing test cannot have; Playwright sets the final status itself afterwards.
    info.status = status;
    let after: string | undefined;
    await close(launched).finally(() => {
      after = info.status;
      info.status = 'passed';
      other.kill();
    });
    expect(after).toBe(status);
    const report = info.attachments.find(({ name }) => name === 'app at failure')?.body?.toString() ?? '';
    expect(report).toContain(`main process ${String(pid)}: alive`);
    expect(report).not.toContain('before-quit');
    const [own = '', others = ''] = report.slice(report.indexOf('processes of this app')).split('other Electron processes');
    expect(own).toMatch(process.platform === 'win32' ? /not listed on Windows/ : new RegExp(`^\\s+${String(pid)}\\s`, 'm'));
    expect(others).toMatch(process.platform === 'win32' ? /not listed on Windows/ : new RegExp(`^\\s+${String(other.pid)}\\s.*\\ssuite-profile$`, 'm'));
    expect(report).not.toContain('not-for-the-report');
    if (process.platform === 'win32') expect(report).not.toContain('busiest processes');
    else expect(report).toMatch(/^busiest processes of the machine, load average \d+\.\d+ .*:\n( {2}[\d.]+ \d+ \d+ \S+ .*\n){10}main process output/m);
    await expect(access(launched.userData)).rejects.toThrow();
  });
}

test('attaches no app state when the test has passed', async () => {
  const launched = await launch();
  await close(launched);
  expect(test.info().status).toBe('passed');
  expect(test.info().attachments.map(({ name }) => name)).not.toContain('app at failure');
});

const groupMembers = (group: number): number[] =>
  execFileSync('ps', ['-A', '-o', 'pid=,pgid='])
    .toString()
    .split('\n')
    .map((line) => line.trim().split(/\s+/).map(Number))
    .flatMap(([pid, pgid]) => (pgid === group && pid !== undefined ? [pid] : []));
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

test('names the busiest processes of the machine, the busiest first, without their paths and arguments', async () => {
  test.skip(process.platform === 'win32', 'ps exists only on POSIX');
  // Ends by itself after a minute, so an interrupted run leaves none behind.
  const busy = spawn(process.execPath, ['-e', 'const end = Date.now() + 60_000; while (Date.now() < end);', '--', 'not-for-the-report'], { stdio: 'ignore' });
  const line = new RegExp(`^  [\\d.]+ ${String(busy.pid)} ${String(process.pid)} [\\d:-]+ [\\d:.,-]+ [^/]+$`, 'm');
  let list: string[] = [];
  try {
    // The share of a new process grows over its first seconds.
    await expect.poll(async () => (list = await busiest()).join('\n'), { timeout: 20_000 }).toMatch(line);
  } finally {
    busy.kill();
  }
  const shares = list.slice(1).map((text) => Number(text.trim().split(' ')[0]));
  expect(shares).toHaveLength(10);
  expect(shares).toEqual([...shares].sort((a, b) => b - a));
  expect(list.join('\n')).not.toContain('not-for-the-report');
  expect(list.join('\n')).not.toContain(homedir());
});

for (const [fault, script] of [['fails', 'exit 1'], ['hangs', 'exec sleep 60']] as const) {
  test(`says in the report that the processes are not listed when ps ${fault}`, async () => {
    test.skip(process.platform === 'win32', 'ps exists only on POSIX');
    const folder = await mkdtemp(join(tmpdir(), 'framequilt-ps-'));
    await writeFile(join(folder, 'ps'), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
    const path = process.env['PATH'];
    try {
      process.env['PATH'] = `${folder}:${path ?? ''}`;
      const { report } = await inspect(exitedApp(0), join(tmpdir(), 'no-such-profile'), 'exited');
      expect(report).toMatch(/^processes of this app .*:\n {2}not listed, as ps failed/m);
      expect(report).toMatch(/^busiest processes of the machine, load average [\d. ]+: not listed, as ps failed .*\nmain process output/m);
    } finally {
      process.env['PATH'] = path;
      await rm(folder, { recursive: true });
    }
  });
}

// An app whose main process has exited, known only by its old number.
const exitedApp = (pid: number) => ({ process: () => ({ pid, exitCode: 0, signalCode: null, kill: () => true }) });
// A shell that leads its own process group with one child; both end by themselves after a minute.
const groupLeader = () => spawn('sh', ['-c', 'sleep 60 & wait'], { stdio: 'ignore', detached: true });

test('leaves alone a process that holds the number of an app whose main process has exited, and its group', async () => {
  test.skip(process.platform === 'win32', 'process groups and ps exist only on POSIX');
  const holder = groupLeader();
  const pid = holder.pid ?? 0;
  await expect.poll(() => groupMembers(pid).length).toBe(2);
  const members = groupMembers(pid);
  try {
    const { stop } = await inspect(exitedApp(pid), join(tmpdir(), 'no-such-profile'), 'exited');
    await stop();
    // A signal, if one went out, lands at once; half a second covers the reaping.
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(members.filter(alive)).toEqual(members);
  } finally {
    for (const member of members.filter(alive)) process.kill(member, 'SIGKILL');
  }
});

test('stops the processes left in the group of an app whose main process has exited', async () => {
  test.skip(process.platform === 'win32', 'process groups and ps exist only on POSIX');
  const leader = groupLeader();
  const pid = leader.pid ?? 0;
  await expect.poll(() => groupMembers(pid).length).toBe(2);
  const orphans = groupMembers(pid).filter((member) => member !== pid);
  const gone = new Promise((resolve) => leader.once('exit', resolve));
  leader.kill('SIGKILL');
  await gone;
  try {
    const { stop } = await inspect(exitedApp(pid), join(tmpdir(), 'no-such-profile'), 'exited');
    await stop();
    await expect.poll(() => orphans.filter(alive)).toEqual([]);
  } finally {
    for (const orphan of orphans.filter(alive)) process.kill(orphan, 'SIGKILL');
  }
});

// The first never makes a window; the second hangs before Playwright can connect, so only what it printed is known.
for (const [fault, limit, state] of [
  ['never gets ready', /firstWindow: Timeout 30000ms/, /The app did not start[\s\S]*main process \d+: alive[\s\S]*processes of this app[\s\S]*main process output/],
  ['never starts', /launch: Timeout 30000ms/, /Debugger listening on/],
] as const) {
  test(`says what the app was doing, stops it and removes its profile when it ${fault}`, async () => {
    const box = test.info().outputPath('started.json');
    const failure = await launch([], undefined, { preload: join(import.meta.dirname, 'start-breaker.js'), env: { START_FAULT: fault, START_BOX: box } }).then(
      () => 'launched',
      (error: unknown) => String(error),
    );
    expect(failure).toMatch(limit);
    expect(failure).toMatch(state);
    const { pid, profile } = JSON.parse(await readFile(box, 'utf8')) as { pid: number; profile: string };
    await expect.poll(() => (process.platform === 'win32' ? [pid].filter(alive) : groupMembers(pid))).toEqual([]);
    expect(profile).toContain('framequilt-e2e-');
    await expect(access(profile)).rejects.toThrow('ENOENT');
  });
}
