// Runs the inline github-script scripts from the workflow and the action the
// way actions/github-script does: an async function body given github,
// context and core. process and setTimeout are passed in too, so a test sets
// the inputs (env) and skips the waits.
const fs = require('node:fs');
const path = require('node:path');
const YAML = require('yaml');

const root = path.join(__dirname, '..');
const AsyncFunction = (async () => {}).constructor;

function load(file, pick) {
  const doc = YAML.parse(fs.readFileSync(path.join(root, file), 'utf8'));
  const script = pick(doc);
  if (typeof script !== 'string') throw new Error(`no script in ${file}`);
  const fn = new AsyncFunction('github', 'context', 'core', 'process', 'setTimeout', script);
  return ({ github, context, core, env }) =>
    fn(github, context, core, { env }, (resolve) => resolve());
}

/// A fake Octokit recording every call. `handlers` maps a call name to its
/// return value, or a function of the call's args (which may throw).
function fakeGithub(handlers = {}) {
  const calls = [];
  const rec = (name) => async (args, extra) => {
    calls.push({ name, args: extra === undefined ? args : { query: args, ...extra } });
    const h = handlers[name];
    if (typeof h === 'function') return h(args);
    return h ?? {};
  };
  return {
    calls,
    names: () => calls.map((c) => c.name),
    call: (name) => calls.find((c) => c.name === name),
    all: (name) => calls.filter((c) => c.name === name),
    graphql: rec('graphql'),
    rest: {
      repos: {
        createCommitStatus: rec('status'),
        compareCommitsWithBasehead: rec('compare'),
      },
      pulls: {
        get: rec('pr'),
        list: rec('list'),
        merge: rec('merge'),
        update: rec('update'),
        requestReviewers: rec('review'),
      },
      issues: {
        createComment: rec('comment'),
        removeLabel: rec('unlabel'),
        addLabels: rec('label'),
        addAssignees: rec('assign'),
      },
      reactions: { createForIssueComment: rec('react') },
      actions: {
        listWorkflowRuns: rec('runs'),
        getWorkflowRun: rec('getRun'),
        createWorkflowDispatch: rec('dispatch'),
      },
    },
  };
}

function fakeCore() {
  const core = { failed: null, warnings: [] };
  core.info = () => {};
  core.warning = (m) => core.warnings.push(m);
  core.setFailed = (m) => { core.failed = m; };
  return core;
}

module.exports = {
  releaseCommand: load('.github/workflows/release-command.yml', (d) => d.jobs.release.steps[0].with.script),
  versionPr: load('version-pr/action.yml', (d) => d.runs.steps[0].with.script),
  fakeGithub,
  fakeCore,
};
