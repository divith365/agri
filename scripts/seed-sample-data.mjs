#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { webcrypto } from 'node:crypto';
import { jsPDF } from 'jspdf';

const cryptoImpl = webcrypto;

function parseArgs(argv) {
  const args = { env: 'local' };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--env' && argv[i + 1]) {
      args.env = argv[i + 1];
      i++;
    }
  }
  return args;
}

function runWranglerSql(env, sql) {
  const wranglerArgs = ['wrangler', 'd1', 'execute', 'DB', '--yes', '--command', sql];
  if (env === 'local') {
    wranglerArgs.push('--local');
  } else if (env === 'preview' || env === 'production') {
    wranglerArgs.push('--remote', '--env', env);
  } else {
    throw new Error(`Invalid --env: ${env}. Use local, preview, or production.`);
  }
  execFileSync('npx', wranglerArgs, {
    cwd: path.resolve(import.meta.dirname, '..'),
    stdio: 'inherit'
  });
}

function generateSamplePdfs() {
  const samplesDir = path.resolve(import.meta.dirname, 'samples');
  fs.mkdirSync(samplesDir, { recursive: true });

  // 1. Sample 4-page Answer Booklet PDF (Page 1 = Cover, Pages 2-4 = Answer pages)
  const booklet = new jsPDF({ unit: 'mm', format: 'a4' });
  booklet.setFontSize(18);
  booklet.text('UAS DHARWAD — ANSWER BOOKLET (COVER PAGE)', 20, 40);
  booklet.setFontSize(12);
  booklet.text('Register No: UASD26AGR001', 20, 60);
  booklet.text('Subject: AGR101 - Principles of Agronomy', 20, 70);
  booklet.text('NOTE: This cover page must be hidden from Valuator & Reviewer.', 20, 90);

  booklet.addPage();
  booklet.setFontSize(14);
  booklet.text('Page 2 — Answer Sheet', 20, 25);
  booklet.setFontSize(11);
  booklet.text('Q1. Soil fertility is the inherent capacity of soil to supply essential plant', 20, 45);
  booklet.text('nutrients in adequate amounts and suitable proportions for crop growth.', 20, 53);
  booklet.text('Factors: Organic matter, soil pH, texture, moisture, and microbial activity.', 20, 63);

  booklet.addPage();
  booklet.setFontSize(14);
  booklet.text('Page 3 — Answer Sheet', 20, 25);
  booklet.setFontSize(11);
  booklet.text('Q2(a). Crop rotation is the systematic planting of different crops in sequence.', 20, 45);
  booklet.text('Q2(b). Legume-cereal rotation improves nitrogen fixation and soil structure.', 20, 60);

  booklet.addPage();
  booklet.setFontSize(14);
  booklet.text('Page 4 — Answer Sheet', 20, 25);
  booklet.setFontSize(11);
  booklet.text('Q4. Integrated Nutrient Management combines organic manures, biofertilizers,', 20, 45);
  booklet.text('and chemical fertilizers for sustainable agricultural productivity.', 20, 53);

  fs.writeFileSync(path.join(samplesDir, 'sample-booklet.pdf'), Buffer.from(booklet.output('arraybuffer')));

  // 2. Sample Question Paper PDF
  const qp = new jsPDF({ unit: 'mm', format: 'a4' });
  qp.setFontSize(16);
  qp.text('AGR101 — Principles of Agronomy (Question Paper)', 20, 25);
  qp.setFontSize(11);
  qp.text('Part A (Answer any 2 questions, 5 marks each):', 20, 45);
  qp.text('1. Define soil fertility and list its key factors. (5 marks)', 25, 55);
  qp.text('2. Explain crop rotation: (a) Principles (2.5m), (b) Soil benefits (2.5m)', 25, 65);
  qp.text('3. Describe tillage types and their effects on soil moisture. (5 marks)', 25, 75);
  qp.text('Part B (Compulsory, 10 marks):', 20, 95);
  qp.text('4. Discuss Integrated Nutrient Management in detail. (10 marks)', 25, 105);
  fs.writeFileSync(path.join(samplesDir, 'sample-question-paper.pdf'), Buffer.from(qp.output('arraybuffer')));

  // 3. Sample Answer Key PDF
  const key = new jsPDF({ unit: 'mm', format: 'a4' });
  key.setFontSize(16);
  key.text('AGR101 — Official Answer Key', 20, 25);
  key.setFontSize(11);
  key.text('Q1: Definition (2m) + 3 key factors (3m).', 20, 45);
  key.text('Q2(a): Sequence & pest cycle break (2.5m). Q2(b): N-fixation & organic matter (2.5m).', 20, 55);
  key.text('Q3: Primary & secondary tillage + moisture conservation (5m).', 20, 65);
  key.text('Q4: INM components, synergy, and sustainability (10m).', 20, 75);
  fs.writeFileSync(path.join(samplesDir, 'sample-answer-key.pdf'), Buffer.from(key.output('arraybuffer')));

  return samplesDir;
}

