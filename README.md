# sm-merlot/.github

Shared GitHub Actions for the sm-merlot projects (and scme0's own): one way to
ship a release everywhere.

## Shipping a release

Every project uses [changesets](https://github.com/changesets/changesets). Its
release workflow keeps a **`chore: version packages`** PR open with the pending
changes. That PR is a draft, so it cannot be merged with the button.

To ship, comment **`/release`** on it.

- **Apps** (Stitches, D'habitude, getchops): the full test suite runs on the
  PR first. When it passes on the PR's current commit, the PR merges itself and
  the release workflow tags and builds the new version. If the tests fail, the
  PR changes, or main moves on meanwhile, nothing ships and the PR says why;
  comment `/release` again. Remove the `release-pending` label to call it off.
  `/release-tests` (or the `release-tests` label, on any PR) runs the suite
  without merging.
- **Everything else**: the PR merges straight away and the release workflow
  tags and publishes the new version.

Only people with write access can use the commands, and the GitHub App
`merlot-dispatch`, which comments `/release` for the button in the Dispatch app.

## What is here

| | |
|---|---|
| [`.github/workflows/release-command.yml`](.github/workflows/release-command.yml) | Reusable workflow: handles `/release`, `/release-tests` and the `release-tests` label. |
| [`version-pr/action.yml`](version-pr/action.yml) | Composite action, run after `changesets/action`: keeps the version PR a draft, adds the "To ship" note, assigns it to Scott and requests his review. |

## Using it in a repo

Pin both to a release commit, with the tag in a comment; Renovate moves them.

**1. The release workflow** (the one running `changesets/action` on pushes to
main) gets a `workflow_dispatch` trigger, since `/release` merges with
`GITHUB_TOKEN`, whose pushes start no workflows: `/release` starts it instead.
After `changesets/action`:

```yaml
      - name: Version PR
        if: steps.changesets.outputs.pr-number != ''
        continue-on-error: true # never hold up a release
        uses: sm-merlot/.github/version-pr@<sha> # v1.0.0
        with:
          pr-number: ${{ steps.changesets.outputs.pr-number }}
          full-tests: 'true' # apps only
```

**2. A thin caller**, `.github/workflows/release-command.yml`:

```yaml
name: Release command

on:
  issue_comment:
    types: [created]
  pull_request:
    types: [labeled]
  # Apps only: a full test run started from the Actions page.
  workflow_run:
    workflows: [Tests]
    types: [completed]

permissions:
  actions: write
  contents: write
  issues: write
  pull-requests: write
  statuses: write

jobs:
  release:
    uses: sm-merlot/.github/.github/workflows/release-command.yml@<sha> # v1.0.0
    with:
      tests-workflow: test.yml # apps only; omit to merge straight away
      dispatch: release.yml # workflows to start after the merge, space-separated
```

Inputs: `tests-workflow` (default none), `dispatch` (default `release.yml`),
`runs-on` (default `homelab-1gb`; scme0 repos use `ubuntu-latest`),
`timeout-minutes` (default 90).

Each merge commit is titled `chore: version packages (#N)`; release guards that
check for a passing full run read the PR number from it.

## Developing

The scripts are inline in the YAML, so a caller's pin is exactly what runs (a
reusable workflow cannot check out its own ref). `npm test` runs them from the
YAML against a fake GitHub API.
