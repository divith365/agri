export const ROLES = ['moderator', 'scan_team', 'valuator', 'reviewer'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  moderator: 'Moderator',
  scan_team: 'Scan Team',
  valuator: 'Valuator',
  reviewer: 'Reviewer'
};

export const BOOKLET_STATES = [
  'uploaded',
  'ready',
  'assigned',
  'in_progress',
  'rescan_requested',
  'submitted',
  'under_review',
  'approved',
  'revaluation',
  'published'
] as const;
export type BookletState = (typeof BOOKLET_STATES)[number];

export const PAPER_STATUSES = ['draft', 'locked', 'released', 'published'] as const;
export type PaperStatus = (typeof PAPER_STATUSES)[number];

export const RESCAN_REASONS = [
  'blurred',
  'cut_off',
  'missing',
  'wrong_booklet',
  'other'
] as const;
export type RescanReason = (typeof RESCAN_REASONS)[number];

export interface UserDTO {
  id: string;
  name: string;
  mobile: string;
  role: Role;
  active: boolean;
  locked: boolean;
  failedAttempts: number;
  mustChangePin: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AuthUserDTO {
  id: string;
  name: string;
  mobile: string;
  role: Role;
  mustChangePin: boolean;
}

export interface UserImportRowInput {
  rowNumber: number;
  name: string;
  mobile: string;
}

export interface UserImportPreviewRow {
  rowNumber: number;
  name: string;
  mobile: string;
  errors: string[];
}

export interface UserImportPreviewResult {
  role: Exclude<Role, 'moderator'>;
  valid: boolean;
  totalRows: number;
  validCount: number;
  errorCount: number;
  rows: UserImportPreviewRow[];
}

export interface CreatedUserCredential {
  user: UserDTO;
  initialPin: string;
}

export interface SectionRuleInput {
  id: string;
  name: string;
  answerAnyN: number | null;
  sortOrder: number;
}

export interface QuestionRuleInput {
  id: string;
  sectionId: string;
  parentId: string | null;
  number: string;
  maxHalfMarks: number;
  sortOrder: number;
}

export interface MarkEntryInput {
  questionId: string;
  halfMarks: number | null;
  notAnswered: boolean;
  startPage: number | null;
  pageOrder: number;
}

export interface LeafMarkEval {
  questionId: string;
  number: string;
  maxHalfMarks: number;
  status: 'pending' | 'not_answered' | 'marked';
  halfMarks: number | null;
  startPage: number | null;
  pageOrder: number;
}

export interface TopQuestionEval {
  questionId: string;
  number: string;
  maxHalfMarks: number;
  status: 'pending' | 'not_answered' | 'attempted';
  awardedHalfMarks: number;
  counted: boolean;
  extraNotCounted: boolean;
  earliestStartPage: number | null;
  earliestPageOrder: number;
  leaves: LeafMarkEval[];
}

export interface SectionEvalResult {
  sectionId: string;
  name: string;
  answerAnyN: number | null;
  maxHalfMarks: number;
  awardedHalfMarks: number;
  questions: TopQuestionEval[];
}

export interface BookletMarksResult {
  totalHalfMarks: number;
  maxHalfMarks: number;
  pendingQuestionIds: string[];
  pendingQuestionNumbers: string[];
  sections: SectionEvalResult[];
}

export interface SubmitCheckInput {
  sections: SectionRuleInput[];
  questions: QuestionRuleInput[];
  marks: MarkEntryInput[];
  nonCoverPages: Array<{ id: string; pageNo: number }>;
  viewedPageIds: string[];
  activeSeconds: number;
  minSeconds: number;
}

export interface SubmitCheckError {
  code: 'PENDING_QUESTIONS' | 'UNVIEWED_PAGES' | 'MIN_TIME_NOT_MET';
  message: string;
  pendingQuestionNumbers?: string[];
  unviewedPageNos?: number[];
  remainingSeconds?: number;
}

export interface SubmitCheckResult {
  ok: boolean;
  errors: SubmitCheckError[];
  marksSummary: BookletMarksResult;
}

// Phase 2: Papers, Structure, Students, Scan Assignments, Reviewer Maps

export interface PaperDTO {
  id: string;
  year: string;
  programme: string;
  specialisation: string;
  semester: string;
  subjectCode: string;
  subjectName: string;
  maxHalfMarks: number;
  expectedBookletCount: number;
  minSeconds: number;
  annotateOn: boolean;
  commentOn: boolean;
  status: PaperStatus;
  createdAt: string;
  updatedAt: string;
  bookletCounts?: Record<string, number>;
  totalUploaded?: number;
  hasQuestionPaper?: boolean;
  hasAnswerKey?: boolean;
}

export interface PaperSectionDTO {
  id: string;
  paperId: string;
  name: string;
  answerAnyN: number | null;
  sortOrder: number;
}

export interface QuestionDTO {
  id: string;
  paperId: string;
  sectionId: string;
  parentId: string | null;
  number: string;
  maxHalfMarks: number;
  text: string;
  shortAnswer: string;
  paperPage: number | null;
  keyPage: number | null;
  sortOrder: number;
}

export interface PaperStructureDTO {
  paper: PaperDTO;
  sections: PaperSectionDTO[];
  questions: QuestionDTO[];
}

export interface QuestionImportRowInput {
  rowNumber: number;
  sectionName: string;
  answerAnyN: number | null;
  number: string;
  parentNumber: string | null;
  maxMarks: number;
  text: string;
  shortAnswer: string;
  paperPage: number | null;
  keyPage: number | null;
}

export interface QuestionImportPreviewRow extends QuestionImportRowInput {
  errors: string[];
}

export interface QuestionImportPreviewResult {
  valid: boolean;
  totalRows: number;
  validCount: number;
  errorCount: number;
  rows: QuestionImportPreviewRow[];
}

export interface StudentDTO {
  id: string;
  registerNo: string;
  name: string;
  programme: string;
  semester: string;
  createdAt: string;
}

export interface StudentImportRowInput {
  rowNumber: number;
  registerNo: string;
  name: string;
  programme: string;
  semester: string;
}

export interface StudentImportPreviewRow extends StudentImportRowInput {
  errors: string[];
}

export interface StudentImportPreviewResult {
  valid: boolean;
  totalRows: number;
  validCount: number;
  errorCount: number;
  rows: StudentImportPreviewRow[];
}

export interface ScanAssignmentDTO {
  id: string;
  year: string;
  programme: string;
  semester: string;
  userId: string;
  userName: string;
  userMobile: string;
  createdAt: string;
}

export interface ReviewerMapDTO {
  id: string;
  paperId: string;
  valuatorId: string;
  valuatorName: string;
  valuatorMobile: string;
  reviewerId: string;
  reviewerName: string;
  reviewerMobile: string;
}

// Phase 3-5: Booklets, Pages, Annotations, Comments, Rescans, Notifications

export interface BookletPageDTO {
  id: string;
  bookletId: string;
  pageNo: number;
  version: number;
  isCover: boolean;
  current: boolean;
}

export interface BookletSummaryDTO {
  id: string;
  paperId: string;
  dummyCode: string;
  state: BookletState;
  pageCount: number;
  valuatorId: string | null;
  valuatorName?: string | null;
  reviewerId: string | null;
  reviewerName?: string | null;
  activeSeconds: number;
  totalHalfMarks: number | null;
  maxHalfMarks?: number;
  rowVersion: number;
  registerNo?: string | null;
  studentName?: string | null;
  assignedAt: string | null;
  submittedAt: string | null;
  approvedAt: string | null;
  publishedAt: string | null;
  createdAt: string;
  subjectCode?: string;
  subjectName?: string;
  minSeconds?: number;
}

export interface AnnotationStroke {
  id: string;
  type: 'pen' | 'tick' | 'cross' | 'circle';
  color: string;
  width?: number;
  points?: Array<{ x: number; y: number }>;
  x?: number;
  y?: number;
}

export interface PageAnnotationDTO {
  pageId: string;
  userId: string;
  strokes: AnnotationStroke[];
  updatedAt: string;
}

export interface BookletCommentDTO {
  id: string;
  bookletId: string;
  pageId: string | null;
  userId: string;
  userName: string;
  userRole: Role;
  kind: 'page' | 'return';
  text: string;
  createdAt: string;
}

export interface MarkHistoryDTO {
  id: string;
  questionId: string;
  questionNumber: string;
  oldHalfMarks: number | null;
  oldNotAnswered: boolean | null;
  newHalfMarks: number | null;
  newNotAnswered: boolean;
  userId: string;
  userName: string;
  createdAt: string;
}

export interface BookletWorkspaceDTO {
  booklet: BookletSummaryDTO;
  paper: PaperDTO;
  sections: PaperSectionDTO[];
  questions: QuestionDTO[];
  pages: BookletPageDTO[];
  viewedPageIds: string[];
  marks: MarkEntryInput[];
  marksSummary: BookletMarksResult;
  annotations: PageAnnotationDTO[];
  comments: BookletCommentDTO[];
  markHistory?: MarkHistoryDTO[];
}

export interface RescanRequestDTO {
  id: string;
  bookletId: string;
  dummyCode: string;
  paperId: string;
  subjectCode: string;
  subjectName: string;
  pageNos: number[];
  reason: RescanReason;
  detail: string;
  status: 'open' | 'resolved';
  raisedByName: string;
  createdAt: string;
  resolvedAt: string | null;
}

export interface NotificationDTO {
  id: string;
  userId: string;
  type: string;
  bookletId: string | null;
  message: string;
  readAt: string | null;
  createdAt: string;
}

// Phase 6: Dashboard & Exports

export interface DashboardStatsDTO {
  totalPapers: number;
  totalBooklets: number;
  bookletsByState: Record<string, number>;
  openRescans: number;
  papers: Array<{
    id: string;
    subjectCode: string;
    subjectName: string;
    year: string;
    programme: string;
    semester: string;
    status: PaperStatus;
    expectedBookletCount: number;
    totalUploaded: number;
    approvedCount: number;
    publishedCount: number;
    inProgressCount: number;
    submittedCount: number;
    rescanCount: number;
  }>;
  valuatorProgress: Array<{
    userId: string;
    name: string;
    mobile: string;
    assigned: number;
    inProgress: number;
    submitted: number;
    approved: number;
    revaluation: number;
  }>;
}

export interface PaperExportRowDTO {
  registerNo: string;
  studentName: string;
  dummyCode: string;
  state: BookletState;
  totalHalfMarks: number;
  maxHalfMarks: number;
  sectionMarks: Array<{ sectionName: string; awardedHalfMarks: number; maxHalfMarks: number }>;
  questionMarks: Array<{
    questionNumber: string;
    awardedHalfMarks: number | null;
    notAnswered: boolean;
    extraNotCounted: boolean;
  }>;
}

