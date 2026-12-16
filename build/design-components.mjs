/* ============================================================
   design-components.mjs — the one definition of a Mosaic component

   THE PROBLEM THIS SOLVES. There were three worlds. The desktop pages
   wrote their components out by hand in Tailwind classes, so the same
   tracked-caps label existed in five spellings across six files and one
   of them used text-gray-500. The phone had a real component library in
   mobile/ui.js, drawn with inline styles, so nothing on the desktop could
   reuse it. And the design system on claude.ai described eleven React
   components matching neither.

   Nothing could be "in sync" because there was no single thing to be in
   sync WITH.

   THE SHAPE OF THE FIX. A component is plain CSS built from the design
   tokens. Not Tailwind @apply, not JSX, not a framework — plain CSS,
   because that is the only thing all three worlds can hold at once:

     the desktop  writes  class="m-btn m-btn--primary"
     the phone    writes  class="m-btn m-btn--primary"
     the design system gets the same stylesheet, verbatim

   One definition. It is generated into public/mosaic.css (which every
   page already loads), into the gallery, into the design system's own
   components.css, and into the .prompt.md files Claude Design reads when
   it composes a screen. Change it here and all four follow.

   NAMING. `m-` for Mosaic, then BEM-ish modifiers: .m-btn, .m-btn--ghost,
   .m-btn--sm. The design system's existing type helpers already use m-,
   so this keeps one prefix rather than inventing a second.

   NO RAW COLOURS. Every value is a var(--token). check-design-drift
   enforces it here like anywhere else.
   ============================================================ */