async function main() {
  const args = parseArgs(process.argv);
  const samplesDir = generateSamplePdfs();

  const paperId = 'paper-agr101-sample';
  const secAId = 'sec-agr101-a';
  const secBId = 'sec-agr101-b';
  const q1Id = 'q-agr101-1';
  const q2Id = 'q-agr101-2';
  const q2aId = 'q-agr101-2a';
  const q2bId = 'q-agr101-2b';
  const q3Id = 'q-agr101-3';
  const q4Id = 'q-agr101-4';

  const students = [
    ['UASD26AGR001', 'Kavya Hegde', 'BSc Agriculture', 'Sem 1'],
    ['UASD26AGR002', 'Manjunath Gowda', 'BSc Agriculture', 'Sem 1'],
    ['UASD26AGR003', 'Sneha Kulkarni', 'BSc Agriculture', 'Sem 1'],
    ['UASD26AGR004', 'Rohan Desai', 'BSc Agriculture', 'Sem 1'],
    ['UASD26AGR005', 'Ananya Rao', 'BSc Agriculture', 'Sem 1']
  ];

  const stmts = [
    ...students.map(
      ([reg, name, prog, sem]) =>
        `INSERT INTO students (id, register_no, name, programme, semester)
         VALUES ('${cryptoImpl.randomUUID()}', '${reg}', '${name}', '${prog}', '${sem}')
         ON CONFLICT(register_no) DO UPDATE SET name = excluded.name, programme = excluded.programme, semester = excluded.semester;`
    ),
    `INSERT INTO papers (id, year, programme, specialisation, semester, subject_code, subject_name, max_half_marks, expected_booklet_count, min_seconds, annotate_on, comment_on, status)
     VALUES ('${paperId}', '2026-27', 'BSc Agriculture', '', 'Sem 1', 'AGR101', 'Principles of Agronomy', 40, 5, 30, 1, 1, 'draft')
     ON CONFLICT(year, programme, specialisation, semester, subject_code) DO NOTHING;`,
    `INSERT INTO paper_sections (id, paper_id, name, answer_any_n, sort_order)
     VALUES ('${secAId}', '${paperId}', 'Part A', 2, 1)
     ON CONFLICT(id) DO NOTHING;`,
    `INSERT INTO paper_sections (id, paper_id, name, answer_any_n, sort_order)
     VALUES ('${secBId}', '${paperId}', 'Part B', NULL, 2)
     ON CONFLICT(id) DO NOTHING;`,
    `INSERT INTO questions (id, paper_id, section_id, parent_id, number, max_half_marks, text, short_answer, paper_page, key_page, sort_order)
     VALUES ('${q1Id}', '${paperId}', '${secAId}', NULL, '1', 10, 'Define soil fertility and list its key factors.', 'Nutrient supply capacity + 3 factors', 1, 1, 1)
     ON CONFLICT(id) DO NOTHING;`,
    `INSERT INTO questions (id, paper_id, section_id, parent_id, number, max_half_marks, text, short_answer, paper_page, key_page, sort_order)
     VALUES ('${q2Id}', '${paperId}', '${secAId}', NULL, '2', 10, 'Explain crop rotation.', '', 1, 1, 2)
     ON CONFLICT(id) DO NOTHING;`,
    `INSERT INTO questions (id, paper_id, section_id, parent_id, number, max_half_marks, text, short_answer, paper_page, key_page, sort_order)
     VALUES ('${q2aId}', '${paperId}', '${secAId}', '${q2Id}', '2a', 5, 'Principles of crop rotation', 'Sequence & pest break', 1, 1, 3)
     ON CONFLICT(id) DO NOTHING;`,
    `INSERT INTO questions (id, paper_id, section_id, parent_id, number, max_half_marks, text, short_answer, paper_page, key_page, sort_order)
     VALUES ('${q2bId}', '${paperId}', '${secAId}', '${q2Id}', '2b', 5, 'Benefits to soil structure', 'N-fixation & organic matter', 1, 1, 4)
     ON CONFLICT(id) DO NOTHING;`,
    `INSERT INTO questions (id, paper_id, section_id, parent_id, number, max_half_marks, text, short_answer, paper_page, key_page, sort_order)
     VALUES ('${q3Id}', '${paperId}', '${secAId}', NULL, '3', 10, 'Describe tillage types and soil moisture effects.', 'Primary/secondary tillage', 1, 1, 5)
     ON CONFLICT(id) DO NOTHING;`,
    `INSERT INTO questions (id, paper_id, section_id, parent_id, number, max_half_marks, text, short_answer, paper_page, key_page, sort_order)
     VALUES ('${q4Id}', '${paperId}', '${secBId}', NULL, '4', 20, 'Discuss Integrated Nutrient Management in detail.', 'Organic + bio + chemical synergy', 1, 1, 6)
     ON CONFLICT(id) DO NOTHING;`,
    `INSERT INTO scan_assignments (id, year, programme, semester, user_id)
     SELECT '${cryptoImpl.randomUUID()}', '2026-27', 'BSc Agriculture', 'Sem 1', id FROM users WHERE mobile = '9845000301'
     ON CONFLICT(year, programme, semester, user_id) DO NOTHING;`,
    `INSERT INTO reviewer_maps (id, paper_id, valuator_id, reviewer_id)
     SELECT '${cryptoImpl.randomUUID()}', '${paperId}', v.id, r.id
     FROM users v, users r
     WHERE v.mobile = '9845000101' AND r.mobile = '9845000201'
     ON CONFLICT(paper_id, valuator_id) DO NOTHING;`
  ];

  runWranglerSql(args.env, stmts.join('\n'));
  console.log(`\nSample data seeded (${args.env}) and sample PDFs written to:\n  ${samplesDir}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
