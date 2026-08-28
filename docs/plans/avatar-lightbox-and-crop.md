# Profile photos: open the full picture, and adjust the circle

**Status: planned, nothing built.** Written 2026-08-28, prompted by the six
photos Trudy-Loek sent — three of which became the first node avatars in the
tree, and none of which can currently be re-framed.

Two things are wanted, and they are really one feature:

1. Click a profile picture and see the **entire** photo, not the circle.
2. **Adjust which part of the photo the circle shows** — drag, zoom, rotate —
   the way WhatsApp and every well-made app does it.

## The blocker: today's avatar is destructive

`persons.avatar_path` points at a 512px derivative and **the source is thrown
away**. `PersonDrawer.handleFile` runs `compressImageForUpload` (512px max
edge, WebP), uploads that, and nothing keeps the original. The circle is then
pure CSS — `rounded-full object-cover` in `PersonCard.tsx:184` and
`PersonDrawer.tsx:1390`.

Two consequences, and both are exactly what was asked about:

- **There is no "entire picture" to open.** The stored file *is* the shrunken
  version. Clicking it can only ever show a slightly bigger circle.
- **The crop is always dead centre.** `object-cover` centres by definition. A
  portrait with headroom — Maria's, for instance — gets its forehead framed
  and there is no way to say otherwise.

So this cannot be built as a UI change alone. The avatar has to become
**non-destructive** first: keep the source, store the framing as data, and
treat the round thing on the node as a *derivative* that can be regenerated.

## Recommended model: an avatar is a gallery photo plus a crop

**Every avatar comes from a `person_photos` row.** Setting an avatar means
picking a gallery photo and choosing a circle on it. Uploading a "new avatar"
adds a gallery photo and then does the same thing.

This is the recommendation because it makes the asked-for behaviour fall out
for free rather than being engineered separately:

- "See the entire picture" is just *open that gallery photo* — the full-size
  original is already there, already served by `/api/photos`, already carrying
  its caption and `date_taken`.
- Re-cropping works forever, because the source never goes anywhere.
- No duplicated storage and no second bucket convention: one photo, one place.
- It matches how these six actually arrived. Dick's, Laura's and Maria's
  avatars were *made from* their gallery photos; the importer just happened to
  bake a second copy into `person-avatars`.

**The trade-off, stated plainly:** a photo used only as an avatar now also
appears in the person's gallery. For a genealogy archive that is arguably
correct — more of the family's photos visible, with provenance — but if it is
unwanted, add `person_photos.hidden_from_gallery boolean default false` rather
than reintroducing a sourceless avatar. Do not skip this decision; it is the
one real product fork in this plan.

### Schema

```sql
alter table persons
  add column avatar_photo_id uuid references person_photos(id) on delete set null,
  add column avatar_crop     jsonb;   -- {x, y, scale, rotation}
```

`avatar_path` **stays exactly as it is** and keeps meaning "the small rendered
circle to draw on a node". The tree canvas draws thousands of cards and must
keep loading one small file per person; nothing about render performance
changes. Print/PDF and share links keep a stable asset too.

`on delete set null` matters: deleting the gallery photo must not silently
delete the person's face. The rendered `avatar_path` survives, only
re-cropping stops being possible — degrade to today's behaviour, not to a
blank node.

### Crop maths

Store **normalised** values so the crop survives the source being re-encoded
or re-scaled later:

| field | meaning |
| --- | --- |
| `x`, `y` | circle centre, 0–1 of the source's natural width/height |
| `scale` | circle diameter as a fraction of the source's **shorter** edge |
| `rotation` | 0 / 90 / 180 / 270 only |

Quarter turns only, deliberately: it covers the real need (scans arriving
sideways — see below), avoids resampling blur, and keeps the gesture surface
small. Free-angle rotation is a much larger UI for a case that has not come up.

Rendering the derivative: take a square of side `scale × min(w,h)` centred at
`(x·w, y·h)`, apply `rotation`, resize to 512, encode WebP. The circle itself
stays CSS — a square derivative plus `rounded-full` is correct, and keeps the
asset usable anywhere a square is wanted.

### Render client-side

Do it in the browser with Canvas/OffscreenCanvas, matching the existing
`lib/image.ts` pattern. The editor already holds the decoded bitmap, so the
render is nearly free, and it avoids adding an image library (`sharp`) to the
Next runtime — a dependency this repo currently does not have anywhere.

## The EXIF trap — do not rebuild it

