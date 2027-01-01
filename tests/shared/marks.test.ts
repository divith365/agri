import { describe, expect, it } from 'vitest';
import {
  evaluateBookletMarks,
  formatHalfMarks,
  validateBookletSubmit,
  validateMarkInput,
  validatePaperStructure,
  type MarkEntryInput,
  type QuestionRuleInput,
  type SectionRuleInput
} from '@agri/shared';

describe('Marks rules and choice engine', () => {
  const sections: SectionRuleInput[] = [
    { id: 'sec-a', name: 'Section A (Answer any 2 of 4)', answerAnyN: 2, sortOrder: 1 },
    { id: 'sec-b', name: 'Section B (Compulsory)', answerAnyN: null, sortOrder: 2 }
  ];

  const questions: QuestionRuleInput[] = [
    // Section A: Q1 (with 1a, 1b = 10 half-marks), Q2 (10), Q3 (10), Q4 (10)
    { id: 'q1', sectionId: 'sec-a', parentId: null, number: '1', maxHalfMarks: 10, sortOrder: 1 },
    { id: 'q1a', sectionId: 'sec-a', parentId: 'q1', number: '1(a)', maxHalfMarks: 4, sortOrder: 1 },
    { id: 'q1b', sectionId: 'sec-a', parentId: 'q1', number: '1(b)', maxHalfMarks: 6, sortOrder: 2 },
    { id: 'q2', sectionId: 'sec-a', parentId: null, number: '2', maxHalfMarks: 10, sortOrder: 2 },
    { id: 'q3', sectionId: 'sec-a', parentId: null, number: '3', maxHalfMarks: 10, sortOrder: 3 },
    { id: 'q4', sectionId: 'sec-a', parentId: null, number: '4', maxHalfMarks: 10, sortOrder: 4 },
    // Section B: Q5 (5 half-marks = 2.5 marks)
    { id: 'q5', sectionId: 'sec-b', parentId: null, number: '5', maxHalfMarks: 5, sortOrder: 1 }
  ];

  it('validates paper structure and computes max marks with choice rules and sub-questions', () => {
    const res = validatePaperStructure(sections, questions);
    expect(res.ok).toBe(true);
    expect(res.errors).toEqual([]);
    // Section A: any 2 of 4 (each 10) = 20; Section B: 5 -> total 25 half-marks (12.5)
    expect(res.computedMaxHalfMarks).toBe(25);
  });

  it('rejects mismatched parent/sub-question max marks and excessive answerAnyN', () => {
    const badQuestions = questions.map((q) =>
      q.id === 'q1b' ? { ...q, maxHalfMarks: 8 } : q
    );
    const badSections = [{ ...sections[0]!, answerAnyN: 5 }, sections[1]!];
    const res = validatePaperStructure(badSections, badQuestions);
    expect(res.ok).toBe(false);
    expect(res.errors.length).toBeGreaterThanOrEqual(2);
  });

  it('rejects invalid half-mark inputs, parent inputs, and cover start pages', () => {
    const coverPages = new Set([1]);
    const q1 = questions[0]!;
    const q1a = questions[1]!;

    expect(
      validateMarkInput(
        q1,
        { questionId: 'q1', halfMarks: 4, notAnswered: false, startPage: 2, pageOrder: 1 },
        { isLeaf: false, pageCount: 12, coverPageNos: coverPages }
      )
    ).toMatch(/leaf/i);

    expect(
      validateMarkInput(
        q1a,
        { questionId: 'q1a', halfMarks: 5, notAnswered: false, startPage: 2, pageOrder: 1 },
        { isLeaf: true, pageCount: 12, coverPageNos: coverPages }
      )
    ).toMatch(/out of range/i);

    expect(
      validateMarkInput(
        q1a,
        { questionId: 'q1a', halfMarks: 2.5, notAnswered: false, startPage: 2, pageOrder: 1 },
        { isLeaf: true, pageCount: 12, coverPageNos: coverPages }
      )
    ).toMatch(/integer half-mark/i);

    expect(
      validateMarkInput(
        q1a,
        { questionId: 'q1a', halfMarks: 2, notAnswered: false, startPage: 1, pageOrder: 1 },
        { isLeaf: true, pageCount: 12, coverPageNos: coverPages }
      )
    ).toMatch(/cover page/i);

    expect(
      validateMarkInput(
        q1a,
        { questionId: 'q1a', halfMarks: 2, notAnswered: true, startPage: null, pageOrder: 0 },
        { isLeaf: true, pageCount: 12, coverPageNos: coverPages }
      )
    ).toMatch(/cannot have both/i);

    expect(
      validateMarkInput(
        q1a,
        { questionId: 'q1a', halfMarks: 0, notAnswered: false, startPage: 3, pageOrder: 1 },
        { isLeaf: true, pageCount: 12, coverPageNos: coverPages }
      )
    ).toBeNull();

    expect(
      validateMarkInput(
        q1a,
        { questionId: 'q1a', halfMarks: null, notAnswered: true, startPage: null, pageOrder: 0 },
        { isLeaf: true, pageCount: 12, coverPageNos: coverPages }
      )
    ).toBeNull();
  });

  it('counts first N answers in booklet page order regardless of question order or higher extra score', () => {
    // Student answered Q4 on page 2 (score 3), Q2 on page 4 (score 4), Q1 on page 6 (score 9)
    // Q3 is Not answered (does not consume a choice).
    // First 2 in booklet order are Q4 (p2) and Q2 (p4) -> Q1 (p6) is Extra, not counted!
    const marks: MarkEntryInput[] = [
      { questionId: 'q1a', halfMarks: 4, notAnswered: false, startPage: 6, pageOrder: 1 },
      { questionId: 'q1b', halfMarks: 5, notAnswered: false, startPage: 7, pageOrder: 1 },
      { questionId: 'q2', halfMarks: 4, notAnswered: false, startPage: 4, pageOrder: 1 },
      { questionId: 'q3', halfMarks: null, notAnswered: true, startPage: null, pageOrder: 0 },
      { questionId: 'q4', halfMarks: 3, notAnswered: false, startPage: 2, pageOrder: 1 },
      { questionId: 'q5', halfMarks: 5, notAnswered: false, startPage: 9, pageOrder: 1 }
    ];

    const result = evaluateBookletMarks(sections, questions, marks);
    expect(result.pendingQuestionIds).toEqual([]);
    // Section A: Q4 (3) + Q2 (4) = 7 half-marks; Section B: Q5 (5) -> total 12 half-marks (6.0)
    expect(result.totalHalfMarks).toBe(12);
    expect(formatHalfMarks(13)).toBe('6.5');

    const secA = result.sections[0]!;
    const q1 = secA.questions.find((q) => q.questionId === 'q1')!;
    const q2 = secA.questions.find((q) => q.questionId === 'q2')!;
    const q3 = secA.questions.find((q) => q.questionId === 'q3')!;
    const q4 = secA.questions.find((q) => q.questionId === 'q4')!;

    expect(q4.counted).toBe(true);
    expect(q2.counted).toBe(true);
    expect(q1.counted).toBe(false);
    expect(q1.extraNotCounted).toBe(true);
    expect(q1.awardedHalfMarks).toBe(9);
    expect(q3.status).toBe('not_answered');
    expect(q3.counted).toBe(false);
    expect(q3.extraNotCounted).toBe(false);
  });

  it('orders answers on the same page by pageOrder and treats 0-mark answer as a consumed choice', () => {
    // Q2 = 0 marks on page 3 (pageOrder 2), Q3 = 6 marks on page 3 (pageOrder 1), Q4 = 8 marks on page 5
    // Order on page 3: Q3 (order 1), then Q2 (order 2). Q2 consumes the 2nd choice even with 0 marks!
    const marks: MarkEntryInput[] = [
      { questionId: 'q1a', halfMarks: null, notAnswered: true, startPage: null, pageOrder: 0 },
      { questionId: 'q1b', halfMarks: null, notAnswered: true, startPage: null, pageOrder: 0 },
      { questionId: 'q2', halfMarks: 0, notAnswered: false, startPage: 3, pageOrder: 2 },
      { questionId: 'q3', halfMarks: 6, notAnswered: false, startPage: 3, pageOrder: 1 },
      { questionId: 'q4', halfMarks: 8, notAnswered: false, startPage: 5, pageOrder: 1 },
      { questionId: 'q5', halfMarks: 3, notAnswered: false, startPage: 6, pageOrder: 1 }
    ];

    const result = evaluateBookletMarks(sections, questions, marks);
    const secA = result.sections[0]!;
    expect(secA.questions.find((q) => q.questionId === 'q3')?.counted).toBe(true);
    expect(secA.questions.find((q) => q.questionId === 'q2')?.counted).toBe(true);
    expect(secA.questions.find((q) => q.questionId === 'q4')?.extraNotCounted).toBe(true);
    expect(result.totalHalfMarks).toBe(9); // 6 + 0 + 3
  });

  it('counts parent question with partial sub-question answered (one sub-question Not answered) as 1 choice', () => {
    const marks: MarkEntryInput[] = [
      { questionId: 'q1a', halfMarks: null, notAnswered: true, startPage: null, pageOrder: 0 },
      { questionId: 'q1b', halfMarks: 5, notAnswered: false, startPage: 2, pageOrder: 1 },
      { questionId: 'q2', halfMarks: 4, notAnswered: false, startPage: 3, pageOrder: 1 },
      { questionId: 'q3', halfMarks: 8, notAnswered: false, startPage: 4, pageOrder: 1 },
      { questionId: 'q4', halfMarks: null, notAnswered: true, startPage: null, pageOrder: 0 },
      { questionId: 'q5', halfMarks: 5, notAnswered: false, startPage: 5, pageOrder: 1 }
    ];

    const result = evaluateBookletMarks(sections, questions, marks);
    const secA = result.sections[0]!;
    expect(secA.questions.find((q) => q.questionId === 'q1')?.counted).toBe(true);
    expect(secA.questions.find((q) => q.questionId === 'q1')?.earliestStartPage).toBe(2);
    expect(secA.questions.find((q) => q.questionId === 'q2')?.counted).toBe(true);
    expect(secA.questions.find((q) => q.questionId === 'q3')?.extraNotCounted).toBe(true);
    expect(result.totalHalfMarks).toBe(14); // 5 + 4 + 5
  });

  it('blocks submit when pending questions, unviewed non-cover pages, or min time fail', () => {
    const nonCoverPages = [
      { id: 'p2', pageNo: 2 },
      { id: 'p3', pageNo: 3 },
      { id: 'p4', pageNo: 4 }
    ];

    // Missing q1b & q4, missing page 4, activeSeconds 120 < 180
    const failRes = validateBookletSubmit({
      sections,
      questions,
      marks: [
        { questionId: 'q1a', halfMarks: 4, notAnswered: false, startPage: 2, pageOrder: 1 },
        { questionId: 'q2', halfMarks: 6, notAnswered: false, startPage: 3, pageOrder: 1 },
        { questionId: 'q3', halfMarks: null, notAnswered: true, startPage: null, pageOrder: 0 },
        { questionId: 'q5', halfMarks: 5, notAnswered: false, startPage: 4, pageOrder: 1 }
      ],
      nonCoverPages,
      viewedPageIds: ['p2', 'p3'],
      activeSeconds: 120,
      minSeconds: 180
    });

    expect(failRes.ok).toBe(false);
    expect(failRes.errors.map((e) => e.code)).toEqual([
      'PENDING_QUESTIONS',
      'UNVIEWED_PAGES',
      'MIN_TIME_NOT_MET'
    ]);
    expect(failRes.errors[0]?.pendingQuestionNumbers).toEqual(['1(b)', '4']);
    expect(failRes.errors[1]?.unviewedPageNos).toEqual([4]);
    expect(failRes.errors[2]?.remainingSeconds).toBe(60);

    // Now pass all requirements
    const passRes = validateBookletSubmit({
      sections,
      questions,
      marks: [
        { questionId: 'q1a', halfMarks: 4, notAnswered: false, startPage: 2, pageOrder: 1 },
        { questionId: 'q1b', halfMarks: 5, notAnswered: false, startPage: 2, pageOrder: 2 },
        { questionId: 'q2', halfMarks: 6, notAnswered: false, startPage: 3, pageOrder: 1 },
        { questionId: 'q3', halfMarks: null, notAnswered: true, startPage: null, pageOrder: 0 },
        { questionId: 'q4', halfMarks: null, notAnswered: true, startPage: null, pageOrder: 0 },
        { questionId: 'q5', halfMarks: 5, notAnswered: false, startPage: 4, pageOrder: 1 }
      ],
      nonCoverPages,
      viewedPageIds: ['p2', 'p3', 'p4'],
      activeSeconds: 180,
      minSeconds: 180
    });

    expect(passRes.ok).toBe(true);
    expect(passRes.errors).toEqual([]);
    expect(passRes.marksSummary.totalHalfMarks).toBe(20);
  });
});
