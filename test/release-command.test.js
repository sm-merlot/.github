const { test } = require('node:test');
const assert = require('node:assert');
const { releaseCommand, fakeGithub, fakeCore } = require('./harness.js');

const repo = { owner: 'o', repo: 'r' };
const withTests = { TESTS_WORKFLOW: 'test.yml', DISPATCH: 'release.yml' };
const noTests = { TESTS_WORKFLOW: '', DISPATCH: 'release.yml build.yml' };

const versionPr = (over = {}) => ({
  number: 3, title: 'chore: version packages', draft: true, node_id: 'PR_3', state: 'open',
  head: { sha: 'abc12345', ref: 'changeset-release/main', repo: { full_name: 'o/r' } },
  base: { ref: 'main' },
  labels: [{ name: 'release-pending' }], ...over,
});

const run = (over = {}) => ({
  id: 1, head_sha: 'abc12345', head_branch: 'changeset-release/main', conclusion: 'success',
  status: 'completed', path: '.github/workflows/test.yml',
  html_url: 'https://run/1', created_at: '2026-11-02T10:00:00Z', ...over,
});

const comment = (body, pr = versionPr()) => ({
  repo, eventName: 'issue_comment',
  payload: { issue: { number: pr.number }, comment: { id: 9, body } },
});
const workflowRun = (r = run()) => ({ repo, eventName: 'workflow_run', payload: { workflow_run: r } });

function gh({ pr = versionPr(), aheadBy = 0, newerRun = false, mergeFails = false, dispatchFails = null, started = run() } = {}) {
  return fakeGithub({
    pr: { data: pr },
    list: { data: pr ? [pr] : [] },
    compare: { data: { ahead_by: aheadBy } },
    merge: () => { if (mergeFails) throw new Error('merge blocked'); return {}; },
    dispatch: (a) => { if (a.workflow_id === dispatchFails) throw new Error('nope'); return {}; },
    runs: (a) => ({
      data: {
        workflow_runs: a.event === 'workflow_dispatch' && newerRun
          ? [{ id: 2, created_at: '2026-11-02T10:05:00Z' }]
          : [{ ...started, created_at: new Date(Date.now() + 60_000).toISOString(), status: 'in_progress' }],
      },
    }),
    getRun: { data: started },
  });
}

const go = (g, context, env) => releaseCommand({ github: g, context, core: fakeCore(), env });

// ---- no tests: /release merges straight away

test('no tests: /release readies, squash-merges with the PR number, starts every dispatch workflow', async () => {
  const g = gh();
  await go(g, comment('/release'), noTests);
  assert.strictEqual(g.call('react').args.content, 'rocket');
  assert.match(g.call('graphql').args.query, /markPullRequestReadyForReview/);
  const merge = g.call('merge').args;
  assert.strictEqual(merge.merge_method, 'squash');
  assert.strictEqual(merge.sha, 'abc12345');
  assert.strictEqual(merge.commit_title, 'chore: version packages (#3)');
  assert.deepStrictEqual(g.all('dispatch').map((c) => [c.args.workflow_id, c.args.ref]),
    [['release.yml', 'main'], ['build.yml', 'main']]);
  assert.match(g.call('comment').args.body, /Merged; \*\*release.yml\*\*, \*\*build.yml\*\* are running/);
  assert.ok(!g.names().includes('status'), 'no Full tests status without tests');
  assert.ok(!g.names().includes('label'));
});

