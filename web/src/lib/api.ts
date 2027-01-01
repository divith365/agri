import type {
  AnnotationStroke,
  AuthUserDTO,
  BookletPageDTO,
  BookletSummaryDTO,
  BookletWorkspaceDTO,
  CreatedUserCredential,
  DashboardStatsDTO,
  MarkEntryInput,
  NotificationDTO,
  PaperDTO,
  PaperExportRowDTO,
  PaperStructureDTO,
  QuestionImportPreviewResult,
  QuestionImportRowInput,
  RescanReason,
  RescanRequestDTO,
  ReviewerMapDTO,
  Role,
  ScanAssignmentDTO,
  StudentDTO,
  StudentImportPreviewResult,
  StudentImportRowInput,
  UserDTO,
  UserImportPreviewResult,
  UserImportRowInput
} from '@agri/shared';

export class ApiError extends Error {
  status: number;
  code?: string;
  data?: unknown;

  constructor(message: string, status: number, code?: string, data?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const isFormData = typeof FormData !== 'undefined' && init?.body instanceof FormData;
  const res = await fetch(path, {
    credentials: 'include',
    headers: {
      ...(!isFormData && init?.body ? { 'content-type': 'application/json' } : {}),
      ...(init?.headers ?? {})
    },
    ...init
  });

  const text = await res.text();
  let json: any = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
  }

  if (!res.ok) {
    throw new ApiError(
      json?.error ?? `Request failed (${res.status})`,
      res.status,
      json?.code,
      json
    );
  }

  return json as T;
}

