**EventChip** — One event, in a day cell: its name, when and where, then a line for anything it asks of somebody. One shape, six families, none of them filled.

```html
<button class="m-chip m-chip--other" style="border-left-color: var(--event-steel)"><span class="m-chip__label">Midweek Gathering</span><span class="m-chip__line">7:00 pm · Library</span></button>
<button class="m-chip m-chip--unfilled" style="border-left-color: var(--event-ocean)"><span class="m-chip__label">Sunday Service</span><span class="m-chip__line">10:00 am · Main hall</span><span class="m-chip__line m-chip__line--you">You: Coffee</span><span class="m-chip__line m-chip__line--fill">2 places to fill</span></button>
```

**family:** `other` · `sunday` · `mine` · `unfilled` · `declined` · `off`
**line:** `you` · `fill` · `sort`

Base class `.m-chip`, modifiers `.m-chip--<variant>`.

- ⚠ THE RULE THE WHOLE CALENDAR RESTS ON. A chosen event colour only ever draws the BAR down the side. What the app has to say is said in WORDS, on a line of its own. Set the bar with an inline `border-left-color` from data — it is the one value that cannot be a class.
- The lines, loudest last: `__line` is when and where, `__line--you` is the Role you hold, `__line--fill` is places short (amber), `__line--sort` is somebody said no (red). Amber and red are an editor's job, so a member is never drawn one.
- ⚠ RED IS SPOKEN FOR. `--declined` means somebody said no. Nothing decorative is ever red, and no event colour includes one.
- A name WRAPS rather than truncating, and breaks at a space and nowhere else: `overflow-wrap: break-word` put "Servic / e" in a 90px cell, which is worse than either.
- ⚠ THE FAMILIES ARE BUILT, NOT TYPED — `'m-chip--' + chipKind(ev)`. So the class checker reports most of them as unused and always will. They are not dead; deleting one silently drops a whole state off the Calendar.

Built from the Mosaic tokens only — no raw colours, no second icon set.
Icons are Material Symbols Outlined.