test('no tests: main moved on, no merge', async () => {
  const g = gh({ aheadBy: 1 });
  await go(g, comment('/release'), noTests);
  assert.ok(!g.names().includes('merge'));
  assert.match(g.call('comment').args.body, /main moved on \(1 commit this PR/);
});

test('no tests: /release-tests says there is no suite', async () => {
  const g = gh();
  await go(g, comment('/release-tests'), noTests);
  assert.strictEqual(g.call('react').args.content, 'confused');
  assert.match(g.call('comment').args.body, /no full test suite/);
  assert.ok(!g.names().includes('merge'));
});

test('no tests: a dispatch failing still tries the rest, says so, and fails the job', async () => {
  const g = gh({ dispatchFails: 'release.yml' });
  await assert.rejects(go(g, comment('/release'), noTests), /dispatch failed/);
  assert.strictEqual(g.all('dispatch').length, 2);
  assert.match(g.call('comment').args.body, /starting release.yml \(nope\) failed/);
});

test('no tests: workflow_run is ignored', async () => {
  const g = gh();
  await go(g, workflowRun(), noTests);
  assert.deepStrictEqual(g.names(), []);
});

// ---- either mode

test('/release on another PR: confused, explains', async () => {
  const pr = versionPr({ head: { sha: 'x', ref: 'feature/x', repo: { full_name: 'o/r' } } });
  const g = gh({ pr });
  await go(g, comment('/release', pr), withTests);
  assert.strictEqual(g.call('react').args.content, 'confused');
  assert.match(g.call('comment').args.body, /only works on the version packages PR.*\/release-tests/);
  assert.ok(!g.names().includes('dispatch'));
});

test('a fork PR: fails, nothing started', async () => {
  const pr = versionPr({ head: { sha: 'x', ref: 'changeset-release/main', repo: { full_name: 'evil/r' } } });
  const g = gh({ pr });
  const core = fakeCore();
  await releaseCommand({ github: g, context: comment('/release', pr), core, env: noTests });
  assert.match(core.failed, /this repo's branches only/);
  assert.ok(!g.names().includes('merge'));
});

test('/releasefoo and other words: ignored', async () => {
  const g = gh();
  await go(g, comment('/releasex'), noTests);
  assert.deepStrictEqual(g.names(), []);
});

// ---- with tests: /release starts the suite, waits, then merges

test('with tests: /release labels, starts the suite, waits, merges, starts Release', async () => {
  const g = gh();
  await go(g, comment('/release'), withTests);
  assert.deepStrictEqual(g.call('label').args.labels, ['release-pending']);
  assert.deepStrictEqual(g.all('dispatch').map((c) => [c.args.workflow_id, c.args.ref]),
    [['test.yml', 'changeset-release/main'], ['release.yml', 'main']]);
  const statuses = g.all('status').map((c) => c.args.state);
  assert.deepStrictEqual(statuses, ['pending', 'success']);
  assert.strictEqual(g.call('merge').args.sha, 'abc12345');
  assert.match(g.all('comment').at(-1).args.body, /Full test run passed.*Merged; \*\*release.yml\*\* is running/);
});

test('with tests: /release-tests runs the suite, no label, no merge', async () => {
  const pr = versionPr({ labels: [] });
  const g = gh({ pr });
  await go(g, comment('/release-tests', pr), withTests);
  assert.ok(!g.names().includes('label'));
  assert.ok(!g.names().includes('merge'));
  assert.deepStrictEqual(g.all('status').map((c) => c.args.state), ['pending', 'success']);
});

test('with tests: the release-tests label on any PR runs the suite and takes the label off', async () => {
  const pr = versionPr({ head: { sha: 'f00', ref: 'feature/x', repo: { full_name: 'o/r' } }, labels: [] });
  const g = gh({ pr, started: run({ head_branch: 'feature/x', head_sha: 'f00' }) });
  await go(g, { repo, eventName: 'pull_request', payload: { pull_request: { number: 3 } } }, withTests);
  assert.strictEqual(g.call('unlabel').args.name, 'release-tests');
  assert.strictEqual(g.call('dispatch').args.ref, 'feature/x');
  assert.ok(!g.names().includes('merge'));
});

test('with tests: the run never appears', async () => {
  const g = fakeGithub({ pr: { data: versionPr() }, runs: { data: { workflow_runs: [] } } });
  const core = fakeCore();
  await releaseCommand({ github: g, context: comment('/release'), core, env: withTests });
  assert.match(core.failed, /did not appear/);
  assert.ok(!g.names().includes('merge'));
});

// ---- with tests: a finished run (ported from full-tests-done.test.js)

test('finished: not a draft, no ready-for-review call', async () => {
  const g = gh({ pr: versionPr({ draft: false }) });
  await go(g, workflowRun(), withTests);
  assert.ok(!g.names().includes('graphql'));
  assert.ok(g.names().includes('merge'));
});

test('finished: failed run, status failure, label removed, no merge', async () => {
  const g = gh();
  await go(g, workflowRun(run({ conclusion: 'failure' })), withTests);
  assert.strictEqual(g.call('status').args.state, 'failure');
  assert.ok(!g.names().includes('merge'));
  assert.ok(g.names().includes('unlabel'));
  assert.match(g.call('comment').args.body, /failed/);
});

test('finished: cancelled by a newer run, leaves it to that run', async () => {
  const g = gh({ newerRun: true });
  await go(g, workflowRun(run({ conclusion: 'cancelled' })), withTests);
  assert.strictEqual(g.call('status').args.state, 'error');
  assert.deepStrictEqual(g.names(), ['status', 'list', 'runs']);
});

test('finished: cancelled, nothing newer, not released', async () => {
  const g = fakeGithub({ list: { data: [versionPr()] }, runs: { data: { workflow_runs: [] } } });
  await go(g, workflowRun(run({ conclusion: 'cancelled' })), withTests);
  assert.match(g.call('comment').args.body, /was cancelled/);
  assert.ok(!g.names().includes('merge'));
});

test('finished: PR changed while the tests ran, no merge', async () => {
  const g = gh({ pr: versionPr({ head: { sha: 'newer999', ref: 'changeset-release/main', repo: { full_name: 'o/r' } } }) });
  await go(g, workflowRun(), withTests);
  assert.ok(!g.names().includes('merge'));
  assert.match(g.call('comment').args.body, /PR changed while its tests ran/);
});

test('finished: main moved on, no merge', async () => {
  const g = gh({ aheadBy: 2 });
  await go(g, workflowRun(), withTests);
  assert.ok(!g.names().includes('merge'));
  assert.match(g.call('comment').args.body, /main moved on while the tests ran \(2 commits this PR/);
});

test('finished: no release-pending label, status only', async () => {
  const g = gh({ pr: versionPr({ labels: [] }) });
  await go(g, workflowRun(), withTests);
  assert.deepStrictEqual(g.names(), ['status', 'list']);
});

test('finished: not a changeset branch, status only', async () => {
  const g = gh();
  await go(g, workflowRun(run({ head_branch: 'feature/x' })), withTests);
  assert.deepStrictEqual(g.names(), ['status']);
});

test('finished: some other workflow, ignored', async () => {
  const g = gh();
  await go(g, workflowRun(run({ path: '.github/workflows/build.yml' })), withTests);
  assert.deepStrictEqual(g.names(), []);
});

test('finished: merge fails, says so and rethrows, Release not started', async () => {
  const g = gh({ mergeFails: true });
  await assert.rejects(go(g, workflowRun(), withTests), /merge blocked/);
  assert.ok(!g.names().includes('dispatch'));
  assert.match(g.call('comment').args.body, /merging failed: merge blocked/);
});

test('finished: starting Release fails, says so after the merge', async () => {
  const g = gh({ dispatchFails: 'release.yml' });
  await assert.rejects(go(g, workflowRun(), withTests), /dispatch failed/);
  assert.ok(g.names().includes('merge'));
  assert.match(g.call('comment').args.body, /starting release.yml \(nope\) failed/);
});
