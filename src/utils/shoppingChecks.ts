import type { ShoppingCheckRow } from "../types";

export type ShoppingListItem = {
  name: string;
  quantity: string | null;
};

export function quantityKey(quantity: string | null | undefined): string {
  return (quantity ?? "").trim();
}

/** Keep the existing order inside each group; checked lines sink as a group. */
export function orderCheckedLast<T>(
  items: readonly T[],
  isChecked: (item: T) => boolean
): T[] {
  const open: T[] = [];
  const done: T[] = [];
  for (const item of items) {
    if (isChecked(item)) done.push(item);
    else open.push(item);
  }
  return open.concat(done);
}

/**
 * New lines start checked when the ingredient is in stock in the pantry.
 * An unchanged line keeps its checkbox, unless pantry in-stock flipped
 * since the last time it was applied (`pantryStock`).
 * Pass `applyPantry: false` when the pantry sheet could not be loaded.
 */
export function mergeShoppingChecks(
  items: ShoppingListItem[],
  saved: ShoppingCheckRow[],
  inStock: ReadonlySet<string> = new Set(),
  options?: { applyPantry?: boolean }
): ShoppingCheckRow[] {
  const applyPantry = options?.applyPantry !== false;
  const savedMap = new Map(saved.map((row) => [row.ingredient, row]));

  return items.map((item) => {
    const qty = quantityKey(item.quantity);
    const prev = savedMap.get(item.name);
    const sameLine = Boolean(prev && prev.quantity === qty);

    if (!applyPantry) {
      return {
        ingredient: item.name,
        quantity: qty,
        checked: Boolean(sameLine && prev?.checked),
        pantryStock: prev?.pantryStock ?? null,
      };
    }

    const stocked = inStock.has(item.name);
    let checked: boolean;
    if (!sameLine) {
      checked = stocked;
    } else if (prev?.pantryStock == null) {
      checked = stocked || Boolean(prev?.checked);
    } else if (prev.pantryStock !== stocked) {
      checked = stocked;
    } else {
      checked = Boolean(prev.checked);
    }

    return {
      ingredient: item.name,
      quantity: qty,
      checked,
      pantryStock: stocked,
    };
  });
}
