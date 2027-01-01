import { readSheet } from 'read-excel-file/browser';
import writeXlsxFile, { type Row } from 'write-excel-file/browser';
import type { CreatedUserCredential, Role, UserImportRowInput } from '@agri/shared';

const TEMPLATE_EXAMPLES: Record<Exclude<Role, 'moderator'>, { name: string; mobile: string }> = {
  valuator: { name: 'Dr. Ramesh Patil', mobile: '9845000001' },
  reviewer: { name: 'Prof. Sunita Kulkarni', mobile: '9845000002' },
  scan_team: { name: 'Arjun Deshpande', mobile: '9845000003' }
};

export async function downloadUserTemplate(role: Exclude<Role, 'moderator'>): Promise<void> {
  const sample = TEMPLATE_EXAMPLES[role];
  const data: Row[] = [
    [
      { value: 'Name', fontWeight: 'bold' },
      { value: 'Mobile', fontWeight: 'bold' }
    ],
    [{ value: sample.name }, { value: sample.mobile }]
  ];

  await writeXlsxFile(data, {
    columns: [{ width: 28 }, { width: 16 }]
  }).toFile(`${role}_import_template.xlsx`);
}

export async function parseUserImportFile(file: File): Promise<UserImportRowInput[]> {
  const rows = await readSheet(file);
  if (rows.length === 0) return [];

  const firstRow = rows[0] ?? [];
  const firstA = String(firstRow[0] ?? '').trim().toLowerCase();
  const firstB = String(firstRow[1] ?? '').trim().toLowerCase();
  const hasHeader =
    firstA.includes('name') || firstB.includes('mobile') || firstB.includes('phone');

  const startIdx = hasHeader ? 1 : 0;
  const parsed: UserImportRowInput[] = [];

  for (let i = startIdx; i < rows.length; i++) {
    const row = rows[i] ?? [];
    const name = row[0] == null ? '' : String(row[0]).trim();
    const mobile = row[1] == null ? '' : String(row[1]).trim();
    if (!name && !mobile) continue;
    parsed.push({
      rowNumber: i + 1,
      name,
      mobile
    });
  }

  return parsed;
}

export async function downloadGeneratedPinsExcel(
  role: string,
  created: CreatedUserCredential[]
): Promise<void> {
  const data: Row[] = [
    [
      { value: 'Name', fontWeight: 'bold' },
      { value: 'Mobile', fontWeight: 'bold' },
      { value: 'Role', fontWeight: 'bold' },
      { value: 'Initial PIN', fontWeight: 'bold' }
    ],
    ...created.map((c): Row => [
      { value: c.user.name },
      { value: c.user.mobile },
      { value: c.user.role },
      { value: c.initialPin }
    ])
  ];

  await writeXlsxFile(data, {
    columns: [{ width: 28 }, { width: 16 }, { width: 14 }, { width: 14 }]
  }).toFile(`${role}_initial_pins.xlsx`);
}

export async function downloadQuestionTemplate(): Promise<void> {
  const data: Row[] = [
    [
      { value: 'Section', fontWeight: 'bold' },
      { value: 'AnswerAnyN', fontWeight: 'bold' },
      { value: 'QuestionNo', fontWeight: 'bold' },
      { value: 'ParentQuestionNo', fontWeight: 'bold' },
      { value: 'MaxMarks', fontWeight: 'bold' },
      { value: 'QuestionText', fontWeight: 'bold' },
      { value: 'ShortAnswer', fontWeight: 'bold' },
      { value: 'PaperPage', fontWeight: 'bold' },
      { value: 'KeyPage', fontWeight: 'bold' }
    ],
    [
      { value: 'Part A' },
      { value: 2 },
      { value: '1' },
      { value: '' },
      { value: 5 },
      { value: 'Define soil fertility and its factors.' },
      { value: 'Capacity of soil to supply essential nutrients.' },
      { value: 1 },
      { value: 1 }
    ],
    [
      { value: 'Part A' },
      { value: 2 },
      { value: '2' },
      { value: '' },
      { value: 5 },
      { value: 'Explain crop rotation.' },
      { value: '' },
      { value: 1 },
      { value: 1 }
    ],
    [
      { value: 'Part A' },
      { value: 2 },
      { value: '2a' },
      { value: '2' },
      { value: 2.5 },
      { value: 'Principles of crop rotation' },
      { value: 'Legume-cereal alternation.' },
      { value: 1 },
      { value: 2 }
    ],
    [
      { value: 'Part A' },
      { value: 2 },
      { value: '2b' },
      { value: '2' },
      { value: 2.5 },
      { value: 'Benefits to soil structure' },
      { value: 'Improves organic matter.' },
      { value: 1 },
      { value: 2 }
    ]
  ];

  await writeXlsxFile(data, {
    columns: [
      { width: 14 },
      { width: 12 },
      { width: 12 },
      { width: 16 },
      { width: 10 },
      { width: 32 },
      { width: 28 },
      { width: 10 },
      { width: 10 }
    ]
  }).toFile('question_structure_template.xlsx');
}

