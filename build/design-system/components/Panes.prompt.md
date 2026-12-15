**Panes** — The whole window, ruled into sections that each scroll on their own. For a screen somebody works in, where cards floating on a page would leave most of it empty.

```html
<div class="m-panes" style="grid-template-columns: 1fr 1fr"><section class="m-pane"><div class="m-pane__bar"><h2 class="m-pane__title">Scheduled <span class="m-pane__count">4</span></h2></div><div class="m-pane__scroll">…</div></section><section class="m-pane m-pane--tint"><div class="m-pane__bar"><h2 class="m-pane__title">Away</h2></div><div class="m-pane__scroll">…</div></section></div>
```

**pane:** `default` · `low` · `tint`
**bar:** `default` · `plain`

Base class `.m-panes`, modifiers `.m-panes--<variant>`.

- Put `m-page--panes` on the body, `m-panes` on the row, and set `grid-template-columns` on the page. From 1000px the page fits the window and only `m-pane__scroll` moves. Narrower, or in the phone shell, the panes stack and the page scrolls as usual.
- A section is told apart by its ground, its heading band and the 2px rule beside it. Never a shadow and never a rounded corner: it is part of the window, not an object on it.
- `m-pane__scroll` carries the app's own scrollbar: slim, warm, no arrows. ⚠ Do not add `scrollbar-width` beside it. Where a browser knows both, the standard property wins and the stock bar comes back.
- `m-pane__stack` is two sections sharing one column, each with half the height.

Built from the Mosaic tokens only — no raw colours, no second icon set.
Icons are Material Symbols Outlined.
