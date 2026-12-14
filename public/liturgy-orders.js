// Liturgy Orders — the page where a congregation places the five kinds into
// Liturgy Orders (ADR-0080). The kinds are code. Each placement lives on
// the order.
//
// The page edits a draft of the whole catalog and saves it with one button,
// the same way the Service Guide Manager saves a template. A Sunday only ever
// points at an order, and nothing here writes a Sunday: deleting an element or
// an order leaves every value already planned where it is, and a Sunday that
// named a deleted order reads as Standard.
//
// Reached from the Order of Service (the manage control beside the order
// select, which passes ?date= so the back link returns to that Sunday) and
// from the Service calendar's table toggles.

// Say what actually failed. A preview channel serves these pages against the
// live rules, which do not know liturgy_elements / liturgy_orders until those
// rules ship, so the read is permission-denied — not a dropped connection.
// Standard stands in (ADR-0080: the pages fall back) and is not a draft.
function describeLiturgyLoadFailure(error) {
    const code = error && error.code;
    if (code === 'permission-denied') {
        return 'The liturgy orders could not be read. This is a permissions problem, not a connection problem. Standard is shown in their place, and saving stays off until they load.';
    }
    if (code === 'unavailable') {
        return 'The liturgy orders could not be reached. Check your connection and try again. Standard is shown in their place, and saving stays off until they load.';
    }
    return 'The liturgy orders did not load. Try again. Standard is shown in their place, and saving stays off until they load.';
}

// Sortable's newDraggableIndex counts with the list the drag started in.
// A row's index is where it actually sits.
function indexInList(list, item) {
    let index = 0;
    if (!list) return index;
    for (const child of list.children) {
        if (child === item) return index;
        if (child.tagName === 'TEMPLATE') continue;
        if (child.classList.contains('m-empty')) continue;
        if (child.classList.contains('sortable-ghost') || child.classList.contains('sortable-fallback')) continue;
        if (child.style.display === 'none') continue;
        index += 1;
    }
    return index;
}

// Above the first row whose midpoint is below the pointer. Past the last
// midpoint, the kind goes at the end. An empty order is index 0.
function kindDropIndex(pointerY, rows) {
    for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const mid = row.top + (row.bottom - row.top) / 2;
        if (pointerY < mid) return i;
    }
    return rows.length;
}

// The drag ghost is a copy of an Alpine tile. Leave the directives on it
// and Alpine evaluates `kind` outside the loop that defined it.
function stripAlpine(node) {
    [node, ...node.querySelectorAll('*')].forEach((el) => {
        [...el.attributes].forEach((attr) => {
            const name = attr.name;
            if (name.startsWith('x-') || name.startsWith(':') || name.startsWith('@')) el.removeAttribute(name);
        });
    });
}

const KIND_ICONS = Object.freeze({
    hymn: 'music_note',
    scripture: 'menu_book',
    prayer: 'volunteer_activism',
    person: 'person',
    other: 'more_horiz',
    baptism: 'water_drop',
});