This bit is written from a bug that shipped today and had to be fixed in
prod, so treat it as a hard requirement rather than a nicety.

Three of Trudy's six photos went into the tree sideways or upside down. The
pixels were right; the **EXIF Orientation tag** was stale. The originals
carried tags 6, 6 and 3, the pixels were rotated, the tag was preserved, and
browsers — which honour it — rotated them a second time.

Rules for any code that writes avatar pixels:

- Decode with `createImageBitmap(file, { imageOrientation: "from-image" })`.
  **Be explicit.** The default has varied across browsers, and this is
  precisely the thing that fails silently.
- Canvas output carries no EXIF at all, so rendered derivatives are
  automatically tag-free. That is a reason to prefer canvas rendering.
- The **source** keeps its original bytes and therefore its tag, so the
  editor must apply orientation when displaying it. Get this wrong and the
  crop is computed against a differently-oriented image than the user saw —
  the crop lands somewhere else entirely.
- **Verify with `magick … -auto-orient`, never by eye alone.** The Read tool,
  `magick montage` and several thumbnailers ignore EXIF and render a
  mis-tagged file *correctly*, so every check can agree with itself while the
  browser disagrees with all of them. `scripts/jpeg-set-orientation.py`
  normalises a tag losslessly if a stored file needs repairing.

## Never replace bytes at the same path

Related trap, hit while fixing the above. Re-uploading corrected bytes over
the **same** `storage_path` did not reach the browser at all: `/api/photos`
302-redirects to a signed URL with `Cache-Control: private, max-age=3300`
(see the route's own comment — "the browser caches the 302 for 55 minutes"),
and the image is then cached under that unchanged URL. `curl` got the fixed
bytes from storage while the app still showed the broken ones.

`uploadPersonAvatar` already timestamps every filename precisely because
"browser/CDN cache keeps serving the previous image on replace". The cropper
must do the same: **every saved crop writes a new path**, updates the row,
then deletes the old object. Never upsert in place, or a user who re-crops
will see no change for the best part of an hour and try again.

## UI

**Viewer** (`AvatarLightbox`) — opens from the node card, the drawer header,
and the gallery grid:

- Full photo, letterboxed, with `caption` and `date_taken` beneath it.
- Left/right through the person's other gallery photos.
- Actions for editors: *Bijsnijden* (adjust crop) and *Als profielfoto
  instellen* when viewing a non-avatar photo.
- Read-only members get the viewer with no actions.

**Editor** (`AvatarCropper`) — the WhatsApp interaction, which is worth
copying exactly because everyone already knows it:

- The circle is **fixed** in the viewport; the image moves underneath it.
- Drag to pan, wheel/pinch to zoom, a single rotate-90° button.
- The area outside the circle is dimmed, not hidden — you can see what you
  are excluding.
- Touch and pointer events both, and keyboard nudges for accessibility. Most
  family members will do this on a phone.
- Save renders the 512px derivative, uploads it, and writes
  `avatar_photo_id` + `avatar_crop` in one action.

## Permissions

Nothing new. `person-photos` is private and proxied through `/api/photos`,
which already checks visibility; avatars go through `/api/avatars`. The
cropper must respect `medical_person_visible` like every other person-scoped
surface — a hidden person's photos must not become reachable because the
avatar editor forgot to ask.

## History

Log once, on save — `entity_type = 'photo'`, or a new `avatar` action. Do not
log during dragging. `ChangesList.tsx:571` notes that `avatar_path` changes
are already logged as "changed" without old/new values, which is the right
shape here: "Julian paste de profielfoto van Dick aan".

## Phasing

Each phase is independently shippable and useful on its own.

1. **Viewer only.** Click an avatar → open the gallery photo it came from
   (falling back to the derivative for legacy avatars with no source).
   Needs no migration. Delivers "see the entire picture" immediately.
2. **Source + crop.** The migration, *set as profile photo* from the gallery,
   and the cropper. Delivers the rest.
3. **Backfill.** Link existing avatars to their source photo where one can be
   identified. The six imported on 2026-08-28 are the easy case: each avatar
   was rendered from a known `person_photos` row, so Dick, Laura and Maria can
   be linked directly and become re-croppable.

## Open question for Julian

The one decision worth making before Phase 2: **should an avatar-only upload
appear in the person's gallery?** Recommended yes (simplest, and more family
photos visible is a feature in a genealogy archive). If no, add
`hidden_from_gallery` — but do not solve it by letting avatars be sourceless
again, because that is the thing this whole plan exists to remove.
