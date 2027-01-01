import type {
  BookletMarksResult,
  LeafMarkEval,
  MarkEntryInput,
  QuestionRuleInput,
  SectionEvalResult,
  SectionRuleInput,
  SubmitCheckError,
  SubmitCheckInput,
  SubmitCheckResult,
  TopQuestionEval
} from './types';

export function validatePaperStructure(
  sections: SectionRuleInput[],
  questions: QuestionRuleInput[]
): { ok: boolean; errors: string[]; computedMaxHalfMarks: number } {
  const errors: string[] = [];
  const sectionMap = new Map(sections.map((s) => [s.id, s]));
  const questionMap = new Map(questions.map((q) => [q.id, q]));
  const childrenByParent = new Map<string, QuestionRuleInput[]>();

  for (const q of questions) {
    if (!sectionMap.has(q.sectionId)) {
      errors.push(`Question ${q.number} references unknown section ${q.sectionId}`);
    }
    if (!Number.isInteger(q.maxHalfMarks) || q.maxHalfMarks < 0) {
      errors.push(`Question ${q.number} has invalid maxHalfMarks ${q.maxHalfMarks}`);
    }
    if (q.parentId !== null) {
      const parent = questionMap.get(q.parentId);
      if (!parent) {
        errors.push(`Sub-question ${q.number} references missing parent ${q.parentId}`);
      } else {
        if (parent.parentId !== null) {
          errors.push(`Sub-question ${q.number} cannot be nested more than one level deep`);
        }
        if (parent.sectionId !== q.sectionId) {
          errors.push(`Sub-question ${q.number} must belong to same section as parent ${parent.number}`);
        }
      }
      const list = childrenByParent.get(q.parentId) ?? [];
      list.push(q);
      childrenByParent.set(q.parentId, list);
    }
  }

  for (const [parentId, children] of childrenByParent.entries()) {
    const parent = questionMap.get(parentId);
    if (!parent) continue;
    const childSum = children.reduce((acc, c) => acc + c.maxHalfMarks, 0);
    if (parent.maxHalfMarks !== childSum) {
      errors.push(
        `Question ${parent.number} max (${parent.maxHalfMarks / 2}) must equal sum of sub-questions (${childSum / 2})`
      );
    }
  }

  let computedMaxHalfMarks = 0;
  for (const sec of sections) {
    const topQuestions = questions.filter((q) => q.sectionId === sec.id && q.parentId === null);
    if (topQuestions.length === 0) {
      errors.push(`Section "${sec.name}" must contain at least one question`);
      continue;
    }
    if (sec.answerAnyN !== null) {
      if (!Number.isInteger(sec.answerAnyN) || sec.answerAnyN < 1) {
        errors.push(`Section "${sec.name}" answerAnyN must be a positive integer`);
      } else if (sec.answerAnyN > topQuestions.length) {
        errors.push(
          `Section "${sec.name}" answerAnyN (${sec.answerAnyN}) exceeds total questions (${topQuestions.length})`
        );
      }
    }
    computedMaxHalfMarks += computeSectionMaxHalfMarks(sec, topQuestions);
  }

  return { ok: errors.length === 0, errors, computedMaxHalfMarks };
}

export function computeSectionMaxHalfMarks(
  section: SectionRuleInput,
  topQuestions: QuestionRuleInput[]
): number {
  const sortedMaxes = topQuestions.map((q) => q.maxHalfMarks).sort((a, b) => b - a);
  const count = section.answerAnyN !== null ? Math.min(section.answerAnyN, sortedMaxes.length) : sortedMaxes.length;
  let total = 0;
  for (let i = 0; i < count; i++) {
    total += sortedMaxes[i] ?? 0;
  }
  return total;
}

