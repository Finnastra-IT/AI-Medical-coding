"use client";

import { useState, type ReactNode } from "react";
import type {
  ClinicalSummary,
  CodeType,
  Diagnosis,
  OptumCodeType,
  PayerType,
  Procedure,
} from "@/lib/types";
import EmptyState from "./EmptyState";
import OptumCodeSearch from "./OptumCodeSearch";

interface OptumCodeSelection {
  id: string;
  code: string;
  description: string;
  type: CodeType;
}

// A diagnosis's CMS-1500 Box 21 letter (A-L), precomputed once from
// `summary.diagnoses`'s order and handed to each `ProcedureEditor` so it can
// render its own `linkedDiagnosisIds` as letters without recomputing them.
interface DiagnosisPointer {
  id: string;
  letter: string;
  condition: string;
}

interface SummaryPanelProps {
  summary: ClinicalSummary | null;
  /** The payer type this summary was generated under. */
  payerType: PayerType | null;
  onChange: (summary: ClinicalSummary) => void;
  onOptumCodeSelected: (selection: OptumCodeSelection) => void;
}

export default function SummaryPanel({
  summary,
  payerType,
  onChange,
  onOptumCodeSelected,
}: SummaryPanelProps) {
  const [negationsOpen, setNegationsOpen] = useState(false);
  const [clarificationsOpen, setClarificationsOpen] = useState(true);

  // CMS-1500 Box 21 only has room for 12 diagnoses, lettered A-L — diagnoses
  // beyond that have no letter to point to, so they're left out of the
  // pointer hint (a separate AI-side clarification already flags when this
  // cap is exceeded).
  const diagnosisPointers: DiagnosisPointer[] =
    summary?.diagnoses.slice(0, 12).map((diagnosis, index) => ({
      id: diagnosis.id,
      letter: String.fromCharCode(65 + index),
      condition: diagnosis.condition,
    })) ?? [];

  const clarificationsCount = summary?.clarificationsNeeded.length ?? 0;

  return (
    <section
      className={[
        "flex flex-1 flex-col gap-4 rounded-xl border bg-white p-4 shadow-sm sm:p-5",
        clarificationsCount > 0
          ? "border-amber-200 border-l-4 border-l-amber-400"
          : "border-slate-200",
      ].join(" ")}
    >
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-slate-900">
          Clinical Summary
        </h2>
        {summary && payerType && (
          <span className="rounded-full border border-teal-200 bg-teal-50 px-2.5 py-0.5 text-xs font-medium text-teal-700">
            {payerType} rules
          </span>
        )}
      </div>

      {!summary && (
        <EmptyState
          title="Paste a SOAP note to begin"
          description="Analyze a note to see a structured clinical summary here."
        />
      )}

      {clarificationsCount > 0 && (
        <a
          href="#clarifications-section"
          className="flex items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-800 transition-colors hover:bg-amber-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
        >
          <span>
            {clarificationsCount} item{clarificationsCount === 1 ? "" : "s"}{" "}
            need{clarificationsCount === 1 ? "s" : ""} your review
          </span>
          <span aria-hidden="true">&darr;</span>
        </a>
      )}

      {summary && (
        <div className="flex flex-1 flex-col gap-5">
          <FieldGroup label="Impression">
            <TextField
              value={summary.briefSummary}
              onChange={(value) => onChange({ ...summary, briefSummary: value })}
            />
          </FieldGroup>

          <FieldGroup label="Encounter">
            <TextField
              label="Type"
              value={summary.encounter.type}
              onChange={(value) =>
                onChange({
                  ...summary,
                  encounter: { ...summary.encounter, type: value },
                })
              }
            />
          </FieldGroup>

          <FieldGroup label="Diagnoses">
            <div className="flex flex-col gap-3">
              {summary.diagnoses.map((diagnosis, index) => (
                <DiagnosisEditor
                  key={diagnosis.id}
                  diagnosis={diagnosis}
                  onChange={(updated) => {
                    const diagnoses = [...summary.diagnoses];
                    diagnoses[index] = updated;
                    onChange({ ...summary, diagnoses });
                  }}
                  onOptumSelect={(code) => {
                    const diagnoses = [...summary.diagnoses];
                    diagnoses[index] = { ...diagnosis, icd10Hint: code };
                    onChange({ ...summary, diagnoses });
                    onOptumCodeSelected({
                      id: `ai-${diagnosis.id}`,
                      code,
                      description: diagnosis.condition,
                      type: "ICD-10",
                    });
                  }}
                />
              ))}
              {summary.diagnoses.length === 0 && (
                <p className="text-xs text-slate-400">No diagnoses found.</p>
              )}
            </div>
          </FieldGroup>

          <FieldGroup label="Procedures">
            <div className="flex flex-col gap-3">
              {summary.procedures.map((procedure, index) => (
                <ProcedureEditor
                  key={procedure.id}
                  procedure={procedure}
                  diagnosisPointers={diagnosisPointers}
                  onChange={(updated) => {
                    const procedures = [...summary.procedures];
                    procedures[index] = updated;
                    onChange({ ...summary, procedures });
                  }}
                  onOptumSelect={(code, optumType) => {
                    const codeType = optumType === "hcpcs" ? "HCPCS" : "CPT";
                    const procedures = [...summary.procedures];
                    procedures[index] = { ...procedure, cptHint: code, codeType };
                    onChange({ ...summary, procedures });
                    onOptumCodeSelected({
                      id: `ai-${procedure.id}`,
                      code,
                      description: procedure.description,
                      type: codeType,
                    });
                  }}
                />
              ))}
              {summary.procedures.length === 0 && (
                <p className="text-xs text-slate-400">No procedures found.</p>
              )}
            </div>
          </FieldGroup>

          <FieldGroup
            label={`${payerType ?? "Payer"} Notes${summary.payerNotes.length > 0 ? ` (${summary.payerNotes.length})` : ""}`}
          >
            {summary.payerNotes.length === 0 ? (
              <p className="text-xs text-slate-400">
                No {payerType ? `${payerType}-specific` : "payer-specific"}{" "}
                billing notes.
              </p>
            ) : (
              <ul className="flex flex-col gap-2 rounded-lg border border-teal-200 bg-teal-50 p-1.5">
                {summary.payerNotes.map((note, index) => (
                  <li
                    key={index}
                    className="rounded-md bg-white/70 px-2.5 py-2 text-sm leading-relaxed text-teal-900"
                  >
                    <p className="whitespace-pre-wrap break-words">{note}</p>
                  </li>
                ))}
              </ul>
            )}
          </FieldGroup>

          <FieldGroup
            label={`Negations (${summary.negations.length})`}
            action={
              <button
                type="button"
                onClick={() => setNegationsOpen((prev) => !prev)}
                aria-expanded={negationsOpen}
                aria-label={
                  negationsOpen ? "Collapse negations" : "Expand negations"
                }
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-slate-200 text-slate-500 transition-colors hover:border-teal-300 hover:bg-teal-50 hover:text-teal-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500"
              >
                <PlusIcon
                  className={`h-3 w-3 transition-transform ${negationsOpen ? "rotate-45" : ""}`}
                />
              </button>
            }
          >
            {negationsOpen && (
              <div className="flex flex-col gap-2">
                {summary.negations.map((negation, index) => (
                  <TextField
                    key={negation.id}
                    value={negation.text}
                    onChange={(value) => {
                      const negations = [...summary.negations];
                      negations[index] = { ...negations[index], text: value };
                      onChange({ ...summary, negations });
                    }}
                  />
                ))}
                {summary.negations.length === 0 && (
                  <p className="text-xs text-slate-400">No negations found.</p>
                )}
              </div>
            )}
          </FieldGroup>

          <FieldGroup
            id="clarifications-section"
            label={`Needs Clarification${summary.clarificationsNeeded.length > 0 ? ` (${summary.clarificationsNeeded.length})` : ""}`}
            action={
              summary.clarificationsNeeded.length > 0 && (
                <button
                  type="button"
                  onClick={() => setClarificationsOpen((prev) => !prev)}
                  aria-expanded={clarificationsOpen}
                  aria-label={
                    clarificationsOpen
                      ? "Collapse needs clarification"
                      : "Expand needs clarification"
                  }
                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-amber-200 text-amber-600 transition-colors hover:border-amber-300 hover:bg-amber-50 hover:text-amber-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
                >
                  <PlusIcon
                    className={`h-3 w-3 transition-transform ${clarificationsOpen ? "rotate-45" : ""}`}
                  />
                </button>
              )
            }
          >
            {summary.clarificationsNeeded.length === 0 ? (
              <p className="text-xs text-slate-400">
                No clarifications needed.
              </p>
            ) : (
              clarificationsOpen && (
                <ul className="flex flex-col gap-2 rounded-lg border border-amber-200 bg-amber-50 p-1.5">
                  {summary.clarificationsNeeded.map((item, index) => (
                    <li
                      key={index}
                      className="flex items-start gap-2.5 rounded-md bg-white/60 px-2.5 py-2"
                    >
                      <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-amber-200 text-[11px] font-semibold text-amber-800">
                        {index + 1}
                      </span>
                      <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-amber-900">
                        {item}
                      </p>
                    </li>
                  ))}
                </ul>
              )
            )}
          </FieldGroup>
        </div>
      )}
    </section>
  );
}

