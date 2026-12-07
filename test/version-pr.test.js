const { test } = require('node:test');
const assert = require('node:assert');
const { versionPr, fakeGithub, fakeCore } = require('./harness.js');

const context = { repo: { owner: 'o', repo: 'r' } };
const env = (over = {}) => ({ PR_NUMBER: '7', FULL_TESTS: 'false', NOTE: '', ASSIGNEE: 'scme0', ...over });
const pr = (over = {}) => ({ number: 7, body: 'changes', draft: false, node_id: 'PR_7', ...over });

test('adds the note, makes it a draft, assigns and requests review', async () => {
  const g = fakeGithub({ pr: { data: pr() } });
  await versionPr({ github: g, context, core: fakeCore(), env: env() });
  const body = g.call('update').args.body;
  assert.ok(body.startsWith('changes\n\n---\n\n'));
  assert.match(body, /Comment `\/release`: this PR merges itself/);
  assert.doesNotMatch(body, /release-tests/);
  assert.match(g.call('graphql').args.query, /convertPullRequestToDraft/);
  assert.deepStrictEqual(g.call('assign').args.assignees, ['scme0']);
  assert.deepStrictEqual(g.call('review').args.reviewers, ['scme0']);
});

test('full tests and an extra note', async () => {
  const g = fakeGithub({ pr: { data: pr() } });
  await versionPr({ github: g, context, core: fakeCore(), env: env({ FULL_TESTS: 'true', NOTE: 'Then run the [checklist](x).' }) });
  const body = g.call('update').args.body;
  assert.match(body, /full test suite runs.*`\/release-tests`/);
  assert.match(body, /only merged that way\.\n\nThen run the \[checklist\]\(x\)\.\n$/);
});

test('already has the note and is a draft: only assigns', async () => {
  const g = fakeGithub({ pr: { data: pr({ draft: true, body: 'x <!-- sm-merlot/.github version-pr --> y' }) } });
  await versionPr({ github: g, context, core: fakeCore(), env: env() });
  assert.deepStrictEqual(g.names(), ['pr', 'assign', 'review']);
});

test('each failure only warns, the rest still run', async () => {
  const boom = () => { throw new Error('boom'); };
  const g = fakeGithub({ pr: { data: pr() }, update: boom, graphql: boom, assign: boom, review: boom });
  const core = fakeCore();
  await versionPr({ github: g, context, core, env: env() });
  assert.strictEqual(core.warnings.length, 4);
  assert.deepStrictEqual(g.names(), ['pr', 'update', 'graphql', 'assign', 'review']);
});
