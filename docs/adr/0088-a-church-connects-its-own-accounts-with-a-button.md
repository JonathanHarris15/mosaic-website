# ADR 0088 — A church connects its own accounts with a button

**Status:** Accepted
**Date:** 2026-12-10
**Tickets:** MOS-28 (QuickBooks), MOS-30 (Stripe), MOS-39 (cutover); epic MOS-E-10
**Follows:** [ADR 0087](0087-finance-data-is-behind-a-closed-door.md)

## Context

Mosaic Manager is meant to be offered to other churches. The first plan for
Giving & finance connected QuickBooks and Stripe the way the app already holds
its TypeSafe key: a developer pastes the church's keys into the Firebase
project as secrets. That works for one church whose developer is on staff. It
does not work for a church whose treasurer has never seen a terminal, and it
puts one church's money keys in a developer's hands.

## Decision

**Each church connects its own QuickBooks and Stripe from Finance → Settings by
pressing Connect and signing in to that service. No church's keys are ever set
by a developer.**

- **Two kinds of credentials, kept apart.**
  - *Mosaic's own app credentials* (the Intuit app's client id and secret; the
    Stripe platform's secret key and Connect webhook secret) belong to Mosaic
    Manager as a product. They are set once per deployment with `defineSecret`,
    like `TYPESAFE_API_KEY`, and are the same for every church.
  - *A church's connection* (QuickBooks company id and its access and refresh
    tokens; the church's connected Stripe account id) is created by that
    church's Connect button and stored server-only at
    `finance_private/{service}` (`finance_private/quickbooks`), readable by no
    client (`finance.full` included, per ADR 0087). A sign-in in flight keeps a
    15-minute document beside it (`finance_private/qbstate_{state}`). MOS-28
    set this path: `finance_private/connections/{service}` was the first
    wording, but three parts name a collection, not a document.
- **QuickBooks** uses Intuit's OAuth 2.0 sign-in. The sync function refreshes
  the hour-long access token and saves the new refresh token every time it gets
  one (Intuit's refresh tokens roll; an unused one lapses after about 100 days).
  Intuit's security requirements shape two details. The company id and both
  tokens are stored AES-256-GCM encrypted with a per-deployment
  `QUICKBOOKS_TOKEN_KEY` secret (`functions/quickbooks-seal.js`), and
  Settings keeps only a one-way mark of the company, never its id. The
  sign-in return address `/finance/connect/quickbooks` is a function
  (`quickbooksReturn`), not a page: an address that receives a sign-in code
  must answer with a 302, never HTML. The one-time state names whoever
  pressed Connect, and `finance.full` is checked for them again there.
- **Stripe** uses Stripe Connect. Mosaic Manager is the platform; the church's
  own Stripe account is the connected account, with its own Stripe dashboard,
  payouts and bank. An existing account is linked through Stripe's sign-in; a
  church without one creates it through Stripe's own onboarding. Payments are
  made directly on the church's account (direct charges), so money and fees are
  the church's and never pass through Mosaic's.
- **Connect, status and Disconnect** sit together on Finance → Settings for
  anyone with `finance.full`: the connected company or account name, when it
  last synced, and a Reconnect button when the service has revoked or expired
  the connection. Disconnect revokes the tokens at the service, deletes the
  connection document and stops syncs; ledger rows already brought in stay.
- A revocation made on the service's side (a church removes Mosaic in
  QuickBooks or Stripe) is noticed on the next call or webhook and shows as
  "Not connected" rather than failing quietly.

## Consequences

- Before any church can connect, Mosaic needs a production Intuit app (Intuit
  reviews it) and a Stripe platform account with Connect turned on. These are
  set up once, by Jonathan, for the product, not per church.
- Webhooks arrive at one platform endpoint for every connected church and carry
  the church's account id; handlers find the church by it.
- Where one deployment serves one church today, the connection documents need
  no church id. If several churches ever share one deployment, the same
  documents move under a church, and nothing about the buttons changes.

## Alternatives considered

- **Developer-set keys per church**: rejected for the reasons above.
- **Church pastes API keys into a settings form**: rejected. Keys are long-lived,
  can do far more than Mosaic needs, and treasurers would be asked to copy
  secrets between tabs. Sign-in buttons grant only what Mosaic asks for, and can
  be revoked from either side.

## How Stripe does it (MOS-30, Dec 2026)

Stripe now treats linking an existing account by OAuth as legacy for new
platforms, so Stripe differs from the decision above in two places:

- **Connect makes a new account.** Connect Stripe creates the church's
  account once (Stripe's full dashboard, the church pays its own fees, Stripe
  carries losses) and sends the treasurer to Stripe's hosted onboarding. A
  church that already uses Stripe signs in there and its details are reused,
  but Stripe still makes a new account under that login: monthly gifts on a
  church's old account stay there until givers move (MOS-39).
- **Disconnect is local.** A platform can't revoke an account it doesn't hold
  tokens for. Disconnect forgets the account id, closes every Payment portal
  and keeps past gifts; the church can also remove Mosaic Manager in its own
  Stripe dashboard, which the webhook hears as
  `account.application.deauthorized`. There is no Reconnect: Connect again
  makes the next account.

The account id is at `finance_private/stripe`; what Settings shows is at
`finance_stripe_connection/status`, which only the functions write, because
its "Manage my monthly gift" address is shown to every giver.