export const api = {
  auth: {
    me: () => request<{ user: AuthUserDTO }>('/api/auth/me'),
    login: (mobile: string, pin: string) =>
      request<{ user: AuthUserDTO }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ mobile, pin })
      }),
    logout: () =>
      request<{ ok: boolean }>('/api/auth/logout', {
        method: 'POST'
      }),
    changePin: (currentPin: string, newPin: string) =>
      request<{ ok: boolean; user: AuthUserDTO }>('/api/auth/change-pin', {
        method: 'POST',
        body: JSON.stringify({ currentPin, newPin })
      })
  },
  notifications: {
    list: () => request<{ notifications: NotificationDTO[]; unreadCount: number }>('/api/notifications'),
    markRead: (id: string) => request<{ ok: boolean }>(`/api/notifications/${id}/read`, { method: 'POST' }),
    markAllRead: () => request<{ ok: boolean }>('/api/notifications/read-all', { method: 'POST' })
  },
  admin: {
    listUsers: (params?: { role?: string; active?: string; locked?: string; q?: string }) => {
      const search = new URLSearchParams();
      if (params?.role) search.set('role', params.role);
      if (params?.active) search.set('active', params.active);
      if (params?.locked) search.set('locked', params.locked);
      if (params?.q) search.set('q', params.q);
      const qs = search.toString();
      return request<{ users: UserDTO[] }>(`/api/admin/users${qs ? `?${qs}` : ''}`);
    },
    createUser: (payload: { name: string; mobile: string; role: Role }) =>
      request<{ user: UserDTO; initialPin: string }>('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    updateUser: (id: string, payload: { name?: string; active?: boolean }) =>
      request<{ user: UserDTO }>(`/api/admin/users/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload)
      }),
    unlockUser: (id: string) =>
      request<{ user: UserDTO }>(`/api/admin/users/${id}/unlock`, {
        method: 'POST'
      }),
    resetPin: (id: string) =>
      request<{ user: UserDTO; initialPin: string }>(`/api/admin/users/${id}/reset-pin`, {
        method: 'POST'
      }),
    previewUserImport: (role: Exclude<Role, 'moderator'>, rows: UserImportRowInput[]) =>
      request<UserImportPreviewResult>('/api/admin/users/import/preview', {
        method: 'POST',
        body: JSON.stringify({ role, rows })
      }),
    commitUserImport: (role: Exclude<Role, 'moderator'>, rows: UserImportRowInput[]) =>
      request<{ created: CreatedUserCredential[] }>('/api/admin/users/import/commit', {
        method: 'POST',
        body: JSON.stringify({ role, rows })
      }),

    // Papers & Structure
    listPapers: () => request<{ papers: PaperDTO[] }>('/api/admin/papers'),
    createPaper: (payload: {
      year: string;
      programme: string;
      specialisation?: string;
      semester: string;
      subjectCode: string;
      subjectName: string;
      maxHalfMarks: number;
      expectedBookletCount: number;
      minSeconds: number;
      annotateOn: boolean;
      commentOn: boolean;
    }) =>
      request<{ paper: PaperDTO }>('/api/admin/papers', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    getPaper: (id: string) => request<PaperStructureDTO>(`/api/admin/papers/${id}`),
    uploadPaperFile: (paperId: string, formData: FormData) =>
      request<{ ok: boolean; kind: string; filename: string }>(`/api/admin/papers/${paperId}/files`, {
        method: 'POST',
        body: formData
      }),
    updatePaper: (id: string, payload: Partial<PaperDTO>) =>
      request<{ paper: PaperDTO }>(`/api/admin/papers/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload)
      }),
    saveStructure: (
      paperId: string,
      payload: {
        sections: Array<{ id: string; name: string; answerAnyN: number | null; sortOrder: number }>;
        questions: Array<{
          id: string;
          sectionId: string;
          parentId: string | null;
          number: string;
          maxHalfMarks: number;
          text: string;
          shortAnswer: string;
          paperPage: number | null;
          keyPage: number | null;
          sortOrder: number;
        }>;
      }
    ) =>
      request<PaperStructureDTO>(`/api/admin/papers/${paperId}/structure`, {
        method: 'PUT',
        body: JSON.stringify(payload)
      }),
    previewQuestionImport: (paperId: string, rows: QuestionImportRowInput[]) =>
      request<QuestionImportPreviewResult>(`/api/admin/papers/${paperId}/questions/import/preview`, {
        method: 'POST',
        body: JSON.stringify({ rows })
      }),
    commitQuestionImport: (paperId: string, rows: QuestionImportRowInput[]) =>
      request<PaperStructureDTO>(`/api/admin/papers/${paperId}/questions/import/commit`, {
        method: 'POST',
        body: JSON.stringify({ rows })
      }),

    // Students
    listStudents: (q?: string) =>
      request<{ students: StudentDTO[] }>(`/api/admin/students${q ? `?q=${encodeURIComponent(q)}` : ''}`),
    previewStudentImport: (rows: StudentImportRowInput[]) =>
      request<StudentImportPreviewResult>('/api/admin/students/import/preview', {
        method: 'POST',
        body: JSON.stringify({ rows })
      }),
    commitStudentImport: (rows: StudentImportRowInput[]) =>
      request<{ importedCount: number }>('/api/admin/students/import/commit', {
        method: 'POST',
        body: JSON.stringify({ rows })
      }),

    // Scan Assignments & Reviewer Maps
    listScanAssignments: () => request<{ assignments: ScanAssignmentDTO[] }>('/api/admin/scan-assignments'),
    saveScanAssignments: (payload: {
      year: string;
      programme: string;
      semester: string;
      userIds: string[];
    }) =>
      request<{ ok: boolean; count: number }>('/api/admin/scan-assignments', {
        method: 'PUT',
        body: JSON.stringify(payload)
      }),
    listReviewerMaps: (paperId: string) =>
      request<{ maps: ReviewerMapDTO[] }>(`/api/admin/papers/${paperId}/reviewer-maps`),
    saveReviewerMaps: (paperId: string, mappings: Array<{ valuatorId: string; reviewerId: string }>) =>
      request<{ ok: boolean; count: number }>(`/api/admin/papers/${paperId}/reviewer-maps`, {
        method: 'PUT',
        body: JSON.stringify({ mappings })
      }),

    // Booklets & Release
    listPaperBooklets: (paperId: string) =>
      request<{ booklets: BookletSummaryDTO[] }>(`/api/admin/papers/${paperId}/booklets`),
    assignBooklets: (
      paperId: string,
      payload:
        | { mode: 'equal'; valuatorIds: string[] }
        | { mode: 'manual'; assignments: Array<{ bookletId: string; valuatorId: string }> }
    ) =>
      request<{ ok: boolean; assignedCount: number }>(`/api/admin/papers/${paperId}/assign`, {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    reassignBooklet: (bookletId: string, valuatorId: string) =>
      request<{ ok: boolean }>(`/api/admin/booklets/${bookletId}/reassign`, {
        method: 'POST',
        body: JSON.stringify({ valuatorId })
      }),
    getBooklet: (bookletId: string) => request<BookletWorkspaceDTO>(`/api/admin/booklets/${bookletId}`),
    releasePaper: (paperId: string) =>
      request<{ ok: boolean; status: string }>(`/api/admin/papers/${paperId}/release`, {
        method: 'POST'
      }),

    // Reports
    getDashboard: () => request<DashboardStatsDTO>('/api/reports/dashboard'),
    getPaperExport: (paperId: string) =>
      request<{ paper: PaperDTO; rows: PaperExportRowDTO[] }>(`/api/reports/papers/${paperId}/export`)
  },
  scan: {
    listPapers: () => request<{ papers: PaperDTO[] }>('/api/scan/papers'),
    uploadPaperFile: (paperId: string, formData: FormData) =>
      request<{ ok: boolean; kind: string; filename: string }>(`/api/scan/papers/${paperId}/files`, {
        method: 'POST',
        body: formData
      }),
    listPaperBooklets: (paperId: string) =>
      request<{ paper: PaperDTO; booklets: BookletSummaryDTO[] }>(`/api/scan/papers/${paperId}/booklets`),
    uploadBooklet: (paperId: string, formData: FormData) =>
      request<{ id: string; dummyCode: string; pageCount: number; state: string }>(
        `/api/scan/papers/${paperId}/booklets`,
        { method: 'POST', body: formData }
      ),
    listBookletPages: (bookletId: string) =>
      request<{ pages: BookletPageDTO[] }>(`/api/scan/booklets/${bookletId}/pages`),
    markReady: (bookletId: string, coverPageNo?: number) =>
      request<{ ok: boolean; state: string }>(`/api/scan/booklets/${bookletId}/ready`, {
        method: 'POST',
        body: JSON.stringify({ coverPageNo })
      }),
    listRescanQueue: () => request<{ requests: RescanRequestDTO[] }>('/api/scan/rescan-queue'),
    fulfillRescan: (bookletId: string, formData: FormData) =>
      request<{ ok: boolean; state: string }>(`/api/scan/booklets/${bookletId}/rescan`, {
        method: 'POST',
        body: formData
      }),
    decodeBooklet: (bookletId: string) =>
      request<{
        bookletId: string;
        dummyCode: string;
        registerNo: string;
        studentName: string;
        state: string;
        totalHalfMarks: number | null;
        maxHalfMarks: number;
      }>(`/api/scan/booklets/${bookletId}/decode`),
    publishPaper: (paperId: string) =>
      request<{ ok: boolean; status: string; publishedCount: number }>(`/api/scan/papers/${paperId}/publish`, {
        method: 'POST'
      }),
    getPaperExport: (paperId: string) =>
      request<{ paper: PaperDTO; rows: PaperExportRowDTO[] }>(`/api/reports/papers/${paperId}/export`)
  },
  valuation: {
    listBooklets: () => request<{ booklets: BookletSummaryDTO[] }>('/api/valuation/booklets'),
    openBooklet: (bookletId: string) => request<BookletWorkspaceDTO>(`/api/valuation/booklets/${bookletId}`),
    markPageViewed: (bookletId: string, pageId: string) =>
      request<{ ok: boolean }>(`/api/valuation/booklets/${bookletId}/pages/${pageId}/view`, {
        method: 'POST'
      }),
    heartbeat: (bookletId: string) =>
      request<{ activeSeconds: number; delta?: number; ignored?: boolean }>(
        `/api/valuation/booklets/${bookletId}/heartbeat`,
        { method: 'POST' }
      ),
    saveMarks: (bookletId: string, rowVersion: number, marks: MarkEntryInput[]) =>
      request<{ rowVersion: number; marksSummary: BookletWorkspaceDTO['marksSummary'] }>(
        `/api/valuation/booklets/${bookletId}/marks`,
        { method: 'PUT', body: JSON.stringify({ rowVersion, marks }) }
      ),
    saveAnnotations: (bookletId: string, pageId: string, strokes: AnnotationStroke[]) =>
      request<{ ok: boolean }>(`/api/valuation/booklets/${bookletId}/pages/${pageId}/annotations`, {
        method: 'PUT',
        body: JSON.stringify({ strokes })
      }),
    addComment: (bookletId: string, pageId: string | null, text: string) =>
      request<{ id: string; ok: boolean }>(`/api/valuation/booklets/${bookletId}/comments`, {
        method: 'POST',
        body: JSON.stringify({ pageId, text })
      }),
    requestRescan: (bookletId: string, pageNos: number[], reason: RescanReason, detail: string) =>
      request<{ ok: boolean; state: string }>(`/api/valuation/booklets/${bookletId}/rescan`, {
        method: 'POST',
        body: JSON.stringify({ pageNos, reason, detail })
      }),
    submitBooklet: (bookletId: string) =>
      request<{ ok: boolean; state: string; totalHalfMarks: number }>(
        `/api/valuation/booklets/${bookletId}/submit`,
        { method: 'POST' }
      )
  },
  review: {
    listQueue: () => request<{ booklets: BookletSummaryDTO[] }>('/api/review/queue'),
    openBooklet: (bookletId: string) => request<BookletWorkspaceDTO>(`/api/review/booklets/${bookletId}`),
    overrideMarks: (bookletId: string, rowVersion: number, marks: MarkEntryInput[]) =>
      request<{ rowVersion: number; marksSummary: BookletWorkspaceDTO['marksSummary'] }>(
        `/api/review/booklets/${bookletId}/marks`,
        { method: 'PUT', body: JSON.stringify({ rowVersion, marks }) }
      ),
    saveAnnotations: (bookletId: string, pageId: string, strokes: AnnotationStroke[]) =>
      request<{ ok: boolean }>(`/api/review/booklets/${bookletId}/pages/${pageId}/annotations`, {
        method: 'PUT',
        body: JSON.stringify({ strokes })
      }),
    addComment: (bookletId: string, pageId: string | null, text: string) =>
      request<{ id: string; ok: boolean }>(`/api/review/booklets/${bookletId}/comments`, {
        method: 'POST',
        body: JSON.stringify({ pageId, text })
      }),
    approveBooklet: (bookletId: string) =>
      request<{ ok: boolean; state: string }>(`/api/review/booklets/${bookletId}/approve`, {
        method: 'POST'
      }),
    returnBooklet: (bookletId: string, comment: string) =>
      request<{ ok: boolean; state: string }>(`/api/review/booklets/${bookletId}/return`, {
        method: 'POST',
        body: JSON.stringify({ comment })
      })
  }
};
