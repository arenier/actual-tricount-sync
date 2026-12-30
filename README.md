# actual-tricount-sync

Keeps an account of [Actual Budget](https://actualbudget.org) and a [Tricount](https://tricount.com)
in sync, in both directions. A review page shows what is about to be written, on either side, before
anything is.

- What you share in Actual is created in Tricount, and what the others paid is created in Actual.
- The first run links what already exists on both sides instead of duplicating it.
- You can link two operations by hand, or separate two that were linked by mistake.
- The page speaks English and French.

![The review page, with invented operations](docs/review.png)

> [!WARNING]
> Tricount has no public API. This project uses the one of its mobile app, which can change at any
> time. It is affiliated neither with Tricount and bunq, nor with Actual Budget.

## How it works

You need one account in Actual that mirrors your balance in the Tricount: off budget or not, named
`Tricount` by default. A shared expense is recorded by **splitting the bank operation**: your share
goes to its category, the rest is a transfer to that account. Everything is deduced from it:

| In the Tricount account of Actual | In Tricount |
|---|---|
| Part of a split bank operation | Expense of the whole amount, paid by you |
| Transfer to your bank account | Reimbursement you received |
| Transfer from your bank account | The page asks: a reimbursement, or an advance? |
| Plain line with a category | Your share of an expense paid by someone else |

An expense is named after the payee of the bank operation or, without one, after the note of the part
that goes to the Tricount account.

With more than two members, the part you did not pay for is shared equally between the others.

**Tricount is authoritative.** Changes and deletions made there are applied to Actual. The other way
round, operations are created in Tricount but never modified nor deleted. Bank splits and reconciled
lines of Actual are never touched either: the page lists them for you to correct by hand.

## Install

You need a running Actual server and the sharing link of your Tricount.

### With Docker

```bash
curl -fsSLO https://raw.githubusercontent.com/arenier/actual-tricount-sync/main/compose.yaml
curl -fsSL -o .env https://raw.githubusercontent.com/arenier/actual-tricount-sync/main/.env.example
chmod 600 .env
```

Fill in `.env`: every setting is explained there. Then:

```bash
docker compose up -d
```

The page is on <http://localhost:8765>. The browser asks for a password: `APP_PASSWORD`, with any
user name.

### Without Docker

With [Node](https://nodejs.org) 26 or later, and Yarn 4:

```bash
npm install -g @yarnpkg/cli-dist@4
git clone https://github.com/arenier/actual-tricount-sync.git
cd actual-tricount-sync
yarn workspaces focus --production
cp .env.example .env
chmod 600 .env
```

Fill in `.env`, then:

```bash
yarn start
```

The page then only answers to your own computer, and `APP_PASSWORD` is optional.

### On a server

The image is a single container listening on `PORT`, with a health check on `/health`. Three things
to know before exposing it:

- **Serve it over HTTPS**, behind your reverse proxy: the password travels with each request.
- **Run a single instance.** Two confirmations at the same time could create an expense twice.
- **Keep `/data`** on a volume. It holds the identity of this "device" for Tricount, which quickly
  blocks repeated logins.

## Configure

Every setting is an environment variable, described in [`.env.example`](.env.example).

`SYNC_SINCE` matters most: everything before that date is ignored. Pick the day your Tricount
account was last settled, or the day the Tricount was created.

## First run

1. Open the page. Nothing is written until you confirm.
2. Check **Identical on both sides**. A warning points out names that have nothing in common.
3. Look for unticked boxes: they are probable duplicates. Link them to the operation they repeat, or
   tick them to create them anyway.
4. Settle the last section, or leave it for later.
5. Confirm. Both sides are read again first: a line whose amount changed meanwhile is skipped.

The gap at the top tells what is left since the start date; what differs before it is told apart.
Running it again never creates duplicates, even after an interruption.

What is created in Actual has no payee: the Tricount label opens its note. A rule of Actual on
the notes can pick the category.

## Command line

`preview` prints what would be done, `apply` does it all without review. Probable duplicates are left
out: only the page can settle them.

```bash
yarn start preview
```

With Docker:

```bash
docker compose run --rm sync preview
```

## Security

- **The sharing link is a secret.** Whoever has it can read and modify the Tricount. It is never
  printed, not even in error messages.
- **Bank notes never leave Actual.** An operation is named in Tricount after its payee. Without one,
  the note you typed on the part that goes to the Tricount account is used: the other members will
  read it.
- The page refuses to listen beyond your own computer without a password. Attempts are not rate
  limited, so pick a long one.

## Troubleshooting

| Message | What to do |
|---|---|
| Too many requests to Tricount | Wait ten minutes. Make sure `/data` is kept between two runs. |
| Tricount refuses this version of the app | Update this tool. Meanwhile, `TRICOUNT_USER_AGENT` can announce a newer app. |
| This budget was opened by a newer version of Actual | Update this tool: it must be at least as recent as your Actual. |
| This Tricount is in another currency | Amounts are never converted: `CURRENCY` must match, and so must the Actual account. |

Tricount gives times without a time zone, read here as UTC: an expense typed around midnight may be
off by a day.

## Contribute

See [CONTRIBUTING.md](CONTRIBUTING.md). MIT licensed, see [LICENSE](LICENSE).
