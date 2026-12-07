import { toTitleCase } from "./format";

export function shoppingLineLabel(
  name: string,
  quantity: string | number | null | undefined
): string {
  const label = toTitleCase(name);
  if (quantity == null || quantity === "") return label;
  return `${quantity} ${label}`;
}

/** One shopping item per line — pastes cleanly into Google Keep checklists. */
export function formatShoppingListForClipboard(lines: string[]): string {
  return lines.join("\n");
}

export async function copyTextToClipboard(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.left = "-9999px";
  document.body.appendChild(textarea);
  textarea.select();
  document.execCommand("copy");
  document.body.removeChild(textarea);
}