export function validateMarkInput(
  question: QuestionRuleInput,
  mark: MarkEntryInput,
  options: { isLeaf: boolean; pageCount: number; coverPageNos: ReadonlySet<number> }
): string | null {
  if (!options.isLeaf) {
    return `Marks can only be entered on leaf questions/sub-questions (not parent ${question.number})`;
  }
  if (mark.notAnswered) {
    if (mark.halfMarks !== null) {
      return `Question ${question.number} cannot have both halfMarks and notAnswered=true`;
    }
    return null;
  }
  if (mark.halfMarks === null) {
    return null; // pending / cleared
  }
  if (!Number.isInteger(mark.halfMarks)) {
    return `Question ${question.number} marks must be in integer half-mark units`;
  }
  if (mark.halfMarks < 0 || mark.halfMarks > question.maxHalfMarks) {
    return `Question ${question.number} marks (${mark.halfMarks / 2}) out of range 0..${question.maxHalfMarks / 2}`;
  }
  if (mark.startPage === null || !Number.isInteger(mark.startPage)) {
    return `Question ${question.number} requires a valid start page`;
  }
  if (mark.startPage < 1 || mark.startPage > options.pageCount) {
    return `Question ${question.number} start page ${mark.startPage} is out of booklet bounds (1..${options.pageCount})`;
  }
  if (options.coverPageNos.has(mark.startPage)) {
    return `Question ${question.number} start page cannot be a cover page (${mark.startPage})`;
  }
  return null;
}

export function evaluateBookletMarks(
  sections: SectionRuleInput[],
  questions: QuestionRuleInput[],
  marks: MarkEntryInput[]
): BookletMarksResult {
  const orderedSections = [...sections].sort((a, b) => a.sortOrder - b.sortOrder);
  const markByQuestionId = new Map(marks.map((m) => [m.questionId, m]));
  const childrenByParent = new Map<string, QuestionRuleInput[]>();

  for (const q of questions) {
    if (q.parentId !== null) {
      const list = childrenByParent.get(q.parentId) ?? [];
      list.push(q);
      childrenByParent.set(q.parentId, list);
    }
  }
  for (const children of childrenByParent.values()) {
    children.sort((a, b) => a.sortOrder - b.sortOrder);
  }

  const pendingQuestionIds: string[] = [];
  const pendingQuestionNumbers: string[] = [];
  const sectionResults: SectionEvalResult[] = [];
  let totalHalfMarks = 0;
  let maxHalfMarks = 0;

  for (const sec of orderedSections) {
    const topQuestions = questions
      .filter((q) => q.sectionId === sec.id && q.parentId === null)
      .sort((a, b) => a.sortOrder - b.sortOrder);

    const secMax = computeSectionMaxHalfMarks(sec, topQuestions);
    maxHalfMarks += secMax;

    const topEvals: TopQuestionEval[] = topQuestions.map((top) => {
      const children = childrenByParent.get(top.id) ?? [];
      const leafQuestions = children.length > 0 ? children : [top];

      const leaves: LeafMarkEval[] = leafQuestions.map((leaf) => {
        const entry = markByQuestionId.get(leaf.id);
        if (!entry || (!entry.notAnswered && entry.halfMarks === null)) {
          pendingQuestionIds.push(leaf.id);
          pendingQuestionNumbers.push(leaf.number);
          return {
            questionId: leaf.id,
            number: leaf.number,
            maxHalfMarks: leaf.maxHalfMarks,
            status: 'pending',
            halfMarks: null,
            startPage: null,
            pageOrder: 0
          };
        }
        if (entry.notAnswered) {
          return {
            questionId: leaf.id,
            number: leaf.number,
            maxHalfMarks: leaf.maxHalfMarks,
            status: 'not_answered',
            halfMarks: null,
            startPage: null,
            pageOrder: 0
          };
        }
        return {
          questionId: leaf.id,
          number: leaf.number,
          maxHalfMarks: leaf.maxHalfMarks,
          status: 'marked',
          halfMarks: entry.halfMarks,
          startPage: entry.startPage,
          pageOrder: entry.pageOrder
        };
      });

      const hasPending = leaves.some((l) => l.status === 'pending');
      const markedLeaves = leaves.filter((l) => l.status === 'marked');
      const awardedHalfMarks = markedLeaves.reduce((sum, l) => sum + (l.halfMarks ?? 0), 0);

      let earliestStartPage: number | null = null;
      let earliestPageOrder = 0;

      for (const leaf of markedLeaves) {
        if (leaf.startPage === null) continue;
        if (
          earliestStartPage === null ||
          leaf.startPage < earliestStartPage ||
          (leaf.startPage === earliestStartPage && leaf.pageOrder < earliestPageOrder)
        ) {
          earliestStartPage = leaf.startPage;
          earliestPageOrder = leaf.pageOrder;
        }
      }

      const status: TopQuestionEval['status'] = hasPending
        ? 'pending'
        : markedLeaves.length === 0
          ? 'not_answered'
          : 'attempted';

      return {
        questionId: top.id,
        number: top.number,
        maxHalfMarks: top.maxHalfMarks,
        status,
        awardedHalfMarks,
        counted: false,
        extraNotCounted: false,
        earliestStartPage,
        earliestPageOrder,
        leaves
      };
    });

    // Apply choice rule in booklet page order to questions with at least one marked answer
    const sortOrderMap = new Map(topQuestions.map((q) => [q.id, q.sortOrder]));
    const answeredForChoice = topEvals
      .filter((t) => t.earliestStartPage !== null)
      .sort((a, b) => {
        const pageDiff = (a.earliestStartPage ?? Infinity) - (b.earliestStartPage ?? Infinity);
        if (pageDiff !== 0) return pageDiff;
        const orderDiff = a.earliestPageOrder - b.earliestPageOrder;
        if (orderDiff !== 0) return orderDiff;
        return (sortOrderMap.get(a.questionId) ?? 0) - (sortOrderMap.get(b.questionId) ?? 0);
      });

    const limit = sec.answerAnyN ?? answeredForChoice.length;
    let secAwarded = 0;
    answeredForChoice.forEach((item, index) => {
      if (index < limit) {
        item.counted = true;
        item.extraNotCounted = false;
        secAwarded += item.awardedHalfMarks;
      } else {
        item.counted = false;
        item.extraNotCounted = true;
      }
    });

    totalHalfMarks += secAwarded;

    sectionResults.push({
      sectionId: sec.id,
      name: sec.name,
      answerAnyN: sec.answerAnyN,
      maxHalfMarks: secMax,
      awardedHalfMarks: secAwarded,
      questions: topEvals
    });
  }

  return {
    totalHalfMarks,
    maxHalfMarks,
    pendingQuestionIds,
    pendingQuestionNumbers,
    sections: sectionResults
  };
}