function liturgyOrdersPage() {
    const Core = window.LiturgyOrderCore;
    return {
        loading: true,
        problem: '',
        editProblem: '',
        saving: false,
        toast: '',
        canEdit: false,
        date: '',
        catalog: Core.standardCatalog(),
        stored: { elementIds: [], orderIds: [] },
        baseline: '',
        selectedOrderId: Core.STANDARD_ORDER_ID,
        selectedElementId: '',
        dayDrafts: {},
        whoOptions: [
            { value: 'male', label: 'A man' },
            { value: 'female', label: 'A woman' },
            { value: 'either', label: 'Anyone' },
        ],
        orderName: '',
        kinds: Core.KINDS,
        // The five kinds, then the baptism: a person event that is a list of
        // candidates (ADR-0006). It is placed as itself, once per order.
        tiles: Core.KINDS.concat([Core.BAPTISM_ID]),
        primitives: Core.PRIMITIVES,
        _sortable: null,
        // Service Guide Printable linked on the open order (MS-762). Names
        // come from the library so the draft can show what is linked.
        printablesById: {},
        linkingPrintable: false,
        libraryLoading: false,
        libraryPrintables: [],
        libraryFolders: [],
        printableError: '',

        get backHref() {
            return this.date ? 'service-builder.html?date=' + encodeURIComponent(this.date) : 'service-calendar.html';
        },
        get backLabel() { return 'Order of Service'; },
        userName: '',
        userInitials: '',
        get dirty() { return JSON.stringify(this.catalog) !== this.baseline; },

        // Standard first, then by name — the order every other page lists them in.
        get orders() {
            return Core.toggledOrders(this.catalog, this.catalog.orders.map(o => o.id));
        },
        get selectedOrder() {
            return Core.orderById(this.catalog, this.selectedOrderId)
                || Core.orderById(this.catalog, Core.STANDARD_ORDER_ID);
        },
        get isStandard() { return this.selectedOrder.id === Core.STANDARD_ORDER_ID; },
        // A failed read leaves Standard on screen. That is not a draft, and it
        // must not be written back over orders this page did not read.
        get editing() { return this.canEdit && !this.problem && !this.loading; },
        get orderElements() { return Core.elementsOf(this.selectedOrder, this.catalog); },
        get inspectorElement() {
            if (!this.selectedElementId) return null;
            const el = Core.elementById(this.catalog, this.selectedElementId);
            if (!el || this.selectedOrder.elementIds.indexOf(el.id) === -1) return null;
            return el;
        },
        get inspectorIndex() {
            const el = this.inspectorElement;
            if (!el) return -1;
            return this.selectedOrder.elementIds.indexOf(el.id);
        },
        get placeHint() {
            const i = this.inspectorIndex;
            return i >= 0 ? 'Add after No. ' + (i + 1) : 'Add to the end';
        },
        get addable() {
            const inOrder = new Set(this.selectedOrder.elementIds);
            return this.catalog.elements.filter(el => !inOrder.has(el.id));
        },
        get linkedPrintableId() {
            return (this.selectedOrder && this.selectedOrder.printableId) || '';
        },
        get linkedPrintable() {
            const id = this.linkedPrintableId;
            return id ? (this.printablesById[id] || { id: id, name: id }) : null;
        },
        get linkablePrintables() {
            const linked = this.linkedPrintableId;
            return (this.libraryPrintables || []).filter(p => p && p.template && p.id !== linked);
        },

        /** @param {string} kind */
        kindLabel(kind) {
            if (kind === Core.BAPTISM_ID) return 'Baptism';
            return Core.KIND_LABELS[kind] || kind;
        },
        // The baptism reads as itself, so it is not mistaken for a Person
        // Event that happens to be named Baptism and holds one person.
        /** @param {any} el */
        elementKindLabel(el) {
            if (!el) return '';
            return this.kindLabel(el.id === Core.BAPTISM_ID ? Core.BAPTISM_ID : el.kind);
        },
        /** @param {any} el */
        elementIcon(el) {
            if (!el) return '';
            return this.kindIcon(el.id === Core.BAPTISM_ID ? Core.BAPTISM_ID : el.kind);
        },
        /** @param {string} kind */
        tileTaken(kind) {
            return kind === Core.BAPTISM_ID && Core.orderHasBaptism(this.catalog, this.selectedOrder.id);
        },
        tileLabel(kind) {
            if (this.tileTaken(kind)) return 'This order already has the Baptism.';
            const where = this.inspectorIndex >= 0 ? 'after the selected element' : 'to the end';
            return 'Add ' + this.kindLabel(kind) + ' ' + where + '. Drag it to a spot in the order.';
        },
        kindIcon(kind) { return KIND_ICONS[kind] || 'help'; },
        takesName(kind) { return Core.kindTakesName(kind); },
        displayName(el) { return Core.elementDisplayName(el); },
        orderSubtitle(order) {
            const o = order || this.selectedOrder;
            const n = o.elementIds.length;
            let text = n + ' element' + (n === 1 ? '' : 's');
            if (o.id === Core.STANDARD_ORDER_ID) text += ' · the default, cannot be deleted';
            return text;
        },
        elementMeta(el) {
            if (!el || el.kind !== 'prayer') return '';
            const parts = [];
            if (el.prayedByOther) parts.push('Another may pray it');
            if (el.requests) {
                const count = (el.requests.people || []).length;
                const days = (Array.isArray(el.noticeDays) ? el.noticeDays : []).slice().sort((a, b) => b - a);
                let line = count + ' request' + (count === 1 ? '' : 's');
                line += days.length ? ' · days ' + days.join(', ') : ' · no days';
                if (el.elderDigest !== false) line += ' · elder digest';
                parts.push(line);
            }
            return parts.join(' · ');
        },
        usedBy(elementId) {
            const names = this.orders.filter(o => o.elementIds.indexOf(elementId) !== -1).map(o => o.name);
            return names.length ? 'In ' + names.join(', ') : 'In no order';
        },

        async init() {
            const params = new URLSearchParams(window.location.search);
            this.date = params.get('date') || '';
            window.addEventListener('beforeunload', (e) => {
                if (this.editing && this.dirty) { e.preventDefault(); e.returnValue = ''; }
            });
            auth.onAuthStateChanged(async (user) => {
                if (!user && typeof window.MosaicEmulatorSignIn === 'function') {
                    try { await window.MosaicEmulatorSignIn(); return; }
                    catch (e) { /* fall through to redirect */ }
                }
                if (!user) { window.location.href = 'index.html'; return; }
                try {
                    const userData = await getUserData(user.uid);
                    this.canEdit = AccessCore.pageFlags(userData).canWriteEditor;
                    const name = (userData && userData.name) || user.displayName || 'Editor';
                    this.userName = name;
                    const Dest = window.MosaicDestinations;
                    this.userInitials = Dest ? Dest.initials(name) : name.trim().charAt(0).toUpperCase() || '?';
                } catch (e) {
                    this.canEdit = false;
                }
                this.$nextTick(() => this.initSortable());
            });
            await this.load();
        },

        async refreshPrintableNames() {
            const ids = [];
            (this.catalog.orders || []).forEach(o => {
                if (o && o.printableId) ids.push(o.printableId);
            });
            if (!ids.length || !window.PrintableStore) {
                this.printablesById = {};
                return;
            }
            try {
                const list = await PrintableStore.loadLinked(db, ids);
                const map = {};
                (list || []).forEach(p => { if (p && p.id) map[p.id] = p; });
                this.printablesById = map;
            } catch (e) {
                console.warn('Linked printables could not be named', e);
            }
        },

        async load() {
            this.loading = true;
            try {
                const read = await LiturgyOrderStore.load(db);
                this.catalog = read.catalog;
                this.stored = read.stored;
                this.baseline = JSON.stringify(this.catalog);
                if (!Core.orderById(this.catalog, this.selectedOrderId)) this.selectedOrderId = Core.STANDARD_ORDER_ID;
                this.orderName = this.selectedOrder.name;
                this.problem = '';
                await this.refreshPrintableNames();
            } catch (e) {
                console.error('Liturgy orders did not load', e);
                const catalog = Core.standardCatalog();
                this.catalog = catalog;
                this.stored = { elementIds: [], orderIds: [] };
                this.baseline = JSON.stringify(catalog);
                this.selectedOrderId = Core.STANDARD_ORDER_ID;
                this.orderName = this.selectedOrder.name;
                this.problem = describeLiturgyLoadFailure(e);
            } finally {
                this.loading = false;
                this.$nextTick(() => this.initSortable());
            }
        },

        // Every edit goes through here: the core returns a new catalog or
        // throws a sentence the page shows as it is.
        _apply(edit) {
            if (!this.editing) return false;
            try {
                this.catalog = edit(this.catalog);
                this.editProblem = '';
                return true;
            } catch (e) {
                this.editProblem = e.message;
                return false;
            }
        },

        // ── orders ──────────────────────────────────────────────────────────
        selectOrder(id) {
            this.selectedOrderId = id;
            this.orderName = this.selectedOrder.name;
            this.selectedElementId = '';
            this.editProblem = '';
        },
        selectElement(id) {
            this.selectedElementId = id;
        },

        // Name a new order so it does not collide with one already open.
        _freshOrderName(base) {
            const names = new Set(this.orders.map(o => o.name));
            let name = base;
            for (let n = 2; names.has(name); n += 1) name = base + ' ' + n;
            return name;
        },

        _focusOrderName() {
            this.$nextTick(() => {
                const input = document.getElementById('order-name');
                if (!input) return;
                input.focus();
                input.select();
            });
        },

        // An empty order, named so it does not collide with one already open,
        // then the name field is ready to replace "New order".
        addOrder() {
            const name = this._freshOrderName('New order');
            let made = null;
            if (!this._apply(cat => {
                made = Core.addOrder(cat, { name: name });
                return made.catalog;
            })) return;
            this.selectOrder(made.order.id);
            this._focusOrderName();
        },

        // A draft copy of the open order: same sequence and element ids, so a
        // Sunday that switches onto it keeps those slots. Not live until Save.
        duplicateOrder() {
            const source = this.selectedOrder;
            if (!source) return;
            const name = this._freshOrderName(source.name + ' copy');
            let made = null;
            if (!this._apply(cat => {
                made = Core.addOrder(cat, { name: name, copyFrom: source.id });
                return made.catalog;
            })) return;
            this.selectOrder(made.order.id);
            this._focusOrderName();
        },

        // Link / clear the Service Guide Printable on this order (draft until Save).
        async startLinkPrintable() {
            if (!this.editing || !window.PrintableStore) return;
            this.linkingPrintable = true;
            this.libraryLoading = true;
            this.printableError = '';
            try {
                const [printables, folders] = await Promise.all([
                    PrintableStore.listPrintables(db),
                    PrintableStore.listFolders(db).catch(() => []),
                ]);
                this.libraryPrintables = printables || [];
                this.libraryFolders = folders || [];
            } catch (e) {
                this.printableError = 'The library did not load. Try again.';
                this.linkingPrintable = false;
            } finally {
                this.libraryLoading = false;
            }
        },

        printablePath(p) {
            if (!window.FilingCore) return 'Printables';
            const crumbs = FilingCore.breadcrumbFor(this.libraryFolders, p && p.folderId);
            return crumbs.length ? crumbs.map(c => c.name).join(' / ') : 'Printables';
        },

        linkPrintable(p) {
            if (!this.editing || !p || !p.id) return;
            if (!this._apply(cat => Core.setOrderPrintable(cat, this.selectedOrderId, p.id))) return;
            this.printablesById = Object.assign({}, this.printablesById, { [p.id]: p });
            this.linkingPrintable = false;
        },

        clearPrintable() {
            if (!this.editing) return;
            this._apply(cat => Core.setOrderPrintable(cat, this.selectedOrderId, ''));
        },

        renameOrder() {
            if (this.orderName === this.selectedOrder.name) return;
            if (!this._apply(cat => Core.renameOrder(cat, this.selectedOrder.id, this.orderName))) {
                this.orderName = this.selectedOrder.name;
            }
        },

        deleteOrder() {
            const order = this.selectedOrder;
            if (!confirm('Delete "' + order.name + '"? Sundays that follow it will read as Standard. Nothing they hold is deleted.')) return;
            if (this._apply(cat => Core.deleteOrder(cat, order.id))) this.selectOrder(Core.STANDARD_ORDER_ID);
        },

        // A click adds after the selection, or at the end. A drag that just
        // finished also emits click; that click is not a second insert.
        placeKindFromTile(kind) {
            if (this._suppressKindClick) {
                this._suppressKindClick = false;
                return;
            }
            this.placeKind(kind);
        },

        // A kind from the collection, placed on this order. The same kind can
        // be placed again: each place is its own instance. An index from a
        // drop is where the tile landed, and it wins over the selection.
        placeKind(kind, index) {
            if (!kind || this.tileTaken(kind)) return;
            let at = index;
            if (at === undefined && this.inspectorIndex >= 0) at = this.inspectorIndex + 1;
            let made = null;
            if (!this._apply(cat => {
                made = kind === Core.BAPTISM_ID
                    ? Core.placeBaptism(cat, this.selectedOrder.id, at)
                    : Core.placeKind(cat, this.selectedOrder.id, kind, at);
                return made.catalog;
            })) return;
            if (made && made.element) this.selectedElementId = made.element.id;
        },

        removeFromOrder(elementId) {
            if (this.selectedElementId === elementId) this.selectedElementId = '';
            this._apply(cat => Core.removeFromOrder(cat, this.selectedOrder.id, elementId));
        },

        // Up and down keep the focus on the button that was pressed, so a row
        // can be walked through the order from the keyboard.
        move(index, delta, event) {
            const to = index + delta;
            if (to < 0 || to >= this.selectedOrder.elementIds.length) return;
            const which = event && event.currentTarget && event.currentTarget.dataset.move;
            const id = this.selectedOrder.elementIds[index];
            if (!this._apply(cat => Core.moveInOrder(cat, this.selectedOrder.id, index, to))) return;
            if (typeof document !== 'undefined') {
                this.$nextTick(() => {
                    const btn = document.querySelector('[data-order-row="' + id + '"] [data-move="' + which + '"]');
                    if (btn && !btn.disabled) btn.focus();
                    else {
                        const other = document.querySelector('[data-order-row="' + id + '"] [data-move]:not([disabled])');
                        if (other) other.focus();
                    }
                });
            }
        },

        // The tile stays put. A pointer past a few pixels drags a copy, and
        // the gap line shows where the new instance will land.
        kindPointerDown(event, kind) {
            if (!this.editing || !kind || event.button !== 0 || this.tileTaken(kind)) return;
            const startX = event.clientX;
            const startY = event.clientY;
            const tile = event.currentTarget;
            let dragging = false;
            const move = (e) => {
                if (!dragging) {
                    if (Math.hypot(e.clientX - startX, e.clientY - startY) < 4) return;
                    dragging = true;
                    this._suppressKindClick = true;
                    this._beginKindDrag(tile);
                }
                this._moveKindDrag(e.clientX, e.clientY);
            };
            const up = () => {
                document.removeEventListener('pointermove', move);
                document.removeEventListener('pointerup', up);
                if (!dragging) return;
                const index = this._kindDropIndex;
                this._endKindDrag();
                if (index != null) this.placeKind(kind, index);
                setTimeout(() => { this._suppressKindClick = false; }, 50);
            };
            document.addEventListener('pointermove', move);
            document.addEventListener('pointerup', up);
        },

        _beginKindDrag(tile) {
            const ghost = tile.cloneNode(true);
            stripAlpine(ghost);
            ghost.classList.add('lo-kind-ghost');
            ghost.style.width = tile.getBoundingClientRect().width + 'px';
            document.body.appendChild(ghost);
            const line = document.createElement('div');
            line.className = 'lo-drop-line';
            line.hidden = true;
            document.body.appendChild(line);
            this._kindGhost = ghost;
            this._kindLine = line;
            this._kindDropIndex = null;
        },

        _moveKindDrag(x, y) {
            const ghost = this._kindGhost;
            if (ghost) {
                ghost.style.left = (x + 10) + 'px';
                ghost.style.top = (y + 10) + 'px';
            }
            const list = document.getElementById('order-elements');
            const line = this._kindLine;
            if (!list || !line) return;
            const rect = list.getBoundingClientRect();
            const inside = x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
            if (!inside) {
                line.hidden = true;
                this._kindDropIndex = null;
                return;
            }
            if (y < rect.top + 28) list.scrollTop -= 14;
            else if (y > rect.bottom - 28) list.scrollTop += 14;
            const rows = [...list.querySelectorAll('[data-order-row]')].filter((row) => row.getClientRects().length);
            const index = kindDropIndex(y, rows.map((row) => {
                const r = row.getBoundingClientRect();
                return { top: r.top, bottom: r.bottom };
            }));
            const edge = index < rows.length ? rows[index].getBoundingClientRect().top : (rows.length ? rows[rows.length - 1].getBoundingClientRect().bottom : rect.top + 8);
            this._kindDropIndex = index;
            line.hidden = false;
            line.style.left = rect.left + 'px';
            line.style.top = (edge - 2) + 'px';
            line.style.width = rect.width + 'px';
        },

        _endKindDrag() {
            if (this._kindGhost) this._kindGhost.remove();
            if (this._kindLine) this._kindLine.remove();
            this._kindGhost = null;
            this._kindLine = null;
            this._kindDropIndex = null;
        },

        // Sortable moves the DOM; Alpine owns it. Put the row back where it
        // was and let the model move it, so the two never disagree.
        initSortable() {
            if (!this.editing || typeof Sortable === 'undefined') return;
            const list = document.getElementById('order-elements');
            if (list && !this._orderSortable) {
                this._orderSortable = Sortable.create(list, {
                    animation: 150,
                    handle: '.lo-row__handle',
                    draggable: '[data-order-row]',
                    filter: '.m-empty',
                    onStart: (evt) => {
                        evt.item.dataset.dragFrom = String(indexInList(evt.from, evt.item));
                    },
                    onEnd: (evt) => {
                        if (evt.from !== evt.to) return;
                        const from = Number(evt.item.dataset.dragFrom);
                        const to = indexInList(evt.to, evt.item);
                        delete evt.item.dataset.dragFrom;
                        evt.item.remove();
                        evt.from.insertBefore(evt.item, evt.from.children[evt.oldIndex] || null);
                        if (from === to || !Number.isInteger(from)) return;
                        this._apply(cat => Core.moveInOrder(cat, this.selectedOrder.id, from, to));
                    },
                });
            }
        },

        // ── elements ────────────────────────────────────────────────────────
        updateElement(id, patch) {
            this._apply(cat => Core.updateElement(cat, id, patch));
        },

        peopleCopy(el) {
            return ((el.requests && el.requests.people) || []).map(person => ({ who: person.who }));
        },
        toggleRequests(el, on) {
            const patch = { requests: on ? { people: [{ who: 'either' }] } : null };
            if (on) {
                patch.noticeDays = Core.DEFAULT_NOTICE_LIST.slice();
                patch.elderDigest = true;
            } else {
                patch.elderDigest = false;
            }
            this.updateElement(el.id, patch);
        },
        addPerson(el) {
            const people = this.peopleCopy(el);
            if (people.length >= Core.REQUEST_PEOPLE_MAX) return;
            people.push({ who: 'either' });
            this.updateElement(el.id, { requests: { people: people } });
        },
        removePerson(el, index) {
            const people = this.peopleCopy(el);
            if (people.length <= 1) return;
            people.splice(index, 1);
            this.updateElement(el.id, { requests: { people: people } });
        },
        movePerson(el, index, delta) {
            const people = this.peopleCopy(el);
            const to = index + delta;
            if (to < 0 || to >= people.length) return;
            const moved = people.splice(index, 1)[0];
            people.splice(to, 0, moved);
            this.updateElement(el.id, { requests: { people: people } });
        },
        setPersonWho(el, index, who) {
            const people = this.peopleCopy(el);
            if (!people[index]) return;
            people[index].who = who;
            this.updateElement(el.id, { requests: { people: people } });
        },
        addDay(el) {
            if (!el) return;
            const n = parseInt(this.dayDrafts[el.id], 10);
            if (!Number.isFinite(n) || n < 1 || n > Core.NOTICE_DAYS_MAX) {
                this.editProblem = 'A day is a number from 1 to 30.';
                return;
            }
            const days = (Array.isArray(el.noticeDays) ? el.noticeDays : []).slice();
            if (days.indexOf(n) === -1) days.push(n);
            this.dayDrafts[el.id] = '';
            this.updateElement(el.id, { noticeDays: days });
        },
        removeDay(el, day) {
            const days = (el.noticeDays || []).filter(value => value !== day);
            this.updateElement(el.id, { noticeDays: days });
        },
        renameElement(id, event) {
            const el = Core.elementById(this.catalog, id);
            if (!el || event.target.value === el.name) return;
            if (!this._apply(cat => Core.updateElement(cat, id, { name: event.target.value }))) {
                event.target.value = el.name;
            }
        },

        deleteElement(id) {
            const el = Core.elementById(this.catalog, id);
            if (!el) return;
            if (!confirm('Delete "' + el.name + '"? It leaves every order. What Sundays already hold under it stays on those Sundays.')) return;
            this._apply(cat => Core.deleteElement(cat, id));
        },

        // ── save ────────────────────────────────────────────────────────────
        discard() {
            if (!this.dirty || !confirm('Throw away the changes on this page?')) return;
            this.catalog = JSON.parse(this.baseline);
            this.selectOrder(Core.orderById(this.catalog, this.selectedOrderId) ? this.selectedOrderId : Core.STANDARD_ORDER_ID);
        },

        async save() {
            if (!this.editing || this.saving || !this.dirty) return;
            const problems = Core.validateCatalog(this.catalog);
            if (problems.length) { this.editProblem = problems[0]; return; }
            this.saving = true;
            this.editProblem = '';
            try {
                this.stored = await LiturgyOrderStore.save(db, this.catalog, this.stored);
                this.baseline = JSON.stringify(this.catalog);
                this.flash('Saved');
            } catch (e) {
                console.error('Liturgy orders did not save', e);
                this.editProblem = 'The changes did not save. ' + (e && e.message ? e.message : 'Try again.');
            } finally {
                this.saving = false;
            }
        },

        flash(text) {
            this.toast = text;
            clearTimeout(this._toastTimer);
            this._toastTimer = setTimeout(() => { this.toast = ''; }, 2400);
        },
    };
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        liturgyOrdersPage,
        describeLiturgyLoadFailure,
        KIND_ICONS,
        kindDropIndex,
    };
}