export function SummaryPanelSkeleton() {
  return (
    <section className="flex flex-1 flex-col gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      <div className="h-4 w-32 animate-pulse rounded bg-slate-200" />
      <div className="flex flex-col gap-3">
        {[0, 1, 2, 3].map((row) => (
          <div key={row} className="flex flex-col gap-2">
            <div className="h-3 w-20 animate-pulse rounded bg-slate-200" />
            <div className="h-8 w-full animate-pulse rounded bg-slate-100" />
          </div>
        ))}
      </div>
    </section>
  );
}

function FieldGroup({
  label,
  action,
  children,
  id,
}: {
  label: string;
  action?: ReactNode;
  children: ReactNode;
  id?: string;
}) {
  return (
    <div id={id} className="flex scroll-mt-28 flex-col gap-2">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">
          {label}
        </h3>
        {action}
      </div>
      {children}
    </div>
  );
}

function TextField({
  label,
  value,
  onChange,
}: {
  label?: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="flex flex-col gap-1">
      {label && <span className="text-xs text-slate-500">{label}</span>}
      <input
        type="text"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="w-full rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-sm text-slate-800 focus:border-teal-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/30"
      />
    </label>
  );
}

function PlusIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}


function DiagnosisEditor({
  diagnosis,
  onChange,
  onOptumSelect,
}: {
  diagnosis: Diagnosis;
  onChange: (diagnosis: Diagnosis) => void;
  onOptumSelect: (code: string) => void;
}) {
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:gap-3">
        <div className="flex-1">
          <TextField
            label="Condition"
            value={diagnosis.condition}
            onChange={(value) => onChange({ ...diagnosis, condition: value })}
          />
        </div>
        <div className="w-full sm:w-32">
          <TextField
            label="ICD-10 Code"
            value={diagnosis.icd10Hint ?? ""}
            onChange={(value) => onChange({ ...diagnosis, icd10Hint: value })}
          />
          {!diagnosis.icd10Hint && (
            <OptumCodeSearch
              term={diagnosis.condition}
              codeTypes={["icd10cm"]}
              onSelect={(code) => onOptumSelect(code)}
            />
          )}
        </div>
      </div>
      {diagnosis.attributes.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2">
          {diagnosis.attributes.map((attribute, index) => (
            <div key={index} className="flex items-center gap-1">
              <span className="rounded-l-md bg-slate-200 px-2 py-1 text-xs font-medium text-slate-600">
                {attribute.label}
              </span>
              <input
                type="text"
                value={attribute.value}
                onChange={(event) => {
                  const attributes = [...diagnosis.attributes];
                  attributes[index] = {
                    ...attributes[index],
                    value: event.target.value,
                  };
                  onChange({ ...diagnosis, attributes });
                }}
                aria-label={`${attribute.label} value`}
                className="w-28 rounded-r-md border border-l-0 border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-500/30"
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const CODE_TYPE_LABEL: Record<NonNullable<Procedure["codeType"]>, string> = {
  CPT: "CPT Code",
  HCPCS: "HCPCS Code",
  "E/M": "E/M Code",
};

function ProcedureEditor({
  procedure,
  diagnosisPointers,
  onChange,
  onOptumSelect,
}: {
  procedure: Procedure;
  diagnosisPointers: DiagnosisPointer[];
  onChange: (procedure: Procedure) => void;
  onOptumSelect: (code: string, codeType: OptumCodeType) => void;
}) {
  const hasModifier = procedure.modifier !== undefined;
  const hasUnits = procedure.units !== undefined;
  const linkedPointers = diagnosisPointers.filter((pointer) =>
    procedure.linkedDiagnosisIds.includes(pointer.id)
  );

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-slate-200 bg-slate-50/60 p-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:gap-3">
        <div className="flex-1">
          <TextField
            label="Description"
            value={procedure.description}
            onChange={(value) => onChange({ ...procedure, description: value })}
          />
        </div>
        <div className="w-full sm:w-32">
          <TextField
            label={CODE_TYPE_LABEL[procedure.codeType ?? "CPT"]}
            value={procedure.cptHint ?? ""}
            onChange={(value) => onChange({ ...procedure, cptHint: value })}
          />
          {!procedure.cptHint && (
            <OptumCodeSearch
              term={procedure.description}
              codeTypes={["cpt", "hcpcs"]}
              onSelect={onOptumSelect}
            />
          )}
        </div>
        {hasModifier && (
          <div className="w-full sm:w-20">
            <TextField
              label="Modifier"
              value={procedure.modifier ?? ""}
              onChange={(value) => onChange({ ...procedure, modifier: value })}
            />
          </div>
        )}
        {hasUnits && (
          <div className="w-full sm:w-20">
            <TextField
              label="Units"
              value={String(procedure.units ?? "")}
              onChange={(value) => {
                const units = Number(value);
                onChange({
                  ...procedure,
                  units: Number.isFinite(units) ? units : procedure.units,
                });
              }}
            />
          </div>
        )}
      </div>
      {linkedPointers.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-200 pt-2">
          <span className="text-xs text-slate-500">Diagnosis Pointer:</span>
          {linkedPointers.map((pointer) => (
            <span
              key={pointer.id}
              title={pointer.condition}
              className="inline-flex items-center gap-1 rounded-full bg-teal-50 px-2 py-0.5 text-xs font-medium text-teal-700"
            >
              <span className="font-semibold">{pointer.letter}</span>
              <span className="max-w-[10rem] truncate text-teal-600">
                {pointer.condition}
              </span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

