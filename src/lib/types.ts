export type ExamStatus =
  | 'queued'
  | 'pending'
  | 'processing'
  | 'completed'
  | 'completed_with_warnings'
  | 'needs_review'
  | 'partial_failed'
  | 'error';

/** "ee" = época especial; "1c2" = 1.ª fase, 2.ª chamada (exames de 1997–2003). */
export type ExamPhase = '1' | '2' | 'ee' | '1c2';

export interface ExamJob {
  id: string;
  filename: string;
  status: ExamStatus;
  createdAt: string;
  updatedAt: string;
  startedAt?: string;
  completedAt?: string;
  durationMs?: number;
  tokenUsage?: TokenUsage;
  error?: string;
  /** Last automatic criteria failure (cleared when criteria build succeeds). */
  criteriaError?: string;
  sourceUrl?: string;
  batchId?: string;
  batchIndex?: number;
  /** Set upload (fase 1/2 × versão 1/2 + critérios): every PDF of one upload shares this id. */
  setId?: string;
  /** Declared by the user on a set upload; they override what the pipeline reads from the cover. */
  examYear?: string;
  /** "12" / "11": a set upload has no source URL to read it from. */
  schoolYear?: string;
  examPhase?: ExamPhase;
  examVersion?: '1' | '2';
  /** Criteria PDF uploaded with the set, shared by both versions of the same phase. */
  criteriaPdfPath?: string;
  /** exames.com catalog id ("702-2024-f1") the job was imported from. */
  catalogId?: string;
  /** Subject name from the catalog; wins over the guess from the exam code / filename. */
  subjectName?: string;
  /** Imported from the official EduQA archive (src/lib/eduqa). */
  eduqa?: EduqaJobInfo;
  /** Id of the job this one was reprocessed from (api/exams/[id]/reprocess). */
  reprocessedFrom?: string;
}

export interface EduqaJobInfo {
  /** Identity of the prova (catalog.ts unitId): kind|grade|year|code|phase|component. */
  unit: string;
  /** Code the site and the classifier use ("635", "92", "4-mat"). */
  siteCode: string;
  kind: string;
  /** Archive URLs of the paper(s) (cadernos merged in order) and of the criteria. */
  papers: string[];
  criteria?: string;
  /** SHA-256 of the PDF given to the pipeline. */
  sha256?: string;
  runId?: string;
  /** SHA-256 of the official criteria PDF last used to rebuild this exam's criteria (so it is done once). */
  criteriaSha256?: string;
}

export interface TokenUsage {
  calls?: number;
  models?: string[];
  promptTokens?: number;
  completionTokens?: number;
  reasoningTokens?: number;
  totalTokens?: number;
  /** Total cost in USD as reported by OpenRouter. */
  costUsd?: number;
  /** True only when every call reported its cost, so costUsd is the full total. */
  costComplete?: boolean;
  /** EUR conversion of costUsd (src/lib/currencyCost.ts), with the rate used. */
  costEur?: number;
  usdToEurRate?: number;
  exchangeRateDate?: string;
  exchangeRateSource?: string;
}

export interface ProcessResult {
  success: boolean;
  examId: string;
  status?: ExamStatus;
  tokenUsage?: TokenUsage;
  error?: string;
}

export interface ProgressEvent {
  examId: string;
  status: ExamStatus;
  message?: string;
}
