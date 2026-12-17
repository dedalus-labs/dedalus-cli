# Reviewing a generated CLI update

Use this recovery path when the CLI already integrated a downloaded build but
Git still identifies an older generated commit as the common ancestor.
An ordinary merge then reapplies previously reviewed changes, including
deletions of release files. Use the repository's normal merge once both
branches share the newer generated commit.

From the root of a full checkout on the integration branch, fetch the latest
pristine generated branch. Supply the **previous** ZIP identified by
`generation-provenance.json` and the **new** pristine commit. Git must support
`merge-tree --write-tree --merge-base`.

```sh
python3 scripts/merge-generated.py previous.zip <generated-commit>
git diff HEAD <printed-tree>
```

The preview checks the archive digest and Git ancestry. It writes Git objects
only. A genuine overlap with newer generated edits stops the merge. Review
the diff for unexpected removals, including package formats and release files.

After review, repeat with `--commit` to create a two-parent commit without
moving any branch. Check it out on a fresh review branch, then run the
contract and installed-package checks before opening a PR.

```sh
git switch -c review/generated-update <printed-commit>
python3 scripts/check-contract.py
pnpm install --frozen-lockfile --ignore-scripts
pnpm build
pnpm test:package
```

Record the new build provenance with the review. Merge with a merge commit
to preserve the generated parent. Squashing or rebasing loses the ancestry
that makes subsequent regeneration incremental. The helper never pushes,
publishes, or changes the hosted generator configuration.
