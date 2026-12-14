// ⚠ GENERATED FILE — DO NOT EDIT.
//
// Copied from public/quickbooks-core.js by scripts/sync-shared-to-functions.js, because
// functions/ deploys as its own bundle and cannot require across into
// public/. Edit the original; run the script; commit both.
//
// test/functions-shared-sync.test.js fails if this copy is stale.

// QuickBooks Core — what a QuickBooks transaction becomes in the Ledger (MOS-28).
//
// The church's spending and bank deposits are posted in QuickBooks Online.
// Mosaic Manager reads them and keeps one Ledger row per QuickBooks line
// (CONTEXT.md: Ledger, Budget line, Bank deposit). Every decision about that
// lives here, with no Firestore and no network:
//
//   1. Which Budget line a charge lands on. QuickBooks accounts are matched to
//      Budget lines BY NUMBER: the account's AcctNum, or the number its name
//      starts with when account numbers are off in QuickBooks. A number with
//      no active bottom line is "Needs a look", never guessed.
//   2. What each transaction becomes: a Purchase or Bill line is one spending
//      row (a card refund is money back in on the same line); a JournalEntry
//      brings only its expense-account lines; a Deposit is one deposit row.
//      BillPayment is never read: it pays a Bill already counted.
//   3. Merging a sync into what is there: QuickBooks owns the amount, date and
//      who; Mosaic Manager owns the fund, deposit links, and a line a person
//      picked that has not reached QuickBooks yet.
//   4. "Spending posted through" and how the next sync reads.
//   5. Writing a person's line back: one line's account changes and every
//      other field of the transaction goes back as it was read.
//
// Money is whole cents. Research behind the shapes: docs/plans/mos-28-quickbooks-api.md.
//
// Loaded as a classic <script> (window.QuickBooksCore) and exported for Node;
// copied into functions/shared/ by scripts/sync-shared-to-functions.js.

