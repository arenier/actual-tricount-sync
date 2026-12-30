# Contributing

## Set up

You need Node and Yarn, at the versions pinned in `mise.toml`; [mise](https://mise.jdx.dev) installs
them with `mise install`.

```bash
yarn
git config core.hooksPath .githooks # once: checks the message of each commit
yarn check                         # oxlint, oxfmt, tsrs (types), vitest (unit tests)
yarn playwright install chromium   # once, before the first end-to-end tests
yarn e2e                           # playwright
```

There is no build: Node runs the TypeScript sources as they are. `yarn start` opens the page with the
settings of `.env`.

## Where things live

```
src/
  main.ts            starts the command line
  planning/          what to do: no input or output, no text for the user
    operations.ts      what is read: an Entry in Tricount, a Line in Actual
    matching.ts        which operations are the same, which look alike
    plan.ts            what to write, what waits for the user
    planner.ts         builds the plan
    doubts.ts          creations that look like a duplicate
  adapters/          the outside world: one folder per service, each the only one to talk to it
    tricount/          api.ts holds the protocol, entries.ts translates it
    actual/            budget.ts opens it, account.ts reads and writes, transactions.ts translates
  sync/              reads both sides, plans, applies; the errors meant for the user
  web/               the server: app.ts holds the routes, guards.ts the access
    review/            the review page: the form, the HTML
    assets/            its style and script, sent as they are
  cli/               the commands, and the plan as text
  settings/          the environment, validated once at startup
  i18n/              codes, amounts and dates into text; one catalog per language
e2e/                 the real program, a real Actual server, a real browser
  scenarios/           the tests
  support/             the simulated Tricount and what drives both sides
docker/              the image
```

A unit test sits next to the code it checks: `matching.ts`, `matching.spec.ts`. What several tests share is in
the closest `testing/` folder.

`planning/` depends on nothing. The adapters depend on it, never on each other.

## Rules that protect the user's money

- **Nothing is written without a confirmation**, and what is confirmed is what is written: the key of
  an action carries its amounts, so an action that changed meanwhile is dropped.
- **Running twice creates nothing twice.** The id of an operation created in Tricount derives from
  its Actual line. Never change `NAMESPACE`.
- **Doubt goes to the user.** An ambiguous case becomes a `Pending`, never a guess.
- **Never delete nor modify in Tricount.**
- **The sharing link and the passwords are never shown**, neither in an error nor in a log.
- **Bank notes never reach Tricount**: its other members would read them. Only the payee does, or
  the note typed on the part that feeds the Tricount account.

## Conventions

- **Everything in the repository is in English**, except the French catalog. Text for the user lives
  in `i18n/`, in both languages; the code only knows codes.
- **Names state the intent**, in the words of the domain: an `Entry` is in Tricount, a `Line` is in
  Actual. One word per notion. No `Manager`, `Helper` or `Utils`.
- **Amounts are integers, in cents**, and days are `YYYY-MM-DD` strings.
- **Types are never forced**: no `any`, no `as`, no `!`. What comes from outside goes through a Zod
  schema.
- **A comment says what the code cannot show**: a constraint from outside, a trap. Never a paraphrase
  nor a piece of history.
- **A test comes with every change**, seen failing first. Its name states the outcome:
  `recognizes an interrupted creation`. Unit tests never use the network.
- **Test data is invented.** No real expense, name or link, ever.
- **Versions are pinned exactly**, and GitHub actions to a commit SHA. Renovate moves them monthly.
- **Commits follow [Conventional Commits](https://www.conventionalcommits.org)**, which commitlint
  checks. Pull requests are squashed: the title becomes the commit.

What a tool can check, `yarn check` checks. The CI runs the same commands.

## Release

Run `yarn version <version>`, merge, then push the tag `v<version>`: the CI
publishes the image to `ghcr.io`.
