/**
 * Helpers for managing per-category carousel product ordering.
 * Position is a 1-based positive integer stored on each Firestore product doc.
 * Products without a valid position sort after positioned items, alphabetically by name.
 */

export function hasValidPosition(product) {
  return (
    typeof product?.position === "number" &&
    Number.isFinite(product.position) &&
    product.position > 0
  );
}

export function compareByPosition(a, b) {
  const aHasPos = hasValidPosition(a);
  const bHasPos = hasValidPosition(b);

  if (aHasPos && bHasPos) {
    if (a.position !== b.position) {
      return a.position - b.position;
    }
  } else if (aHasPos) {
    return -1;
  } else if (bHasPos) {
    return 1;
  }

  return (a?.name || "").localeCompare(b?.name || "", undefined, {
    sensitivity: "base",
  });
}

export function getCategoryProductsSorted(products, category) {
  const target = (category || "").trim().toLowerCase();
  return products
    .filter((p) => (p.category || "").trim().toLowerCase() === target)
    .sort(compareByPosition);
}

export function getNextPositionForCategory(products, category) {
  const list = getCategoryProductsSorted(products, category);
  return list.length + 1;
}

/**
 * Given all existing products, a target category, a productId being added/moved,
 * and a desired 1-based position, returns an array of `{ id, position }` updates
 * that normalize the category's sequence to 1..N with no gaps or duplicates.
 */
export function buildReindexedPositions(products, category, productId, desiredPosition) {
  const others = getCategoryProductsSorted(products, category).filter(
    (p) => p.id !== productId
  );

  const clampedIndex = Math.max(
    0,
    Math.min(
      others.length,
      Number.isFinite(desiredPosition) && desiredPosition >= 1
        ? Math.floor(desiredPosition) - 1
        : others.length
    )
  );

  const orderedIds = others.map((p) => p.id);
  orderedIds.splice(clampedIndex, 0, productId);

  return orderedIds.map((id, index) => ({
    id,
    position: index + 1,
  }));
}

/**
 * Re-indexes remaining products in a category after a product is removed or moved out.
 */
export function buildCompactedPositions(products, category, excludeProductId) {
  const remaining = getCategoryProductsSorted(products, category).filter(
    (p) => p.id !== excludeProductId
  );
  return remaining.map((p, index) => ({
    id: p.id,
    position: index + 1,
  }));
}