(function (global) {
    'use strict';

    /** @typedef {{id: string, number: number, name: string, parentId: ?string, kind: string, retired: boolean}} BudgetLine */
    /** @typedef {{id: string, number: ?number, name: string, classification: string}} QbAccount */
    /** @typedef {Record<string, QbAccount>} AccountIndex */
    /** @typedef {{accounts: AccountIndex, lines: BudgetLine[]}} RowContext */
    /** @typedef {{id: string, row: Record<string, *>}} LedgerWrite */

    // The QuickBooks entities a sync reads, in the order it reads them.
    const ENTITIES = Object.freeze(['Purchase', 'Bill', 'JournalEntry', 'Deposit']);

    // CDC looks back 30 days at most. A day's margin keeps the edge off.
    const CHANGES_WINDOW_DAYS = 29;
    // Each change read starts this far before the last one ended. Rows are
    // keyed, so reading a change twice is harmless; missing one is not.
    const OVERLAP_MS = 5 * 60 * 1000;

    // Fields a sync writes. Anything else on a row (its fund, deposit link,
    // created time) belongs to Mosaic Manager and is never touched by a sync.
    const QB_FIELDS = Object.freeze(['date', 'direction', 'source', 'kind', 'giverId', 'who', 'memo',
        'grossCents', 'feeCents', 'netCents', 'qbTxn', 'quickbooks']);
    // A row's line, and how it got there (lineSource: account, habit, jev;
    // lineByHand for a person). The categorizer's suggestion on a row that
    // Needs a look is Mosaic Manager's too, so it isn't one of these.
    const LINE_FIELDS = Object.freeze(['lineId', 'needsLook', 'lineReason', 'lineByHand',
        'lineSource', 'lineConfidence', 'linePast']);
    // Line sources that mean Mosaic Manager chose the line, not QuickBooks.
    const AUTO_SOURCES = Object.freeze(['habit', 'jev']);
    // Deposit matching's (MOS-29): set when a deposit is first read, then
    // only by linking.
    const DEPOSIT_FIELDS = Object.freeze(['status', 'differenceCents', 'giftCount', 'adjustmentCount', 'split']);

    /**
     * Dollars as QuickBooks sends them to whole cents.
     * @param {*} amount
     * @return {number}
     */
    function cents(amount) {
        return Math.round(Number(amount || 0) * 100);
    }

    /**
     * The number a QuickBooks account carries: AcctNum, or the digits its
     * name starts with. null when it has neither.
     * @param {{Name?: string, AcctNum?: string}} account
     * @return {?number}
     */
    function accountNumber(account) {
        const raw = String(account && account.AcctNum || '').trim();
        if (/^\d+$/.test(raw)) return Number(raw);
        const lead = /^(\d+)(?=[\s\-.:]|$)/.exec(String(account && account.Name || '').trim());
        return lead ? Number(lead[1]) : null;
    }

    /**
     * The chart of accounts by QuickBooks id.
     * @param {Array<*>} accounts as `select * from Account` answers
     * @return {AccountIndex}
     */
    function accountIndex(accounts) {
        /** @type {AccountIndex} */
        const index = {};
        for (const a of accounts || []) {
            index[String(a.Id)] = {
                id: String(a.Id),
                number: accountNumber(a),
                name: String(a.Name || ''),
                classification: String(a.Classification || ''),
            };
        }
        return index;
    }

    /**
     * The account a reference points at, falling back to the reference's own
     * name when the chart hasn't been read yet.
     * @param {AccountIndex} accounts
     * @param {*} ref {value, name}
     * @return {QbAccount}
     */
    function accountFor(accounts, ref) {
        const id = String(ref && ref.value || '');
        return accounts[id] || {
            id, number: accountNumber({Name: ref && ref.name}),
            name: String(ref && ref.name || ''), classification: '',
        };
    }

    /**
     * The Budget line for a QuickBooks account, and why.
     * @param {BudgetLine[]} lines
     * @param {QbAccount} account
     * @return {{lineId: ?string, needsLook: boolean, lineReason: string}}
     */
    function lineForAccount(lines, account) {
        const look = (/** @type {string} */ lineReason) => ({lineId: null, needsLook: true, lineReason});
        if (account.number == null) return look(`QuickBooks account ${account.name} has no number`);
        const same = lines.filter((l) => l.number === account.number);
        const active = same.find((l) => !l.retired);
        if (!active) {
            if (same.length) return look(`Budget line ${same[0].number} ${same[0].name} is retired`);
            return look(`No budget line is numbered ${account.number} (QuickBooks account ${account.name})`);
        }
        if (lines.some((l) => l.parentId === active.id)) {
            return look(`Budget line ${active.number} ${active.name} has lines under it`);
        }
        const named = account.name.replace(/^\d+[\s\-.:]*/, '');
        return {lineId: active.id, needsLook: false, lineReason: `QuickBooks account ${account.number} ${named}`};
    }

    /**
     * One spending row's fields.
     * @param {string} type entity
     * @param {*} entity
     * @param {*} line the QuickBooks line
     * @param {{direction: string, who: string, memo: string, account: ?QbAccount, itemName?: string}} part
     * @param {RowContext} ctx
     * @return {LedgerWrite}
     */
    function spendingRow(type, entity, line, part, ctx) {
        const gross = cents(line.Amount);
        const placed = part.account
            ? lineForAccount(ctx.lines, part.account)
            : {lineId: null, needsLook: true,
                lineReason: `This QuickBooks line is a product (${part.itemName || 'no name'}), not an account`};
        /** @type {Record<string, *>} */
        const quickbooks = {entity: type, id: String(entity.Id), lineId: String(line.Id)};
        if (part.account) {
            quickbooks.accountId = part.account.id;
            quickbooks.accountNumber = part.account.number;
            quickbooks.accountName = part.account.name;
        }
        return {
            id: `qb_${type}_${entity.Id}_${line.Id}`,
            row: {
                date: String(entity.TxnDate || ''),
                direction: part.direction,
                source: 'quickbooks',
                kind: 'spending',
                giverId: null,
                who: part.who,
                memo: part.memo,
                lineId: placed.lineId,
                fundId: 'general',
                grossCents: gross,
                feeCents: 0,
                netCents: gross,
                needsLook: placed.needsLook,
                lineReason: placed.lineReason,
                lineByHand: false,
                lineSource: placed.needsLook ? null : 'account',
                lineConfidence: null,
                linePast: null,
                qbTxn: `${type}:${entity.Id}`,
                quickbooks,
            },
        };
    }

    /**
     * The Ledger rows a QuickBooks transaction becomes.
     * @param {string} type one of ENTITIES
     * @param {*} entity as QuickBooks answers it
     * @param {RowContext} ctx the chart of accounts and the Budget lines
     * @return {LedgerWrite[]}
     */
    function rowsFor(type, entity, ctx) {
        if (!entity || entity.status === 'Deleted') return [];
        const lines = Array.isArray(entity.Line) ? entity.Line : [];
        if (type === 'Deposit') return [depositRow(entity, ctx)];
        if (type === 'Purchase' || type === 'Bill') {
            const who = String((entity.EntityRef || entity.VendorRef || {}).name || '');
            const direction = type === 'Purchase' && entity.Credit === true ? 'in' : 'out';
            /** @type {LedgerWrite[]} */
            const out = [];
            for (const line of lines) {
                if (line.DetailType === 'AccountBasedExpenseLineDetail') {
                    const detail = line.AccountBasedExpenseLineDetail || {};
                    out.push(spendingRow(type, entity, line, {
                        direction, who,
                        memo: String(line.Description || entity.PrivateNote || ''),
                        account: accountFor(ctx.accounts, detail.AccountRef),
                    }, ctx));
                } else if (line.DetailType === 'ItemBasedExpenseLineDetail') {
                    const item = (line.ItemBasedExpenseLineDetail || {}).ItemRef || {};
                    out.push(spendingRow(type, entity, line, {
                        direction, who,
                        memo: String(line.Description || item.name || entity.PrivateNote || ''),
                        account: null, itemName: String(item.name || ''),
                    }, ctx));
                }
            }
            return out;
        }
        if (type === 'JournalEntry') {
            /** @type {LedgerWrite[]} */
            const out = [];
            for (const line of lines) {
                const detail = line.JournalEntryLineDetail;
                if (!detail) continue;
                const account = accountFor(ctx.accounts, detail.AccountRef);
                if (account.classification !== 'Expense') continue;
                const entityRef = (detail.Entity && (detail.Entity.EntityRef || detail.Entity)) || {};
                out.push(spendingRow(type, entity, line, {
                    direction: detail.PostingType === 'Credit' ? 'in' : 'out',
                    who: String(entityRef.name || ''),
                    memo: String(line.Description || entity.PrivateNote || ''),
                    account,
                }, ctx));
            }
            return out;
        }
        return [];
    }

    /**
     * A bank deposit: one row, never revenue (its gifts are). Its lines ride
     * along. It starts Not explained, with nothing linked (MOS-29).
     * @param {*} entity
     * @param {RowContext} ctx
     * @return {LedgerWrite}
     */
    function depositRow(entity, ctx) {
        const bank = entity.DepositToAccountRef || {};
        const gross = cents(entity.TotalAmt);
        const lines = (Array.isArray(entity.Line) ? entity.Line : []).map((/** @type {*} */ line) => {
            const detail = line.DepositLineDetail || {};
            const account = detail.AccountRef ? accountFor(ctx.accounts, detail.AccountRef) : null;
            return {
                cents: cents(line.Amount),
                accountNumber: account ? account.number : null,
                accountName: account ? account.name : '',
                who: String((detail.Entity || {}).name || ''),
                linked: (line.LinkedTxn || []).map((/** @type {*} */ t) => ({type: String(t.TxnType), id: String(t.TxnId)})),
            };
        });
        return {
            id: `qb_Deposit_${entity.Id}`,
            row: {
                date: String(entity.TxnDate || ''),
                direction: 'in',
                source: 'quickbooks',
                kind: 'deposit',
                giverId: null,
                who: String(bank.name || ''),
                memo: String(entity.PrivateNote || ''),
                lineId: null,
                fundId: 'general',
                grossCents: gross,
                feeCents: 0,
                netCents: gross,
                needsLook: false,
                lineReason: '',
                lineByHand: false,
                lineSource: null,
                lineConfidence: null,
                linePast: null,
                // Deposit matching's fields (MOS-29), set once here; a sync
                // never writes them again (they are not QB_FIELDS).
                status: 'unexplained',
                differenceCents: gross,
                giftCount: 0,
                adjustmentCount: 0,
                split: null,
                qbTxn: `Deposit:${entity.Id}`,
                quickbooks: {
                    entity: 'Deposit', id: String(entity.Id),
                    bankAccountId: String(bank.value || ''), bankAccountName: String(bank.name || ''),
                    lines,
                },
            },
        };
    }

    /** @param {*} a @param {*} b @return {boolean} */
    function same(a, b) {
        return JSON.stringify(a) === JSON.stringify(b);
    }

    /**
     * Whether Mosaic Manager chose the row's line: a person picked it, or the
     * categorizer filed it (MOS-32). QuickBooks hears about it by write-back.
     * @param {*} row
     * @return {boolean}
     */
    function lineChosenHere(row) {
        return !!row && (row.lineByHand === true || AUTO_SOURCES.indexOf(row.lineSource) !== -1);
    }

    /**
     * Whether a line chosen here is still waiting to reach QuickBooks.
     * @param {*} row
     * @return {boolean}
     */
    function linePending(row) {
        if (!lineChosenHere(row)) return false;
        const wb = row.writeBack;
        // Saved means this very line was saved: a later pick waits again.
        return !(wb && wb.state === 'saved' && wb.lineId === row.lineId);
    }

    /**
     * Whoever posts in QuickBooks moved the charge to another account after
     * a person's pick failed to save: the later change, made there, wins.
     * @param {Record<string, *>} existing
     * @param {Record<string, *>} incoming
     * @return {boolean}
     */
    function recodedInQuickBooks(existing, incoming) {
        const was = existing.quickbooks || {};
        const now = incoming.quickbooks || {};
        return !!existing.writeBack && existing.writeBack.state === 'failed'
            && (was.accountId || null) !== (now.accountId || null);
    }

    /**
     * A sync's row laid over the one already stored.
     * @param {?Record<string, *>} existing
     * @param {Record<string, *>} incoming from rowsFor
     * @return {{row: Record<string, *>, changed: boolean}}
     */
    function mergeRow(existing, incoming) {
        if (!existing) return {row: Object.assign({}, incoming), changed: true};
        const row = Object.assign({}, existing);
        for (const f of QB_FIELDS) row[f] = incoming[f];
        if (linePending(existing) && !recodedInQuickBooks(existing, incoming)) {
            // The pick made here stands until it is saved to QuickBooks.
        } else if (lineChosenHere(existing) && existing.lineId === incoming.lineId) {
            // Saved, and QuickBooks agrees: the pick, its reason and label stay.
        } else {
            for (const f of LINE_FIELDS) row[f] = incoming[f];
            // A deposit's write-back is its split by line (MOS-29), which a
            // sync never changes.
            if ('writeBack' in existing && existing.kind !== 'deposit') row.writeBack = null;
        }
        // A deposit stored before Deposit matching (MOS-29) starts Not explained.
        if (existing.kind === 'deposit' && existing.status === undefined) {
            for (const f of DEPOSIT_FIELDS) row[f] = incoming[f];
        }
        const changed = [...QB_FIELDS, ...LINE_FIELDS, 'writeBack', ...DEPOSIT_FIELDS].some((f) => !same(row[f], existing[f]));
        return {row, changed};
    }

    /**
     * A QuickBooks charge placed again against today's Budget lines, for the
     * rows a sync didn't re-read: a line added, numbered or retired since
     * moves them. A person's pick and a deposit are never placed again.
     * @param {Record<string, *>} row as stored
     * @param {BudgetLine[]} lines
     * @return {?{lineId: ?string, needsLook: boolean, lineReason: string, lineSource: ?string}} null when nothing changes
     */
    function placeAgain(row, lines) {
        if (!row || row.kind !== 'spending' || lineChosenHere(row)) return null;
        const qb = row.quickbooks || {};
        if (!qb.accountId) return null;
        const placed = lineForAccount(lines, {
            id: qb.accountId, number: qb.accountNumber == null ? null : qb.accountNumber,
            name: String(qb.accountName || ''), classification: 'Expense',
        });
        const same = placed.lineId === (row.lineId || null) && placed.needsLook === !!row.needsLook
            && placed.lineReason === row.lineReason;
        return same ? null : Object.assign({}, placed, {lineSource: placed.needsLook ? null : 'account'});
    }

    /**
     * What to do with one transaction's rows: write the ones it has now,
     * remove the ones it no longer has.
     * @param {string[]} existingIds rows stored for this transaction
     * @param {LedgerWrite[]} incoming its rows now ([] when deleted)
     * @return {{upsert: LedgerWrite[], remove: string[]}}
     */
    function planTxn(existingIds, incoming) {
        const keep = new Set(incoming.map((r) => r.id));
        return {upsert: incoming, remove: existingIds.filter((id) => !keep.has(id))};
    }

    /**
     * A deposit deleted in QuickBooks that gifts still point at is flagged,
     * not removed, so the gifts aren't left linked to nothing. null means
     * remove it.
     * @param {Record<string, *>} existing
     * @param {boolean} hasGifts
     * @return {?Record<string, *>} the fields to set
     */
    function deletedDeposit(existing, hasGifts) {
        if (!hasGifts) return null;
        return {
            needsLook: true,
            lineReason: 'Deleted in QuickBooks. Unlink its gifts, then delete it.',
            quickbooks: Object.assign({}, existing.quickbooks, {deleted: true}),
        };
    }

    /**
     * The latest date spending is posted through: the latest charge date that
     * isn't after today (a bill dated ahead says nothing about what's posted).
     * @param {string[]} dates YYYY-MM-DD of spending rows
     * @param {string} today YYYY-MM-DD
     * @return {?string}
     */
    function postedThrough(dates, today) {
        let latest = null;
        for (const d of dates) {
            if (d && d <= today && (latest === null || d > latest)) latest = d;
        }
        return latest;
    }

    /**
     * How the next sync reads: changes since the last one, or every
     * transaction since `since` when there is no last one or it's too old for
     * QuickBooks to say what changed.
     * @param {?string} cursor ISO time the last sync read up to
     * @param {string} since YYYY-MM-DD the church brings transactions in from
     * @param {Date} now
     * @return {{mode: 'full', since: string} | {mode: 'changes', changedSince: string}}
     */
    function syncPlan(cursor, since, now) {
        const at = cursor ? Date.parse(cursor) : NaN;
        if (!Number.isFinite(at) || now.getTime() - at > CHANGES_WINDOW_DAYS * 86400000) {
            return {mode: 'full', since};
        }
        return {mode: 'changes', changedSince: new Date(at - OVERLAP_MS).toISOString()};
    }

    /**
     * @param {string} message
     * @param {string} [code] 'quickbooks-kept' when QuickBooks' own lines
     *   stand for good and Retry could never change that
     * @return {Error}
     */
    function refusal(message, code) {
        const err = /** @type {Error & {code?: string}} */ (new Error(message));
        err.code = code || 'quickbooks-refused';
        return err;
    }

    /**
     * The transaction to send back to QuickBooks with one line moved to the
     * account numbered `number`. QuickBooks updates a Purchase or Bill whole,
     * so everything else goes back exactly as it was read.
     * @param {*} entity as just read, with its SyncToken
     * @param {string} qbLineId
     * @param {AccountIndex} accounts
     * @param {number} number the Budget line's number
     * @return {*} the full update body
     */
    function writeBackBody(entity, qbLineId, accounts, number) {
        const body = JSON.parse(JSON.stringify(entity));
        const line = (body.Line || []).find((/** @type {*} */ l) => String(l.Id) === String(qbLineId));
        if (!line) throw refusal('That line is no longer in QuickBooks. Refresh and try again.');
        if (line.DetailType !== 'AccountBasedExpenseLineDetail') {
            throw refusal('This QuickBooks line is a product, so its account is set in QuickBooks.');
        }
        const matches = Object.values(accounts).filter((a) => a.number === number);
        const account = matches.find((a) => a.classification === 'Expense') || matches[0];
        if (!account) throw refusal(`QuickBooks has no account numbered ${number}. Add it there, or pick another line.`);
        line.AccountBasedExpenseLineDetail = Object.assign({}, line.AccountBasedExpenseLineDetail,
            {AccountRef: {value: account.id, name: account.name}});
        body.sparse = false;
        return body;
    }

    /**
     * Whether a Ledger change should be written back to QuickBooks: a
     * spending row from QuickBooks whose line a person or the categorizer
     * changed.
     * @param {?Record<string, *>} before
     * @param {?Record<string, *>} after
     * @return {boolean}
     */
    function needsWriteBack(before, after) {
        if (!before || !after) return false;
        if (after.source !== 'quickbooks' || after.kind !== 'spending') return false;
        if (!after.quickbooks || after.quickbooks.entity === 'JournalEntry') return false;
        return lineChosenHere(after) && !!after.lineId && before.lineId !== after.lineId;
    }

    // ── A deposit's split by budget line (MOS-29) ──────────────────────────

    /** @param {number} c cents @return {number} dollars as QuickBooks takes them */
    const amount = (c) => Number((c / 100).toFixed(2));

    /**
     * The deposit to send back once Mosaic Manager explained it: one line per
     * budget line, on the income account with that line's number, adding up
     * to the deposit. Everything but its lines goes back as it was read. A
     * deposit whose lines are tied to payments recorded in QuickBooks keeps
     * them: rewriting would undo those payments' deposit.
     * @param {*} entity the Deposit as just read, with its SyncToken
     * @param {Array<{lineId: string, cents: number}>} split DepositCore.settle's
     * @param {AccountIndex} accounts
     * @param {Record<string, number>} numbers budget line id -> its number
     * @return {*} the full update body
     */
    function depositSplitBody(entity, split, accounts, numbers) {
        if ((entity.Line || []).some((/** @type {*} */ l) => (l.LinkedTxn || []).length)) {
            throw refusal('This deposit is tied to payments recorded in QuickBooks, so its lines stay as QuickBooks has them.', 'quickbooks-kept');
        }
        if (split.reduce((t, s) => t + s.cents, 0) !== cents(entity.TotalAmt)) {
            throw refusal('The deposit changed in QuickBooks. Refresh, then check its links.');
        }
        const body = JSON.parse(JSON.stringify(entity));
        body.Line = split.map((s) => {
            const number = numbers[s.lineId];
            const matches = Object.values(accounts).filter((a) => a.number === number);
            const account = matches.find((a) => a.classification === 'Revenue') || matches[0];
            if (!account) throw refusal(`QuickBooks has no account numbered ${number}. Add it there, then press Retry.`);
            return {
                Amount: amount(s.cents), DetailType: 'DepositLineDetail',
                Description: `Gifts on ${number}, from Mosaic Manager`,
                DepositLineDetail: {AccountRef: {value: account.id, name: account.name}},
            };
        });
        body.sparse = false;
        return body;
    }

    /**
     * The deposit with the lines it had before Mosaic Manager split it, put
     * back when it is no longer explained. Old line ids are dropped: they
     * belonged to lines the split replaced.
     * @param {*} entity as just read
     * @param {Array<*>} original its Line as first read
     * @return {*} the full update body
     */
    function depositRestoreBody(entity, original) {
        const body = JSON.parse(JSON.stringify(entity));
        body.Line = JSON.parse(JSON.stringify(original)).map((/** @type {*} */ l) => {
            delete l.Id;
            delete l.LineNum;
            return l;
        });
        body.sparse = false;
        return body;
    }

    /**
     * Whether a deposit's change should reach QuickBooks: its split by line
     * changed (explained, unlinked, or a gift in it moved line). A deposit
     * deleted in QuickBooks is left alone.
     * @param {?Record<string, *>} before
     * @param {?Record<string, *>} after
     * @return {boolean}
     */
    function needsDepositWriteBack(before, after) {
        if (!before || !after) return false;
        if (after.source !== 'quickbooks' || after.kind !== 'deposit') return false;
        if (after.quickbooks && after.quickbooks.deleted) return false;
        return !same(before.split || null, after.split || null);
    }

    /**
     * What Finance settings says about the connection.
     * @param {?{state?: string, companyName?: string}} status finance_settings/quickbooks
     * @return {{state: string, title: string, detail?: string, action: string}}
     */
    function connectionView(status) {
        const name = status && status.companyName ? status.companyName : 'your company';
        if (status && status.state === 'connected') {
            return {state: 'connected', title: `Connected to ${name}`, action: 'disconnect'};
        }
        if (status && status.state === 'expired') {
            return {
                state: 'expired', title: 'Not connected',
                detail: `QuickBooks ended the connection to ${name}. Reconnect to keep spending coming in.`,
                action: 'reconnect',
            };
        }
        return {state: 'none', title: 'QuickBooks is not connected', action: 'connect'};
    }

    const QuickBooksCore = {
        ENTITIES,
        cents,
        accountNumber,
        accountIndex,
        lineForAccount,
        rowsFor,
        mergeRow,
        placeAgain,
        planTxn,
        deletedDeposit,
        postedThrough,
        syncPlan,
        writeBackBody,
        needsWriteBack,
        depositSplitBody,
        depositRestoreBody,
        needsDepositWriteBack,
        lineChosenHere,
        connectionView,
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = QuickBooksCore;
    } else {
        /** @type {*} */ (global).QuickBooksCore = QuickBooksCore;
    }
}(typeof window !== 'undefined' ? window : globalThis));
