import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  PANTRY_TAB,
  SHEET_EDIT_URL,
  SHOPPING_CHECKS_TAB,
  THIS_WEEK_TAB,
} from "../config";
import { cachedPantry, fetchPantry, inStockSet } from "../data/pantrySheet";
import {
  cachedShoppingChecks,
  fetchShoppingChecks,
  mergeShoppingChecks,
  orderCheckedLast,
  saveShoppingChecks,
} from "../data/shoppingListSheet";
import {
  cachedThisWeekPlan,
  fetchThisWeekPlan,
  planMealToSelectValue,
  saveThisWeekPlan,
  selectValueToPlanMeal,
} from "../data/weeklyPlanSheet";
import {
  ensureGoogleSheetsAccess,
  getStoredAccessToken,
  isGoogleAuthConfigured,
} from "../lib/googleAuth";
import type { Meal, PantryItem, ShoppingCheckRow, WeeklyPlanDay } from "../types";
import { toTitleCase } from "../utils/format";
import {
  dayLabel,
  formatDisplayDate,
  toDateKey,
  upcomingWeekDays,
} from "../utils/week";

type ShoppingItem = {
  name: string;
  quantity: string | null;
};

function isNumericQuantity(value: string): boolean {
  return /^\d+(\.\d+)?$/.test(value.trim());
}

function combineQuantities(
  current: string | null,
  next: string | null
): string | null {
  if (!next) return current;
  if (!current) return next;
  if (isNumericQuantity(current) && isNumericQuantity(next)) {
    const sum = Number(current) + Number(next);
    return Number.isInteger(sum) ? String(sum) : String(sum);
  }
  if (current === next) return current;
  return `${current} + ${next}`;
}

