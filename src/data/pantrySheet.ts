import { PANTRY_TAB, SHEET_ID } from "../config";
import { clearStoredAccessToken } from "../lib/googleAuth";
import type { PantryItem } from "../types";
import { loadSheetRows, primeSheetRows, readCachedRows } from "./googleSheets";

function parseChecked(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  return ["true", "yes", "y", "1", "x", "✓", "checked"].includes(normalized);
}

export function parsePantry(rows: string[][]): PantryItem[] {
  if (rows.length === 0) return [];

  const header = rows[0].map((h) => h.toLowerCase().trim());
  const ingredientIdx = header.findIndex(
    (h) => h === "ingredient" || h === "ingredients" || h === "item" || h === "name"
  );
  const stockIdx = header.findIndex(
    (h) =>
      h === "in stock?" ||
      h === "in stock" ||
      h === "instock" ||
      h === "stocked"
  );

  if (ingredientIdx === -1) return [];

  const items: PantryItem[] = [];
  const seen = new Set<string>();
  for (const row of rows.slice(1)) {
    const ingredient = (row[ingredientIdx] || "").trim().toLowerCase();
    if (!ingredient || seen.has(ingredient)) continue;
    seen.add(ingredient);
    items.push({
      ingredient,
      inStock: stockIdx >= 0 ? parseChecked(row[stockIdx] || "") : false,
    });
  }
  return items;
}

export function inStockSet(items: PantryItem[]): Set<string> {
  return new Set(items.filter((item) => item.inStock).map((item) => item.ingredient));
}

export async function fetchPantry(options?: {
  fresh?: boolean;
}): Promise<PantryItem[]> {
  return parsePantry(await loadSheetRows(PANTRY_TAB, options));
}

export function cachedPantry(): PantryItem[] | null {
  const rows = readCachedRows(PANTRY_TAB);
  if (!rows) return null;
  return parsePantry(rows);
}

function rowsFromPantry(items: PantryItem[]): string[][] {
  return [
    ["Ingredient", "In stock?"],
    ...items.map((item) => [item.ingredient, item.inStock ? "TRUE" : "FALSE"]),
  ];
}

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

export async function savePantry(
  accessToken: string,
  items: PantryItem[]
): Promise<void> {
  const values = rowsFromPantry(items);
  const range = encodeURIComponent(`'${PANTRY_TAB}'!A:B`);
  const clearRes = await sheetsFetch(accessToken, `/values/${range}:clear`, {
    method: "POST",
    body: JSON.stringify({}),
  });
  if (!clearRes.ok) {
    const details = await clearRes.text();
    throw new Error(`Failed to clear "${PANTRY_TAB}": ${details}`);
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
    throw new Error(`Failed to save pantry: ${details}`);
  }

  primeSheetRows(PANTRY_TAB, values);
}
