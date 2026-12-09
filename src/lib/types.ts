export type ExamStatus =
  | 'queued'
  | 'pending'
  | 'processing'
  | 'completed'
  | 'completed_with_warnings'
  | 'needs_review'
  | 'partial_failed'
  | 'error';

/** "ee" = época especial. */
export type ExamPhase = '1' | '2' | 'ee';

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
}

export interface TokenUsage {
  calls?: number;
  models?: string[];
  promptTokens?: number;
  completionTokens?: number;
  reasoningTokens?: number;
  totalTokens?: number;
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
