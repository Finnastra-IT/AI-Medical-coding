"use client";

import { useRef, type KeyboardEvent } from "react";
import type { PayerType } from "@/lib/types";

// Commercial first: every case starts on it (DEFAULT_PAYER_TYPE in page.tsx).
const PAYER_OPTIONS: { value: PayerType; label: string }[] = [
  { value: "Commercial", label: "Commercial" },
  { value: "Medicare", label: "Medicare" },
];

interface PayerTypeSelectorProps {
  value: PayerType;
  onChange: (payerType: PayerType) => void;
  disabled: boolean;
  /**
   * The payer the currently-shown summary/codes were generated under, or null
   * when nothing has been analyzed yet. When it differs from `value`, the
   * selector shows a "re-analyze" prompt instead of letting the stale codes
   * pass silently.
   */
  analyzedPayerType: PayerType | null;
  onReanalyze: () => void;
  canReanalyze: boolean;
}

// A two-option radio group rendered as selectable tiles. Follows the WAI-ARIA
// radio group pattern: one tab stop for the whole group (the selected tile),
// arrow keys move the selection, Space/Enter work via the native <button>.
export default function PayerTypeSelector({
  value,
  onChange,
  disabled,
  analyzedPayerType,
  onReanalyze,
  canReanalyze,
}: PayerTypeSelectorProps) {
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const isStale = analyzedPayerType !== null && analyzedPayerType !== value;

  const handleKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    const step =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? 1
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? -1
          : 0;
    if (step === 0) return;
    event.preventDefault();
    const nextIndex =
      (index + step + PAYER_OPTIONS.length) % PAYER_OPTIONS.length;
    onChange(PAYER_OPTIONS[nextIndex].value);
    optionRefs.current[nextIndex]?.focus();
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-2">
        <span
          id="payer-type-label"
          className="text-xs font-semibold uppercase tracking-wide text-slate-500"
        >
          Payer type
        </span>
        <span className="text-[11px] text-slate-400">
          Sets which billing conventions the analysis uses
        </span>
      </div>

      <div
        role="radiogroup"
        aria-labelledby="payer-type-label"
        className="grid grid-cols-2 gap-2"
      >
        {PAYER_OPTIONS.map((option, index) => {
          const isSelected = value === option.value;
          return (
            <button
              key={option.value}
              ref={(element) => {
                optionRefs.current[index] = element;
              }}
              type="button"
              role="radio"
              aria-checked={isSelected}
              aria-label={option.label}
              tabIndex={isSelected ? 0 : -1}
              disabled={disabled}
              onClick={() => onChange(option.value)}
              onKeyDown={(event) => handleKeyDown(event, index)}
              className={[
                "flex items-center gap-2.5 rounded-lg border px-3 py-2.5 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-60",
                isSelected
                  ? "border-teal-500 bg-teal-50 shadow-sm"
                  : "border-slate-200 bg-white hover:border-teal-300 hover:bg-slate-50",
              ].join(" ")}
            >
              <span
                aria-hidden="true"
                className={[
                  "flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2 transition-colors",
                  isSelected ? "border-teal-600" : "border-slate-300",
                ].join(" ")}
              >
                {isSelected && (
                  <span className="h-2 w-2 rounded-full bg-teal-600" />
                )}
              </span>
              <span
                className={`text-sm font-medium ${isSelected ? "text-teal-900" : "text-slate-700"}`}
              >
                {option.label}
              </span>
            </button>
          );
        })}
      </div>

      {isStale && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2"
        >
          <p className="text-xs text-amber-800">
            Current results use <strong>{analyzedPayerType}</strong> rules.
          </p>
          <button
            type="button"
            onClick={onReanalyze}
            disabled={!canReanalyze}
            className="rounded-md bg-amber-600 px-2.5 py-1 text-xs font-medium text-white transition-colors hover:bg-amber-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:bg-amber-300"
          >
            Re-analyze as {value}
          </button>
        </div>
      )}
    </div>
  );
}
