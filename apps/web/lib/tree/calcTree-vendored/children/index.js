import { hasChildren, nodeIds } from '../utils/units';
import { FamilyType } from '../types';
import { createFamilyFunc } from './create';
import { updateFamilyFunc } from './update';
import { arrangeFamiliesFunc } from './arrange';
const getUnitsWithChildren = (family) => family.children.filter(hasChildren).reverse();
export const inChildDirection = (store) => {
    const createFamily = createFamilyFunc(store);
    const updateFamily = updateFamilyFunc(store);
    const arrangeFamilies = arrangeFamiliesFunc(store);
    // FORK CHANGE (vs upstream relatives-tree):
    // Upstream seeds the walk from `withType(FamilyType.root)` only — i.e.,
    // the main family containing the focal person. That means ancestors'
    // OTHER children (focal's aunts/uncles) never get placed because their
    // parent-families (FamilyType.parent) aren't in the seed.
    //
    // Our fork seeds from ALL existing families (root + parent + already-
    // built child). Each ancestor family's child-units get child-direction
    // walks too, building out aunts/uncles/cousins/etc.
    //
    // This is the single change that makes calcTree handle Julian's 9,852-
    // person bloodline instead of dropping it to ~230. See README.md.
    const seedFamilies = store.familiesArray.slice();
    seedFamilies.forEach((seedFamily) => {
        let stack = getUnitsWithChildren(seedFamily);
        while (stack.length) {
            const parentUnit = stack.pop();
            const family = createFamily(nodeIds(parentUnit), FamilyType.child);
            updateFamily(family, parentUnit);
            arrangeFamilies(family);
            store.families.set(family.id, family);
            stack = stack.concat(getUnitsWithChildren(family));
        }
    });
    return store;
};
