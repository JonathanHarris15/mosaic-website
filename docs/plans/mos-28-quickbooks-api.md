# MOS-28 — What the QuickBooks Online API gives us

Research for the QuickBooks connection (Notion MOS-28, ADR 0088). It answers
each point on the PRD's research list and names the calls the build made.
Checked against Intuit's developer docs on 2026-12-11.

## Answers

| Question | Answer |
| --- | --- |
| Where posted spending lives | `Purchase` (paid by cash, check or card; `PaymentType`), `Bill` (owed to a vendor) and `JournalEntry` lines. Each `Purchase`/`Bill` line is an `AccountBasedExpenseLine` (carries `AccountRef`) or an `ItemBasedExpenseLine` (the account hides behind an Item). |
| `BillPayment` | Not spending. It pays a `Bill` whose lines were already counted; reading it would count the money twice. |
| Card refunds | A `Purchase` with `Credit: true` is money back onto the card: the same budget line, money in. |
| Deposits | `Deposit`: `TxnDate`, `TotalAmt`, `DepositToAccountRef` (the bank) and lines (`DepositLineDetail` with an `AccountRef`, or `LinkedTxn` to payments). One bank deposit, one ledger row; its lines ride along for MOS-29. |
| Account numbers | `Account.AcctNum`. QuickBooks shows and keeps it only when **Settings → Advanced → Chart of accounts → Enable account numbers** is on. Many charts instead put the number at the start of the name (`6100 Membership Giving`); we read `AcctNum` first, then a leading number in the name. |
| Change detection | `GET /v3/company/{realmId}/cdc?entities=Purchase,Bill,…&changedSince=<ISO time>`. Looks back **30 days at most**, returns at most **1,000 objects** per answer, and a deleted entity comes back as `{"status": "Deleted", "Id": …}`. Older than 30 days (first connect, or a long outage) means a full read with `query` paged by `STARTPOSITION`/`MAXRESULTS 1000`. |
| Write-back | `Purchase` and `Bill` document only a **full update**: the body must carry every writable field as last read, plus the current `SyncToken`; fields left out are cleared. So write-back reads the transaction, changes one line's `AccountRef`, and posts the whole thing back. A stale `SyncToken` answers with error 5010; we read again and retry once. A `JournalEntry` line is left alone (they're the bookkeeper's adjustments). |
| Access token | One hour. A 401 means it lapsed: refresh. |
| Refresh token | 100 days, rolling: every refresh extends it. Its **value changes** (at least every 24 hours) and the old value dies, so the newest one must be saved every time. Hard limit five years. |
| Refresh one at a time | Two refreshes with the same token: the first wins, the second gets `invalid_grant`, and Intuit may revoke the connection as a suspected leak. So refreshes are serialised behind a lease on the connection document. |
| Revoked or expired | The refresh answers `400 invalid_grant`. That is the "Not connected, Reconnect" state, not an error to retry. |
| Endpoints | Sign-in `https://appcenter.intuit.com/connect/oauth2`; tokens `https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer`; revoke `https://developer.api.intuit.com/v2/oauth2/tokens/revoke`; API `https://quickbooks.api.intuit.com` (sandbox: `https://sandbox-quickbooks.api.intuit.com`). Scope `com.intuit.quickbooks.accounting`. A `state` value is required on sign-in. |
| Company name | `GET /v3/company/{realmId}/companyinfo/{realmId}` → `CompanyInfo.CompanyName`. |
| Production keys | One app for the product. Intuit asks for its app assessment questionnaire, an end-user licence (terms) URL and a privacy policy URL, and checks: a Connect button where users manage connections, hidden once connected with a Disconnect in its place; the connection kept across sign-outs; Disconnect calls the revoke endpoint; "Intuit" and "QuickBooks" spelled out in full. A QuickBooks App Store listing (not planned) adds a technical review and Intuit's own button images. |
| Rate limits | 500 requests a minute per company. A church's ~250 charges a quarter is a handful of calls. |
| Bank feed "for review" | Not in the API. Only posted transactions are read (Preston confirmed that is what matters). |

Sources: [Change data capture](https://developer.intuit.com/app/developer/qbo/docs/learn/explore-the-quickbooks-online-api/change-data-capture),
[Authorization FAQ](https://developer.intuit.com/app/developer/qbo/docs/develop/authentication-and-authorization/faq),
[Purchase](https://developer.intuit.com/app/developer/qbo/docs/api/accounting/all-entities/purchase),
[Technical requirements](https://developer.intuit.com/app/developer/qbo/docs/go-live/publish-app/technical-requirements),
[OpenID discovery](https://developer.api.intuit.com/.well-known/openid_configuration).

## What this changes in the PRD

- **"Sparse update"** in the PRD becomes a full update (read, change one line, write all). Same result for the treasurer.
- **`finance_private/connections/quickbooks`** in ADR 0088 isn't a document path (it has three parts). The connection lives at `finance_private/quickbooks`, one document per service.
- **BillPayment** is left out on purpose (see above).
- **Sign-in comes back to a page, not a function.** `/finance/connect/quickbooks` is a page that hands Intuit's answer to a callable while the treasurer is signed in, so the server knows who connected and checks `finance.full` itself.