export function validateBookletSubmit(input: SubmitCheckInput): SubmitCheckResult {
  const marksSummary = evaluateBookletMarks(input.sections, input.questions, input.marks);
  const errors: SubmitCheckError[] = [];

  if (marksSummary.pendingQuestionNumbers.length > 0) {
    errors.push({
      code: 'PENDING_QUESTIONS',
      message: `Pending questions remain: ${marksSummary.pendingQuestionNumbers.join(', ')}`,
      pendingQuestionNumbers: marksSummary.pendingQuestionNumbers
    });
  }

  const viewedSet = new Set(input.viewedPageIds);
  const unviewedPageNos = input.nonCoverPages
    .filter((p) => !viewedSet.has(p.id))
    .map((p) => p.pageNo)
    .sort((a, b) => a - b);

  if (unviewedPageNos.length > 0) {
    errors.push({
      code: 'UNVIEWED_PAGES',
      message: `All answer pages must be viewed before submit (unviewed: ${unviewedPageNos.join(', ')})`,
      unviewedPageNos
    });
  }

  if (input.activeSeconds < input.minSeconds) {
    const remainingSeconds = input.minSeconds - input.activeSeconds;
    errors.push({
      code: 'MIN_TIME_NOT_MET',
      message: `Minimum active valuation time not reached (${remainingSeconds}s remaining)`,
      remainingSeconds
    });
  }

  return {
    ok: errors.length === 0,
    errors,
    marksSummary
  };
}
