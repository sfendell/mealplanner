import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PANTRY_TAB, SHEET_EDIT_URL } from "../config";
import {
  cachedPantry,
  fetchPantry,
  savePantry,
} from "../data/pantrySheet";
import {
  ensureGoogleSheetsAccess,
  getStoredAccessToken,
  isGoogleAuthConfigured,
} from "../lib/googleAuth";
import type { PantryItem } from "../types";
import { toTitleCase } from "../utils/format";

const SAVE_DEBOUNCE_MS = 800;

function Pantry() {
  const [items, setItems] = useState<PantryItem[]>(() => cachedPantry() ?? []);
  const [loading, setLoading] = useState(() => cachedPantry() === null);
  const [signedIn, setSignedIn] = useState(() => Boolean(getStoredAccessToken()));
  const [signingIn, setSigningIn] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirtyRef = useRef(false);
  const pendingRef = useRef<PantryItem[] | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveIdRef = useRef(0);

  const sorted = useMemo(
    () =>
      [...items].sort((a, b) => a.ingredient.localeCompare(b.ingredient)),
    [items]
  );

  const flush = useCallback(async () => {
    if (!dirtyRef.current || !pendingRef.current) return;
    if (!isGoogleAuthConfigured()) return;
    const next = pendingRef.current;
    const saveId = ++saveIdRef.current;
    setSaving(true);
    try {
      const token = await ensureGoogleSheetsAccess();
      setSignedIn(true);
      await savePantry(token, next);
      if (saveId !== saveIdRef.current) return;
      if (pendingRef.current === next) {
        dirtyRef.current = false;
        return;
      }
      void flush();
    } catch (err) {
      console.error(err);
      if (saveId === saveIdRef.current) {
        setSignedIn(false);
        setError(err instanceof Error ? err.message : "Failed to save pantry");
      }
    } finally {
      if (saveId === saveIdRef.current) setSaving(false);
    }
  }, []);

  const scheduleSave = useCallback(
    (next: PantryItem[]) => {
      if (!signedIn || !isGoogleAuthConfigured()) return;
      pendingRef.current = next;
      dirtyRef.current = true;
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(() => {
        debounceRef.current = null;
        void flush();
      }, SAVE_DEBOUNCE_MS);
    },
    [flush, signedIn]
  );

  const load = useCallback(async ({ fresh }: { fresh: boolean }) => {
    if (fresh) setLoading(true);
    setError(null);
    try {
      setItems(await fetchPantry({ fresh }));
    } catch (err) {
      console.error(err);
      setError(
        err instanceof Error ? err.message : `Failed to load ${PANTRY_TAB}`
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load({ fresh: false });
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      void flush();
    };
  }, [flush, load]);

  const promptSignIn = async () => {
    if (!isGoogleAuthConfigured()) {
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
      await savePantry(token, items);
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

  const toggle = (ingredient: string) => {
    if (!signedIn) {
      void promptSignIn();
      return;
    }
    setItems((prev) => {
      const next = prev.map((item) =>
        item.ingredient === ingredient
          ? { ...item, inStock: !item.inStock }
          : item
      );
      scheduleSave(next);
      return next;
    });
  };

  const inStockCount = sorted.filter((item) => item.inStock).length;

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
        <h2 style={{ margin: 0 }}>Pantry</h2>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          {saving && (
            <span style={{ color: "#666", fontSize: 14 }}>Saving...</span>
          )}
          <a
            className="btn btn-secondary btn-sm"
            href={SHEET_EDIT_URL}
            target="_blank"
            rel="noreferrer"
          >
            Edit in Google Sheets
          </a>
          <button
            className="btn btn-secondary btn-sm"
            onClick={() => void load({ fresh: true })}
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
        Staples from the <strong>{PANTRY_TAB}</strong> sheet. Check an
        ingredient when you have it on hand. In-stock ingredients are checked
        off automatically when they are added to the weekly shopping list.
        {sorted.length > 0 && (
          <>
            {" "}
            {inStockCount} of {sorted.length} in stock.
          </>
        )}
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

      {loading ? (
        <div style={{ textAlign: "center", padding: "40px" }}>
          Loading pantry...
        </div>
      ) : sorted.length === 0 ? (
        <div className="empty-state">
          <h3>No pantry items yet</h3>
          <p>
            Add rows to the {PANTRY_TAB} tab in the{" "}
            <a href={SHEET_EDIT_URL} target="_blank" rel="noreferrer">
              Google Sheet
            </a>
            , then hit Refresh.
          </p>
        </div>
      ) : (
        <div className="shopping-list pantry-list">
          {sorted.map((item) => (
            <label
              key={item.ingredient}
              className="shopping-item shopping-item-checkrow"
            >
              <input
                type="checkbox"
                className="shopping-item-checkbox"
                checked={item.inStock}
                disabled={!signedIn || signingIn}
                onChange={() => toggle(item.ingredient)}
              />
              <span>{toTitleCase(item.ingredient)}</span>
              <span className="shopping-item-pantry">
                {item.inStock ? "In stock" : "Out"}
              </span>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

export default Pantry;
