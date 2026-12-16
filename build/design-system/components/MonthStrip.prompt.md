**MonthStrip** — The phone's seven columns of days. As a week (the List) each day carries up to three dots; as a month (`m-strip--named`, the Grid) each day names up to two events in their colour, with a count for the rest. Today is a filled circle; the picked day is shaded.

```html
<div class="m-strip"><div class="m-strip__day">S</div>…</div><div class="m-strip"><button class="m-strip__cell m-strip__cell--current"><span class="m-strip__num">16</span><span class="m-strip__dots"><span class="m-strip__dot" style="background: var(--event-ocean)"></span></span></button>…</div>
```

Base class `.m-strip`, modifiers `.m-strip--<variant>`.

- Three dots and no more. A fourth 5px dot in a ~46px cell has nowhere to go, and asking the strip to be exhaustive is asking it to stop being a glance.
- Two names and no more in the month. A ~50px cell fits two clipped names; a third pushes the row past what a phone shows of a month at once. `+N` says the rest exist and the day underneath lists them (MOS-41).
- Names, not dots, in the month: a row of coloured dots asked people to remember which colour was which, and nobody does.
- A dot takes the same colour the chip's family would, so the strip and the cards under it cannot disagree about what a day looks like.
- Two grids, not one: the weekday letters and the days. They share the column count so they line up without either knowing about the other.

Built from the Mosaic tokens only — no raw colours, no second icon set.
Icons are Material Symbols Outlined.
