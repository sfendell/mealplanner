import { SHOPPING_CHECKS_TAB, SHEET_ID } from "../config";
import { clearStoredAccessToken } from "../lib/googleAuth";
import type { ShoppingCheckRow } from "../types";
import { loadSheetRows, primeSheetRows, readCachedRows } from "./googleSheets";

type SheetMeta = {
  sheets?: Array<{
    properties?: { title?: string };
  }>;
};

async function sheetsFetch(
  accessToken: string,
  path: string,
  init?: RequestInit
): Promise<Response> {
  const response = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${SHEET_ID}${path}`,
    {
      ...init,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        ...(init?.headers || {}),
      },
    }
  );

  if (response.status === 401) {
    clearStoredAccessToken();
    throw new Error("Google session expired. Sign in again and retry.");
  }

  return response;
}

let shoppingChecksSheetExists = false;

export function quantityKey(quantity: string | null | undefined): string {
  return (quantity ?? "").trim();
}

function parseChecked(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  return ["true", "yes", "y", "1", "x", "✓", "checked"].includes(normalized);
}

export function parseShoppingChecks(rows: string[][]): ShoppingCheckRow[] {
  if (rows.length === 0) return [];

  const header = rows[0].map((h) => h.toLowerCase());
  const ingredientIdx = header.findIndex(
    (h) => h === "ingredient" || h === "ingredients" || h === "item"
  );
  const quantityIdx = header.findIndex(
    (h) => h === "quantity" || h === "qty" || h === "amount"
  );
  const checkedIdx = header.findIndex(
    (h) => h === "checked" || h === "done" || h === "purchased"
  );

  if (ingredientIdx === -1 || checkedIdx === -1) return [];

  const items: ShoppingCheckRow[] = [];
  for (const row of rows.slice(1)) {
    const ingredient = (row[ingredientIdx] || "").trim().toLowerCase();
    if (!ingredient) continue;
    items.push({
      ingredient,
      quantity: quantityIdx >= 0 ? quantityKey(row[quantityIdx]) : "",
      checked: parseChecked(row[checkedIdx] || ""),
    });
  }
  return items;
}

export async function fetchShoppingChecks(options?: {
  fresh?: boolean;
}): Promise<ShoppingCheckRow[]> {
  try {
    return parseShoppingChecks(
      await loadSheetRows(SHOPPING_CHECKS_TAB, options)
    );
  } catch {
    return [];
  }
}

export function cachedShoppingChecks(): ShoppingCheckRow[] | null {
  const rows = readCachedRows(SHOPPING_CHECKS_TAB);
  if (!rows) return null;
  return parseShoppingChecks(rows);
}

export type ShoppingListItem = {
  name: string;
  quantity: string | null;
};

/** Uncheck when quantity changes or the item drops off the list. */
export function mergeShoppingChecks(
  items: ShoppingListItem[],
  saved: ShoppingCheckRow[]
): ShoppingCheckRow[] {
  const savedMap = new Map(saved.map((row) => [row.ingredient, row]));
  return items.map((item) => {
    const qty = quantityKey(item.quantity);
    const prev = savedMap.get(item.name);
    const checked = Boolean(prev && prev.quantity === qty && prev.checked);
    return { ingredient: item.name, quantity: qty, checked };
  });
}

function rowsFromChecks(checks: ShoppingCheckRow[]): string[][] {
  return [
    ["Ingredient", "Quantity", "Checked"],
    ...checks.map((row) => [
      row.ingredient,
      row.quantity,
      row.checked ? "TRUE" : "FALSE",
    ]),
  ];
}

async function ensureShoppingChecksSheet(accessToken: string): Promise<void> {
  if (shoppingChecksSheetExists) return;

  const metaRes = await sheetsFetch(accessToken, "?fields=sheets.properties");
  if (!metaRes.ok) {
    throw new Error(
      `Could not read spreadsheet metadata (${metaRes.status}). Sign in as an editor of the MealPrep sheet.`
    );
  }

  const meta = (await metaRes.json()) as SheetMeta;
  const exists = (meta.sheets || []).some(
    (sheet) => sheet.properties?.title === SHOPPING_CHECKS_TAB
  );

  if (!exists) {
    const createRes = await sheetsFetch(accessToken, ":batchUpdate", {
      method: "POST",
      body: JSON.stringify({
        requests: [
          {
            addSheet: {
              properties: { title: SHOPPING_CHECKS_TAB },
            },
          },
        ],
      }),
    });
    if (!createRes.ok) {
      const details = await createRes.text();
      throw new Error(
        `Could not create "${SHOPPING_CHECKS_TAB}" tab: ${details}`
      );
    }
  }

  shoppingChecksSheetExists = true;
}

export async function saveShoppingChecks(
  accessToken: string,
  checks: ShoppingCheckRow[]
): Promise<void> {
  await ensureShoppingChecksSheet(accessToken);

  const values = rowsFromChecks(checks);
  const range = encodeURIComponent(`'${SHOPPING_CHECKS_TAB}'!A:C`);
  const clearRes = await sheetsFetch(accessToken, `/values/${range}:clear`, {
    method: "POST",
    body: JSON.stringify({}),
  });
  if (!clearRes.ok) {
    const details = await clearRes.text();
    throw new Error(`Failed to clear "${SHOPPING_CHECKS_TAB}": ${details}`);
  }

  const updateRes = await sheetsFetch(
    accessToken,
    `/values/${range}?valueInputOption=USER_ENTERED`,
    {
      method: "PUT",
      body: JSON.stringify({ values }),
    }
  );

  if (!updateRes.ok) {
    const details = await updateRes.text();
    throw new Error(`Failed to save shopping checks: ${details}`);
  }

  primeSheetRows(SHOPPING_CHECKS_TAB, values);
}