function buildShoppingList(
  days: WeeklyPlanDay[],
  meals: Meal[]
): ShoppingItem[] {
  const byTitle = new Map(
    meals.map((meal) => [meal.title.toLowerCase(), meal])
  );
  const items = new Map<string, ShoppingItem>();

  const add = (name: string, quantity: string | null) => {
    const key = name.trim().toLowerCase();
    if (!key) return;
    const existing = items.get(key);
    if (!existing) {
      items.set(key, { name: key, quantity });
      return;
    }
    existing.quantity = combineQuantities(existing.quantity, quantity);
  };

  days.forEach((day) => {
    if (!day.meal || day.meal === "eatout" || day.meal === "leftovers") return;
    const meal = byTitle.get(day.meal);
    if (!meal) return;
    meal.ingredients.forEach((ingredient) => {
      add(ingredient.name, ingredient.quantity);
    });
  });

  return Array.from(items.values()).sort((a, b) => {
    if (!!a.quantity !== !!b.quantity) return a.quantity ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

function mergeSavedIntoWeek(
  week: WeeklyPlanDay[],
  saved: WeeklyPlanDay[]
): WeeklyPlanDay[] {
  const byDate = new Map(saved.map((day) => [day.date, day]));
  return week.map((day) => {
    const match = byDate.get(day.date);
    return match ? { ...day, meal: match.meal } : day;
  });
}

const CHECKS_SYNC_DEBOUNCE_MS = 2_500;
const CHECKS_SYNC_INTERVAL_MS = 20_000;

function checksEqual(a: ShoppingCheckRow[], b: ShoppingCheckRow[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((row, i) => {
    const other = b[i];
    return (
      row.ingredient === other.ingredient &&
      row.quantity === other.quantity &&
      row.checked === other.checked &&
      row.pantryStock === other.pantryStock
    );
  });
}

function ThisWeekPlan({ mealsMap }: { mealsMap: Map<string, Meal> }) {
  const [initialCache] = useState(() => cachedThisWeekPlan());
  const [days, setDays] = useState<WeeklyPlanDay[]>(() =>
    mergeSavedIntoWeek(upcomingWeekDays(), initialCache ?? [])
  );
  const [loading, setLoading] = useState(initialCache === null);
  const editedRef = useRef(false);
  const saveIdRef = useRef(0);
  const checksSaveIdRef = useRef(0);
  const checksHydratedRef = useRef(false);
  const pendingChecksRef = useRef<ShoppingCheckRow[] | null>(null);
  const checksDirtyRef = useRef(false);
  const checksDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [signedIn, setSignedIn] = useState(() => Boolean(getStoredAccessToken()));
  const [signingIn, setSigningIn] = useState(false);
  const [saving, setSaving] = useState(false);
  const [checksSyncPending, setChecksSyncPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [pantryItems, setPantryItems] = useState<PantryItem[]>(
    () => cachedPantry() ?? []
  );
  const pantryReadyRef = useRef(cachedPantry() !== null);
  const [checkRows, setCheckRows] = useState<ShoppingCheckRow[]>(() => {
    const saved = cachedShoppingChecks() ?? [];
    const pantry = cachedPantry();
    if (!pantry) return saved;
    return mergeShoppingChecks(
      buildShoppingList(
        mergeSavedIntoWeek(upcomingWeekDays(), initialCache ?? []),
        Array.from(mealsMap.values())
      ),
      saved,
      inStockSet(pantry)
    );
  });

  const meals = useMemo(
    () =>
      Array.from(mealsMap.values()).sort((a, b) =>
        a.title.localeCompare(b.title)
      ),
    [mealsMap]
  );

  const mealsByTitle = useMemo(() => {
    const map = new Map<string, string>();
    meals.forEach((meal) => map.set(meal.title.toLowerCase(), meal.id));
    return map;
  }, [meals]);

  const shoppingItems = useMemo(
    () => buildShoppingList(days, meals),
    [days, meals]
  );

  const inStockNames = useMemo(() => inStockSet(pantryItems), [pantryItems]);
  const pantryNames = useMemo(
    () => new Set(pantryItems.map((item) => item.ingredient)),
    [pantryItems]
  );

  const todayKey = toDateKey(new Date());

  const flushChecks = useCallback(async () => {
    if (!checksDirtyRef.current || !pendingChecksRef.current) return;
    if (!isGoogleAuthConfigured()) return;

    const rows = pendingChecksRef.current;
    const saveId = ++checksSaveIdRef.current;
    try {
      const token = await ensureGoogleSheetsAccess();
      setSignedIn(true);
      await saveShoppingChecks(token, rows);
      if (saveId !== checksSaveIdRef.current) return;
      if (
        pendingChecksRef.current &&
        checksEqual(pendingChecksRef.current, rows)
      ) {
        checksDirtyRef.current = false;
        setChecksSyncPending(false);
      }
    } catch (err) {
      console.error(err);
      if (saveId === checksSaveIdRef.current) {
        setSignedIn(false);
        setError(
          err instanceof Error ? err.message : "Failed to save shopping checks"
        );
      }
    }
  }, []);

  const scheduleChecksSync = useCallback(
    (rows: ShoppingCheckRow[]) => {
      if (!signedIn || !isGoogleAuthConfigured()) return;
      pendingChecksRef.current = rows;
      checksDirtyRef.current = true;
      setChecksSyncPending(true);
      if (checksDebounceRef.current) {
        clearTimeout(checksDebounceRef.current);
      }
      checksDebounceRef.current = setTimeout(() => {
        checksDebounceRef.current = null;
        void flushChecks();
      }, CHECKS_SYNC_DEBOUNCE_MS);
    },
    [flushChecks, signedIn]
  );

  useEffect(() => {
    const intervalId = window.setInterval(() => {
      if (checksDirtyRef.current) void flushChecks();
    }, CHECKS_SYNC_INTERVAL_MS);
    return () => {
      window.clearInterval(intervalId);
      if (checksDebounceRef.current) clearTimeout(checksDebounceRef.current);
    };
  }, [flushChecks]);

  const load = async ({ fresh }: { fresh: boolean }) => {
    if (fresh) {
      setLoading(true);
      editedRef.current = false;
    }
    setError(null);
    setStatus(null);
    try {
      const pantryPromise = fetchPantry({ fresh }).then(
        (items) => ({ ok: true as const, items }),
        (error: unknown) => ({ ok: false as const, error })
      );
      const [savedPlan, savedChecks, pantryResult] = await Promise.all([
        fetchThisWeekPlan({ fresh }),
        fetchShoppingChecks({ fresh }),
        pantryPromise,
      ]);
      if (pantryResult.ok) {
        pantryReadyRef.current = true;
        setPantryItems(pantryResult.items);
      } else {
        console.error(pantryResult.error);
      }
      const nextDays = mergeSavedIntoWeek(upcomingWeekDays(), savedPlan);
      if (!editedRef.current) {
        setDays(nextDays);
      }
      const applyPantry = pantryResult.ok || pantryReadyRef.current;
      const stock = inStockSet(
        pantryResult.ok ? pantryResult.items : pantryItems
      );
      const merged = mergeShoppingChecks(
        buildShoppingList(nextDays, meals),
        savedChecks,
        stock,
        { applyPantry }
      );
      setCheckRows(merged);
      checksHydratedRef.current = true;
      if (applyPantry && !checksEqual(merged, savedChecks)) {
        scheduleChecksSync(merged);
      }
    } catch (err) {
      console.error(err);
      setError(
        err instanceof Error ? err.message : "Failed to load this week's plan"
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!checksHydratedRef.current) return;
    setCheckRows((prev) => {
      const merged = mergeShoppingChecks(shoppingItems, prev, inStockNames, {
        applyPantry: pantryReadyRef.current,
      });
      if (checksEqual(merged, prev)) return prev;
      scheduleChecksSync(merged);
      return merged;
    });
  }, [shoppingItems, inStockNames, scheduleChecksSync]);

  const promptSignIn = async () => {
    if (!isGoogleAuthConfigured()) {
      setSigningIn(false);
      setSignedIn(false);
      setError(
        "Google Sheets sign-in is not configured yet. Add a Web OAuth Client ID as VITE_GOOGLE_CLIENT_ID, enable the Google Sheets API, and authorize origin https://sfendell.github.io."
      );
      return;
    }

    const alreadySignedIn = Boolean(getStoredAccessToken());
    if (!alreadySignedIn) setSigningIn(true);
    setError(null);
    try {
      const token = await ensureGoogleSheetsAccess();
      setSignedIn(true);
      const merged = mergeShoppingChecks(
        shoppingItems,
        checkRows,
        inStockNames,
        { applyPantry: pantryReadyRef.current }
      );
      setCheckRows(merged);
      await saveShoppingChecks(token, merged);
    } catch (err) {
      console.error(err);
      setSignedIn(false);
      setError(
        err instanceof Error
          ? err.message
          : "Google sign-in was cancelled. Sign in to edit and save."
      );
    } finally {
      setSigningIn(false);
    }
  };

  const autoSave = async (nextDays: WeeklyPlanDay[]) => {
    if (!isGoogleAuthConfigured()) {
      setError(
        "Google Sheets sign-in is not configured yet. Add a Web OAuth Client ID as VITE_GOOGLE_CLIENT_ID."
      );
      return;
    }

    const saveId = ++saveIdRef.current;
    setSaving(true);
    setError(null);
    setStatus("Saving...");
    try {
      const token = await ensureGoogleSheetsAccess();
      setSignedIn(true);
      await saveThisWeekPlan(token, nextDays);
      if (saveId !== saveIdRef.current) return;
      editedRef.current = false;
      setStatus("Saved.");
    } catch (err) {
      console.error(err);
      if (saveId !== saveIdRef.current) return;
      setSignedIn(false);
      setError(err instanceof Error ? err.message : "Failed to save plan");
      setStatus(null);
    } finally {
      if (saveId === saveIdRef.current) {
        setSaving(false);
      }
    }
  };

  useEffect(() => {
    void load({ fresh: false });
  }, []);

  const handleMealChange = (date: string, selectValue: string) => {
    editedRef.current = true;
    const meal = selectValueToPlanMeal(selectValue, mealsMap);
    setDays((prev) => {
      const nextDays = prev.map((day) =>
        day.date === date ? { ...day, meal } : day
      );
      void autoSave(nextDays);
      return nextDays;
    });
  };

  const toggleShoppingItem = (ingredient: string) => {
    if (!signedIn) {
      void promptSignIn();
      return;
    }
    setCheckRows((prev) => {
      const next = prev.map((row) =>
        row.ingredient === ingredient ? { ...row, checked: !row.checked } : row
      );
      scheduleChecksSync(next);
      return next;
    });
  };

  const checkedByIngredient = useMemo(() => {
    const map = new Map<string, boolean>();
    checkRows.forEach((row) => map.set(row.ingredient, row.checked));
    return map;
  }, [checkRows]);

  const visibleShoppingItems = useMemo(
    () =>
      orderCheckedLast(
        shoppingItems,
        (item) => checkedByIngredient.get(item.name) ?? false
      ),
    [shoppingItems, checkedByIngredient]
  );

  if (loading) {
    return (
      <div style={{ textAlign: "center", padding: "40px" }}>
        Loading this week's plan...
      </div>
    );
  }

  return (
    <div>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 12,
          flexWrap: "wrap",
          marginBottom: 16,
        }}
      >
        <h2 style={{ margin: 0 }}>This Week's Plan</h2>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          {(saving || status) && (
            <span style={{ color: "#666", fontSize: 14 }}>
              {saving ? "Saving..." : status}
            </span>
          )}
          <a
            className="btn btn-secondary btn-sm"
            href={`${SHEET_EDIT_URL}#gid=0`}
            target="_blank"
            rel="noreferrer"
          >
            Open Sheet
          </a>
          <button
            className="btn btn-secondary btn-sm"
            onClick={() => load({ fresh: true })}
          >
            Refresh
          </button>
          {!signedIn && (
            <button
              className="btn btn-primary btn-sm"
              onClick={() => void promptSignIn()}
              disabled={signingIn}
            >
              {signingIn ? "Signing in..." : "Sign in with Google"}
            </button>
          )}
        </div>
      </div>

      <p style={{ color: "#666", marginBottom: 20 }}>
        Today through the next week. Meal plan is stored in{" "}
        <strong>{THIS_WEEK_TAB}</strong>. Shopping checkboxes sync to{" "}
        <strong>{SHOPPING_CHECKS_TAB}</strong> every ~20s (and after you pause
        clicking). Ingredients marked in stock on <strong>{PANTRY_TAB}</strong>{" "}
        are checked off when they are added. Checked items move to the bottom;
        unchecking puts them back in order. An item is unchecked when its
        amount changes or it leaves the list.
      </p>

      {error && (
        <div
          style={{
            background: "#f8d7da",
            color: "#721c24",
            padding: 12,
            borderRadius: 8,
            marginBottom: 16,
          }}
        >
          {error}
        </div>
      )}

      <div className="this-week-layout">
        <div className="this-week-days">
          {days.map((day) => {
            const isToday = day.date === todayKey;
            return (
              <div
                key={day.date}
                className={`this-week-day${isToday ? " is-today" : ""}`}
              >
                <div className="this-week-day-label">
                  <h4>{isToday ? "Today" : dayLabel(day.day)}</h4>
                  <div className="this-week-day-date">
                    {formatDisplayDate(day.date)}
                  </div>
                </div>
                <select
                  className="form-control"
                  value={planMealToSelectValue(day.meal, mealsByTitle)}
                  onChange={(e) => handleMealChange(day.date, e.target.value)}
                  disabled={!signedIn || signingIn}
                >
                  <option value="">Select</option>
                  <option value="eatout">Eat Out</option>
                  <option value="leftovers">Leftovers</option>
                  {meals.map((meal) => (
                    <option key={meal.id} value={meal.id}>
                      {toTitleCase(meal.title)}
                    </option>
                  ))}
                  {day.meal &&
                    day.meal !== "eatout" &&
                    day.meal !== "leftovers" &&
                    !mealsByTitle.has(day.meal) && (
                      <option value={day.meal}>{toTitleCase(day.meal)}</option>
                    )}
                </select>
              </div>
            );
          })}
        </div>

        <aside className="shopping-list this-week-shopping">
          <h3 className="shopping-list-title">
            Shopping List
            {signedIn && checksSyncPending && (
              <span className="shopping-list-sync-hint"> · not synced yet</span>
            )}
          </h3>
          {shoppingItems.length === 0 ? (
            <p>Pick meals to see everything you need to buy.</p>
          ) : (
            visibleShoppingItems.map((item, index) => {
              const checked = checkedByIngredient.get(item.name) ?? false;
              const prev = visibleShoppingItems[index - 1];
              const startsCheckedGroup =
                checked &&
                (!prev || !(checkedByIngredient.get(prev.name) ?? false));
              return (
                <label
                  key={item.name}
                  className={`shopping-item shopping-item-checkrow${
                    startsCheckedGroup && index > 0 ? " shopping-item-sunk" : ""
                  }`}
                >
                  <input
                    type="checkbox"
                    className="shopping-item-checkbox"
                    checked={checked}
                    disabled={!signedIn || signingIn}
                    onChange={() => toggleShoppingItem(item.name)}
                  />
                  <span className={checked ? "shopping-item-done" : undefined}>
                    {item.quantity ? `${item.quantity} ` : ""}
                    {toTitleCase(item.name)}
                  </span>
                  {pantryNames.has(item.name) && (
                    <span className="shopping-item-pantry">Pantry</span>
                  )}
                </label>
              );
            })
          )}
        </aside>
      </div>
    </div>
  );
}

export default ThisWeekPlan;