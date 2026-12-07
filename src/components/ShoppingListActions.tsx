import React, { useEffect, useRef, useState } from "react";
import {
  copyTextToClipboard,
  formatShoppingListForClipboard,
} from "../utils/checklist";

function ShoppingListActions({ lines }: { lines: string[] }) {
  const [feedback, setFeedback] = useState<"copy" | "failed" | null>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
    };
  }, []);

  const flash = (message: "copy" | "failed") => {
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    setFeedback(message);
    timeoutRef.current = setTimeout(() => setFeedback(null), 2000);
  };

  const copyPlain = () => {
    const text = formatShoppingListForClipboard(lines);
    void copyTextToClipboard(text)
      .then(() => flash("copy"))
      .catch(() => flash("failed"));
  };

  if (lines.length === 0) return null;

  return (
    <div className="shopping-list-actions">
      <button
        type="button"
        className="btn btn-secondary btn-sm"
        onClick={copyPlain}
        title="One item per line — paste into Google Keep or any list app"
      >
        {feedback === "copy"
          ? "Copied!"
          : feedback === "failed"
            ? "Copy failed"
            : "Copy checklist"}
      </button>
    </div>
  );
}

export default ShoppingListActions;