export async function parseQuestionImportFile(file: File) {
  const rows = await readSheet(file);
  if (rows.length === 0) return [];
  const firstA = String(rows[0]?.[0] ?? '').trim().toLowerCase();
  const startIdx = firstA.includes('section') ? 1 : 0;
  const parsed = [];
  for (let i = startIdx; i < rows.length; i++) {
    const r = rows[i] ?? [];
    const sectionName = r[0] == null ? '' : String(r[0]).trim();
    const number = r[2] == null ? '' : String(r[2]).trim();
    if (!sectionName && !number) continue;
    parsed.push({
      rowNumber: i + 1,
      sectionName,
      answerAnyN: r[1] == null || String(r[1]).trim() === '' ? null : Number(r[1]),
      number,
      parentNumber: r[3] == null || String(r[3]).trim() === '' ? null : String(r[3]).trim(),
      maxMarks: Number(r[4] ?? 0),
      text: r[5] == null ? '' : String(r[5]).trim(),
      shortAnswer: r[6] == null ? '' : String(r[6]).trim(),
      paperPage: r[7] == null || String(r[7]).trim() === '' ? null : Number(r[7]),
      keyPage: r[8] == null || String(r[8]).trim() === '' ? null : Number(r[8])
    });
  }
  return parsed;
}

export async function downloadStudentTemplate(): Promise<void> {
  const data: Row[] = [
    [
      { value: 'RegisterNo', fontWeight: 'bold' },
      { value: 'Name', fontWeight: 'bold' },
      { value: 'Programme', fontWeight: 'bold' },
      { value: 'Semester', fontWeight: 'bold' }
    ],
    [
      { value: 'UASD26AGR001' },
      { value: 'Kavya Hegde' },
      { value: 'BSc Agriculture' },
      { value: 'Sem 1' }
    ]
  ];
  await writeXlsxFile(data, {
    columns: [{ width: 18 }, { width: 26 }, { width: 20 }, { width: 12 }]
  }).toFile('students_import_template.xlsx');
}

export async function parseStudentImportFile(file: File) {
  const rows = await readSheet(file);
  if (rows.length === 0) return [];
  const firstA = String(rows[0]?.[0] ?? '').trim().toLowerCase();
  const startIdx = firstA.includes('register') ? 1 : 0;
  const parsed = [];
  for (let i = startIdx; i < rows.length; i++) {
    const r = rows[i] ?? [];
    const registerNo = r[0] == null ? '' : String(r[0]).trim();
    const name = r[1] == null ? '' : String(r[1]).trim();
    if (!registerNo && !name) continue;
    parsed.push({
      rowNumber: i + 1,
      registerNo,
      name,
      programme: r[2] == null ? '' : String(r[2]).trim(),
      semester: r[3] == null ? '' : String(r[3]).trim()
    });
  }
  return parsed;
}

export async function exportPaperResultsExcel(
  paper: { subjectCode: string; subjectName: string; year: string; semester: string },
  rows: Array<{
    registerNo: string;
    studentName: string;
    dummyCode: string;
    state: string;
    totalHalfMarks: number;
    maxHalfMarks: number;
  }>
): Promise<void> {
  const data: Row[] = [
    [
      { value: 'Register No', fontWeight: 'bold' },
      { value: 'Student Name', fontWeight: 'bold' },
      { value: 'Dummy Code', fontWeight: 'bold' },
      { value: 'State', fontWeight: 'bold' },
      { value: 'Marks Awarded', fontWeight: 'bold' },
      { value: 'Max Marks', fontWeight: 'bold' }
    ],
    ...rows.map((r): Row => [
      { value: r.registerNo },
      { value: r.studentName },
      { value: r.dummyCode },
      { value: r.state },
      { value: r.totalHalfMarks / 2 },
      { value: r.maxHalfMarks / 2 }
    ])
  ];

  await writeXlsxFile(data, {
    columns: [{ width: 18 }, { width: 26 }, { width: 14 }, { width: 14 }, { width: 14 }, { width: 12 }]
  }).toFile(`${paper.subjectCode}_results.xlsx`);
}

export async function exportPaperResultsPdf(
  paper: { subjectCode: string; subjectName: string; year: string; programme: string; semester: string },
  rows: Array<{
    registerNo: string;
    studentName: string;
    dummyCode: string;
    state: string;
    totalHalfMarks: number;
    maxHalfMarks: number;
  }>
): Promise<void> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  doc.setFontSize(14);
  doc.text('UAS Dharwad — Answer Sheet Valuation Results', 14, 16);
  doc.setFontSize(10);
  doc.text(
    `${paper.subjectCode} — ${paper.subjectName} (${paper.year} | ${paper.programme} | ${paper.semester})`,
    14,
    23
  );

  let y = 33;
  doc.setFont('helvetica', 'bold');
  doc.text('Reg No', 14, y);
  doc.text('Student Name', 48, y);
  doc.text('Dummy Code', 110, y);
  doc.text('Marks', 150, y);
  doc.text('State', 175, y);
  doc.setFont('helvetica', 'normal');
  y += 6;

  for (const r of rows) {
    if (y > 280) {
      doc.addPage();
      y = 18;
    }
    doc.text(r.registerNo.slice(0, 16), 14, y);
    doc.text(r.studentName.slice(0, 28), 48, y);
    doc.text(r.dummyCode, 110, y);
    doc.text(`${r.totalHalfMarks / 2} / ${r.maxHalfMarks / 2}`, 150, y);
    doc.text(r.state, 175, y);
    y += 6;
  }

  doc.save(`${paper.subjectCode}_results.pdf`);
}

