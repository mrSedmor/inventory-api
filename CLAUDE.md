## Agent skills

### Issue tracker

Issues and specs are local markdown files under `.scratch/<feature-slug>/`. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default roles: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.

## Ticket workflow

After `implement`, set the ticket's `Status:` to `in-review`, leave all changes uncommitted and stop for the user's review. An `in-review` ticket is already implemented: do not pick it up again. For its `code-review` step, review the working tree: `git diff HEAD` plus untracked files.

`implement-spec` needs commits to merge its worktrees, so it may commit locally to its own branches. At the end, set its tickets to `in-review`, not `done`, and do not push. Within that run, an `in-review` ticket no longer blocks other tickets.

Only when the user says the review has passed:

1. Commit all uncommitted changes that belong to the ticket.
2. Set `Status:` to `done` in the ticket's Markdown file and commit that change separately. If all tickets of the feature are now `done`, set `Status:` to `done` in its `spec.md` in the same commit.
3. Push the commits.

Write commit messages in English, in Conventional Commits format, with the ticket's number and name as the scope: `feat(01-register): add registration endpoint`.

## API documentation

A change that adds, changes or removes an endpoint must also update its OpenAPI description: the option `docs` of the route and the `.meta()` of its schemas. Write the texts in Ukrainian with the terms from `GLOSSARY.md`. Describe every `.refine()` rule in `.meta()`, because the document does not get it from the schema. See "Adding an endpoint" in `README.md`.

API tests must build the application with `createCheckedApp` from `src/checked-app.ts`, not with `createApp`. It fails a test if a response differs from its description.

## Specs

Skip the specs of completed features: they are not updated after implementation and go stale. For current behavior, read the code. The spec of a completed feature has `Status: done`. If you add a ticket to a completed feature, set its spec back to `ready-for-agent`.