export const COMPONENTS = [
  /* ── Core ───────────────────────────────────────────────── */
  {
    name: "Button",
    cls: "m-btn",
    group: "Core",
    summary:
      "The standard action. Primary for the one thing a screen is for, secondary for the alternative, ghost for everything that would otherwise be a link.",
    variants: {
      variant: ["primary", "secondary", "ghost", "quiet", "danger", "danger-outline"],
      size: ["sm", "md", "lg"],
    },
    notes: [
      "Shadow only on primary, and only --shadow-xs. Everything else is flat — depth here comes from tonal layers and warm hairlines.",
      "Disabled drops to 40% and takes not-allowed; it is never hidden, because a control that vanishes reads as a bug.",
      "46px tall, not 40. The phone shipped 46 and it is above the 44px touch floor; one height that works on both beats two that each work on one.",
      "A button lifts 1px on hover and settles on press. That motion is the sign that it can be pressed. It is not optional, and it is not a bounce. prefers-reduced-motion keeps the colour change and drops the lift.",
      "Wrap the word in `.m-btn__label` when the button sits somewhere that collapses to icons — a PageHeader's tool or compact mode. Elsewhere the text can go straight in.",
      "When two header actions would collapse to the same glyph (or to twin icon squares that only a title can tell apart), add `.m-btn--named` so the short label stays visible in compact and phone headers. Prefer distinct icons first; named labels are the escape for ambiguous twins.",
    ],
    examples: [
      '<button class="m-btn m-btn--primary">Save the service</button>',
      '<button class="m-btn m-btn--secondary m-btn--sm">Cancel</button>',
      '<button class="m-btn m-btn--ghost">Show past dates</button>',
      '<button class="m-btn m-btn--quiet m-btn--sm"><span class="material-symbols-outlined">print</span><span class="m-btn__label">Print PDF</span></button>',
      '<button class="m-btn m-btn--secondary m-btn--sm m-btn--named"><span class="material-symbols-outlined">menu_book</span><span class="m-btn__label">Folio</span></button>',
    ],
    css: `
.m-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 8px;
  height: 46px; padding: 0 16px;
  border: 1px solid transparent; border-radius: var(--radius);
  font-family: var(--font-sans); font-size: 15px; font-weight: 600;
  line-height: 1; white-space: nowrap; cursor: pointer;
  transition: background-color var(--duration) var(--ease-standard),
              border-color var(--duration) var(--ease-standard),
              color var(--duration) var(--ease-standard),
              transform var(--duration) var(--ease-standard);
}
.m-btn:disabled, .m-btn[aria-disabled="true"] { opacity: .4; cursor: not-allowed; }
@media (hover: hover) {
  .m-btn:hover:not(:disabled) { transform: translateY(-1px); }
}
.m-btn:active:not(:disabled) { transform: translateY(0); }
@media (prefers-reduced-motion: reduce) {
  .m-btn { transition: none; }
  .m-btn:hover:not(:disabled), .m-btn:active:not(:disabled) { transform: none; }
}
.m-btn:focus-visible { outline: 2px solid var(--tertiary); outline-offset: 2px; }

/* An optional slot for the button's word. A button that only ever shows its
   word can still write the text straight in — this exists so the surfaces that
   COLLAPSE a button to its glyph (the header's tool and compact modes) have
   something to hide. A bare text node cannot be addressed by a selector. */
.m-btn__label { display: inline; }

.m-btn--sm { height: 38px; padding: 0 14px; font-size: 13.5px; }
.m-btn--lg { height: 52px; padding: 0 20px; font-size: 16px; }
.m-btn--block { width: 100%; }

.m-btn--primary {
  background: var(--primary); color: var(--on-primary);
  border-color: var(--primary); box-shadow: var(--shadow-xs);
}
.m-btn--primary:hover:not(:disabled) { background: var(--primary-container); border-color: var(--primary-container); }

.m-btn--secondary {
  background: var(--surface-container-high); color: var(--on-surface);
  border-color: var(--outline-variant);
}
.m-btn--secondary:hover:not(:disabled) { background: var(--surface-container-highest); }

.m-btn--ghost { background: transparent; color: var(--primary); }
.m-btn--ghost:hover:not(:disabled) { background: var(--surface-container); }

/* The muted toolbar action — 24 of these on the desktop, in two sizes. Not
   --ghost: that is still an action, this is closer to a link that happens
   to be a button. */
.m-btn--quiet { background: transparent; color: var(--on-surface-variant); font-weight: 600; }
.m-btn--quiet:hover:not(:disabled) { background: var(--surface-container); color: var(--primary); }

.m-btn--danger { background: var(--error); color: var(--on-error); border-color: var(--error); }
.m-btn--danger:hover:not(:disabled) { background: var(--on-error-container); border-color: var(--on-error-container); }

/* The destructive action that has to be findable without ever being the thing
   your eye lands on. Distinct from --danger because on a roster screen a
   FILLED red button collides with the red that means somebody declined — the
   loudest signal on the calendar cannot also be the colour of a button you are
   meant to walk past. */
.m-btn--danger-outline {
  background: var(--surface-container-lowest); color: var(--error); border-color: var(--error);
}
.m-btn--danger-outline:hover:not(:disabled) { background: var(--error-container); color: var(--on-error-container); }

@media (max-width: 820px) {
  .m-btn--sm {
    height: 44px; min-height: 44px;
    padding: 0 14px;
  }
}
`,
  },

  {
    name: "IconButton",
    cls: "m-icon-btn",
    group: "Core",
    summary:
      "A square button holding one Material Symbol. Toolbar actions, close buttons, the floating action button. Always carries an aria-label — an icon alone is not a name.",
    variants: { variant: ["ghost", "outline", "primary", "fab"], size: ["sm", "md", "lg"] },
    notes: [
      "Material Symbols Outlined, never Lucide and never emoji. One icon set across the product.",
      "The fab variant is the only elevated one: navy, 16px radius, --shadow-md.",
    ],
    examples: [
      '<button class="m-icon-btn m-icon-btn--ghost" aria-label="Close"><span class="material-symbols-outlined">close</span></button>',
      '<button class="m-icon-btn m-icon-btn--fab" aria-label="Add an event"><span class="material-symbols-outlined">add</span></button>',
    ],
    css: `
.m-icon-btn {
  display: inline-flex; align-items: center; justify-content: center;
  width: 36px; height: 36px; flex: 0 0 auto;
  border: 1px solid transparent; border-radius: var(--radius-sm);
  background: transparent; color: var(--on-surface-variant); cursor: pointer;
  transition: background-color var(--duration) var(--ease-standard),
              color var(--duration) var(--ease-standard),
              transform var(--duration) var(--ease-standard);
}
@media (hover: hover) {
  .m-icon-btn:hover:not(:disabled) { background: var(--surface-container); color: var(--primary); transform: translateY(-1px); }
}
.m-icon-btn:active:not(:disabled) { transform: translateY(0); }
@media (prefers-reduced-motion: reduce) {
  .m-icon-btn { transition: none; }
  .m-icon-btn:hover:not(:disabled), .m-icon-btn:active:not(:disabled) { transform: none; }
}
.m-icon-btn .material-symbols-outlined { font-size: 20px; }
.m-icon-btn:disabled { opacity: .4; cursor: not-allowed; }
.m-icon-btn:focus-visible { outline: 2px solid var(--tertiary); outline-offset: 2px; }

.m-icon-btn--sm { width: 28px; height: 28px; }
.m-icon-btn--sm .material-symbols-outlined { font-size: 18px; }
.m-icon-btn--lg { width: 44px; height: 44px; }
.m-icon-btn--lg .material-symbols-outlined { font-size: 24px; }

.m-icon-btn--ghost:hover:not(:disabled) { background: var(--surface-container); color: var(--primary); }
.m-icon-btn--outline { border-color: var(--outline-variant); background: var(--surface-container-lowest); }
.m-icon-btn--outline:hover:not(:disabled) { background: var(--surface-container); }
.m-icon-btn--primary { background: var(--primary); color: var(--on-primary); }
.m-icon-btn--fab {
  width: 56px; height: 56px; border-radius: var(--radius-xl);
  background: var(--primary); color: var(--on-primary); box-shadow: var(--shadow-md);
}
.m-icon-btn--fab .material-symbols-outlined { font-size: 26px; }

/* The unread count that sits on a bar action. Ringed in the surface it
   overlaps so it reads as attached to the icon rather than floating. */
.m-count {
  position: absolute; top: 8px; right: 8px;
  display: flex; align-items: center; justify-content: center;
  min-width: 16px; height: 16px; padding: 0 4px;
  border: 1.5px solid var(--surface-container-lowest); border-radius: var(--radius-full);
  background: var(--error); color: var(--on-error);
  font-family: var(--font-sans); font-size: 10px; font-weight: 700;
}

@media (max-width: 820px) {
  .m-icon-btn {
    width: 44px; height: 44px;
    min-width: 44px; min-height: 44px;
  }
  .m-icon-btn--sm {
    width: 44px; height: 44px;
    min-width: 44px; min-height: 44px;
  }
}
`,
  },

  /* ── Forms ──────────────────────────────────────────────── */
  {
    name: "Input",
    cls: "m-input",
    group: "Forms",
    summary:
      "A single-line text field, its label, and its error. There were four spellings of this across the app before it was named.",
    variants: { state: ["default", "invalid", "disabled"] },
    notes: [
      "48px tall on purpose: iOS zooms into any focused field under 16px and often fails to zoom back out, so the font floor and the height go together.",
      "The focus ring is steel-teal at low alpha, the one place the system uses a colour outside the token set — see --m-focus-ring.",
    ],
    examples: [
      '<label class="m-field"><span class="m-label">Email address</span><input class="m-input" type="email" /></label>',
      '<input class="m-input m-input--invalid" aria-invalid="true" value="not an email" />',
    ],
    css: `
.m-field { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.m-input {
  width: 100%; height: 48px; padding: 0 14px;
  border: 1px solid var(--outline-variant); border-radius: var(--radius);
  background: var(--surface-container-lowest); color: var(--on-surface);
  font-family: var(--font-sans); font-size: 16px;
  transition: border-color var(--duration) var(--ease-standard),
              box-shadow var(--duration) var(--ease-standard);
}
.m-input::placeholder { color: var(--on-surface-variant); opacity: .7; }
.m-input:focus { outline: none; border-color: var(--tertiary); box-shadow: 0 0 0 3px var(--m-focus-ring); }
.m-input:disabled { opacity: .5; cursor: not-allowed; background: var(--surface-container); }
.m-input--invalid, .m-input[aria-invalid="true"] { border-color: var(--error); background: var(--error-container); }
textarea.m-input { height: auto; min-height: 96px; padding: 12px 14px; line-height: 1.5; resize: vertical; }
.m-input-hint { display: block; margin-top: 6px; font-family: var(--font-sans); font-size: 12px; color: var(--on-surface-variant); }
.m-input-hint--error { color: var(--error); }
`,
  },

  {
    name: "Select",
    cls: "m-select",
    group: "Forms",
    summary: "A native dropdown matched to Input, with an inline chevron drawn as a Material Symbol rather than a bundled SVG.",
    variants: { state: ["default", "disabled"] },
    notes: ["Native, so the phone gets its own picker and the keyboard works without any of our code."],
    examples: ['<div class="m-select-wrap"><select class="m-select"><option>Sunday Service</option></select></div>'],
    css: `
.m-select-wrap { position: relative; display: block; }
.m-select-wrap::after {
  content: "expand_more"; font-family: "Material Symbols Outlined"; font-size: 20px;
  position: absolute; right: 12px; top: 50%; transform: translateY(-50%);
  color: var(--on-surface-variant); pointer-events: none;
}
.m-select {
  width: 100%; height: 48px; padding: 0 40px 0 14px; appearance: none;
  border: 1px solid var(--outline-variant); border-radius: var(--radius);
  background: var(--surface-container-lowest); color: var(--on-surface);
  font-family: var(--font-sans); font-size: 16px; cursor: pointer;
}
.m-select:focus { outline: none; border-color: var(--tertiary); box-shadow: 0 0 0 3px var(--m-focus-ring); }
.m-select:disabled { opacity: .5; cursor: not-allowed; }
`,
  },

  {
    name: "Checkbox",
    cls: "m-check",
    group: "Forms",
    summary: "A checkbox and its label, as one target. The whole row is clickable, because a 16px box is a miss on a phone.",
    variants: { state: ["default", "checked", "disabled"] },
    notes: ["Minimum 44px of tappable height even though the box itself is 18px."],
    examples: ['<label class="m-check"><input type="checkbox" /><span>Only mine</span></label>'],
    css: `
.m-check {
  display: inline-flex; align-items: center; gap: 10px; min-height: 44px; cursor: pointer;
  font-family: var(--font-sans); font-size: 15px; color: var(--on-surface);
}
.m-check input[type="checkbox"] {
  width: 18px; height: 18px; flex: 0 0 auto; margin: 0; cursor: pointer;
  accent-color: var(--primary);
}
.m-check input:disabled { cursor: not-allowed; }
.m-check:has(input:disabled) { opacity: .5; cursor: not-allowed; }
`,
  },

  {
    name: "FormPane",
    cls: "f-pane",
    group: "Forms",
    summary: "A titled panel with a head, a body, and a row of badges saying what the thing inside it is.",
    variants: { part: ["pane", "head", "name", "body", "badges"] },
    notes: [
      "From the MS-360 design. It is the form page's whole shell: the form's name, what it is (public/members, named/anonymous, open/closed) as badges, the actions, then the tabs and the body.",
      "⚠ Its shell is the same three declarations m-card-list uses — surface-container-lowest, a hairline, radius-xl. That is not an accident and not yet worth merging: a card LIST is rows, this is a titled container with a head. If a third thing wants the same shell, promote it rather than adding a fourth copy.",
      "__name is serif because it is the form's own name, the same reason m-row--serif exists.",
    ],
    examples: [
      '<div class="f-pane"><div class="f-panehead"><div><span class="m-label m-label--sm">Editing form</span><h2 class="f-panename">Monday gathering</h2></div></div><div class="f-panebody">…</div></div>',
    ],
    css: `
/* overflow is VISIBLE, not hidden: the question-type Dropdown opens a panel
   that would otherwise be clipped by this card. Nothing inside carries its own
   background, so nothing pokes out of the rounded corners either way. */
.f-pane { display: flex; flex-direction: column; background: var(--surface-container-lowest); border: 1px solid var(--outline-variant); border-radius: var(--radius-xl); overflow: visible; }
.f-panehead { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--space-md); padding: var(--space-sm) var(--space-md); border-bottom: 1px solid var(--outline-variant); }
.f-panename { margin: 4px 0 0; font-family: var(--font-serif); font-size: 26px; font-weight: 600; line-height: 1.2; color: var(--on-surface); text-wrap: pretty; }
.f-panebody { padding: var(--space-md); display: flex; flex-direction: column; gap: var(--space-md); }
.f-badgewrap { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
`,
  },

  {
    name: "QuestionEditor",
    cls: "f-qrow",
    group: "Forms",
    summary: "A question on a form being built — a row when it is shut, a panel when it is open.",
    variants: { state: ["shut", "open"], part: ["row", "number", "text", "meta", "head", "option", "add"] },
    notes: [
      "The main event of the MS-360 design, and the thing it was asked to have an opinion about. Shut, a question is one row saying its type, its option count and whether it is needed. Open, it is a panel with a left edge in --primary so you can see at a glance which one you are in.",
      "One open at a time is the PAGE's rule, not this component's — the component only knows how to be shut or open.",
      "f-add is the dashed 'Add a question' affordance. Dashed because it is not a thing yet; every other button here does something to something that exists.",
      "The type picker inside an open question is a plain m-select with optgroups. It is built for thirteen types while only three work, because a picker that grows from three loose buttons to thirteen is a redesign and a grouped list that lights up is not.",
    ],
    examples: [
      '<button class="f-qrow"><span class="f-qnum">1</span><span><span class="f-qtext">Which evening suits you?</span><span class="f-qmeta"><span>Multiple choice</span></span></span></button>',
    ],
    css: `
.f-qrow { display: flex; align-items: flex-start; gap: var(--space-sm); width: 100%; padding: 12px 14px 13px; text-align: left; background: var(--surface); border: 1px solid var(--outline-variant); border-radius: var(--radius); cursor: pointer; font-family: var(--font-sans); transition: background-color var(--duration) var(--ease-standard); }
.f-qrow:hover { background: var(--surface-container-low); }
.f-qnum { display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px; flex: 0 0 auto; margin-top: 1px; border: 1px solid var(--outline-variant); border-radius: var(--radius-sm); background: var(--surface-container); font-family: var(--font-sans); font-size: 11px; font-weight: 700; color: var(--on-surface-variant); }
.f-qtext { display: block; font-family: var(--font-serif); font-size: 17px; line-height: 1.3; color: var(--on-surface); text-wrap: pretty; }
.f-qmeta { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-top: 5px; font-family: var(--font-sans); font-size: var(--label-xs-size); font-weight: 600; letter-spacing: .12em; text-transform: uppercase; color: var(--on-surface-variant); }
.f-qopen { display: flex; flex-direction: column; gap: var(--space-sm); padding: var(--space-sm) var(--space-sm) 14px; background: var(--surface-container-low); border: 1px solid var(--outline-variant); border-left: 3px solid var(--primary); border-radius: var(--radius); }
.f-qhead { display: flex; align-items: center; gap: var(--space-base); }
.f-opt { display: flex; align-items: center; gap: var(--space-base); }
.f-opt .m-input { height: 44px; font-size: 15px; }
.f-opthead { display: flex; align-items: center; justify-content: space-between; gap: var(--space-sm); }
.f-add { display: inline-flex; align-items: center; justify-content: center; gap: var(--space-xs); min-height: 46px; padding: 0 var(--space-sm); background: transparent; border: 1px dashed var(--outline-variant); border-radius: var(--radius); color: var(--secondary); font-family: var(--font-sans); font-size: var(--label-xs-size); font-weight: 600; letter-spacing: .14em; text-transform: uppercase; cursor: pointer; transition: background-color var(--duration) var(--ease-standard); }
.f-add:hover { background: var(--surface-container); }
`,
  },

  {
    name: "SettingBlock",
    cls: "f-set",
    group: "Forms",
    summary: "A group of settings that constrain each other, each carrying its own reason.",
    variants: { part: ["block", "why"] },
    notes: [
      "⚠ f-why is the load-bearing half. On a public form both Attribution and One Response Each are off and cannot be turned on, FOR DIFFERENT REASONS — no account to attach a name to, and no way to tell one person from another. A greyed checkbox with no why is the thing this exists to prevent, and one blanket sentence over both would be a lie about one of them.",
      "Indented to 28px so the reason lines up under its checkbox's label rather than its box.",
    ],
    examples: [
      '<div class="f-set"><label class="m-check"><input type="checkbox" disabled><span>Record who answered</span></label><p class="f-why">Off, and not yours to change: a public form has no account to attach a name to.</p></div>',
    ],
    css: `
.f-set { display: flex; flex-direction: column; gap: var(--space-sm); padding: var(--space-sm) var(--space-sm) 14px; background: var(--surface-container-low); border: 1px solid var(--outline-variant); border-radius: var(--radius); }
.f-why { margin: 0 0 0 28px; font-family: var(--font-sans); font-size: 12.5px; line-height: 1.45; color: var(--on-surface-variant); text-wrap: pretty; }
`,
  },

  {
    name: "Tally",
    cls: "f-tally",
    group: "Display",
    summary: "What came back from a form — a labelled bar per option, and free-text answers as quotes.",
    variants: { part: ["tally", "bar", "quote"] },
    notes: [
      "⚠ A quote carries its handle and NEVER a date when the form is anonymous. Arrival order plus a timestamp is what lines the answers back up against the ledger of who answered, which is the join ADR-0052 exists to prevent. An attributed form may show times; the component does not care, the page decides.",
      "The bar is a track and a fill rather than a chart library. Four options on a phone is not a visualisation problem.",
      "f-barname is a fixed 8.5rem so the bars start at the same x and can be compared by eye, which is the only thing a tally is for.",
    ],
    examples: [
      '<div class="f-tally"><div class="f-bar"><span class="f-barname">Chili</span><span class="f-bartrack"><span class="f-barfill" style="width:100%"></span></span><span class="f-barnum">14 · 41%</span></div></div>',
    ],
    css: `
.f-tally { display: flex; flex-direction: column; gap: 10px; }
.f-bar { display: flex; align-items: center; gap: var(--space-sm); }
.f-barname { flex: 0 0 8.5rem; font-family: var(--font-serif); font-size: 16px; color: var(--on-surface); }
.f-bartrack { flex: 1 1 auto; height: 26px; background: var(--surface-container); border-radius: var(--radius-sm); overflow: hidden; }
.f-barfill { display: block; height: 100%; background: var(--primary-fixed); border-right: 2px solid var(--primary); }
.f-barnum { flex: 0 0 5.5rem; font-family: var(--font-sans); font-size: 13px; color: var(--on-surface-variant); }
.f-quote { padding: 13px 16px 14px; background: var(--surface-container-lowest); border: 1px solid var(--outline-variant); border-left: 2px solid var(--gold); border-radius: var(--radius); }
.f-quote p { margin: 0; font-family: var(--font-serif); font-size: 16px; line-height: 1.5; color: var(--on-surface); text-wrap: pretty; }
.f-quote span { display: block; margin-top: 7px; font-family: var(--font-sans); font-size: var(--label-xs-size); font-weight: 600; letter-spacing: .12em; text-transform: uppercase; color: var(--outline); }
`,
  },

  {
    name: "LinkRow",
    cls: "f-linkrow",
    group: "Display",
    summary: "A URL you are meant to copy, with the button to copy it.",
    notes: [
      "For a published form's link. You publish on Sunday and want the link again on Thursday, so it lives on the page rather than only in the moment of publishing.",
      "Monospace, because it is a string somebody may have to read out or check character by character.",
      "The URL carries the form's id, which is 128 bits of base58 and never its title — a readable slug would be a guessable one (ADR-0051). So it is long, and this does not try to hide that.",
      "⚠ --radius, not --radius-full. It was drawn as a pill and shipped as one, and on the form page it was then the only round-cornered thing among cards, buttons, question rows and setting blocks that are all 10px. One pill among square corners does not read as emphasis, it reads as a mistake.",
    ],
    examples: [
      '<div class="f-linkrow"><span class="material-symbols-outlined">link</span><code>mosaicmanagercstx.com/f/7bQm2xK9vRt4Lp8sYw3NcF</code><button class="m-btn m-btn--quiet m-btn--sm">Copy</button></div>',
    ],
    css: `
.f-linkrow { display: inline-flex; align-items: center; gap: var(--space-base); padding: 7px 8px 7px 14px; background: var(--surface-container-low); border: 1px solid var(--outline-variant); border-radius: var(--radius); }
.f-linkrow code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12.5px; color: var(--secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
`,
  },

  {
    name: "Breadcrumbs",
    cls: "f-crumbs",
    group: "Layout",
    summary: "Where you are in a library you can navigate into.",
    notes: [
      "MS-360 ships it reading 'Forms' and nothing else, because there is nowhere yet to go — folders arrive with MS-361 (ADR-0053). It is here now so that ticket adds depth to a page already shaped for it rather than rebuilding the navigation.",
    ],
    examples: [
      '<nav class="f-crumbs"><span class="material-symbols-outlined">folder_open</span><a href="#">Forms</a><span class="material-symbols-outlined">chevron_right</span><span>Sign-ups</span></nav>',
    ],
    css: `
.f-crumbs { display: flex; align-items: center; gap: 4px; font-family: var(--font-sans); font-size: var(--label-sm-size); font-weight: 600; letter-spacing: var(--label-sm-spacing); text-transform: uppercase; color: var(--on-surface-variant); }
.f-crumbs a { color: inherit; }
.f-crumbs .material-symbols-outlined { font-size: 16px; opacity: .5; }
`,
  },

  {
    name: "Dropdown",
    cls: "m-dropdown",
    group: "Forms",
    summary: "A picker with grouped options that opens downward, caps its height, and scrolls inside.",
    variants: { part: ["button", "panel", "group", "option"], state: ["picked", "later"] },
    notes: [
      "⚠ THIS EXISTS BECAUSE A NATIVE <select> CANNOT BE MADE TO BEHAVE. Its popup is drawn by the operating system: it will not take a font, a colour, a corner or a max-height, and the browser decides whether it opens up or down. On the form page the question-type picker had thirteen options in six groups and opened UPWARD off the top of the window, in system chrome that looked nothing like the rest of the app. None of that is fixable with CSS on the select.",
      "Opens DOWN, always, and caps at min(320px, 50vh) with the list scrolling inside. Predictable beats clever: a picker that sometimes flips is a picker you have to look for.",
      "__opt--later is for an option that is named but not built yet. It is shown, greyed and unselectable, with the word 'later' after it — a picker that grows from three entries to thirteen is a redesign, and one that shows all thirteen from the start is not.",
      "Escape closes it and a click outside closes it. Both are the caller's to wire; this is CSS.",
      "It needs an ancestor that does not clip. f-pane carries overflow:visible for exactly this.",
    ],
    examples: [
      '<div class="m-dropdown"><button class="m-dropdown__button">Short answer<span class="material-symbols-outlined">expand_more</span></button><div class="m-dropdown__panel"><div class="m-dropdown__group">Text</div><button class="m-dropdown__opt m-dropdown__opt--picked">Short answer</button></div></div>',
    ],
    css: `
.m-dropdown { position: relative; display: block; }
.m-dropdown__button {
  display: flex; align-items: center; justify-content: space-between; gap: var(--space-sm);
  width: 100%; min-height: 48px; padding: 0 var(--space-base) 0 var(--space-sm);
  background: var(--surface); border: 1px solid var(--outline-variant);
  border-radius: var(--radius); cursor: pointer;
  font-family: var(--font-sans); font-size: 15px; color: var(--on-surface); text-align: left;
  transition: background-color var(--duration) var(--ease-standard);
}
.m-dropdown__button:hover { background: var(--surface-container-low); }
.m-dropdown__button:focus-visible { outline: 2px solid var(--m-focus-ring); outline-offset: 2px; }
.m-dropdown__button .material-symbols-outlined { font-size: 20px; color: var(--on-surface-variant); flex: 0 0 auto; }
.m-dropdown__panel {
  position: absolute; top: calc(100% + 4px); left: 0; right: 0; z-index: 40;
  max-height: min(320px, 50vh); overflow-y: auto; overscroll-behavior: contain;
  padding: var(--space-xs);
  background: var(--surface-container-lowest);
  border: 1px solid var(--outline-variant); border-radius: var(--radius);
  box-shadow: var(--shadow-md);
}
.m-dropdown__group {
  padding: var(--space-base) var(--space-base) var(--space-xs);
  font-family: var(--font-sans); font-size: var(--label-xs-size); font-weight: 700;
  letter-spacing: .14em; text-transform: uppercase; color: var(--on-surface-variant);
}
.m-dropdown__opt {
  display: flex; align-items: center; justify-content: space-between; gap: var(--space-sm);
  width: 100%; padding: 9px var(--space-base);
  background: transparent; border: 0; border-radius: var(--radius-sm); cursor: pointer;
  font-family: var(--font-sans); font-size: 15px; color: var(--on-surface); text-align: left;
  transition: background-color var(--duration) var(--ease-standard);
}
.m-dropdown__opt:hover:not(:disabled) { background: var(--surface-container-low); }
.m-dropdown__opt:focus-visible { outline: 2px solid var(--m-focus-ring); outline-offset: -2px; }
.m-dropdown__opt--picked { background: var(--primary-fixed); color: var(--primary); font-weight: 600; }
.m-dropdown__opt:disabled { color: var(--outline); cursor: default; }
.m-dropdown__later {
  flex: 0 0 auto;
  font-size: var(--label-xs-size); font-weight: 600; letter-spacing: .12em;
  text-transform: uppercase; color: var(--outline);
}
`,
  },

  {
    name: "OptionCard",
    cls: "m-option",
    group: "Forms",
    summary: "One choice on a form somebody is answering, as a card you tap rather than a radio you aim at.",
    variants: { state: ["default", "picked"], lines: ["one", "many"] },
    notes: [
      "Built for MS-371 — the page a stranger answers a form on, usually on a phone, usually standing up. A native radio is an 18px target next to its label; this is the whole row, 52px tall, which is the difference between answering and giving up.",
      "NOT a Checkbox. m-check is an editor ticking a setting on a dense admin screen; this is a member choosing between three things they are reading for the first time. Same HTML input underneath, different job and different size.",
      "--picked is the answer they have chosen. It carries a fill and a heavier border rather than only a dot, because on a phone in sunlight a 10px dot is not an answer to 'which did I pick'.",
      "__said is the 'Your answer' marker, used when somebody returns to a form they already answered and needs to see what they said before they change it.",
      "The mark is drawn rather than native so it matches in both themes. The real input is visually hidden but still focusable, so the keyboard and a screen reader get an ordinary radio.",
    ],
    examples: [
      '<label class="m-option"><input type="radio" name="q3"><span class="m-option__mark"></span>Tuesday 7am</label>',
      '<label class="m-option m-option--picked"><input type="radio" name="q3" checked><span class="m-option__mark"></span>Tuesday 7pm<span class="m-option__said">Your answer</span></label>',
    ],
    css: `
.m-option {
  display: flex; align-items: center; gap: var(--space-base);
  min-height: 52px; padding: 11px var(--space-sm);
  background: var(--surface); border: 1px solid var(--outline-variant);
  border-radius: var(--radius); cursor: pointer;
  font-family: var(--font-sans); font-size: 16px; line-height: 1.35;
  color: var(--on-surface);
  transition: background-color var(--duration) var(--ease-standard);
}
.m-option:hover { background: var(--surface-container-low); }
.m-option:focus-within { outline: 2px solid var(--m-focus-ring); outline-offset: 2px; }
.m-option input { position: absolute; width: 1px; height: 1px; opacity: 0; pointer-events: none; }
.m-option__mark {
  display: flex; align-items: center; justify-content: center;
  width: 20px; height: 20px; flex: 0 0 auto;
  border: 1.5px solid var(--outline); border-radius: var(--radius-full);
}
.m-option__mark::after { content: ""; width: 10px; height: 10px; border-radius: var(--radius-full); background: transparent; }
.m-option--picked {
  background: var(--primary-fixed); border: 1.5px solid var(--tertiary); font-weight: 500;
}
.m-option--picked .m-option__mark { border-color: var(--primary); }
.m-option--picked .m-option__mark::after { background: var(--primary); }
.m-option__said {
  margin-left: auto; flex: 0 0 auto;
  font-size: var(--label-xs-size); font-weight: 700; letter-spacing: .14em;
  text-transform: uppercase; color: var(--primary);
}
`,
  },

  {
    name: "SearchBar",
    cls: "m-search",
    group: "Forms",
    summary: "An Input with a leading search glyph and a clear button that only appears once there is something to clear.",
    variants: {},
    examples: [
      '<div class="m-search"><span class="material-symbols-outlined">search</span><input placeholder="Search people" /></div>',
    ],
    css: `
.m-search { position: relative; display: flex; align-items: center; }
.m-search > .material-symbols-outlined {
  position: absolute; left: 12px; font-size: 20px; color: var(--on-surface-variant); pointer-events: none;
}
.m-search > input {
  width: 100%; height: 44px; padding: 0 14px 0 40px;
  border: 1px solid var(--outline-variant); border-radius: var(--radius-full);
  background: var(--surface-container-lowest); color: var(--on-surface);
  font-family: var(--font-sans); font-size: 15px;
}
.m-search > input:focus { outline: none; border-color: var(--tertiary); box-shadow: 0 0 0 3px var(--m-focus-ring); }
`,
  },

  {
    name: "Segmented",
    cls: "m-seg",
    group: "Forms",
    summary:
      "Two to four named choices with one of them chosen, all visible at once. For the choice that is the point of the row rather than something to go looking for in a menu.",
    variants: { fill: ["default", "fill"], size: ["md", "lg"] },
    notes: [
      "`aria-pressed=\"true\"` IS the selected state — there is no --current class. A screen reader has to be told which one is chosen, and a class alone does not.",
      "Two to four. More than that is a Select, and a single on/off is a Checkbox.",
      "--fill gives equal thirds across the full width, which is what a phone wants; --lg takes the options to 44px for touch.",
    ],
    examples: [
      '<div class="m-seg"><button class="m-seg__opt" aria-pressed="true">A man</button><button class="m-seg__opt" aria-pressed="false">A woman</button><button class="m-seg__opt" aria-pressed="false">Anyone</button></div>',
      '<div class="m-seg m-seg--fill m-seg--lg"><button class="m-seg__opt" aria-pressed="true">Anyone</button><button class="m-seg__opt" aria-pressed="false">A woman</button></div>',
    ],
    css: `
.m-seg {
  display: inline-flex; gap: 2px; padding: 3px;
  background: var(--surface-container); border: 1px solid var(--outline-variant);
  border-radius: var(--radius);
}
.m-seg__opt {
  display: inline-flex; align-items: center; justify-content: center;
  min-height: 38px; padding: 0 var(--space-sm);
  border: 0; border-radius: var(--radius-sm); background: transparent;
  color: var(--on-surface-variant);
  font-family: var(--font-sans); font-size: 11.5px; font-weight: 600;
  letter-spacing: .14em; text-transform: uppercase; white-space: nowrap; cursor: pointer;
  transition: background-color var(--duration) var(--ease-standard),
              color var(--duration) var(--ease-standard);
}
.m-seg__opt:hover { color: var(--on-surface); }
.m-seg__opt:focus-visible { outline: 2px solid var(--tertiary); outline-offset: -2px; }
.m-seg__opt[aria-pressed="true"] { background: var(--primary); color: var(--on-primary); }
/* Filled: one row of equal thirds, which is what a phone wants. */
.m-seg--fill { display: flex; width: 100%; }
.m-seg--fill .m-seg__opt { flex: 1 1 0; min-width: 0; padding: 0 var(--space-base); }
.m-seg--lg .m-seg__opt { min-height: 44px; }
`,
  },

  {
    name: "UnitField",
    cls: "m-unitfield",
    group: "Forms",
    summary: "A number and the unit it is in, as one field.",
    variants: { size: ["md", "sm"] },
    notes: [
      "The unit sits INSIDE the border. A word floating beside a box is a word that wraps away from it in a narrow column, and a number of weeks read as a number of anything is a rota that rests people for four days.",
      "The unit is text the page supplies, so it can take the singular: \"1 week's rest\", never \"1 weeks' rest\".",
      "Focus ring is the Input's, on the wrapper rather than the input, so the whole field lights up.",
    ],
    examples: [
      '<span class="m-unitfield"><input type="number" min="0" step="0.25" value="4" /><span class="m-unitfield__unit">weeks</span></span>',
      '<span class="m-unitfield m-unitfield--sm"><input type="number" min="0" step="0.25" value="1" /><span class="m-unitfield__unit">week\'s rest</span></span>',
    ],
    css: `
.m-unitfield {
  display: inline-flex; align-items: center; height: 48px; padding-right: var(--space-sm);
  border: 1px solid var(--outline-variant); border-radius: var(--radius);
  background: var(--surface-container-lowest);
  transition: border-color var(--duration) var(--ease-standard),
              box-shadow var(--duration) var(--ease-standard);
}
.m-unitfield:focus-within { border-color: var(--tertiary); box-shadow: 0 0 0 3px var(--m-focus-ring); }
.m-unitfield > input {
  width: 78px; height: 100%; padding: 0 var(--space-base) 0 14px;
  border: 0; background: transparent; color: var(--on-surface);
  font-family: var(--font-sans); font-size: 16px;
}
.m-unitfield > input:focus { outline: none; }
.m-unitfield > input:disabled { opacity: .5; cursor: not-allowed; }
.m-unitfield__unit {
  flex: 0 0 auto; font-family: var(--font-sans); font-size: 13px;
  color: var(--on-surface-variant); white-space: nowrap;
}
.m-unitfield--sm { height: 40px; }
.m-unitfield--sm > input { width: 62px; font-size: 15px; }
`,
  },

  /* ── Display ────────────────────────────────────────────── */
  {
    name: "SectionLabel",
    cls: "m-label",
    group: "Display",
    summary:
      "The quiet name of a group or a field. Sentence case, the size of a caption, never a shout.",
    variants: { size: ["sm", "md"] },
    notes: [
      "Sentence case. 13px, weight 600, almost no tracking. A label that is 10px and tracked-out capitals is unfinished.",
      "Never a heading: it labels a group or a field, it does not open one. The heading is .m-section__title or the header title.",
    ],
    examples: ['<span class="m-label">Filter by tags</span>', '<span class="m-label m-label--sm">Serving</span>'],
    css: `
.m-label {
  display: inline-block;
  font-family: var(--font-sans); font-size: 13px;
  font-weight: 600; line-height: 1.35;
  letter-spacing: 0.01em; text-transform: none;
  color: var(--on-surface-variant);
}
.m-label--sm { font-size: var(--label-xs-size); }
.m-label--lg { font-size: var(--label-md-size); }
`,
  },

  {
    name: "SerifHead",
    cls: "m-serif-head",
    group: "Display",
    summary: "An EB Garamond heading for the things a person reads rather than operates — a hymn name, a role, a one-line summary.",
    variants: { size: ["md", "lg"] },
    notes: ["Cinzel is for the page title only. This is the layer below it."],
    examples: ['<h2 class="m-serif-head">Sunday at a Glance</h2>'],
    css: `
.m-serif-head {
  margin: 0; font-family: var(--font-serif); font-size: var(--headline-md-size);
  font-weight: var(--headline-md-weight); line-height: var(--headline-md-line);
  color: var(--on-surface);
}
.m-serif-head--lg { font-size: var(--headline-lg-size); line-height: var(--headline-lg-line); }
`,
  },

  {
    name: "Card",
    cls: "m-card",
    group: "Display",
    summary: "A flat container with a warm hairline. The default surface for grouping anything.",
    variants: { variant: ["default", "interactive", "raised"], padding: ["sm", "md", "lg"] },
    notes: [
      "Flat by default. Depth is a tonal layer and a 1px --outline-variant line, not a shadow.",
      "The interactive variant lifts its background on hover; it does not grow a shadow.",
    ],
    examples: ['<div class="m-card"><span class="m-label">Next Sunday</span></div>'],
    css: `
.m-card {
  background: var(--surface-container-lowest);
  border: 1px solid var(--outline-variant); border-radius: var(--radius-xl);
  padding: var(--space-md);
}
.m-card--sm { padding: var(--space-sm); }
.m-card--lg { padding: var(--space-lg); }
@media (max-width: 640px) {
  .m-card { padding: 16px; }
  .m-card--sm { padding: var(--space-sm); }
  .m-card--lg { padding: var(--space-md); }
}
.m-card--interactive { cursor: pointer; transition: background-color var(--duration) var(--ease-standard); }
.m-card--interactive:hover { background: var(--surface-container-low); }
.m-card--raised { box-shadow: var(--shadow-sm); }
`,
  },

  {
    name: "NavCard",
    cls: "m-nav-card",
    group: "Display",
    summary:
      "The dashboard tile: a medallion, a title, one line of description. Four identical copies of this lived in shepherding-dashboard.html alone.",
    variants: { density: ["default", "dense"] },
    notes: [
      "One descriptive line, never two. The Medallion fills on hover to say the whole tile is the target.",
      "Wrap the title and the description in `.m-nav-card__body`. The centred column does not need it, but --dense lays the tile out as a row and a row needs the words to be one flex child rather than two.",
      "--dense is for the surface that shows a DOZEN of these rather than four. The centred column puts a 56px plate over a 24px serif title in --space-lg padding, which fills a fold with three tiles; --dense turns the same tile on its side, drops the plate to 40px and clamps the description at two lines. It only applies from 1024px up — a phone has the room for the shipped tile and a 56px plate is the comfortable target there.",
    ],
    examples: [
      '<a class="m-nav-card" href="#"><span class="m-medallion"><span class="material-symbols-outlined">groups</span></span><span class="m-nav-card__body"><h2 class="m-nav-card__title">People</h2><p class="m-nav-card__desc">View and manage member profiles.</p></span></a>',
    ],
    css: `
.m-nav-card {
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  text-align: center; text-decoration: none; cursor: pointer;
  background: var(--surface-container-lowest);
  border: 1px solid var(--outline-variant); border-radius: var(--radius-xl);
  padding: var(--space-lg);
  transition: background-color var(--duration) var(--ease-standard);
}
.m-nav-card:hover { background: var(--surface-container-low); }
.m-nav-card__body { display: block; min-width: 0; }
.m-nav-card__title {
  margin: 0 0 var(--space-xs); font-family: var(--font-serif);
  font-size: var(--headline-md-size); font-weight: var(--headline-md-weight);
  color: var(--on-surface); text-wrap: balance;
}
.m-nav-card__desc {
  margin: 0; font-family: var(--font-sans); font-size: 14px;
  line-height: 1.5; color: var(--on-surface-variant);
}

/* The tile on its side, for a surface carrying a dozen of them. Nothing here
   is a new value: the Medallion lands on its own --sm metrics and every length
   is a token. Below 1024px the modifier does nothing at all, which is how the
   phone keeps the shipped centred tile. */
@media (min-width: 1024px) {
  .m-nav-card--dense {
    flex-direction: row; align-items: center; justify-content: flex-start;
    gap: var(--space-sm);
    padding: var(--space-sm) var(--space-md) var(--space-sm) var(--space-sm);
    text-align: left;
  }
  .m-nav-card--dense .m-medallion { width: 40px; height: 40px; margin-bottom: 0; }
  .m-nav-card--dense .m-medallion .material-symbols-outlined { font-size: 20px; }
  .m-nav-card--dense .m-nav-card__title { margin-bottom: 1px; }
  /* Two lines of description, then stop. A tile is a label with a reason
     attached, not a paragraph, and the tiles beside it should not all grow to
     fit the longest one. */
  .m-nav-card--dense .m-nav-card__desc {
    display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2;
    overflow: hidden;
  }
}
`,
  },

  {
    name: "Medallion",
    cls: "m-medallion",
    group: "Display",
    summary: "The round icon plate on a NavCard. Fills with --primary-fixed when its card is hovered.",
    variants: { size: ["sm", "md"] },
    examples: ['<span class="m-medallion"><span class="material-symbols-outlined">folder_open</span></span>'],
    css: `
.m-medallion {
  display: inline-flex; align-items: center; justify-content: center;
  /* flex: 0 0 auto because a NavCard laid out as a row is a flex container and
     the plate is one of its children: left to shrink, a 40px circle settles at
     about 29px and goes oval. */
  width: 56px; height: 56px; flex: 0 0 auto; margin-bottom: var(--space-sm);
  border-radius: var(--radius-full); background: var(--surface-container);
  color: var(--primary);
  transition: background-color var(--duration) var(--ease-standard);
}
.m-medallion .material-symbols-outlined { font-size: 28px; font-variation-settings: "FILL" 1; }
.m-medallion--sm { width: 40px; height: 40px; margin-bottom: 0; }
.m-medallion--sm .material-symbols-outlined { font-size: 20px; }
.m-medallion--tint { background: var(--primary-fixed); }
.m-nav-card:hover .m-medallion { background: var(--primary-fixed); }
`,
  },

  {
    name: "Badge",
    cls: "m-badge",
    group: "Display",
    summary: "A small rectangular tag: a theological theme, a ministry area, a state. Rectangular, not a pill — pills read too casual against the liturgy.",
    variants: { tone: ["neutral", "primary", "secondary", "tertiary", "success", "warning", "error"] },
    notes: [
      "6px radius. A tone is a meaning, never decoration — if two badges mean the same thing they take the same tone.",
      "The phone drew these as pills until the two were reconciled. The design system's rule was the older and the deliberate one, so the rectangle won and the phone changed.",
    ],
    examples: ['<span class="m-badge m-badge--secondary">Assurance</span>'],
    css: `
.m-badge {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 2px 8px; border-radius: var(--radius-sm);
  font-family: var(--font-sans); font-size: 11.5px; font-weight: 600;
  line-height: 1.5; white-space: nowrap;
  background: var(--surface-container-high); color: var(--on-surface-variant);
}
.m-badge .material-symbols-outlined { font-size: 14px; }
/* Spelled out even though the base is already neutral: a caller composing
   m-badge--{tone} would otherwise land on a class that does not exist and
   get the right answer by accident. */
.m-badge--neutral { background: var(--surface-container-high); color: var(--on-surface-variant); }
.m-badge--primary { background: var(--primary-fixed); color: var(--primary); }
.m-badge--secondary { background: var(--secondary-container); color: var(--on-secondary-container); }
.m-badge--tertiary { background: var(--tertiary-container); color: var(--on-tertiary-container); }
.m-badge--success { background: var(--success-container); color: var(--on-success-container); }
.m-badge--warning { background: var(--warning-container); color: var(--on-warning-container); }
.m-badge--error { background: var(--error-container); color: var(--on-error-container); }
`,
  },
  {
    name: "FillIn",
    cls: "m-fill-in",
    group: "Display",
    summary: "A word in a printed announcement that each Sunday fills in — a date, a time, a place — drawn inline in the prose. As a button it adds one to the prose, or changes it for one Sunday.",
    variants: { state: ["typed", "missing"], kind: ["button"] },
    notes: [
      "Rectangular like a Badge, not a pill: it sits in the words of the liturgy's week.",
      "--typed is what an editor typed for this Sunday. --missing is a value nobody knows yet; the guide prints it as TBA, so it is dashed to be seen before then.",
      "--button is the larger target in the announcement form, with a leading add icon.",
    ],
    examples: [
      '<p>Members Meeting is <span class="m-fill-in">on Sunday, January 3</span> at <span class="m-fill-in m-fill-in--typed">5:00 pm</span> in <span class="m-fill-in m-fill-in--missing">Place</span>.</p>',
      '<button type="button" class="m-fill-in m-fill-in--button"><span class="material-symbols-outlined">add</span>Date</button>',
    ],
    css: `
.m-fill-in {
  display: inline-flex; align-items: center; gap: 2px;
  padding: 0 6px; margin: 0 1px; border-radius: var(--radius-sm);
  font-family: var(--font-sans); font-size: 0.92em; font-weight: 600;
  line-height: 1.5; white-space: nowrap; vertical-align: baseline;
  background: var(--secondary-container); color: var(--on-secondary-container);
  border: 1px solid transparent;
}
.m-fill-in .material-symbols-outlined { font-size: 14px; }
button.m-fill-in { cursor: pointer; }
button.m-fill-in:hover { border-color: var(--outline); }
button.m-fill-in:focus-visible { outline: 2px solid var(--tertiary); outline-offset: 1px; }
.m-fill-in--button { padding: 3px 10px 3px 6px; font-size: 12.5px; }
.m-fill-in--typed { background: var(--tertiary-container); color: var(--on-tertiary-container); }
.m-fill-in--missing {
  background: var(--warning-container); color: var(--on-warning-container);
  border-style: dashed; border-color: var(--on-warning-container);
}
`,
  },

  {
    name: "Avatar",
    cls: "m-avatar",
    group: "Display",
    summary:
      "A Person's Directory Photo, or their initials when there is none. Framing comes from PersonPhotoCore so the reframing preview and every card agree.",
    variants: { size: ["sm", "md", "lg"] },
    notes: ["Absent and empty are the same thing: no photo means initials, never a placeholder silhouette."],
    examples: ['<span class="m-avatar">JH</span>'],
    css: `
.m-avatar {
  display: inline-flex; align-items: center; justify-content: center;
  width: 40px; height: 40px; flex: 0 0 auto; min-width: 0; overflow: hidden;
  border-radius: var(--radius-full);
  /* border-radius does not clip a transformed child on iOS, and a flex row
     will grow this circle up to the photo's intrinsic size. The clip is what
     keeps a Directory Photo inside the circle, including in the drawer. */
  clip-path: circle(50%);
  background: var(--primary-fixed); color: var(--primary);
  font-family: var(--font-sans); font-size: 14px; font-weight: 600;
}
.m-avatar > img { width: 100%; height: 100%; min-width: 0; min-height: 0; object-fit: cover; }
.m-avatar--sm { width: 28px; height: 28px; font-size: 11px; }
.m-avatar--lg { width: 64px; height: 64px; font-size: 20px; }
`,
  },

  {
    name: "ScriptureBlock",
    cls: "m-scripture",
    group: "Display",
    summary: "A quoted passage set in EB Garamond with a gold hairline down its edge, and the reference beneath in tracked caps.",
    variants: { align: ["left", "center"] },
    examples: [
      '<blockquote class="m-scripture">For God so loved the world…<cite class="m-label">John 3:16</cite></blockquote>',
    ],
    css: `
.m-scripture {
  margin: 0; padding: var(--space-sm) 0 var(--space-sm) var(--space-md);
  border-left: 2px solid var(--gold);
  font-family: var(--font-serif); font-size: var(--body-lg-size);
  line-height: var(--body-lg-line); color: var(--on-surface);
}
.m-scripture cite { display: block; margin-top: var(--space-base); font-style: normal; }
.m-scripture--center { border-left: none; padding: var(--space-sm) 0; text-align: center; }
`,
  },

  {
    name: "Type",
    cls: "m-body-md",
    group: "Display",
    summary: "The type scale, as classes. Six roles over the three families — display for the church's own voice, serif for headings, sans for everything you read.",
    variants: { role: ["display-lg", "headline-lg", "headline-md", "body-lg", "body-md", "label-md"] },
    notes: [
      "⚠ These classes existed in build/design-tokens/typography.css — the file we PUSH to Claude Design — and nowhere the app could reach. The custom properties were spliced into the app's stylesheet; the classes wrapping them were not. So the design system documented a scale the app could not use, and a design composed against it came back full of classes that resolve to nothing in a browser. Found on the MS-360 pull (2026-09-02), where the type would have looked right in the design and silently fallen back to browser defaults in the page.",
      "They live here now because this file is the one source of m-* classes and generates into BOTH public/mosaic.css and public/mobile/tokens.css. Adding them to the token file again would recreate the split.",
      "Purely additive — no existing page used one, so nothing re-renders.",
      "m-label-md uppercases. It is the small caps label above a field, not a <label> element's default styling; m-label is the form component and a different thing.",
    ],
    examples: [
      '<h1 class="m-display-lg">Mosaic</h1>',
      '<h2 class="m-headline-lg">Inductive Bible Study</h2>',
      '<p class="m-body-md">A box that grows as they type.</p>',
      '<span class="m-label-md">Answering rung</span>',
    ],
    css: `
.m-display-lg {
  font-family: var(--font-display);
  font-size: var(--display-lg-size);
  line-height: var(--display-lg-line);
  letter-spacing: var(--display-lg-spacing);
  font-weight: var(--display-lg-weight);
  color: var(--primary);
}
.m-headline-lg {
  font-family: var(--font-serif);
  font-size: var(--headline-lg-size);
  line-height: var(--headline-lg-line);
  font-weight: var(--headline-lg-weight);
}
.m-headline-md {
  font-family: var(--font-serif);
  font-size: var(--headline-md-size);
  line-height: var(--headline-md-line);
  font-weight: var(--headline-md-weight);
}
.m-body-lg {
  font-family: var(--font-sans);
  font-size: var(--body-lg-size);
  line-height: var(--body-lg-line);
}
.m-body-md {
  font-family: var(--font-sans);
  font-size: var(--body-md-size);
  line-height: var(--body-md-line);
}
.m-label-md {
  font-family: var(--font-sans);
  font-size: var(--label-md-size);
  line-height: var(--label-md-line);
  letter-spacing: var(--label-md-spacing);
  font-weight: var(--label-md-weight);
  text-transform: uppercase;
}
`,
  },

  {
    name: "Divider",
    cls: "m-divider",
    group: "Display",
    summary: "A warm hairline between things. Vertical for toolbar groups, horizontal between sections.",
    variants: { orientation: ["horizontal", "vertical"] },
    examples: ['<span class="m-divider m-divider--vertical"></span>'],
    css: `
.m-divider { display: block; width: 100%; height: 1px; background: var(--outline-variant); border: 0; }
.m-divider--vertical { width: 1px; height: 20px; margin: 0 var(--space-xs); display: inline-block; }
`,
  },

  {
    name: "Token",
    cls: "m-token",
    group: "Display",
    summary: "A name, and the control that takes it off the list. Serif, because it is a Person.",
    variants: { variant: ["default", "plain"], size: ["md", "lg"] },
    notes: [
      "Not a Badge and not an EventChip. A Badge is a STATE and cannot be removed; an EventChip is an event on a calendar. This is one member of a list somebody is building.",
      "--plain where there is nothing to remove — a list being read rather than edited.",
      "The remove control is an IconButton, so it inherits the touch floor rather than inventing a second small-target rule.",
    ],
    examples: [
      '<span class="m-token">Sarah Whitfield<button class="m-icon-btn m-icon-btn--sm m-icon-btn--ghost" title="Take Sarah Whitfield off this list"><span class="material-symbols-outlined">close</span></button></span>',
      '<span class="m-token m-token--plain">Tom Brackley</span>',
    ],
    css: `
.m-token {
  display: inline-flex; align-items: center; gap: var(--space-xs);
  padding: 3px 4px 3px 10px;
  border: 1px solid var(--outline-variant); border-radius: var(--radius-sm);
  background: var(--surface-container-low);
  font-family: var(--font-serif); font-size: 15px; line-height: 1.3; color: var(--on-surface);
}
.m-token--plain { padding: 5px 10px; }
.m-token--lg .m-icon-btn { width: 36px; height: 36px; }
`,
  },

  {
    name: "RuleRow",
    cls: "m-rule-row",
    group: "Display",
    summary:
      "One rule, read back as a sentence in serif, with whatever it is made of underneath.",
    variants: { state: ["default", "private", "unavailable"] },
    notes: [
      "A COLUMN, not a row: the one rule made of many things carries them in __body under the sentence, indented past the icon. A rule naming eleven people must not print them in the sentence as well.",
      "Three edges, and the difference between the last two is the whole point. --unavailable is red: the rule cannot run and the editor has to act. --private is gold: the rule uses a tag an elder keeps private, it still applies, and there is nothing to fix. Red on a rule nobody can fix reads as 'delete this', and the editor would be deleting a rule an elder still means.",
      "The sentence is the product's, not the component's. This draws it; roles-manager.js and recurring-events.html decide what it says.",
    ],
    examples: [
      '<li class="m-rule-row"><div class="m-rule-row__line"><span class="material-symbols-outlined m-rule-row__icon">sell</span><span class="m-rule-row__text">Must be tagged "Sound Trained"</span></div></li>',
      '<li class="m-rule-row m-rule-row--private"><div class="m-rule-row__line"><span class="material-symbols-outlined m-rule-row__icon">lock</span><span class="m-rule-row__text">This rule uses a tag an elder keeps private. It still applies — ask an elder if it needs changing.</span></div></li>',
    ],
    css: `
.m-rule-row {
  display: flex; flex-direction: column; gap: var(--space-base);
  padding: 9px var(--space-sm);
  border: 1px solid var(--outline-variant); border-radius: var(--radius);
  background: var(--surface);
}
.m-rule-row__line { display: flex; align-items: flex-start; gap: var(--space-base); }
.m-rule-row__icon { flex: 0 0 auto; margin-top: 1px; font-size: 19px; color: var(--secondary); }
.m-rule-row__text {
  flex: 1 1 auto; min-width: 0;
  font-family: var(--font-serif); font-size: 15.5px; line-height: 1.4;
  color: var(--on-surface); text-wrap: pretty;
}
/* What the rule is made of, under what it says. */
.m-rule-row__body {
  display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-xs);
  padding-left: 27px;
}
.m-rule-row--unavailable { border-color: var(--error); }
.m-rule-row--unavailable .m-rule-row__icon,
.m-rule-row--unavailable .m-rule-row__text { color: var(--error); }
/* Still applies, and cannot be read. Not an error — nothing is broken and
   nothing should be removed. */
.m-rule-row--private { border-color: var(--gold); }
.m-rule-row--private .m-rule-row__icon { color: var(--gold); }
.m-rule-row--private .m-rule-row__text { color: var(--on-surface-variant); }
`,
  },

  {
    name: "LockedRole",
    cls: "m-locked-role",
    group: "Display",
    summary: "A Role that cannot be edited, and the one thing about it that can.",
    variants: {},
    notes: [
      "The lock is on every row, not only on the card. A row lifted out of its explanation still has to say it is not yours to change.",
      "The name is --on-surface-variant, one step back from an editable Role's. It is being listed, not offered.",
      "Exactly one control. The moment a second appears, the surface has stopped reading as locked and the decision behind it (ADR-0016) has been reversed by accident.",
    ],
    examples: [
      '<li class="m-locked-role"><span class="material-symbols-outlined m-locked-role__lock">lock</span><span class="m-locked-role__name">Preacher</span><span class="m-unitfield m-unitfield--sm"><input type="number" min="0" step="0.25" value="4" /><span class="m-unitfield__unit">weeks\' rest</span></span></li>',
    ],
    css: `
.m-locked-role {
  display: flex; align-items: center; gap: var(--space-sm);
  padding: 8px var(--space-sm);
  border: 1px solid var(--outline-variant); border-radius: var(--radius);
  background: var(--surface-container-low);
}
.m-locked-role__lock { flex: 0 0 auto; font-size: 17px; color: var(--outline); }
.m-locked-role__name {
  flex: 1 1 auto; min-width: 0;
  font-family: var(--font-serif); font-size: 16px; line-height: 1.3;
  color: var(--on-surface-variant);
}
`,
  },

  /* ── Feedback ───────────────────────────────────────────── */
  {
    name: "Spinner",
    cls: "m-spinner",
    group: "Feedback",
    summary:
      "The page's waiting state. Thirteen pages drew this by hand with the same three classes and a 48px Material Symbol.",
    variants: { size: ["sm", "md", "lg"] },
    notes: ["Use m-loading to centre it in the page body — that pairing was written out twelve separate times."],
    examples: [
      '<div class="m-loading"><span class="m-spinner material-symbols-outlined">progress_activity</span></div>',
    ],
    css: `
.m-loading { flex-grow: 1; display: flex; align-items: center; justify-content: center; }
.m-spinner { color: var(--outline); font-size: 48px; animation: m-spin 1s linear infinite; }
.m-spinner--sm { font-size: 20px; }
.m-spinner--lg { font-size: 64px; }
@keyframes m-spin { to { transform: rotate(360deg); } }
`,
  },

  {
    name: "Toast",
    cls: "m-toast",
    group: "Feedback",
    summary: "A short confirmation at the foot of the screen. Error is the only loud tone; everything else is the calm one.",
    variants: { tone: ["default", "error"] },
    notes: ["Its ink follows its background — cream on primary, white on error. --on-primary is cream, not pure white."],
    examples: ['<div class="m-toast">Saved</div>', '<div class="m-toast m-toast--error">That date is taken</div>'],
    css: `
.m-toast {
  position: fixed; bottom: 24px; left: 50%; transform: translateX(-50%); z-index: 50;
  max-width: 90%; padding: 11px 18px; border-radius: var(--radius);
  background: var(--primary); color: var(--on-primary); box-shadow: var(--shadow-lg);
  font-family: var(--font-sans); font-size: 13px; font-weight: 500; white-space: nowrap;
}
.m-toast--error { background: var(--error); color: var(--on-error); }
`,
  },

  {
    name: "EmptyState",
    cls: "m-empty",
    group: "Feedback",
    summary:
      "What a list says when it has nothing in it. An icon and one calm line inside a dashed container — never italic grey text, which reads as an apology for a state that is usually normal.",
    variants: {},
    notes: [
      "There were 23 italic-grey empty states across nine pages, against a rule the design system had already written down.",
    ],
    examples: [
      '<div class="m-empty"><span class="material-symbols-outlined">event_busy</span><p>Nothing on this week yet.</p></div>',
    ],
    css: `
.m-empty {
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: var(--space-base); padding: var(--space-lg) var(--space-md);
  border: 1px dashed var(--outline-variant); border-radius: var(--radius-xl);
  color: var(--on-surface-variant); text-align: center;
}
.m-empty .material-symbols-outlined { font-size: 32px; opacity: .8; }
.m-empty p { margin: 0; font-family: var(--font-sans); font-size: 14px; }
`,
  },

  /* ── Layout ─────────────────────────────────────────────── */
  {
    name: "Density",
    cls: "m-dense",
    group: "Layout",
    summary:
      "A desktop scale, set on the element a dense surface starts at. A professional tool has small elements; a toy has big letters and big blocks. This is the whole of the difference, expressed as tokens.",
    variants: {},
    notes: [
      "It moves NOTHING on its own — it re-points the tokens the components already read, so one class on a <body> takes a whole page down a step: Card padding is --space-md, NavCard's title is --headline-md-size, SerifHead's is --headline-md-size, and so on.",
      "⚠ FROM 1024px ONLY, AND THAT IS THE POINT. A phone is a thumb on glass and keeps every shipped size; the desktop is a mouse and can afford a 34px control. Set the class unconditionally and the phone is unharmed.",
      "Two floors are held and neither is negotiable: nothing that is a SENTENCE drops under 13px, and no pointer target drops under 32px (--m-dense-target-min). The label scale is deliberately untouched — --label-sm already ships at 11.5px, and taking tracked caps to 10px reads as cramped rather than as precise. Density comes from the space around a label, not from the label.",
      "Adopt it per surface rather than app-wide. It landed on the dashboard (MS-686); every other desktop page still carries the shipped scale until somebody has looked at it.",
      "⚠ THE HEADER IS NOT DENSE. It once dropped to 48px under this class, which made the dashboard the one page whose bar was shorter than every other page's — the top of the app jumped on the way in and out of Home. The bar belongs to the window, not to the surface below it, so it keeps PageHeader's height here too.",
    ],
    examples: ['<body class="m-dense">…</body>'],
    css: `
@media (min-width: 1024px) {
  .m-dense {
    /* Spacing — one step tighter throughout. --space-lg is the only one that
       moves far, because at 48px it was sized for the gap between sections of
       a marketing page rather than for anything inside a tool. */
    --space-xs: 3px;
    --space-base: 6px;
    --space-sm: 10px;
    --space-md: 16px;
    --space-lg: 28px;

    /* Type — each step down one. The serif character is in the family, not in
       the size. */
    --headline-lg-size: 22px;
    --headline-md-size: 17px;
    --body-lg-size: 15px;
    --body-md-size: 14px;

    /* A 16px corner on a 40px row reads as a pill. */
    --radius-xl: 12px;

    /* Three values the token set has no name for yet: what "dense" means for
       a Button and a Row, and the floor a desktop pointer target may not go
       under. */
    --m-dense-control-h: 34px;
    --m-dense-row-h: 40px;
    --m-dense-target-min: 32px;
  }

  /* 46px is a thumb on glass; a mouse needs far less. --m-dense-target-min is
     the floor, and --sm sits exactly on it. */
  .m-dense .m-btn { height: var(--m-dense-control-h); padding: 0 var(--space-sm); font-size: 13px; }
  .m-dense .m-btn--sm { height: var(--m-dense-target-min); padding: 0 var(--space-sm); font-size: 13px; }
  .m-dense .m-icon-btn--lg { width: var(--m-dense-control-h); height: var(--m-dense-control-h); }
  .m-dense .m-icon-btn .material-symbols-outlined { font-size: 19px; }

  /* 48px tall on 13px of vertical padding is a phone list. */
  .m-dense .m-row { min-height: var(--m-dense-row-h); padding: var(--space-base) var(--space-sm); }
}
`,
  },

  {
    name: "Drawer",
    cls: "m-drawer",
    group: "Layout",
    summary:
      "The navigation panel a header's hamburger opens: a navy head saying who you are, the list of places you may go, and the way out at the foot. The phone had two hand-drawn copies of this and the desktop had none.",
    variants: {},
    notes: [
      "⚠ THE LIST IS NOT THE COMPONENT'S BUSINESS. What goes in a drawer is a permission question, and this answers none of it — a caller hands it entries. On the dashboard those entries are the TILES the page just drew, so the drawer and the grid cannot disagree about who may see what.",
      "The scrim is a <button>, so clicking outside closes the drawer without a click handler on a <div>; tabindex=-1 and aria-hidden keep it out of both the tab order and the accessibility tree. Escape is the keyboard way out.",
      "The safe-area padding on the head and the foot is not decoration. On a desktop window both insets are 0, so it costs nothing — and it is what stops the panel sliding under an iPhone's status bar if this becomes the one Drawer both surfaces use.",
      "Nothing behind an open drawer is reachable: the caller sets `inert` on the page, and the component stops the body scrolling under the panel. A drawer you can Tab out of and behind is worse than no drawer.",
      "The head is navy — the one filled surface in the app besides a primary button — because the drawer is the only chrome that covers the page rather than bordering it, and it should not read as more parchment.",
    ],
    examples: [
      '<div class="m-drawer" id="app-drawer"><button class="m-drawer__scrim" tabindex="-1" aria-hidden="true"></button><nav class="m-drawer__panel" aria-label="Menu"><div class="m-drawer__head"><button class="m-icon-btn m-icon-btn--lg" aria-label="Close menu"><span class="material-symbols-outlined">menu</span></button><a class="m-drawer__who" href="profile.html"><span class="m-avatar">JH</span><span class="m-drawer__who-main"><span class="m-drawer__name">Jonathan Harris</span><span class="m-drawer__role">Elder</span></span></a></div><div class="m-drawer__list"><a class="m-drawer__item" href="index.html" aria-current="page"><span class="material-symbols-outlined">home</span><span class="m-drawer__label">Home</span></a></div><div class="m-drawer__foot"></div></nav></div>',
    ],
    css: `
.m-drawer { position: fixed; inset: 0; z-index: 60; visibility: hidden; }
.m-drawer__scrim {
  position: absolute; inset: 0; border: 0; padding: 0;
  background: color-mix(in srgb, var(--navy-900) 42%, transparent);
  opacity: 0; transition: opacity var(--duration-slow) var(--ease-standard);
}
.m-drawer__panel {
  position: absolute; top: 0; bottom: 0; left: 0;
  display: flex; flex-direction: column;
  width: 296px; max-width: 86%;
  background: var(--surface);
  border-right: 1px solid var(--outline-variant); box-shadow: var(--shadow-lg);
  overscroll-behavior: contain;
  transform: translateX(-100%);
  transition: transform var(--duration-slow) var(--ease-standard);
}

/* The state lives on the element the drawer is a child of — the caller sets
   data-drawer, and one attribute moves the scrim, the panel and the page
   behind them together. */
[data-drawer="open"] .m-drawer { visibility: visible; }
[data-drawer="open"] .m-drawer__scrim { opacity: 1; }
[data-drawer="open"] .m-drawer__panel { transform: translateX(0); }
/* Nothing scrolls under an open panel. Scrolling the page you cannot reach is
   the one thing every hand-rolled drawer in this app got wrong. */
[data-drawer="open"] { overflow: hidden; }

@media (prefers-reduced-motion: reduce) {
  .m-drawer__scrim, .m-drawer__panel { transition: none; }
}

/* The safe-area padding is carried over from the phone's drawer deliberately.
   On a desktop window both insets are 0, so it costs nothing here — and if
   this becomes the one Drawer both surfaces use, dropping it is how the panel
   ends up under an iPhone's status bar. */
.m-drawer__head {
  flex: 0 0 auto;
  padding: calc(env(safe-area-inset-top, 0px) + var(--space-base))
           var(--space-sm) var(--space-sm);
  background: var(--primary); color: var(--on-primary);
}
.m-drawer__who {
  display: flex; align-items: center; gap: 10px;
  margin-top: var(--space-xs); padding: 6px;
  border-radius: var(--radius); color: inherit; text-decoration: none;
  transition: background-color var(--duration) var(--ease-standard);
}
.m-drawer__who:hover { background: color-mix(in srgb, var(--on-primary) 12%, transparent); }
.m-drawer__who:focus-visible { outline: 2px solid var(--primary-fixed); outline-offset: 2px; }
.m-drawer__who-main { display: block; flex: 1 1 auto; min-width: 0; }
.m-drawer__name {
  display: block; font-family: var(--font-sans); font-size: 14px; font-weight: 600;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.m-drawer__role {
  display: block; font-family: var(--font-sans); font-size: 11.5px;
  color: var(--primary-fixed-dim);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}

.m-drawer__list {
  flex: 1 1 auto; min-height: 0; overflow-y: auto; overscroll-behavior: contain;
  padding: var(--space-base) var(--space-sm);
}
.m-drawer__item {
  display: flex; align-items: center; gap: 14px;
  min-height: 44px; padding: 10px 14px; margin-bottom: 2px;
  border-radius: var(--radius); color: var(--on-surface);
  font-family: var(--font-sans); font-size: 15px; font-weight: 500;
  text-decoration: none;
  transition: background-color var(--duration) var(--ease-standard),
              color var(--duration) var(--ease-standard);
}
.m-drawer__item:hover { background: var(--surface-container); color: var(--primary); }
.m-drawer__item:focus-visible { outline: 2px solid var(--tertiary); outline-offset: -2px; }
.m-drawer__item[aria-current="page"] {
  background: var(--primary-fixed); color: var(--primary); font-weight: 600;
}
.m-drawer__item .material-symbols-outlined { flex: 0 0 auto; font-size: 20px; }
.m-drawer__label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.m-drawer__foot {
  flex: 0 0 auto;
  padding: var(--space-base) var(--space-sm)
           calc(env(safe-area-inset-bottom, 0px) + var(--space-base));
  border-top: 1px solid var(--outline-variant);
}

/* A drawer is chrome. It never prints. */
@media print { .m-drawer { display: none; } }

/* Dense: 296px is the phone's width, where it is 86% of the screen. On a
   desktop the panel only has to hold the longest label, and a narrower one
   covers less of the page it came from. */
@media (min-width: 1024px) {
  .m-dense .m-drawer__panel { width: 248px; }
  .m-dense .m-drawer__item { padding: var(--space-base) var(--space-sm); }
  .m-dense .m-drawer__item .material-symbols-outlined { font-size: 19px; }
  .m-dense .m-drawer__label { font-size: 13.5px; }
}
`,
  },

  {
    name: "PageShell",
    cls: "m-page",
    group: "Layout",
    summary: "The body of a desktop page: warm background, navy ink, and one of four columns. Pick the recipe; do not invent another width.",
    variants: { recipe: ["list", "wide", "full", "reading", "tool", "door"] },
    notes: [
      "The body class is `m-page` plus at most one recipe. The long Tailwind string (`bg-background font-body-md antialiased min-h-screen flex flex-col`) is the same thing, written out, and it is retired.",
      "List (`m-page__body`) caps at --container-max. Wide (`m-page__body--wide`) is 1600px, for a directory or a month that needs the room. Full (`m-page__body--full`) has no cap, only the gutter: a working surface where every column of the screen is used, such as the Order of Service. Reading (`m-page--reading`) caps at 720px: settings, a policy. Sections (`m-page--panes`) fill the window with panes that scroll on their own. Tool (`m-page--tool`) fills the window and scrolls inside its panes. Door (`m-page--door`) centres one card. Home is a list that also carries `m-page--app` so the tiles fit the viewport.",
      "The gutter is --space-margin, the same inset the header uses. A 24px body beside a 32px bar is how pages started to look like they were not the same product.",
      "On a phone (640px and under) --space-margin drops to 12px, and a Card's padding to 16px. 32px a side spent a sixth of a 375px screen on parchment; phone platforms inset content 16px or less. Anything that wants the page gutter writes var(--space-margin), never a literal, so it follows.",
      "The bar is PageHeader's job. `.m-header` is a sibling of `.m-page__body`, not a child of the column. The page title is not repeated in the body.",
      "The kiosk and the Relations Viewer are the two exceptions, and both are written down where they break the rule. A new page is not an exception.",
    ],
    examples: [
      '<body class="m-page"><header class="m-header">…</header><main class="m-page__body">…</main></body>',
      '<body class="m-page m-page--reading"><header class="m-header">…</header><main class="m-page__body">…</main></body>',
      '<body class="m-page m-page--door"><header class="m-header">…</header><main class="m-page__body"><div class="m-door">…</div></main></body>',
    ],
    css: `
.m-page {
  min-height: 100vh; display: flex; flex-direction: column;
  margin: 0; background: var(--background); color: var(--on-background);
  font-family: var(--font-sans); font-size: var(--body-md-size); line-height: var(--body-md-line);
  -webkit-font-smoothing: antialiased;
}
.m-page__body {
  width: 100%; max-width: var(--container-max); margin: 0 auto;
  padding-left: var(--space-margin); padding-right: var(--space-margin);
  flex-grow: 1; display: flex; flex-direction: column; gap: var(--space-md);
  padding-top: var(--space-md); padding-bottom: var(--space-lg);
  min-width: 0;
}
/* A phone has no width to give a gutter. Card padding comes down with it,
   or a card's contents would still sit 24px inside a 12px margin. */
@media (max-width: 640px) {
  :root { --space-margin: 12px; }
  .m-page__body { gap: var(--space-sm); padding-top: var(--space-sm); }
}
.m-page__body--wide { max-width: 1600px; }
.m-page__body--full { max-width: none; }
.m-page--reading .m-page__body { max-width: 720px; }
.m-page--tool {
  height: 100vh; height: 100dvh; overflow: hidden;
}
.m-page--app { overflow-x: hidden; }
@media (min-width: 1024px) {
  .m-page--app { height: 100vh; height: 100dvh; overflow: hidden; }
}
.m-page--door .m-page__body {
  max-width: none; align-items: center; justify-content: center;
}
.m-door {
  width: 100%; max-width: 420px;
  display: flex; flex-direction: column; align-items: stretch; gap: var(--space-md);
}
.m-door__mark { width: 64px; height: 64px; object-fit: contain; align-self: center; }
.m-door__title {
  margin: 0; text-align: center;
  font-family: var(--font-display); font-size: 32px; font-weight: 600;
  line-height: 1.15; letter-spacing: .02em; color: var(--primary);
}
@media (min-width: 768px) {
  .m-page__body--split { flex-direction: row; align-items: flex-start; }
}
`,
  },

  {
    name: "PageHeader",
    cls: "m-header",
    group: "Layout",
    summary:
      "The strip across the top of every desktop page: the way back, the page's name, the page's actions, and the account. One component replacing the eight shapes thirty-four pages had arrived at.",
    variants: { type: ["standing", "tool"], title: ["display", "serif"] },
    notes: [
      "WHICH TYPE, in three questions. 1) Does the page fill the viewport and scroll inside its own panes? Yes → --tool. No → the Standing Bar. 2) Is the body one long scroll passing under the top of the window? Yes → --sticky. 3) Is the title a place in the app or a record in the database? A place → Cinzel. A record → __title--serif.",
      "⚠ THE BAR USES THE WHOLE WINDOW, AND HAS NO SETTING FOR ANYTHING ELSE. There was a fourth question once — how wide is the page's column? — and `--m-header-max` to answer it with. It made the top of the app move from page to page: a 720px reading page crushed Home, the title, the actions and the account into the middle third of the screen with empty parchment either side, while a 1600px table spread the same four things right out. One page bound it to a tab, so the bar jumped when you switched. Chrome is not content; it belongs to the window, and Home being in the same place on every page is the whole of what a person wants from it.",
      "Its contents sit on `--space-margin`, the same gutter the page's own body uses, so the bar lines up with the window rather than with whatever is under it.",
      "A Person's name is not chrome. Cinzel is the app's own word for a place — Calendar, Roles Manager. A record the database holds — a Person, a dated Service Guide — is set in EB Garamond, because setting somebody's name in tracked caps makes a member of the church look like a menu item.",
      "The account slot reserves 40px unconditionally. auth.js injects into #auth-container after Firebase resolves, and a bar that changes height when it lands is the layout shift this replaces.",
      "Actions live here, not stacked under the title in main. Up to three. A fourth would go behind a more_vert menu — that rule is written down but deliberately NOT built, because no page has four today and speculative chrome rots (MS-187).",
      "The bar is one line and one height on every page. The title names the place or the record. Do not put a subtitle under it — `.m-header__sub` is retired, and `.m-header--tall` is not how you make room for one. A count, a template name, or a date lives in the body or in `.m-header__actions`. A trail (`.m-header__crumbs`) replaces the back link on a page reached from more than one place, and it still fits the standing 64px bar.",
      "The header never prints. That is in the component, so no page needs its own no-print.",
      "MOTION EXCEPTION: --pulse is an infinite animation, which the system's motion rule otherwise forbids. It is kept on purpose for the two chips that mean something is broken — 'Unsaved', and a booklet over its page limit — because the pulse is what makes anyone notice. Ruled on in MS-187. It yields to prefers-reduced-motion.",
    ],
    examples: [
      '<header class="m-header"><div class="m-header__inner"><div class="m-header__lead"><a class="m-back" href="index.html"><span class="material-symbols-outlined">chevron_left</span><span class="m-back__label">Home</span></a><div class="m-header__titles"><h1 class="m-header__title">Calendar</h1></div></div><div class="m-header__actions"></div><div class="m-header__rule"></div><div class="m-header__auth" id="auth-container"></div></div></header>',
      '<header class="m-header m-header--tool m-header--sticky"><div class="m-header__inner"><div class="m-header__lead"><div class="m-header__titles"><h1 class="m-header__title m-header__title--serif">Service Guide Editor: Sunday, November 9, 2025</h1></div></div></div></header>',
      '<span class="m-badge m-badge--warning m-header__chip"><span class="m-chip-dot m-chip-dot--pulse"></span><span class="m-btn__label">Unsaved</span></span>',
    ],
    css: `
.m-header {
  --m-header-h: 64px;
  --m-header-pad: var(--space-margin);
  --m-header-title: 28px;
  --m-header-title-serif: 30px;
  --m-header-title-track: .02em;
  --m-header-title-transform: none;
  position: relative; z-index: 40; flex: 0 0 auto; width: 100%;
  background: var(--surface-container-lowest);
  border-bottom: 1px solid var(--outline-variant);
}
/* ⚠ THE BAR USES THE WHOLE WINDOW, AND NEVER THE PAGE'S COLUMN. It used to
   cap itself at whatever width the body below it was, which meant the top of
   the app moved from page to page: a 720px reading page crushed the back link,
   the title, the actions and the account into the middle third of the screen
   with empty parchment either side, while a 1600px table spread them out. On
   one page it was bound to a TAB, so the whole bar jumped when you switched.

   Chrome is not content. It belongs to the window it is drawn in, and the one
   thing a person needs from it — that Home is always in the same place — is
   exactly what aligning it to the body took away. */
.m-header__inner {
  display: flex; align-items: center; gap: var(--space-md);
  width: 100%;
  min-height: var(--m-header-h); padding: 0 var(--m-header-pad);
}
.m-header__lead { display: flex; align-items: center; gap: var(--space-sm); min-width: 0; flex: 1 1 auto; }
.m-header__titles { display: flex; flex-direction: column; justify-content: center; min-width: 0; }
.m-header__title {
  margin: 0; min-width: 0;
  font-family: var(--font-display); font-size: var(--m-header-title); font-weight: 600;
  line-height: 1.15; letter-spacing: var(--m-header-title-track);
  text-transform: var(--m-header-title-transform); color: var(--primary);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
/* The title names a record the database holds — a Person, a dated Service —
   rather than the app's own name for a place. */
.m-header__title--serif {
  font-family: var(--font-serif); font-size: var(--m-header-title-serif);
  letter-spacing: .01em; text-transform: none; color: var(--on-surface);
}
/* Retired. A second line under the title made every header a different height.
   The rule stays so an old page does not explode. Do not use the class. */
.m-header__sub {
  font-family: var(--font-sans); font-size: 13.5px; line-height: 1.35;
  color: var(--on-surface-variant);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
/* Retired with the subtitle. The standing bar is 64px. Do not use this to
   make room for a second line. */
.m-header--tall { --m-header-h: 84px; }

/* The trail, above the title, where a page can be reached from more than one
   place and which one you came from is worth keeping. It REPLACES the back
   link rather than joining it — two ways out of one page is one too many. */
.m-header__crumbs {
  display: flex; align-items: center; gap: 4px; min-width: 0;
  font-family: var(--font-sans); font-size: 13px; font-weight: 600;
  letter-spacing: 0.01em; text-transform: none;
  color: var(--on-surface-variant);
}
.m-header__crumbs a { color: inherit; text-decoration: none; white-space: nowrap; min-width: 0; overflow: hidden; text-overflow: ellipsis; transition: color var(--duration) var(--ease-standard); }
.m-header__crumbs a:hover { color: var(--primary); }
.m-header__crumbs .material-symbols-outlined { font-size: 16px; opacity: .5; flex: 0 0 auto; }

.m-header__actions { display: flex; align-items: center; gap: var(--space-base); flex: 0 0 auto; }
.m-header__rule { align-self: stretch; flex: 0 0 auto; width: 1px; margin: 14px 0; background: var(--outline-variant); }
.m-header__auth { display: flex; align-items: center; gap: var(--space-xs); flex: 0 0 auto; min-height: 40px; }
.m-header__logout { color: var(--error); }
.m-header__logout:hover:not(:disabled) { background: var(--error-container); color: var(--on-error-container); }

/* The page body scrolls under the bar. Translucent parchment and a blur, still
   one hairline, still no shadow. */
.m-header--sticky {
  position: sticky; top: 0; z-index: 50;
  background: color-mix(in srgb, var(--surface-container-lowest) 88%, transparent);
  backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px);
}

/* Full-bleed editors. One tonal step up from white says "working surface"
   without leaving the parchment — this is what replaced the navy bar, which
   was the only filled header in the app and needed a bespoke white button. */
.m-header--tool {
  --m-header-h: 56px;
  --m-header-title: 24px; --m-header-title-serif: 24px;
  position: sticky; top: 0; z-index: 50;
  background: var(--surface-container);
}
/* A tool bar's chrome is already learned and its title is the longest in the
   app, so only the primary action keeps its word. The name gets the slack. */
.m-header--tool .m-header__auth .m-btn__label,
.m-header--tool .m-header__actions .m-btn:not(.m-btn--primary) .m-btn__label { display: none; }
.m-header--tool .m-header__auth .m-btn,
.m-header--tool .m-header__actions .m-btn:not(.m-btn--primary) { width: 38px; padding: 0; }

/* A status chip in the bar: unsaved, over the page limit, refused. */
.m-header__chip { align-self: center; flex: 0 0 auto; white-space: nowrap; display: inline-flex; align-items: center; gap: 6px; }
.m-chip-dot { width: 6px; height: 6px; border-radius: var(--radius-full); background: currentColor; flex: 0 0 auto; }
.m-chip-dot--pulse { animation: m-chip-pulse 2s var(--ease-standard) infinite; }
@keyframes m-chip-pulse { 0%, 100% { opacity: 1; } 50% { opacity: .3; } }
@media (prefers-reduced-motion: reduce) { .m-chip-dot--pulse { animation: none; } }

/* A header is chrome. It never prints. */
@media print { .m-header { display: none; } }

/* ---- Phone metrics: the phone TopBar's 46px row, from the same markup the
   desktop renders. The class is how the gallery shows it at desktop width;
   the media query is how production reaches it. ---- */
.m-header--compact {
  --m-header-h: 46px; --m-header-pad: var(--space-xs);
  --m-header-title: 17px; --m-header-title-serif: 20px;
  --m-header-title-track: .06em; --m-header-title-transform: uppercase;
}
.m-header--compact .m-header__inner { gap: var(--space-xs); }
.m-header--compact .m-header__sub,
.m-header--compact .m-header__crumbs,
.m-header--compact .m-back__label,
.m-header--compact .m-btn__label,
.m-header--compact .m-header__rule { display: none; }
.m-header--compact .m-back { min-width: 44px; justify-content: center; padding-right: 0; }
.m-header--compact .m-header__actions { gap: 2px; }
.m-header--compact .m-header__title--serif { letter-spacing: .01em; }
.m-header--compact .m-header__actions .m-btn {
  width: 44px; height: 44px; padding: 0;
  background: transparent; border-color: transparent; color: var(--primary); box-shadow: none;
}
.m-header--compact .m-header__actions .m-btn--named {
  width: auto; min-width: 44px; padding: 0 10px; gap: 4px;
}
.m-header--compact .m-header__actions .m-btn--named .m-btn__label {
  display: inline; font-size: 12.5px;
}

/* ⚠ EVERY SELECTOR BELOW IS SCOPED TO .m-header, AND TWO OF THEM ONCE WERE
   NOT. .m-back__label and .m-btn__label are slots, not header parts — a
   Button anywhere on the page carries one. Written bare inside this query they
   hid the word out of EVERY button in the document under 640px, so on a phone
   the app drew rows of blank tan pills with no label and no icon in them: the
   page still worked and simply stopped saying what any of its buttons did.
   Collapsing a control to a square glyph is a thing a HEADER does to make room
   for the title; it is never a thing to do to the page (MS-674). */
@media (max-width: 640px) {
  .m-header {
    --m-header-h: 46px; --m-header-pad: var(--space-xs);
    --m-header-title: 17px; --m-header-title-serif: 20px;
    --m-header-title-track: .06em; --m-header-title-transform: uppercase;
  }
  .m-header__inner { gap: var(--space-xs); }
  .m-header__sub, .m-header__crumbs, .m-header__rule { display: none; }
  .m-header .m-back__label, .m-header .m-btn__label { display: none; }
  .m-header .m-back { min-width: 44px; justify-content: center; padding-right: 0; }
  .m-header__actions { gap: 2px; }
  .m-header__title--serif { letter-spacing: .01em; }
  .m-header__actions .m-btn {
    width: 44px; height: 44px; padding: 0;
    background: transparent; border-color: transparent; color: var(--primary); box-shadow: none;
  }
  .m-header__actions .m-btn--named {
    width: auto; min-width: 44px; padding: 0 10px; gap: 4px;
  }
  .m-header__actions .m-btn--named .m-btn__label {
    display: inline; font-size: 12.5px;
  }
}
`,
  },

  {
    name: "BackLink",
    cls: "m-back",
    group: "Layout",
    summary: "The way out of a page, top left. Eight pages wrote the same chevron-and-label by hand.",
    variants: {},
    notes: [
      "The glyph is `chevron_left`, not `arrow_back`. The phone's TopBar always drew a chevron and twenty desktop pages drew an arrow; two glyphs for one idea is the bug, and the phone's was the older and more-used answer (MS-187).",
      "The label names WHERE IT GOES — `Home`, `Calendar`, `People`. Never `Back` and never `Back to Dashboard`: the chevron already says back, so the word is wasted. This collapsed five spellings into one rule.",
      "44px minimum, because it renders on a phone in six pages and was a bare text link with no touch target.",
      "The label is a slot so the header's compact and tool modes can hide it and leave a square chevron. A bare text node cannot be addressed.",
    ],
    examples: [
      '<a class="m-back" href="index.html"><span class="material-symbols-outlined">chevron_left</span><span class="m-back__label">Home</span></a>',
    ],
    css: `
.m-back {
  display: inline-flex; align-items: center; gap: 4px; text-decoration: none;
  flex: 0 0 auto; white-space: nowrap;
  min-height: 44px; padding-right: var(--space-xs);
  color: var(--on-surface-variant);
  transition: color var(--duration) var(--ease-standard);
}
.m-back:hover { color: var(--primary); }
.m-back .material-symbols-outlined { font-size: 20px; }
.m-back__label {
  font-family: var(--font-sans); font-size: var(--label-sm-size); font-weight: var(--label-sm-weight);
  letter-spacing: var(--label-sm-spacing); text-transform: uppercase;
}
`,
  },

  {
    name: "Row",
    cls: "m-row",
    group: "Layout",
    summary:
      "One line of a list: an optional leading avatar or medallion, a title, an optional second line, something trailing. The shape the phone already used, adopted whole rather than reinvented.",
    variants: { variant: ["default", "interactive", "current"], title: ["sans", "serif"] },
    notes: [
      "On a phone the trailing action is always visible — there is no hover on touch.",
      "A serif title is for something a person reads: a hymn, a Role, somebody's name. Sans is for everything operational.",
      "--current is for a Row that is a DESTINATION: a list where picking one changes a pane beside it, rather than navigating away. Same job as `.m-picklist__item--current`, and it carries the same 3px edge on purpose, so a screen holding both kinds of list says \"you are here\" once rather than twice. A Row that merely leads somewhere never wears it.",
      "__handle is the leading drag grip on a Row in a list you reorder. It is never the only way to move a row: the trailing cluster carries move-up and move-down icon buttons, which are the keyboard and screen-reader path, and the grip itself is aria-hidden.",
    ],
    examples: [
      '<div class="m-row"><span class="m-avatar m-avatar--sm">SA</span><div class="m-row__main"><div class="m-row__title">Sarah Adams</div><div class="m-row__sub">Elder · Kids Ministry</div></div><span class="m-badge m-badge--secondary">Elder</span></div>',
    ],
    css: `
.m-row {
  display: flex; align-items: center; gap: var(--space-sm);
  width: 100%; min-height: 48px; padding: 13px 16px; text-align: left;
  border: 0; border-bottom: 1px solid var(--outline-variant);
  background: transparent; font-family: var(--font-sans);
}
.m-row:last-child, .m-row--last { border-bottom: 0; }
.m-row--interactive { cursor: pointer; }
.m-row--interactive:hover { background: var(--surface-container-low); }
.m-row--current { background: var(--surface-container-low); box-shadow: inset 3px 0 0 var(--primary); }
.m-row__main { flex: 1; min-width: 0; }
/* ⚠ BLOCK, ALWAYS. Pages write the title and sub as <span>s, and an inline
   box ignores overflow and text-overflow: the "…" never happened, and a long
   file name ran straight under the row's download and delete buttons. */
.m-row__title {
  display: block;
  font-family: var(--font-sans); font-size: 15.5px; font-weight: 500; color: var(--on-surface);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.m-row--serif .m-row__title { font-family: var(--font-serif); font-size: 17px; font-weight: 600; }
/* A name whose END is the part that matters — "Guide.pdf" beside
   "Guide v.2.pdf" — wraps instead of losing its tail to an ellipsis. */
.m-row__title--wrap {
  white-space: normal; overflow-wrap: anywhere; text-overflow: clip;
  display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3;
}
.m-row__sub {
  display: block;
  margin-top: 2px; font-size: 13px; color: var(--on-surface-variant);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.m-row__meta { flex-shrink: 0; font-size: 13px; color: var(--on-surface-variant); }
.m-row__chevron { display: flex; flex-shrink: 0; color: var(--outline); }
.m-row__handle { display: flex; flex-shrink: 0; color: var(--outline); cursor: grab; touch-action: none; }
.m-row__handle:active { cursor: grabbing; }
`,
  },

  {
    name: "CardList",
    cls: "m-card-list",
    group: "Layout",
    summary: "Rows gathered into one bordered surface, so a list reads as a single object rather than a stack of cards.",
    variants: {},
    notes: ["No padding of its own — a Row carries its own, so the hairline between rows can run the full width."],
    examples: ['<div class="m-card-list"><div class="m-row">…</div><div class="m-row">…</div></div>'],
    css: `
.m-card-list {
  background: var(--surface-container-lowest);
  border: 1px solid var(--outline-variant); border-radius: var(--radius-xl);
  overflow: hidden;
}
`,
  },

  /* ── MS-229 ─────────────────────────────────────────────────
     Six things the merged Recurring Events screen needed and the
     library did not have, plus one (.m-notice) it had in eleven
     hand-rolled copies across two pages. */

  {
    name: "SplitView",
    cls: "m-split",
    group: "Layout",
    summary:
      "A list of things beside the one that is open, where picking a row changes the whole right-hand side rather than navigating away.",
    variants: {},
    notes: [
      "The list is a PANEL, not a page. This is the shape for a screen whose subject is one of several similar things — not for a sidebar of navigation.",
      "Stacks below 1000px by media query AND container query, so it collapses correctly whether the page is narrow or the pane it sits in is.",
      "It only stops the two columns. A phone that wants the pane to REPLACE the list entirely does that itself — the component has no opinion about which of the two you are looking at.",
      "--m-split-list overrides the list width; 320px otherwise.",
    ],
    examples: [
      '<div class="m-split"><div class="m-split__list">…</div><div class="m-split__pane">…</div></div>',
    ],
    css: `
.m-split {
  display: grid; grid-template-columns: var(--m-split-list, 320px) minmax(0, 1fr);
  gap: var(--space-md); align-items: start;
}
@media (max-width: 1000px) { .m-split { grid-template-columns: minmax(0, 1fr); } }
@container (max-width: 1000px) { .m-split { grid-template-columns: minmax(0, 1fr); } }
.m-split__list { min-width: 0; }
.m-split__pane { min-width: 0; display: flex; flex-direction: column; }
`,
  },

  {
    name: "PickList",
    cls: "m-picklist",
    group: "Layout",
    summary:
      "The list half of a SplitView: rows you choose between, one of them current, each carrying a colour dot and two lines of detail.",
    variants: { state: ["default", "current"] },
    notes: [
      "Not a CardList of Rows. A Row carries one sub-line, has no current state, and TRUNCATES its title — and the one list that names the subject of the whole screen must be allowed to wrap. A clipped name there is a bug waiting to be filed.",
      "The current row is a tonal step plus a 3px --primary left edge. Both, because the tonal step alone is too quiet against a warm surface and the edge alone reads as decoration.",
    ],
    examples: [
      '<div class="m-picklist"><button class="m-picklist__item m-picklist__item--current"><span class="m-picklist__dot" style="background: var(--event-navy)"></span><span class="m-picklist__main"><span class="m-picklist__name">Sunday Service</span><span class="m-picklist__line">Every Sunday at 10:30 am</span><span class="m-picklist__meta">5 roles · next 17 Aug</span></span></button></div>',
    ],
    css: `
.m-picklist {
  background: var(--surface-container-lowest);
  border: 1px solid var(--outline-variant); border-radius: var(--radius-xl);
  overflow: hidden;
}
.m-picklist__item {
  display: flex; align-items: flex-start; gap: var(--space-base);
  width: 100%; padding: 11px var(--space-sm) 12px; text-align: left;
  background: transparent; border: 0;
  border-bottom: 1px solid var(--outline-variant);
  border-left: 3px solid transparent;
  cursor: pointer; font-family: var(--font-sans);
  transition: background-color var(--duration) var(--ease-standard);
}
.m-picklist__item:last-child { border-bottom: 0; }
.m-picklist__item:hover { background: var(--surface-container-low); }
.m-picklist__item:focus-visible { outline: 2px solid var(--tertiary); outline-offset: -2px; }
.m-picklist__item--current { background: var(--surface-container-low); border-left-color: var(--primary); }
.m-picklist__dot {
  width: 10px; height: 10px; margin-top: 5px; flex: 0 0 auto;
  border-radius: var(--radius-full); border: 1px solid var(--outline-variant);
}
.m-picklist__main { min-width: 0; flex: 1 1 auto; }

/* It WRAPS. There is no stored cap on the name, and clipping the one list
   that identifies what the rest of the screen is about is not a saving. */
.m-picklist__name {
  display: block; font-size: 14.5px; line-height: 1.35;
  color: var(--on-surface); text-wrap: pretty;
}
.m-picklist__item--current .m-picklist__name { font-weight: 600; }
.m-picklist__line { display: block; margin-top: 2px; font-size: 12px; line-height: 1.4; color: var(--on-surface-variant); }
.m-picklist__meta { display: block; margin-top: 2px; font-size: 11.5px; color: var(--outline); }
`,
  },

  {
    name: "Tabs",
    cls: "m-tabs",
    group: "Layout",
    summary:
      "The tab bar inside a pane, when one selected thing has more sides to it than a page can sensibly stack.",
    variants: { state: ["default", "current"] },
    notes: [
      "Inside a PANE, over a hairline — not across the top of a page. A page with tabs is usually a page that should have been two pages.",
      "Tracked caps at the same weight the header uses for a label, so the pane's chrome and the page's agree rather than competing.",
      "46px is the button height; this is 44 — it is chrome, not an action, and it still clears the touch floor.",
      "__dot marks a tab holding work that has not been saved. Amber, never red: red on a roster surface means somebody declined. Static, because the motion rule forbids a pulse.",
      "overflow-x: auto with the scrollbar hidden, so four tabs survive a 390px phone.",
    ],
    examples: [
      '<div class="m-tabs"><button class="m-tabs__tab m-tabs__tab--current">Rota</button><button class="m-tabs__tab">The event<span class="m-tabs__dot"></span></button></div>',
    ],
    css: `
.m-tabs {
  display: flex; align-items: stretch; gap: 2px; flex: 0 0 auto;
  overflow-x: auto; scrollbar-width: none;
  border-bottom: 1px solid var(--outline-variant);
}
.m-tabs::-webkit-scrollbar { display: none; }
.m-tabs__tab {
  display: inline-flex; align-items: center; gap: 6px; flex: 0 0 auto;
  min-height: 44px; padding: 0 var(--space-sm);
  background: transparent; border: 0; border-bottom: 2px solid transparent;
  color: var(--on-surface-variant);
  font-family: var(--font-sans); font-size: 11.5px; font-weight: 600;
  letter-spacing: .14em; text-transform: uppercase; white-space: nowrap;
  cursor: pointer;
  transition: color var(--duration) var(--ease-standard),
              border-color var(--duration) var(--ease-standard);
}
.m-tabs__tab:hover { color: var(--primary); }
.m-tabs__tab:focus-visible { outline: 2px solid var(--tertiary); outline-offset: -2px; }
.m-tabs__tab--current { color: var(--primary); border-bottom-color: var(--primary); }
/* Five tabs at .14em tracking do not fit 375px; the last one was cut mid-word. */
@media (max-width: 640px) {
  .m-tabs__tab { padding: 0 10px; letter-spacing: .08em; }
}

/* Work not yet pressed into the record. */
.m-tabs__dot { width: 6px; height: 6px; flex: 0 0 auto; border-radius: var(--radius-full); background: var(--warning); }
`,
  },

  {
    name: "ActionBar",
    cls: "m-actionbar",
    group: "Layout",
    summary:
      "A pane's own sticky footer: what the current selection adds up to, said in words on the left, and the actions that take it somewhere on the right.",
    variants: {},
    notes: [
      "It belongs to the PANE, not to a tab. Where a selection is made in one place and acted on from another, a footer that scrolls away gets drawn twice — which is exactly what it replaces.",
      "The words on the left are not a caption. They are what makes the buttons honest: how many, which ones, and what the action will quietly not touch.",
      "Hidden in print. A sticky bar over a printed rota covers the last row.",
    ],
    examples: [
      '<div class="m-actionbar"><div class="m-actionbar__said"><p class="m-actionbar__count">5 dates ticked</p><p class="m-actionbar__note">Two more come with them.</p></div><div class="m-actionbar__acts"><button class="m-btn m-btn--primary m-btn--sm">Auto-assign 7 dates</button></div></div>',
    ],
    css: `
.m-actionbar {
  position: sticky; bottom: 0; z-index: 5;
  display: flex; align-items: flex-start; gap: var(--space-md); flex-wrap: wrap;
  padding: var(--space-sm) var(--space-md);
  background: color-mix(in srgb, var(--surface-container-lowest) 92%, transparent);
  backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px);
  border-top: 1px solid var(--outline-variant);
}
.m-actionbar__said { flex: 1 1 22ch; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.m-actionbar__count { font-size: 14px; color: var(--on-surface); }
.m-actionbar__note { font-size: 12.5px; line-height: 1.45; color: var(--on-surface-variant); text-wrap: pretty; }
.m-actionbar__acts { display: flex; align-items: center; gap: var(--space-base); flex-wrap: wrap; flex: 0 0 auto; }
@media print { .m-actionbar { display: none; } }
`,
  },

  {
    name: "RotaGrid",
    cls: "m-rota",
    group: "Display",
    summary:
      "Roles down the side, dates across the top, and what is really stored in the cells. The role column stays put while the dates scroll, each column header ticks, and an unfilled place is drawn rather than left blank.",
    variants: { column: ["default", "picked"] },
    notes: [
      "⚠ THE ROLE COLUMN STAYS PUT. Eight date columns are wider than any screen, and scrolling that took the row headings away would leave you reading names three columns in with no idea which Role they are in.",
      "An unfilled place is DRAWN — a dashed ring and a word. A blank cell reads as a place somebody forgot to fill; seeing the hole before the morning it matters is the whole point of reading ahead.",
      "A ticked column is tinted the whole way down, so a selection reads as 'these dates' rather than as a row of checkboxes at the top. The header tint is stronger than the body's.",
      "__state is the one line that lets an editor pick columns from the header instead of reading every cell under it.",
      "Only __scroll scrolls sideways. The page never does.",
    ],
    examples: [
      '<div class="m-rota"><div class="m-rota__scroll"><table class="m-rota__table">…</table></div></div>',
    ],
    css: `
.m-rota {
  border: 1px solid var(--outline-variant); border-radius: var(--radius-xl);
  background: var(--surface-container-lowest); overflow: hidden;
}
.m-rota__scroll { overflow-x: auto; }
.m-rota__table {
  width: 100%; text-align: left; border-collapse: separate; border-spacing: 0;
  font-family: var(--font-sans);
}
.m-rota__table th, .m-rota__table td { border-bottom: 1px solid var(--surface-dim); vertical-align: top; }
.m-rota__table tbody tr:last-child th, .m-rota__table tbody tr:last-child td { border-bottom: 0; }
.m-rota__stick {
  position: sticky; left: 0; z-index: 2;
  background: var(--surface-container-lowest);
  border-right: 1px solid var(--surface-dim);
}
.m-rota__table thead .m-rota__stick { z-index: 3; }
.m-rota__table thead th {
  position: sticky; top: 0; z-index: 1;
  background: var(--surface-container-lowest); vertical-align: bottom;
  padding: 10px var(--space-sm);
}
.m-rota__table tbody th, .m-rota__table tbody td { padding: 10px var(--space-sm); }
.m-rota__table tbody th { font-weight: 400; min-width: 180px; }
.m-rota__col { min-width: 158px; }
.m-rota__role { display: block; font-size: 13.5px; color: var(--on-surface); }
.m-rota__rolesub { display: block; margin-top: 2px; font-size: 11px; color: var(--outline); }
.m-rota__head { display: flex; align-items: flex-start; gap: var(--space-base); cursor: pointer; }
.m-rota__day {
  display: block; font-family: var(--font-sans); font-size: 10.5px; font-weight: 600;
  letter-spacing: .12em; text-transform: uppercase; color: var(--on-surface-variant);
}
.m-rota__date { display: block; font-size: 13.5px; color: var(--on-surface); }
.m-rota__state { display: block; margin-top: 2px; font-size: 11px; color: var(--on-surface-variant); }
.m-rota__state--full { color: var(--success); }
.m-rota__state--declined { color: var(--error); }
.m-rota__state--off { color: var(--outline); }
.m-rota__table th.m-rota--picked { background: color-mix(in srgb, var(--tertiary) 13%, var(--surface-container-lowest)); }
.m-rota__table td.m-rota--picked { background: color-mix(in srgb, var(--tertiary) 7%, transparent); }
.m-rota__cell { display: flex; flex-direction: column; gap: 5px; }
.m-rota__place { display: flex; align-items: center; gap: 6px; min-width: 0; }
.m-rota__initials {
  display: flex; align-items: center; justify-content: center;
  width: 22px; height: 22px; flex: 0 0 auto;
  border-radius: var(--radius-full); border: 1px solid var(--outline-variant);
  background: var(--surface-container-high);
  font-size: 9.5px; font-weight: 600; letter-spacing: .02em; color: var(--on-surface-variant);
}
.m-rota__initials--declined { background: var(--error-container); border-color: var(--error); color: var(--on-error-container); }
.m-rota__name {
  min-width: 0; font-size: 13px; color: var(--on-surface);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.m-rota__name--declined { color: var(--error); text-decoration: line-through; }

/* An unfilled place is DRAWN. */
.m-rota__hole { display: flex; align-items: center; gap: 6px; color: var(--outline); }
.m-rota__hole-dot { width: 22px; height: 22px; flex: 0 0 auto; border-radius: var(--radius-full); border: 1px dashed var(--outline-variant); }
.m-rota__hole-label { font-size: 12.5px; font-style: italic; }
.m-rota__none { font-size: 12px; color: var(--outline); }

/* Narrow: the role column still stays put, but it stops eating half a phone. */
@media (max-width: 640px) { .m-rota__table tbody th { min-width: 132px; } .m-rota__col { min-width: 140px; } }
@container (max-width: 640px) { .m-rota__table tbody th { min-width: 132px; } .m-rota__col { min-width: 140px; } }
`,
  },

  {
    name: "Notice",
    cls: "m-notice",
    group: "Feedback",
    summary:
      "The edged bar: signed out, a read that failed, a write that half-failed, or what a selection adds up to. One component, four tones, replacing eleven hand-rolled copies.",
    variants: { tone: ["gold", "info", "warning", "error"] },
    notes: [
      "Gold is 'you are not signed in' and other doors. Info (tertiary) is what the app is telling you about your own selection. Warning is amber — something needs looking at. Error is a read or a write that failed.",
      "⚠ There is no 'danger' tone beyond --error, and nothing decorative is ever red. On the serving surfaces red already means somebody declined.",
      "The left edge carries the tone at 3px; gold and info keep the ordinary surface behind them, warning and error take their container. A gold bar with a gold background would shout as loudly as an error.",
    ],
    examples: [
      '<div class="m-notice m-notice--gold"><span class="material-symbols-outlined m-notice__icon">person_off</span><div class="m-notice__body"><p class="m-notice__title">You are not signed in.</p><p class="m-notice__text">Sign in to see the events that repeat and who is on them.</p></div><div class="m-notice__acts"><a class="m-btn m-btn--primary m-btn--sm" href="#">Sign in</a></div></div>',
    ],
    css: `
/* ⚠ IT WRAPS, AND IT HAS TO. The bar is three flex children — glyph, words,
   action — and the action is a button that cannot narrow. On a phone the words
   got whatever was left, which was about one word per line: a four-line column
   of single words beside a button, for a sentence that would have fitted on two
   lines if the button had dropped below it. 24ch is the point at which it does
   (MS-686). */
.m-notice {
  display: flex; align-items: flex-start; flex-wrap: wrap; gap: var(--space-sm);
  padding: 11px var(--space-md);
  border: 1px solid var(--outline-variant); border-left-width: 3px;
  border-radius: var(--radius); background: var(--surface-container-low);
}
.m-notice__icon { flex: 0 0 auto; font-size: 20px; color: var(--on-surface-variant); }
.m-notice__body { flex: 1 1 24ch; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.m-notice__title { font-size: 14px; color: var(--on-surface); }
.m-notice__text { font-size: 12.5px; line-height: 1.45; color: var(--on-surface-variant); text-wrap: pretty; }
.m-notice__acts { flex: 0 0 auto; display: flex; align-items: center; gap: var(--space-base); }
.m-notice--gold { border-left-color: var(--gold); }
.m-notice--gold .m-notice__icon { color: var(--gold); }
.m-notice--info { border-left-color: var(--tertiary); }
.m-notice--info .m-notice__icon { color: var(--tertiary); }
.m-notice--warning { border-left-color: var(--warning); background: var(--warning-container); }
.m-notice--warning .m-notice__icon { color: var(--on-warning-container); }
.m-notice--warning .m-notice__title, .m-notice--warning .m-notice__text { color: var(--on-warning-container); }
.m-notice--error { border-left-color: var(--error); background: var(--error-container); }
.m-notice--error .m-notice__icon,
.m-notice--error .m-notice__title,
.m-notice--error .m-notice__text { color: var(--on-error-container); }
`,
  },

  {
    name: "MonthGrid",
    cls: "m-cal",
    group: "Display",
    summary:
      "The month, seven columns wide. Rows floor at 112px and grow to what is on them; the numeral sits out of the way on the right, and a day carrying more than its row holds says so rather than hiding it.",
    notes: [
      "⚠ A CELL IS NOT A CARD. `.m-card` was tried and bent out of shape: this needs seven equal columns, a row that grows, a per-cell overflow line and a chip whose colour bar comes from data. It is the only grid of its kind in the app.",
      "Sunday carries one tonal step and nothing else does. The church's week has a shape and the grid should show it before you read a word — but tinting both ends draws a box round the weekend, which is somebody else's week, not this one's.",
      "⚠ WHICH COLUMN A CELL IS IN IS A CLASS — `--sunday`, `--rowend` — NEVER `nth-child`. Alpine's `<template x-for>` stays put as the grid's first child, so the nth cell is not the nth child and a positional rule lands one column out. That shipped once: Saturday tinted, Friday missing its rule.",
      "A day from the month either side keeps the week rule under it — a horizontal line has to run the full width — but loses its vertical, so the corners of the month dissolve rather than being ruled off into boxes nobody is meant to read. It is not tinted: two tones in a row is one too many.",
      "`--fit` divides whatever height is left into equal rows, so the month ends where the window does. You scroll for more information, never to see the rest of what is already on screen.",
      "⚠ `--open` IS A WEEK, NOT A DAY. A cell cannot be taller than its row, so opening one opens the row — and every day on that row then shows everything, rather than sitting beside empty space with events still hidden. `__grid--open` stops that grid dividing its space equally; the caller pins every cell in it to a height in pixels, so the opened week is the only one that moves and the growing is something you can watch.",
      "⚠ A ROW HEIGHT BELONGS TO THE MONTH IT WAS MEASURED IN. Where several months are laid out at once, they do not all span the same number of weeks — six weeks divide the same box into six rows, five into five. Measure the wrong one and every row comes out proportionally wrong, which reads as the whole month jumping rather than one row growing. `__grid--open` is per-grid for the same reason.",
      "⚠ THE MONTH SCROLLS INSIDE ITSELF WHILE ONE IS OPEN, AND ITS SCROLLBAR IS ALWAYS THERE. A scrollbar takes width off everything, so one turning up partway through a row growing moves anything positioned in pixels, like a rail translated by a measured offset. `--fit` says `overflow-y: scroll`, never `auto`.",
      "`__more` is at the TOP of the cell, in the head. It is the way in and the way out, and a way in at the top with a way out at the bottom is two places to look for one thing.",
    ],
    examples: [
      '<section class="m-cal"><div class="m-cal__days"><div class="m-cal__day">SUN</div>…</div><div class="m-cal__grid"><div class="m-cal__cell"><div class="m-cal__head"><span class="m-cal__num">3</span></div><div class="m-cal__events">…</div></div>…</div></section>',
    ],
    css: `
.m-cal {
  background: var(--surface-container-lowest);
  border: 1px solid var(--outline-variant); border-radius: var(--radius-xl);
  overflow: hidden;
}
.m-cal__days {
  display: grid; grid-template-columns: repeat(7, minmax(0, 1fr));
  background: var(--surface-container-low);
  border-bottom: 1px solid var(--outline-variant);
}
.m-cal__day {
  padding: 7px 11px; text-align: left;
  font-family: var(--font-sans); font-size: 12px; font-weight: 600; color: var(--on-surface-variant);
}
.m-cal__grid { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); }
.m-cal__cell {
  position: relative; display: flex; flex-direction: column; gap: 6px;
  min-width: 0; min-height: 112px; padding: 7px 0 10px; text-align: left;
  background: transparent;
  border-right: 1px solid var(--outline-variant);
  border-bottom: 1px solid var(--outline-variant);
  transition: background-color var(--duration) var(--ease-standard);
}
/* ⚠ THE COLUMN A CELL IS IN IS A CLASS, NEVER nth-child. A framework that
   renders a list leaves its own element among the children — Alpine's
   x-for template stays put as the grid's first child — so the nth cell is
   not the nth child and every rule keyed on position lands one column out.
   It is the same trap data-rail-month exists for on the rail. */
.m-cal__cell--rowend { border-right: 0; }

/* Sunday, and never a day belonging to the month either side: the church's
   week has a shape and the grid should show it before you read a word. */
.m-cal__cell--sunday:not(.m-cal__cell--outside) { background: var(--surface-container-low); }
.m-cal__cell--outside { opacity: .45; border-right-color: transparent; }
.m-cal__cell--outside + .m-cal__cell:not(.m-cal__cell--outside) { border-left: 1px solid var(--outline-variant); }
.m-cal__cell--clickable { cursor: pointer; }
.m-cal__cell--clickable:hover { background: var(--surface-container); }
.m-cal__cell:focus-visible { outline: 2px solid var(--tertiary); outline-offset: -2px; }

.m-cal__head { display: flex; align-items: center; justify-content: flex-end; gap: 5px; min-height: 23px; padding: 0 8px; }

/* The date is a record, not chrome — serif, and tabular so a column of
   them lines up. Display-face numerals read as a heading. */
.m-cal__num {
  font-family: var(--font-serif); font-size: 15px; line-height: 1;
  color: var(--on-surface); font-variant-numeric: tabular-nums;
}
.m-cal__num--outside { color: var(--outline); }
.m-cal__num--today {
  display: inline-flex; align-items: center; justify-content: center;
  min-width: 23px; height: 23px; border-radius: var(--radius-full);
  background: var(--primary); color: var(--on-primary); font-weight: 600;
}
.m-cal__flag { font-size: 16px; color: var(--error); flex: 0 0 auto; }
.m-cal__events { display: flex; flex-direction: column; gap: 3px; min-width: 0; }

/* What the day is holding and not drawing — never a silent truncation —
   and the control that opens it. It sits at the TOP of the cell, in the
   head beside the numeral, because that is where it has to be readable
   again once the row is open: a way in at the top and a way out at the
   bottom is two places to look for one thing.

   The auto right margin is what keeps the numeral against the right
   edge whether this is here or not. */
.m-cal__more {
  display: inline-flex; align-items: center; gap: 2px;
  margin-right: auto; padding: 1px 5px 1px 3px;
  background: transparent; border: 0; border-radius: var(--radius-sm);
  font-family: var(--font-sans); font-size: 11px; line-height: 1;
  color: var(--on-surface-variant); cursor: pointer;
  transition: background-color var(--duration) var(--ease-standard),
              color var(--duration) var(--ease-standard);
}
.m-cal__more:hover { background: var(--surface-container-high); color: var(--primary); }
.m-cal__more:focus-visible { outline: 2px solid var(--tertiary); outline-offset: -1px; }
.m-cal__more .material-symbols-outlined { font-size: 14px; }

/* ── Fitted to the window ─────────────────────────────────────
   The rows divide the height left after everything above them, so the
   last week ends where the window does. What a cell can hold follows
   the row rather than being fixed. */
.m-cal--fit {
  display: flex; flex-direction: column; flex: 1 1 0; min-height: 0;
  overflow-x: hidden; overflow-y: scroll; border: 0; border-radius: 0;
}
/* Sunday gets a little more room: it is the day with the most on it. */
.m-cal--fit .m-cal__days,
.m-cal--fit .m-cal__grid { grid-template-columns: minmax(0, 1.35fr) repeat(6, minmax(0, 1fr)); }
.m-cal--fit .m-cal__days { flex: none; position: sticky; top: 0; z-index: 2; }
.m-cal--fit .m-cal__grid { flex: 1 1 auto; min-height: 0; grid-auto-rows: minmax(0, 1fr); }
.m-cal--fit .m-cal__cell { min-height: 0; overflow: hidden; gap: 4px; padding: 5px 0 7px; }
.m-cal--fit .m-cal__head { min-height: 21px; }
/* Fitted, a name past two lines is cut. It is whole on the chip's
   title, on the list row, and in the cell once it is opened. */
.m-cal--fit .m-chip__label {
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
}
/* A short window has no line to spare for the date, so it shares the
   first one. The name gives way to it, never the warning underneath. */
@media (max-height: 860px) {
  .m-cal--fit .m-cal__cell { padding: 6px 0 4px; }
  .m-cal--fit .m-cal__head { position: absolute; top: 4px; right: 0; z-index: 1; }
  .m-cal--fit .m-chip__label { -webkit-line-clamp: 1; }
  .m-cal--fit .m-chip:first-of-type .m-chip__label { margin-right: 24px; }
  .m-cal--fit .m-cal__cell--holding .m-chip:first-of-type .m-chip__label { margin-right: 78px; }
}

/* ── A week opened out ────────────────────────────────────────
   A cell cannot be taller than its row, so what grows is the ROW —
   and once a row is taller, every day on it shows everything it has
   rather than sitting next to empty space with events still hidden.

   ⚠ THE OTHER ROWS ARE PINNED, NOT LEFT TO REFLOW. Dropping the
   1fr lets every row size to its own contents, which would redraw
   the whole month around the week somebody asked to read. So the
   grid stops dividing the window and the caller pins every cell to
   a height in pixels — the opened week is the only one that moves.

   The page is allowed to scroll while one is open, and only then:
   what the fit is for is a month that arrives whole, not a page that
   may never scroll.

   ⚠ align-content: start IS LOAD-BEARING, NOT TIDINESS. Auto rows
   SHARE OUT any height the grid box has beyond what its rows need,
   and the box is not the one deciding how tall it is — open, the
   page stops fitting the window and the taller of the two columns
   sizes the row, which is the right rail as often as not. Left to
   stretch, every one of the five rows took a share of the surplus
   while the cells stayed pinned to their pixel height, so all seven
   days of all five weeks grew a gap under their chips at once. One
   row was asked to move and the whole month moved. */
.m-cal--fit .m-cal__grid--open { grid-auto-rows: auto; align-content: start; }
/* Pixels, because a height has to be a number at both ends for the
   growing to be something you can watch rather than something that
   has already happened.

   ⚠ THIS RULE ONLY WORKS BECAUSE --duration-slow IS DECLARED IN THE
   SHEET THAT SHIPS IT. Motion used to be written by hand in the
   design system's spacing.css, below the generated marker, where
   nothing carried it into mosaic.css — and a var() that resolves to
   nothing does not fall back, it deletes the declaration it sits in.
   This transition never ran once. Motion is generated from
   tailwind.config.js now; test/calendar-week-open.test.js is what
   stops it drifting back out of reach. */
.m-cal--open .m-cal__cell { transition: height var(--duration-slow) var(--ease-standard); }
@media (prefers-reduced-motion: reduce) {
  .m-cal--open .m-cal__cell { transition: none; }
}
/* Whatever a fitted cell clipped to make the month fit is unclipped
   here — the whole point of opening it is to read what was cut. */
.m-cal--fit .m-cal__cell--expanded .m-chip__label {
  display: block; -webkit-line-clamp: none; overflow: visible;
}
`,
  },

  {
    name: "EventChip",
    cls: "m-chip",
    group: "Display",
    summary:
      "One event, in a day cell: its name, when and where, then a line for anything it asks of somebody. One shape, six families, none of them filled.",
    variants: { family: ["other", "sunday", "mine", "unfilled", "declined", "off"], line: ["you", "fill", "sort"] },
    notes: [
      "⚠ THE RULE THE WHOLE CALENDAR RESTS ON. A chosen event colour only ever draws the BAR down the side. What the app has to say is said in WORDS, on a line of its own. Set the bar with an inline `border-left-color` from data — it is the one value that cannot be a class.",
      "The lines, loudest last: `__line` is when and where, `__line--you` is the Role you hold, `__line--fill` is places short (amber), `__line--sort` is somebody said no (red). Amber and red are an editor's job, so a member is never drawn one.",
      "⚠ RED IS SPOKEN FOR. `--declined` means somebody said no. Nothing decorative is ever red, and no event colour includes one.",
      "A name WRAPS rather than truncating, and breaks at a space and nowhere else: `overflow-wrap: break-word` put \"Servic / e\" in a 90px cell, which is worse than either.",
      "⚠ THE FAMILIES ARE BUILT, NOT TYPED — `'m-chip--' + chipKind(ev)`. So the class checker reports most of them as unused and always will. They are not dead; deleting one silently drops a whole state off the Calendar.",
    ],
    examples: [
      '<button class="m-chip m-chip--other" style="border-left-color: var(--event-steel)"><span class="m-chip__label">Midweek Gathering</span><span class="m-chip__line">7:00 pm · Library</span></button>',
      '<button class="m-chip m-chip--unfilled" style="border-left-color: var(--event-ocean)"><span class="m-chip__label">Sunday Service</span><span class="m-chip__line">10:00 am · Main hall</span><span class="m-chip__line m-chip__line--you">You: Coffee</span><span class="m-chip__line m-chip__line--fill">2 places to fill</span></button>',
    ],
    css: `
.m-chip {
  display: block;
  width: 100%; min-width: 0; padding: 1px 6px 1px 8px; text-align: left;
  background: transparent; border: 0;
  border-left: 3px solid var(--outline-variant); border-radius: var(--radius-sm);
  cursor: pointer; font-family: var(--font-sans);
  transition: background-color var(--duration) var(--ease-standard);
}
.m-chip:hover { background: var(--surface-container); }
.m-chip:focus-visible { outline: 2px solid var(--tertiary); outline-offset: -1px; }
.m-chip__label {
  display: block; min-width: 0; font-size: 13px; font-weight: 600; line-height: 1.3;
  color: var(--on-surface);
  overflow-wrap: normal; word-break: normal; hyphens: none; text-wrap: pretty;
}
.m-chip__line {
  display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-size: 12px; line-height: 1.4; color: var(--on-surface-variant);
}
.m-chip__line--you { color: var(--primary); font-weight: 600; }
.m-chip__line--fill { color: var(--on-warning-container); font-weight: 600; }
.m-chip__line--sort { color: var(--error); font-weight: 600; }

/* In a day cell the chip is full-bleed: the column edge does the
   aligning, so it needs no corner of its own. */
.m-cal__events .m-chip { border-radius: 0; }

.m-chip--sunday .m-chip__label { font-family: var(--font-serif); font-size: 16px; font-weight: 500; line-height: 1.2; }

/* Called off, or moved away. It never carries a line asking
   for anything — there is nothing to do about it. */
.m-chip--off { border-left-style: dashed; opacity: .55; }
.m-chip--off .m-chip__label { text-decoration: line-through; }

/* Day two onwards of something running over several days: named,
   because somebody scanning Wednesday needs to know half-term is on —
   but quieter, so five days do not read as five events. */
.m-chip--continues { opacity: .7; }
`,
  },

  {
    name: "MonthStrip",
    cls: "m-strip",
    group: "Display",
    summary:
      "The phone's seven columns of days. As a week (the List) each day carries up to three dots; as a month (`m-strip--named`, the Grid) each day names up to two events in their colour, with a count for the rest. Today is a filled circle; the picked day is shaded.",
    notes: [
      "Three dots and no more. A fourth 5px dot in a ~46px cell has nowhere to go, and asking the strip to be exhaustive is asking it to stop being a glance.",
      "Two names and no more in the month. A ~50px cell fits two clipped names; a third pushes the row past what a phone shows of a month at once. `+N` says the rest exist and the day underneath lists them (MOS-41).",
      "Names, not dots, in the month: a row of coloured dots asked people to remember which colour was which, and nobody does.",
      "A dot takes the same colour the chip's family would, so the strip and the cards under it cannot disagree about what a day looks like.",
      "Two grids, not one: the weekday letters and the days. They share the column count so they line up without either knowing about the other.",
    ],
    examples: [
      '<div class="m-strip"><div class="m-strip__day">S</div>…</div><div class="m-strip"><button class="m-strip__cell m-strip__cell--current"><span class="m-strip__num">16</span><span class="m-strip__dots"><span class="m-strip__dot" style="background: var(--event-ocean)"></span></span></button>…</div>',
    ],
    css: `
.m-strip { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 2px; }
.m-strip__day {
  text-align: center; padding-bottom: 4px;
  font-family: var(--font-sans); font-size: 9.5px; font-weight: 600;
  letter-spacing: .1em; text-transform: uppercase; color: var(--outline);
}
.m-strip__cell {
  display: flex; flex-direction: column; align-items: center; gap: 3px;
  padding: 7px 0; border: 0; background: transparent;
  border-radius: var(--radius); cursor: pointer;
  transition: background-color var(--duration) var(--ease-standard);
}
.m-strip__cell--current { background: var(--surface-container); }
.m-strip__cell:focus-visible { outline: 2px solid var(--tertiary); outline-offset: -2px; }
.m-strip__num { font-family: var(--font-serif); font-size: 14px; line-height: 1; color: var(--on-surface); }
.m-strip__cell--outside .m-strip__num { color: var(--outline); }
.m-strip__cell--current .m-strip__num { color: var(--primary); font-weight: 600; }
.m-strip__dots { display: flex; gap: 2px; height: 5px; }
.m-strip__dot { width: 5px; height: 5px; border-radius: var(--radius-full); }

/* Today: a filled circle, whether or not it is the day picked. */
.m-strip__cell--today .m-strip__num {
  display: grid; place-items: center; width: 26px; height: 26px; margin: -6px 0;
  border-radius: var(--radius-full); background: var(--primary); color: var(--on-primary); font-weight: 600;
}

/* The month, with names. */
.m-strip--named { gap: 0; }
.m-strip--named .m-strip__cell {
  align-items: stretch; justify-content: flex-start; gap: 2px; min-height: 62px;
  padding: 9px 2px 3px; border-radius: 0; border-top: 1px solid var(--outline-variant); overflow: hidden;
}
.m-strip--named .m-strip__cell--current { border-radius: var(--radius); }
.m-strip--named .m-strip__num { align-self: center; margin-bottom: 6px; }
.m-strip--named .m-strip__cell--today .m-strip__num { margin: -5px 0 1px; }
.m-strip__pill {
  display: block; height: 15px; padding: 0 3px; border-radius: var(--radius-sm);
  font-family: var(--font-sans); font-size: 10.5px; font-weight: 500; line-height: 15px;
  white-space: nowrap; overflow: hidden; text-align: left;
}
/* Yours: a bar down the left in the event's own colour. */
.m-strip__pill--mine { box-shadow: inset 2px 0 0 currentColor; }
.m-strip__pill--off { text-decoration: line-through; opacity: .55; }
.m-strip__more { font-family: var(--font-sans); font-size: 10.5px; line-height: 13px; padding-left: 3px; color: var(--on-surface-variant); text-align: left; }
`,
  },

  {
    name: "Settled",
    cls: "m-settled",
    group: "Display",
    summary:
      "Where something cannot change because it is settled, the sentence is the control. Greying one out implies a permission you might one day be given.",
    variants: { size: ["md", "sm"] },
    notes: [
      "Not a disabled input, not a tooltip, not a lock glyph on its own. A disabled control says 'not for you'; this says 'not a question'.",
      "Serif, because it is read rather than operated. The rule marks it as quoted from the model rather than typed into a field.",
    ],
    examples: [
      '<p class="m-settled">Anyone at all. A Sunday Service is always public — that is settled, not a setting.</p>',
    ],
    css: `
.m-settled {
  margin: 0; padding-left: var(--space-sm);
  border-left: 2px solid var(--outline-variant);
  font-family: var(--font-serif); font-size: 16px; line-height: 1.5;
  color: var(--on-surface); text-wrap: pretty;
}
.m-settled--sm { font-size: 15px; }
`,
  },

  {
    name: "Section",
    cls: "m-section",
    group: "Layout",
    summary:
      "One labelled group. The name sits above a single surface. Rows that belong together share that surface.",
    variants: {},
    notes: [
      "The label is outside the card. A title repeated inside every card is how a list starts to look like a stack of products.",
      "The hint is one sentence, sentence case, and it is optional. It says what the group is for.",
      "Put one m-card or one m-card-list inside. Do not put a card inside a card.",
    ],
    examples: [
      '<section class="m-section"><div class="m-section__head"><h2 class="m-section__title">Security</h2><p class="m-section__hint">Change the password on this account.</p></div><div class="m-card">…</div></section>',
    ],
    css: `
.m-section { display: flex; flex-direction: column; gap: var(--space-sm); min-width: 0; }
.m-section__head { display: flex; flex-direction: column; gap: 2px; }
.m-section__title {
  margin: 0; font-family: var(--font-serif); font-size: 22px; font-weight: 600;
  line-height: 1.25; color: var(--on-surface);
}
.m-section__hint {
  margin: 0; font-family: var(--font-sans); font-size: 14px; line-height: 1.45;
  color: var(--on-surface-variant);
}
`,
  },

  {
    name: "Side",
    cls: "m-side",
    group: "Layout",
    summary:
      "Facts that stay beside the work: a glance, an identity, the frame a form is written inside. They do not scroll off the screen.",
    variants: {},
    notes: [
      "Put `m-with-side` on the row that holds the work and the card, and `m-side` on the card. From 1024px the card sticks under the header, grows no taller than the viewport, and scrolls inside itself. Below that the card stacks, because a side column that cannot stay in view is a second page.",
      "The card holds a title and a defined set of facts — about six — not the rest of the page. If the facts run long, `.m-side__scroll` is the part that moves. The title stays.",
      "A button lifts. A side card does not. Motion on the card would say it is a control.",
    ],
    examples: [
      '<div class="m-with-side"><div class="m-side"><h2 class="m-section__title">Sunday</h2><div class="m-side__scroll">…</div></div><div>…</div></div>',
    ],
    css: `
.m-with-side { align-items: start; }
.m-side { align-self: start; min-width: 0; min-height: 0; }
.m-side__scroll { min-height: 0; }
@media (min-width: 1024px) {
  .m-with-side > .m-side {
    position: sticky;
    top: calc(64px + var(--space-md));
    max-height: calc(100dvh - 64px - var(--space-lg));
    overflow: auto;
  }
  .m-with-side > .m-side:has(> .m-side__scroll) {
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .m-with-side > .m-side > .m-side__scroll {
    flex: 1 1 auto;
    overflow: auto;
  }
}
`,
  },

  {
    name: "Panes",
    cls: "m-panes",
    group: "Layout",
    summary:
      "The whole window, ruled into sections that each scroll on their own. For a screen somebody works in, where cards floating on a page would leave most of it empty.",
    variants: { pane: ["default", "low", "tint"], bar: ["default", "plain"] },
    notes: [
      "Put `m-page--panes` on the body, `m-panes` on the row, and set `grid-template-columns` on the page. From 1000px the page fits the window and only `m-pane__scroll` moves. Narrower, or in the phone shell, the panes stack and the page scrolls as usual.",
      "A section is told apart by its ground, its heading band and the 2px rule beside it. Never a shadow and never a rounded corner: it is part of the window, not an object on it.",
      "`m-pane__scroll` carries the app's own scrollbar: slim, warm, no arrows. ⚠ Do not add `scrollbar-width` beside it. Where a browser knows both, the standard property wins and the stock bar comes back.",
      "`m-pane__stack` is two sections sharing one column, each with half the height.",
    ],
    examples: [
      '<div class="m-panes" style="grid-template-columns: 1fr 1fr"><section class="m-pane"><div class="m-pane__bar"><h2 class="m-pane__title">Scheduled <span class="m-pane__count">4</span></h2></div><div class="m-pane__scroll">…</div></section><section class="m-pane m-pane--tint"><div class="m-pane__bar"><h2 class="m-pane__title">Away</h2></div><div class="m-pane__scroll">…</div></section></div>',
    ],
    css: `
.m-pane { min-width: 0; background: var(--surface-container-lowest); }
.m-pane--low { background: var(--surface-container-low); }
.m-pane--tint { background: var(--surface-container); }
.m-pane__bar {
  display: flex; align-items: center; gap: 12px;
  min-height: 56px; padding: 8px 20px;
  background: var(--surface-container-highest);
  border-bottom: 1px solid var(--outline);
}
.m-pane__bar--plain { background: transparent; border-bottom-color: var(--outline-variant); }
.m-pane__title {
  margin: 0; display: flex; align-items: center; gap: 8px; min-width: 0;
  font-family: var(--font-sans); font-size: 15px; font-weight: 600; color: var(--on-surface);
}
.m-pane__count {
  min-width: 20px; padding: 2px 6px; border-radius: 10px; text-align: center;
  background: var(--surface-container-lowest); color: var(--on-surface-variant);
  font-size: 12px; font-weight: 600; line-height: 1.35; font-variant-numeric: tabular-nums;
}
.m-pane__count--warn { background: var(--warning); color: var(--on-surface); }
.m-pane__link {
  display: inline-flex; align-items: center; gap: 4px; padding: 4px 0;
  border: 0; background: none; cursor: pointer; white-space: nowrap;
  font-family: var(--font-sans); font-size: 13px; font-weight: 600; color: var(--secondary);
}
.m-pane__link:hover { text-decoration: underline; }
.m-pane__link:disabled { opacity: .5; cursor: not-allowed; }
.m-pane__link:focus-visible { outline: 2px solid var(--tertiary); outline-offset: 2px; border-radius: 2px; }
.m-pane__link .material-symbols-outlined { font-size: 18px; }

.m-pane__scroll::-webkit-scrollbar { width: 10px; height: 10px; }
.m-pane__scroll::-webkit-scrollbar-track { background: transparent; }
.m-pane__scroll::-webkit-scrollbar-thumb {
  background: color-mix(in srgb, var(--outline) 55%, transparent);
  border: 3px solid transparent; background-clip: padding-box; border-radius: 5px;
}
.m-pane__scroll::-webkit-scrollbar-thumb:hover { background-color: var(--outline); }
@supports not selector(::-webkit-scrollbar) {
  .m-pane__scroll { scrollbar-width: thin; scrollbar-color: var(--outline) transparent; }
}

@media (min-width: 1000px) {
  html:not(.shell-mobile) .m-page--panes { height: 100vh; height: 100dvh; min-height: 0; overflow: hidden; }
  html:not(.shell-mobile) .m-page--panes .m-page__body {
    flex: 1 1 auto; min-height: 0; max-width: none; padding: 0; gap: 0;
  }
  html:not(.shell-mobile) .m-panes { flex: 1 1 auto; min-height: 0; display: grid; grid-template-rows: minmax(0, 1fr); }
  html:not(.shell-mobile) .m-pane { min-height: 0; display: flex; flex-direction: column; }
  html:not(.shell-mobile) .m-panes > * + * { border-left: 2px solid var(--outline); }
  html:not(.shell-mobile) .m-pane__bar { flex: none; }
  html:not(.shell-mobile) .m-pane__scroll { flex: 1 1 0; min-height: 0; overflow-y: auto; }
  html:not(.shell-mobile) .m-pane__stack { min-width: 0; min-height: 0; display: flex; flex-direction: column; }
  html:not(.shell-mobile) .m-pane__stack > .m-pane { flex: 1 1 0; }
  html:not(.shell-mobile) .m-pane__stack > .m-pane + .m-pane { border-top: 2px solid var(--outline); }
}
`,
  },

  {
    name: "Toolbar",
    cls: "m-toolbar",
    group: "Layout",
    summary:
      "The row above a list: search on the left, filters and a quiet count on the right. Not a second header.",
    variants: {},
    notes: [
      "One search field. Filters sit beside it, not in a panel of their own, unless there are more than three.",
      "The primary action of the page stays in the header. The toolbar does not grow a second primary button.",
    ],
    examples: [
      '<div class="m-toolbar"><span class="m-search"><span class="material-symbols-outlined">search</span><input type="search" placeholder="Search people" /></span><div class="m-toolbar__cluster"></div></div>',
    ],
    css: `
.m-toolbar {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
  gap: var(--space-sm);
}
.m-toolbar__cluster { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-sm); min-width: 0; }
.m-toolbar .m-search { flex: 1 1 220px; max-width: 420px; }
`,
  },

  {
    name: "Prose",
    cls: "m-prose",
    group: "Display",
    summary:
      "A reading column: a policy, a letter. Serif for the opening, Cinzel for the sections, sans for the body.",
    variants: {},
    notes: [
      "Lives inside m-page--reading. The page title is the header's. Do not repeat it as an h1 in the column.",
      "Section headings are separated by a hairline, because a policy is a sequence of topics, not a stack of cards.",
    ],
    examples: [
      '<article class="m-prose"><p class="m-prose__lede">A private tool for the members of a church.</p><h2>Who is responsible</h2><p>Write to the church office.</p></article>',
    ],
    css: `
.m-prose { font-size: 17px; line-height: 1.65; color: var(--on-surface); }
.m-prose__lede {
  margin: 0 0 var(--space-md);
  font-family: var(--font-serif); font-size: 22px; line-height: 1.4;
  color: var(--on-surface-variant);
}
.m-prose h2 {
  font-family: var(--font-display); font-size: 21px; font-weight: 600;
  color: var(--primary); letter-spacing: .02em;
  margin: var(--space-lg) 0 var(--space-sm);
  padding-top: var(--space-md);
  border-top: 1px solid var(--outline-variant);
}
.m-prose h2:first-of-type { border-top: 0; padding-top: 0; margin-top: 0; }
.m-prose p, .m-prose li { margin: 0 0 14px; }
.m-prose ul { padding-left: 1.25rem; }
.m-prose strong { color: var(--primary); font-weight: 600; }
.m-prose a { color: var(--primary); }
`,
  },

  {
    name: "Lede",
    cls: "m-lede",
    group: "Display",
    summary:
      "An opening sentence inside a document, such as a policy. Not a second line under the header title.",
    variants: {},
    notes: [
      "The header is one line. Do not put this sentence under the title, and do not use .m-header__sub.",
      "A dashboard, a list, and a tool do not get a lede. A policy does, at the top of .m-prose.",
      "Sentence case, serif, the colour of secondary text. It does not repeat the title.",
    ],
    examples: ['<p class="m-lede">The people of the church, and how to reach them.</p>'],
    css: `
.m-lede {
  margin: 0;
  max-width: 62ch;
  font-family: var(--font-serif); font-size: 18px; line-height: 1.45;
  color: var(--on-surface-variant); text-wrap: pretty;
}
`,
  },

  {
    name: "Status",
    cls: "m-status",
    group: "Display",
    summary:
      "A short fact about a person or a row: Member, Away, Draft. Sentence case, a tint, not a tracked stamp.",
    variants: { variant: ["neutral", "info", "good", "warn"] },
    notes: [
      "One or two words. It sits beside a name, never in place of one.",
      "Do not uppercase it and do not track it out. The word is the fact.",
    ],
    examples: [
      '<span class="m-status m-status--info">Member</span>',
      '<span class="m-status">Inactive</span>',
    ],
    css: `
.m-status {
  display: inline-flex; align-items: center; gap: 4px;
  height: 22px; padding: 0 8px;
  border-radius: 999px;
  background: var(--surface-container-high); color: var(--on-surface-variant);
  font-family: var(--font-sans); font-size: 12px; font-weight: 600;
  letter-spacing: 0.01em; text-transform: none; line-height: 1;
  white-space: nowrap;
}
.m-status--info { background: var(--primary-fixed); color: var(--primary); }
.m-status--good { background: var(--secondary-container); color: var(--on-secondary-container); }
.m-status--warn { background: var(--error-container); color: var(--on-error-container); }
`,
  },

  {
    name: "PersonRow",
    cls: "m-person",
    group: "Display",
    summary:
      "How a person is shown: a face, their name in the reading face, then how to reach them. The name is the largest thing in the row.",
    variants: {},
    notes: [
      "Name, then one line of role or household, then mail and phone in the quiet colour. Do not lead with a tracked label.",
      "The row tints on hover when it opens a record. It does not lift.",
    ],
    examples: [
      '<a class="m-person" href="#"><span class="m-avatar">AL</span><span class="m-person__text"><span class="m-person__name">Ada Lowell</span><span class="m-person__meta">Member · North household</span></span></a>',
    ],
    css: `
.m-person {
  display: flex; align-items: flex-start; gap: 12px; min-width: 0;
  color: inherit; text-decoration: none;
}
.m-person__text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.m-person__name {
  font-family: var(--font-serif); font-size: 18px; font-weight: 600; line-height: 1.25;
  color: var(--primary);
  overflow: hidden; text-overflow: ellipsis;
}
.m-person__meta, .m-person__reach {
  font-family: var(--font-sans); font-size: 13px; line-height: 1.35;
  color: var(--on-surface-variant);
}
.m-person__reach { display: flex; flex-wrap: wrap; gap: 6px 14px; }
a.m-person:hover .m-person__name, button.m-person:hover .m-person__name { color: var(--primary-container); }
`,
  },

  {
    name: "SettingRow",
    cls: "m-setting",
    group: "Layout",
    summary:
      "One setting: what it is and a sentence of help on the left, the control on the right. Not a stack of identical inputs with no explanation.",
    variants: {},
    notes: [
      "The control is a switch, a button, or a short field. A long form stays a stack of .m-field, not a row of settings.",
      "Rows in one group share one card. The hairline is the separator. Do not put a card inside each row.",
    ],
    examples: [
      '<div class="m-setting"><div><div class="m-setting__title">Public list</div><p class="m-setting__hint">Anyone in the church can see it.</p></div><button class="m-btn m-btn--secondary m-btn--sm" type="button">Change</button></div>',
    ],
    css: `
.m-setting {
  display: flex; align-items: center; justify-content: space-between; gap: var(--space-md);
  padding: 14px 0;
  border-bottom: 1px solid var(--outline-variant);
}
.m-setting:first-child { padding-top: 0; }
.m-setting:last-child { border-bottom: 0; padding-bottom: 0; }
.m-setting__title {
  font-family: var(--font-sans); font-size: 15px; font-weight: 600; line-height: 1.3;
  color: var(--on-surface);
}
.m-setting__hint {
  margin: 2px 0 0;
  font-family: var(--font-sans); font-size: 13px; line-height: 1.4;
  color: var(--on-surface-variant); text-wrap: pretty;
}
`,
  },

  {
    name: "DataTable",
    cls: "m-table",
    group: "Display",
    summary:
      "A list with columns. Headers are sentence case and quiet. Rows are tall enough to read a name.",
    variants: {},
    notes: [
      "Use this when a row has more than a name and one fact. A name plus a way to reach someone is .m-person, not a table.",
      "Numbers align end. Names align start. Do not uppercase the headers.",
    ],
    examples: [
      '<table class="m-table"><thead><tr><th>Name</th><th>Raised</th></tr></thead><tbody><tr><td>General fund</td><td class="m-table__num">0</td></tr></tbody></table>',
    ],
    css: `
.m-table { width: 100%; border-collapse: collapse; font-family: var(--font-sans); font-size: 14px; }
.m-table th {
  text-align: left; font-size: 13px; font-weight: 600; letter-spacing: 0.01em; text-transform: none;
  color: var(--on-surface-variant);
  padding: 8px 12px; border-bottom: 1px solid var(--outline-variant);
}
.m-table td {
  padding: 12px; border-bottom: 1px solid var(--outline-variant);
  color: var(--on-surface); vertical-align: middle;
}
.m-table tr:last-child td { border-bottom: 0; }
.m-table tbody tr:hover td { background: var(--surface-container-low); }
.m-table__num { text-align: right; font-variant-numeric: tabular-nums; }
`,
  },

  {
    name: "Craft",
    cls: "m-craft",
    group: "Core",
    summary:
      "The site still has hand-rolled controls that shout in 10px tracked capitals. This is the rule that quiets them, so a page does not have to be rewritten before it can be read.",
    variants: {},
    notes: [
      "Sentence case. A button is 14px and at least 36px tall, and it lifts on hover the same way .m-btn does.",
      "The utilities layer would otherwise win, because these classes (.uppercase, .tracking-widest, .text-[10px]) are utilities. The overridden properties are !important for that reason alone.",
      "A finished control is still .m-btn. This only stops an unfinished one from shouting.",
    ],
    examples: ['<button class="uppercase tracking-widest text-[10px]">Save my info</button>'],
    css: `
.uppercase { text-transform: none !important; letter-spacing: 0.01em !important; }
/* A hairline is the edge. A soft shadow under every card is the generic kit. */
.rounded-xl.shadow-sm,
.rounded-2xl.shadow-sm,
.rounded-lg.shadow-sm,
.rounded-xl.shadow-md,
.rounded-2xl.shadow-md {
  box-shadow: none !important;
}
.tracking-widest,
.tracking-wider { letter-spacing: 0.01em !important; }

button.uppercase,
button.tracking-widest,
a.uppercase.tracking-widest,
a.tracking-widest {
  font-size: 14px !important;
  font-weight: 600;
  line-height: 1.2;
}
button.uppercase,
button.tracking-widest {
  min-height: 36px;
}
/* A tool already fills the window. Quiet the shout without growing every glyph into a 36px bar. */
.m-page--tool button.uppercase,
.m-page--tool button.tracking-widest,
.m-page--tool a.uppercase.tracking-widest {
  min-height: 32px;
  font-size: 13px !important;
}
.font-label-md.uppercase,
h2.uppercase, h3.uppercase, h4.uppercase,
label.uppercase, legend.uppercase {
  font-size: 13px !important;
}
.text-\\[8px\\].uppercase,
.text-\\[9px\\].uppercase,
.text-\\[10px\\].uppercase,
.text-\\[11px\\].uppercase {
  font-size: 13px !important;
}

@media (hover: hover) {
  button.uppercase:hover:not(:disabled),
  button.tracking-widest:hover:not(:disabled) {
    transform: translateY(-1px);
  }
}
button.uppercase:active:not(:disabled),
button.tracking-widest:active:not(:disabled) {
  transform: translateY(0) !important;
}
@media (prefers-reduced-motion: reduce) {
  button.uppercase:hover:not(:disabled),
  button.tracking-widest:hover:not(:disabled),
  button.uppercase:active:not(:disabled),
  button.tracking-widest:active:not(:disabled) {
    transform: none !important;
  }
}
`,
  },
];

/* The one value in the system that is not a token: the focus ring, a
   steel-teal wash at low alpha. It is derived from --tertiary rather than
   typed, so it follows if the brand moves. */
export const EXTRA_ROOT = `  --m-focus-ring: color-mix(in srgb, var(--tertiary) 18%, transparent);`;
