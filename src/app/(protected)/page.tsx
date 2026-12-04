"use client";

import { useMemo, useState } from "react";
import toast from "react-hot-toast";
import Header from "@/components/Header";
import SoapInput from "@/components/SoapInput";
import SummaryPanel, { SummaryPanelSkeleton } from "@/components/SummaryPanel";
import CodesTable from "@/components/CodesTable";
import { analyzeNote, getErrorMessage } from "@/lib/api";
import { appendCodesToExcelFile, isExcelExportSupported } from "@/lib/excelExport";
import { useCurrentUser } from "@/lib/userContext";
import type {
  ClinicalSummary,
  CodeType,
  PayerType,
  SuggestedCode,
} from "@/lib/types";

// Every case starts on Commercial: its rules match how the app behaved before
// payer types existed (e.g. modifier 95 on telehealth). Deliberately not
// remembered between cases or page loads — the coder decides each case. See
// AGENTS.md "Payer type".
const DEFAULT_PAYER_TYPE: PayerType = "Commercial";

let manualCodeCounter = 0;
let optumCodeCounter = 0;

function codesFromSummary(summary: ClinicalSummary): SuggestedCode[] {
  const diagnosisCodes: SuggestedCode[] = summary.diagnoses
    .filter((diagnosis) => diagnosis.icd10Hint)
    .map((diagnosis) => ({
      id: `ai-${diagnosis.id}`,
      code: diagnosis.icd10Hint as string,
      description: diagnosis.condition,
      type: "ICD-10",
      source: "AI",
    }));

  const procedureCodes: SuggestedCode[] = summary.procedures
    .filter((procedure) => procedure.cptHint)
    .map((procedure) => ({
      id: `ai-${procedure.id}`,
      code: procedure.cptHint as string,
      description: procedure.description,
      type: procedure.codeType ?? "CPT",
      source: "AI",
      modifier: procedure.modifier,
      units: procedure.units,
      linkedDiagnosisIds:
        procedure.linkedDiagnosisIds.length > 0
          ? procedure.linkedDiagnosisIds
          : undefined,
    }));

  return [...diagnosisCodes, ...procedureCodes];
}

export default function Home() {
  const user = useCurrentUser();
  const [soapNote, setSoapNote] = useState("");
  const [summary, setSummary] = useState<ClinicalSummary | null>(null);
  const [codes, setCodes] = useState<SuggestedCode[]>([]);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [caseId, setCaseId] = useState("");
  // The payer type selected for this case, and the one the shown
  // summary/codes were actually generated under — kept separately so
  // switching the selector after Analyze can warn that the codes are stale
  // rather than silently relabeling them. See AGENTS.md "Payer type".
  const [payerType, setPayerType] = useState<PayerType>(DEFAULT_PAYER_TYPE);
  const [analyzedPayerType, setAnalyzedPayerType] = useState<PayerType | null>(
    null
  );

  const currentStep = useMemo<1 | 2 | 3>(() => {
    if (codes.length > 0) return 3;
    if (summary) return 2;
    return 1;
  }, [summary, codes]);

  async function handleAnalyze() {
    setIsAnalyzing(true);
    try {
      const result = await analyzeNote(soapNote, payerType);
      setSummary(result);
      setCodes(codesFromSummary(result));
      setAnalyzedPayerType(payerType);
    } catch (err) {
      toast.error(
        getErrorMessage(err, "Failed to analyze note. Please try again.")
      );
    } finally {
      setIsAnalyzing(false);
    }
  }

  function handleOptumCodeSelected(selection: {
    id: string;
    code: string;
    description: string;
    type: CodeType;
  }) {
    setCodes((prev) => {
      const existingIndex = prev.findIndex((code) => code.id === selection.id);
      const nextCode: SuggestedCode = { ...selection, source: "Optum" };
      if (existingIndex === -1) {
        return [...prev, nextCode];
      }
      const next = [...prev];
      next[existingIndex] = nextCode;
      return next;
    });
  }

  function handleAddFromOptum(code: string, description: string, type: CodeType) {
    optumCodeCounter += 1;
    setCodes((prev) => [
      ...prev,
      {
        id: `optum-${optumCodeCounter}`,
        code,
        description,
        type,
        source: "Optum",
      },
    ]);
  }

  function handleAddManual(
    code: string,
    description: string,
    type: CodeType,
    modifier?: string,
    units?: number
  ) {
    manualCodeCounter += 1;
    setCodes((prev) => [
      ...prev,
      {
        id: `manual-${manualCodeCounter}`,
        code,
        description,
        type,
        source: "Manual",
        modifier,
        units,
      },
    ]);
  }

  function handleReset() {
    setSoapNote("");
    setSummary(null);
    setCodes([]);
    setCaseId("");
    setPayerType(DEFAULT_PAYER_TYPE);
    setAnalyzedPayerType(null);
  }

  async function handleExportExcel() {
    if (!isExcelExportSupported()) {
      toast.error(
        "Excel export needs Chrome or Edge — this browser doesn't support direct file access."
      );
      return;
    }
    try {
      await appendCodesToExcelFile(caseId.trim(), analyzedPayerType, codes);
      toast.success(
        `Added ${codes.length} code${codes.length === 1 ? "" : "s"} to the Excel file`
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      toast.error(getErrorMessage(err, "Could not export to Excel."));
    }
  }

  const clarificationsCount = summary?.clarificationsNeeded.length ?? 0;

  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <Header
        currentStep={currentStep}
        clarificationsCount={clarificationsCount}
        currentPage="app"
        user={user}
      />

      <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-6 px-4 py-6 sm:px-6">
        <div className="flex flex-col gap-6 lg:flex-row">
          <div id="note-section" className="flex flex-1 scroll-mt-28 lg:w-1/2">
            <SoapInput
              value={soapNote}
              onChange={setSoapNote}
              onAnalyze={handleAnalyze}
              onReset={handleReset}
              payerType={payerType}
              onPayerTypeChange={setPayerType}
              analyzedPayerType={summary ? analyzedPayerType : null}
              canReset={
                soapNote.trim().length > 0 ||
                summary !== null ||
                codes.length > 0 ||
                caseId.trim().length > 0 ||
                payerType !== DEFAULT_PAYER_TYPE
              }
              isAnalyzing={isAnalyzing}
            />
          </div>

          <div
            id="summary-section"
            className="flex flex-1 scroll-mt-28 lg:w-1/2"
          >
            {isAnalyzing ? (
              <SummaryPanelSkeleton />
            ) : (
              <SummaryPanel
                summary={summary}
                payerType={analyzedPayerType}
                onChange={setSummary}
                onOptumCodeSelected={handleOptumCodeSelected}
              />
            )}
          </div>
        </div>

        {summary && (
          <div id="codes-section" className="scroll-mt-28">
            <CodesTable
              codes={codes}
              isLoading={false}
              caseId={caseId}
              onCaseIdChange={setCaseId}
              onAddManual={handleAddManual}
              onAddFromOptum={handleAddFromOptum}
              onExportExcel={handleExportExcel}
            />
          </div>
        )}
      </main>
    </div>
  );
}
