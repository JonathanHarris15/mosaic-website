**FillIn** — A word in a printed announcement that each Sunday fills in — a date, a time, a place — drawn inline in the prose. As a button it adds one to the prose, or changes it for one Sunday.

```html
<p>Members Meeting is <span class="m-fill-in">on Sunday, January 3</span> at <span class="m-fill-in m-fill-in--typed">5:00 pm</span> in <span class="m-fill-in m-fill-in--missing">Place</span>.</p>
<button type="button" class="m-fill-in m-fill-in--button"><span class="material-symbols-outlined">add</span>Date</button>
```

**state:** `typed` · `missing`
**kind:** `button`

Base class `.m-fill-in`, modifiers `.m-fill-in--<variant>`.

- Rectangular like a Badge, not a pill: it sits in the words of the liturgy's week.
- --typed is what an editor typed for this Sunday. --missing is a value nobody knows yet; the guide prints it as TBA, so it is dashed to be seen before then.
- --button is the larger target in the announcement form, with a leading add icon.

Built from the Mosaic tokens only — no raw colours, no second icon set.
Icons are Material Symbols Outlined.
