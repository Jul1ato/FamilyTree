# Vendored: relatives-tree

Source vendored from [relatives-tree](https://www.npmjs.com/package/relatives-tree) (MIT license, © Andrew Beleichenko).

**Why vendored:** the upstream library silently drops nodes that aren't reachable from `rootId` via its specific walk pattern (parents-up + children-down from main family only). This means ancestors' siblings (focal's aunts/uncles), cousins, and most peripheral relatives don't get placed even though they're in the input. For Julian's 9,852-person bloodline, calcTree only places ~230.

**What we change:** `children/index.js` (`inChildDirection`) is modified to seed the walk from ALL families (root + parent + child), not just root families. This means every ancestor's family also gets a child-direction walk, finding aunts/uncles/cousins/etc.

The single-line seed change is the difference between "230 cards on Julian" and "all 9852 cards on Julian".

**Other changes:** none — the original layout math is correct; we just unblock the walks.

**Sync upstream:** if upstream releases a new version, copy the new source over and re-apply our change. The change is documented in `children/index.js` itself.
