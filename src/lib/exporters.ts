import ExcelJS from 'exceljs';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  ALL_COMPONENT_CODES,
  JournalMonitoringTeacherRow,
  LegerResponse,
  LegerStudentRow,
  SchoolSettings,
  StudentAttendanceReportRow,
  StudentScoreRow,
  TeachingJournal,
} from '../types/academic';
import { formatScoreId } from './grading';

const NAVY: [number, number, number] = [11, 31, 58];
const GOLD: [number, number, number] = [198, 146, 20];
const SLATE: [number, number, number] = [71, 85, 105];

async function triggerWorkbookDownload(wb: ExcelJS.Workbook, filename: string) {
  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function addStyledSheetFromAoa(
  wb: ExcelJS.Workbook,
  sheetName: string,
  rows: Array<Array<string | number>>
) {
  const ws = wb.addWorksheet(sheetName.slice(0, 31));
  rows.forEach((r, idx) => {
    const row = ws.addRow(r);
    if (idx === 0) {
      row.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      row.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF0B1F3A' },
      };
    }
  });
  ws.columns.forEach((col) => {
    col.width = 18;
  });
}

async function loadImageAsDataUrl(url: string): Promise<string | null> {
  if (!url) return null;
  if (url.startsWith('data:image/')) return url;
  try {
    const res = await fetch(url);
    const blob = await res.blob();
    return await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

async function drawKopSurat(doc: jsPDF, school: SchoolSettings, pageWidth: number) {
  const logoData = await loadImageAsDataUrl(school.logoUrl);
  if (logoData) {
    try {
      doc.addImage(logoData, 'JPEG', 14, 10, 18, 18);
    } catch {
      // ignore invalid image format
    }
  }
  doc.setTextColor(...NAVY);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text(school.schoolName.toUpperCase(), pageWidth / 2, 16, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(...SLATE);
  doc.text(school.address || school.location, pageWidth / 2, 21.5, { align: 'center' });
  if (school.npsn) {
    doc.text(`NPSN: ${school.npsn} · ${school.location}`, pageWidth / 2, 26, { align: 'center' });
  } else {
    doc.text(school.location, pageWidth / 2, 26, { align: 'center' });
  }

  doc.setDrawColor(...NAVY);
  doc.setLineWidth(0.8);
  doc.line(14, 30, pageWidth - 14, 30);
  doc.setDrawColor(...GOLD);
  doc.setLineWidth(0.35);
  doc.line(14, 31.2, pageWidth - 14, 31.2);
}

// ==================== EXCEL HELPERS (ExcelJS) ====================

export async function parseExcelFile(file: File): Promise<Record<string, any>[]> {
  const buf = await file.arrayBuffer();
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  const ws = wb.worksheets[0];
  if (!ws) return [];

  const headers: string[] = [];
  const results: Record<string, any>[] = [];

  ws.eachRow((row, rowNumber) => {
    const vals = row.values as any[];
    if (rowNumber === 1) {
      for (let i = 1; i < vals.length; i++) {
        headers[i] = String(vals[i] ?? '').trim();
      }
      return;
    }
    const obj: Record<string, any> = {};
    let hasValue = false;
    for (let i = 1; i < headers.length; i++) {
      const key = headers[i];
      if (!key) continue;
      let cellVal = vals[i];
      if (cellVal && typeof cellVal === 'object' && 'result' in cellVal) {
        cellVal = cellVal.result;
      } else if (cellVal && typeof cellVal === 'object' && 'text' in cellVal) {
        cellVal = cellVal.text;
      }
      const clean = cellVal === null || cellVal === undefined ? '' : cellVal;
      if (clean !== '') hasValue = true;
      obj[key] = clean;
    }
    if (hasValue) results.push(obj);
  });

  return results;
}

export async function downloadStudentTemplateXlsx() {
  const wb = new ExcelJS.Workbook();
  addStyledSheetFromAoa(wb, 'TEMPLATE_MURID', [
    ['NIS', 'NISN', 'NAMA_LENGKAP', 'JK', 'KELAS'],
    ['2025001', '0091234567', 'Contoh: Nama Murid', 'L', 'X-1'],
  ]);
  await triggerWorkbookDownload(wb, 'Template_Impor_Murid_SMAS_Kristen_Amahai.xlsx');
}

export async function downloadTeacherTemplateXlsx() {
  const wb = new ExcelJS.Workbook();
  addStyledSheetFromAoa(wb, 'TEMPLATE_GURU', [
    ['NAMA_LENGKAP', 'NIP', 'JABATAN', 'KETERANGAN'],
    ['Nama Guru, S.Pd', '', 'Guru Mata Pelajaran', ''],
  ]);
  await triggerWorkbookDownload(wb, 'Template_Impor_Guru_SMAS_Kristen_Amahai.xlsx');
}

export async function downloadGradeTemplateXlsx(
  rows: StudentScoreRow[],
  subjectName: string,
  className: string
) {
  const wb = new ExcelJS.Workbook();
  const aoa: Array<Array<string | number>> = [
    ['NO', 'ID_MURID', 'NIS', 'NAMA_MURID', ...ALL_COMPONENT_CODES],
    ...rows.map((r, i) => [
      i + 1,
      r.studentId,
      r.nis,
      r.studentName,
      ...ALL_COMPONENT_CODES.map((c) => r.scores[c] ?? ''),
    ]),
  ];
  addStyledSheetFromAoa(wb, 'NILAI', aoa);
  await triggerWorkbookDownload(
    wb,
    `Template_Nilai_${className}_${subjectName.replace(/\s+/g, '_')}.xlsx`
  );
}

export async function exportGradebookXlsx(
  rows: StudentScoreRow[],
  subjectName: string,
  className: string,
  semesterName: string,
  yearName: string
) {
  const wb = new ExcelJS.Workbook();
  const aoa: Array<Array<string | number>> = [
    [
      'No',
      'NIS',
      'Nama Murid',
      ...ALL_COMPONENT_CODES,
      'Rata-rata Formatif',
      'Rata-rata Sumatif',
      'Nilai Akhir',
      'Predikat',
      'Status',
    ],
    ...rows.map((r, i) => [
      i + 1,
      r.nis,
      r.studentName,
      ...ALL_COMPONENT_CODES.map((c) => r.scores[c] ?? ''),
      r.avgFormatif ?? '',
      r.avgSumatif ?? '',
      r.finalScore ?? '',
      r.predicate,
      r.status,
    ]),
  ];
  addStyledSheetFromAoa(wb, 'Rekap_Nilai', aoa);
  await triggerWorkbookDownload(
    wb,
    `Rekap_Nilai_${className}_${subjectName.replace(/\s+/g, '_')}_${semesterName}_${yearName.replace('/', '-')}.xlsx`
  );
}

export async function exportLegerXlsx(school: SchoolSettings, leger: LegerResponse) {
  const wb = new ExcelJS.Workbook();
  wb.creator = school.schoolName;
  wb.created = new Date();

  const ws = wb.addWorksheet(`LEGER_${leger.classRoom.name}`.slice(0, 31), {
    pageSetup: {
      orientation: 'landscape',
      paperSize: 9, // A4
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
    },
  });

  const totalCols = Math.max(7, leger.subjects.length + 7);
  const lastColLetter = ws.getColumn(totalCols).letter;

  // Row 1-3: Official School Kop Surat
  ws.mergeCells(`A1:${lastColLetter}1`);
  const r1 = ws.getCell('A1');
  r1.value = school.schoolName.toUpperCase();
  r1.font = { name: 'Calibri', size: 15, bold: true, color: { argb: 'FF0B1F3A' } };
  r1.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(1).height = 24;

  ws.mergeCells(`A2:${lastColLetter}2`);
  const r2 = ws.getCell('A2');
  r2.value = `${school.address || school.location}${school.npsn ? ` · NPSN: ${school.npsn}` : ''}`;
  r2.font = { name: 'Calibri', size: 10, color: { argb: 'FF475569' } };
  r2.alignment = { horizontal: 'center', vertical: 'middle' };

  ws.mergeCells(`A3:${lastColLetter}3`);
  const r3 = ws.getCell('A3');
  r3.value = `LEGER NILAI KELAS ${leger.classRoom.name} — SEMESTER ${leger.semester.name.toUpperCase()} TAHUN PELAJARAN ${leger.academicYear.name}`;
  r3.font = { name: 'Calibri', size: 12, bold: true, color: { argb: 'FF0B1F3A' } };
  r3.alignment = { horizontal: 'center', vertical: 'middle' };
  r3.border = { bottom: { style: 'double', color: { argb: 'FFC69214' } } };
  ws.getRow(3).height = 22;

  // Row 5: Class Metadata
  ws.mergeCells(`A5:${lastColLetter}5`);
  const r5 = ws.getCell('A5');
  r5.value = `Kelas: ${leger.classRoom.name}   |   Wali Kelas: ${leger.classRoom.homeroomTeacherName || 'Belum Diatur'}   |   Jumlah Murid: ${leger.rows.length}   |   Status Peringkat: ${leger.isRankingFinal ? 'FINAL' : 'BELUM FINAL'}`;
  r5.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0B1F3A' } };

  // Row 7: Table Header
  const headerValues = [
    'No',
    'NIS',
    'Nama Murid',
    ...leger.subjects.map((s) => s.code),
    'Rata-rata',
    'Peringkat',
    'Status Peringkat',
    'Keterangan',
  ];
  const headerRow = ws.getRow(7);
  headerRow.values = headerValues;
  headerRow.height = 24;
  headerRow.eachCell((cell, colNum) => {
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    const isRankCol = colNum === leger.subjects.length + 5;
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: isRankCol ? 'FF966B0B' : 'FF0B1F3A' },
    };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    };
  });

  // Student rows (already sorted alphabetically by server)
  let currentRowIdx = 8;
  if (leger.rows.length === 0) {
    ws.mergeCells(`A${currentRowIdx}:${lastColLetter}${currentRowIdx}`);
    const emptyCell = ws.getCell(`A${currentRowIdx}`);
    emptyCell.value = `Belum ada data murid terdaftar pada kelas ${leger.classRoom.name}.`;
    emptyCell.font = { italic: true, color: { argb: 'FF64748B' } };
    emptyCell.alignment = { horizontal: 'center' };
    currentRowIdx++;
  } else {
    leger.rows.forEach((r, idx) => {
      const row = ws.getRow(currentRowIdx);
      row.values = [
        idx + 1,
        r.nis || '—',
        r.studentName,
        ...leger.subjects.map((s) => r.subjectScores[s.id]?.finalScore ?? '—'),
        r.averageScore ?? '—',
        r.rank ?? '—',
        r.rankingStatus,
        r.notes,
      ];
      row.eachCell((cell, colNum) => {
        cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF0F172A' } };
        if (colNum === 1 || colNum === 2 || colNum === leger.subjects.length + 5) {
          cell.alignment = { horizontal: 'center', vertical: 'middle' };
        } else if (colNum === 3 || colNum >= leger.subjects.length + 6) {
          cell.alignment = { horizontal: 'left', vertical: 'middle' };
        } else {
          cell.alignment = { horizontal: 'right', vertical: 'middle' };
          if (typeof cell.value === 'number') {
            cell.numFmt = '0.00';
          }
        }
        if (colNum === leger.subjects.length + 4) {
          cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0B1F3A' } };
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFDF9EF' } };
        }
        cell.border = {
          top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        };
      });
      currentRowIdx++;
    });
  }

  // Subject Code Legend
  currentRowIdx += 1;
  ws.mergeCells(`A${currentRowIdx}:${lastColLetter}${currentRowIdx}`);
  const legendTitle = ws.getCell(`A${currentRowIdx}`);
  legendTitle.value = `Keterangan Kode Mapel: ${leger.subjects.map((s) => `${s.code} = ${s.name}`).join('  |  ')}`;
  legendTitle.font = { name: 'Calibri', size: 9, italic: true, color: { argb: 'FF475569' } };
  legendTitle.alignment = { wrapText: true };

  // Official Signature Block
  currentRowIdx += 3;
  const sigRightCol = Math.max(5, totalCols - 3);
  const sigRightLetter = ws.getColumn(sigRightCol).letter;

  ws.getCell(`B${currentRowIdx}`).value = 'Mengetahui,';
  ws.getCell(`B${currentRowIdx + 1}`).value = 'Kepala Sekolah,';
  ws.getCell(`B${currentRowIdx + 5}`).value = school.principalName;
  ws.getCell(`B${currentRowIdx + 5}`).font = { bold: true, color: { argb: 'FF0B1F3A' } };
  if (school.principalNip) {
    ws.getCell(`B${currentRowIdx + 6}`).value = `NIP. ${school.principalNip}`;
  }

  ws.getCell(`${sigRightLetter}${currentRowIdx}`).value = `${school.documentCity || 'Amahai'}, ${school.reportDate || ''}`;
  ws.getCell(`${sigRightLetter}${currentRowIdx + 1}`).value = `Wali Kelas ${leger.classRoom.name},`;
  ws.getCell(`${sigRightLetter}${currentRowIdx + 5}`).value =
    leger.classRoom.homeroomTeacherName || '_________________________';
  ws.getCell(`${sigRightLetter}${currentRowIdx + 5}`).font = { bold: true, color: { argb: 'FF0B1F3A' } };

  // Set readable column widths
  ws.getColumn(1).width = 6;
  ws.getColumn(2).width = 14;
  ws.getColumn(3).width = 28;
  for (let i = 0; i < leger.subjects.length; i++) {
    ws.getColumn(4 + i).width = 9;
  }
  ws.getColumn(leger.subjects.length + 4).width = 12;
  ws.getColumn(leger.subjects.length + 5).width = 11;
  ws.getColumn(leger.subjects.length + 6).width = 22;
  ws.getColumn(leger.subjects.length + 7).width = 26;

  await triggerWorkbookDownload(
    wb,
    `Leger_Resmi_${leger.classRoom.name}_${leger.semester.name}_${leger.academicYear.name.replace('/', '-')}.xlsx`
  );
}

export async function export22SheetsWorkbookXlsx(
  sheetsPayload: Record<string, Array<Array<string | number>>>,
  yearName: string,
  semesterName: string
) {
  const wb = new ExcelJS.Workbook();
  for (const [name, rows] of Object.entries(sheetsPayload)) {
    addStyledSheetFromAoa(wb, name, rows);
  }
  await triggerWorkbookDownload(
    wb,
    `SIAKAD_SMAS_Kristen_Amahai_22Sheet_${semesterName}_${yearName.replace('/', '-')}.xlsx`
  );
}

// ==================== PDF EXPORTS ====================

export async function downloadAccountsPdf(
  school: SchoolSettings,
  accounts: Array<{
    fullName: string;
    username: string;
    initialPassword?: string;
    role: string;
    position?: string;
    subjects?: string[];
    classes?: string[];
    isActive?: boolean;
  }>
) {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  await drawKopSurat(doc, school, 297);

  doc.setTextColor(...NAVY);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('DAFTAR AKUN PENGGUNA SISTEM INFORMASI AKADEMIK', 148.5, 38, { align: 'center' });

  autoTable(doc, {
    startY: 43,
    head: [['No', 'Nama Lengkap', 'Username', 'Password Awal', 'Peran', 'Jabatan / Mapel', 'Status']],
    body: accounts.map((a, idx) => [
      idx + 1,
      a.fullName,
      a.username,
      a.initialPassword || '(Terenkripsi)',
      a.role.toUpperCase(),
      [a.position, a.subjects?.join(', ')].filter(Boolean).join(' · ') || '—',
      a.isActive === false ? 'Nonaktif' : 'Aktif',
    ]),
    styles: { fontSize: 8.5, cellPadding: 2.5 },
    headStyles: { fillColor: NAVY, textColor: [255, 255, 255], fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
  });

  doc.save('Daftar_Akun_SIAKAD_SMAS_Kristen_Amahai.pdf');
}

export async function downloadGradebookPdf(
  school: SchoolSettings,
  meta: {
    subjectName: string;
    className: string;
    semesterName: string;
    yearName: string;
    teacherName: string;
    kktp: number;
  },
  rows: StudentScoreRow[]
) {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  await drawKopSurat(doc, school, 297);

  doc.setTextColor(...NAVY);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('REKAPITULASI NILAI MATA PELAJARAN', 148.5, 38, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(
    `Mata Pelajaran: ${meta.subjectName}   |   Kelas: ${meta.className}   |   Semester: ${meta.semesterName} (${meta.yearName})   |   KKTP: ${meta.kktp}`,
    14,
    44
  );

  autoTable(doc, {
    startY: 48,
    head: [
      [
        'No',
        'Nama Murid',
        'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8',
        'S1', 'S2', 'S3', 'S4', 'S5', 'S6',
        'SAS',
        'Rata F',
        'Rata S',
        'Nilai Akhir',
        'Predikat',
        'Status',
      ],
    ],
    body: rows.map((r, i) => [
      i + 1,
      r.studentName,
      ...ALL_COMPONENT_CODES.map((c) => (r.scores[c] !== null && r.scores[c] !== undefined ? r.scores[c] : '—')),
      formatScoreId(r.avgFormatif),
      formatScoreId(r.avgSumatif),
      formatScoreId(r.finalScore),
      r.predicate,
      r.status,
    ]),
    styles: { fontSize: 7, cellPadding: 1.8, halign: 'center' },
    columnStyles: { 1: { halign: 'left', cellWidth: 38 } },
    headStyles: { fillColor: NAVY, textColor: [255, 255, 255] },
    alternateRowStyles: { fillColor: [248, 250, 252] },
  });

  const finalY = (doc as any).lastAutoTable?.finalY || 140;
  const sigY = Math.min(finalY + 12, 172);
  doc.setFontSize(8.5);
  doc.setTextColor(...NAVY);
  doc.text(`${school.documentCity}, ${school.reportDate || ''}`, 225, sigY);
  doc.text('Guru Mata Pelajaran,', 225, sigY + 5);
  doc.setFont('helvetica', 'bold');
  doc.text(meta.teacherName || '_________________________', 225, sigY + 20);

  doc.save(`Rekap_Nilai_${meta.className}_${meta.subjectName.replace(/\s+/g, '_')}.pdf`);
}

export async function downloadLegerPdf(school: SchoolSettings, leger: LegerResponse) {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  await drawKopSurat(doc, school, 297);

  doc.setTextColor(...NAVY);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(
    `LEGER NILAI KELAS ${leger.classRoom.name} — SEMESTER ${leger.semester.name.toUpperCase()} TAHUN PELAJARAN ${leger.academicYear.name}`,
    148.5,
    38,
    { align: 'center' }
  );

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(
    `Wali Kelas: ${leger.classRoom.homeroomTeacherName || 'Belum Diatur'}   |   Jumlah Murid: ${leger.rows.length}   |   Status Peringkat: ${leger.isRankingFinal ? 'FINAL' : 'BELUM FINAL'}${school.documentCode ? `   |   Kode Dokumen: ${school.documentCode}` : ''}`,
    14,
    44
  );

  const head = [
    ['No', 'NIS', 'Nama Murid', ...leger.subjects.map((s) => s.code), 'Rata-rata', 'Rank', 'Keterangan'],
  ];

  const body =
    leger.rows.length > 0
      ? leger.rows.map((r, i) => [
          i + 1,
          r.nis || '—',
          r.studentName,
          ...leger.subjects.map((s) => {
            const sc = r.subjectScores[s.id];
            return sc?.finalScore !== null && sc?.finalScore !== undefined
              ? formatScoreId(sc.finalScore)
              : '—';
          }),
          formatScoreId(r.averageScore),
          r.rank ?? '—',
          r.notes,
        ])
      : [
          [
            {
              content: `Belum ada data murid terdaftar pada kelas ${leger.classRoom.name}.`,
              colSpan: head[0].length,
              styles: { halign: 'center', fontStyle: 'italic', textColor: [100, 116, 139] },
            },
          ],
        ];

  autoTable(doc, {
    startY: 48,
    head,
    body: body as any,
    styles: { fontSize: 6.8, cellPadding: 1.6, halign: 'center' },
    columnStyles: {
      1: { halign: 'center', cellWidth: 16 },
      2: { halign: 'left', cellWidth: 34 },
      [head[0].length - 1]: { halign: 'left', cellWidth: 30 },
    },
    headStyles: { fillColor: NAVY, textColor: [255, 255, 255] },
    alternateRowStyles: { fillColor: [248, 250, 252] },
  });

  let nextY = ((doc as any).lastAutoTable?.finalY || 120) + 6;

  // Subject Code Legend
  if (leger.subjects.length > 0) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(7.2);
    doc.setTextColor(...SLATE);
    const legendText = `Keterangan Kode Mapel: ${leger.subjects.map((s) => `${s.code} = ${s.name}`).join('  |  ')}`;
    const legendLines = doc.splitTextToSize(legendText, 269);
    if (nextY + legendLines.length * 3.5 > 192) {
      doc.addPage();
      nextY = 20;
    }
    doc.text(legendLines, 14, nextY);
    nextY += legendLines.length * 3.8 + 6;
  }

  // Ensure signatures never clip off bottom of page
  if (nextY > 168) {
    doc.addPage();
    nextY = 24;
  }

  const sigY = nextY;
  doc.setFontSize(8.5);
  doc.setTextColor(...NAVY);
  doc.setFont('helvetica', 'normal');
  doc.text('Mengetahui,', 25, sigY);
  doc.text('Kepala Sekolah,', 25, sigY + 5);
  doc.setFont('helvetica', 'bold');
  doc.text(school.principalName, 25, sigY + 21);
  if (school.principalNip) {
    doc.setFont('helvetica', 'normal');
    doc.text(`NIP. ${school.principalNip}`, 25, sigY + 26);
  }

  doc.setFont('helvetica', 'normal');
  doc.text(`${school.documentCity || 'Amahai'}, ${school.reportDate || ''}`, 215, sigY);
  doc.text(`Wali Kelas ${leger.classRoom.name},`, 215, sigY + 5);
  doc.setFont('helvetica', 'bold');
  doc.text(leger.classRoom.homeroomTeacherName || '_________________________', 215, sigY + 21);

  doc.save(
    `Leger_Resmi_${leger.classRoom.name}_${leger.semester.name}_${leger.academicYear.name.replace('/', '-')}.pdf`
  );
}

function drawKopSuratSync(
  doc: jsPDF,
  school: SchoolSettings,
  pageWidth: number,
  logoData: string | null
) {
  if (logoData) {
    try {
      doc.addImage(logoData, 'JPEG', 14, 10, 18, 18);
    } catch {
      // ignore invalid image format
    }
  }
  doc.setTextColor(...NAVY);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text(school.schoolName.toUpperCase(), pageWidth / 2, 16, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(...SLATE);
  doc.text(school.address || school.location, pageWidth / 2, 21.5, { align: 'center' });
  if (school.npsn) {
    doc.text(`NPSN: ${school.npsn} · ${school.location}`, pageWidth / 2, 26, { align: 'center' });
  } else {
    doc.text(school.location, pageWidth / 2, 26, { align: 'center' });
  }

  doc.setDrawColor(...NAVY);
  doc.setLineWidth(0.8);
  doc.line(14, 30, pageWidth - 14, 30);
  doc.setDrawColor(...GOLD);
  doc.setLineWidth(0.35);
  doc.line(14, 31.2, pageWidth - 14, 31.2);
}

function renderRaporOnDoc(
  doc: jsPDF,
  rapor: any,
  logoData: string | null,
  batchIndex?: number,
  batchTotal?: number
) {
  const school: SchoolSettings = rapor.school;
  drawKopSuratSync(doc, school, 210, logoData);

  doc.setTextColor(...NAVY);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.text('LAPORAN HASIL BELAJAR (RAPOR MURID)', 105, 38, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.8);
  const leftX = 14;
  const rightX = 115;
  doc.text(`Nama Murid`, leftX, 46);
  doc.text(`: ${rapor.student.fullName}`, leftX + 28, 46);
  doc.text(`NIS / NISN`, leftX, 51);
  doc.text(`: ${rapor.student.nis || '—'} / ${rapor.student.nisn || '—'}`, leftX + 28, 51);
  doc.text(`Nama Sekolah`, leftX, 56);
  doc.text(`: ${school.schoolName}`, leftX + 28, 56);

  doc.text(`Kelas`, rightX, 46);
  doc.text(`: ${rapor.classRoom.name}`, rightX + 30, 46);
  doc.text(`Semester`, rightX, 51);
  doc.text(`: ${rapor.semester.name}`, rightX + 30, 51);
  doc.text(`Tahun Pelajaran`, rightX, 56);
  doc.text(`: ${rapor.academicYear.name}`, rightX + 30, 56);

  autoTable(doc, {
    startY: 62,
    head: [['No', 'Mata Pelajaran', 'KKTP', 'Nilai Akhir', 'Predikat', 'Capaian Kompetensi']],
    body: rapor.subjects.map((s: any, idx: number) => [
      idx + 1,
      s.subjectName,
      s.kktp,
      formatScoreId(s.finalScore),
      s.predicate,
      s.isApproved
        ? s.description
        : s.draftDescription
          ? `${s.draftDescription} (Menunggu Persetujuan Guru)`
          : 'Data capaian pembelajaran belum lengkap.',
    ]),
    styles: { fontSize: 8, cellPadding: 2.5, valign: 'top' },
    columnStyles: {
      0: { cellWidth: 9, halign: 'center' },
      1: { cellWidth: 42 },
      2: { cellWidth: 13, halign: 'center' },
      3: { cellWidth: 18, halign: 'center', fontStyle: 'bold' },
      4: { cellWidth: 22, halign: 'center' },
      5: { cellWidth: 78 },
    },
    headStyles: { fillColor: NAVY, textColor: [255, 255, 255] },
    alternateRowStyles: { fillColor: [248, 250, 252] },
  });

  let y = ((doc as any).lastAutoTable?.finalY || 180) + 8;
  if (y > 225) {
    doc.addPage();
    y = 20;
  }

  // Attendance & Homeroom Note
  doc.setDrawColor(203, 213, 225);
  doc.rect(14, y, 182, 22);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(...NAVY);
  doc.text('Catatan Wali Kelas:', 17, y + 5.5);
  doc.setFont('helvetica', 'normal');
  const noteLines = doc.splitTextToSize(
    rapor.homeroomNote?.note || 'Terus pertahankan semangat belajar dan kedisiplinan di sekolah.',
    174
  );
  doc.text(noteLines.slice(0, 2), 17, y + 11);
  doc.setFontSize(8);
  doc.text(
    `Ketidakhadiran — Sakit: ${rapor.homeroomNote?.attendanceSick || 0} hari · Izin: ${rapor.homeroomNote?.attendancePermit || 0} hari · Tanpa Keterangan: ${rapor.homeroomNote?.attendanceAbsent || 0} hari`,
    17,
    y + 19.5
  );

  y += 28;
  if (y > 258) {
    doc.addPage();
    y = 24;
  }

  doc.setFontSize(8.8);
  doc.setTextColor(...NAVY);
  doc.setFont('helvetica', 'normal');
  doc.text('Mengetahui,', 20, y);
  doc.text('Kepala Sekolah,', 20, y + 5);
  doc.setFont('helvetica', 'bold');
  doc.text(school.principalName, 20, y + 23);
  if (school.principalNip) {
    doc.setFont('helvetica', 'normal');
    doc.text(`NIP. ${school.principalNip}`, 20, y + 28);
  }

  doc.setFont('helvetica', 'normal');
  doc.text(`${school.documentCity || 'Amahai'}, ${school.reportDate || ''}`, 132, y);
  doc.text(`Wali Kelas ${rapor.classRoom.name},`, 132, y + 5);
  doc.setFont('helvetica', 'bold');
  doc.text(rapor.classRoom.homeroomTeacherName || '_________________________', 132, y + 23);

  if (batchIndex !== undefined && batchTotal !== undefined) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(7.5);
    doc.setTextColor(...SLATE);
    doc.text(
      `Rapor Kelas ${rapor.classRoom.name} · Murid ${batchIndex + 1} dari ${batchTotal} — ${rapor.student.fullName}`,
      105,
      291,
      { align: 'center' }
    );
  }
}

export async function downloadRaporPdf(rapor: any) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const logoData = await loadImageAsDataUrl(rapor.school?.logoUrl || '');
  renderRaporOnDoc(doc, rapor, logoData);
  doc.save(`Rapor_${rapor.student.fullName.replace(/\s+/g, '_')}_${rapor.classRoom.name}.pdf`);
}

export async function downloadCombinedClassRaporPdf(
  rapors: any[],
  className: string,
  semesterName: string,
  yearName: string
) {
  if (!rapors || rapors.length === 0) return;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const logoData = await loadImageAsDataUrl(rapors[0]?.school?.logoUrl || '');

  rapors.forEach((rapor, idx) => {
    if (idx > 0) doc.addPage();
    renderRaporOnDoc(doc, rapor, logoData, idx, rapors.length);
  });

  doc.save(
    `Rapor_Gabungan_Kelas_${className}_${semesterName}_${yearName.replace('/', '-')}.pdf`
  );
}

export async function downloadJournalsPdf(
  school: SchoolSettings,
  journals: TeachingJournal[],
  meta: {
    yearName: string;
    semesterName: string;
    dateLabel: string;
    classLabel?: string;
    teacherLabel?: string;
  }
) {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  await drawKopSurat(doc, school, 297);

  doc.setTextColor(...NAVY);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('REKAPITULASI JURNAL MENGAJAR GURU', 148.5, 38, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  const classPart = meta.classLabel || 'Semua Kelas';
  const teacherPart = meta.teacherLabel || 'Semua Guru';
  doc.text(
    `TA: ${meta.yearName} (${meta.semesterName})  |  Tanggal: ${meta.dateLabel}  |  Kelas: ${classPart}  |  Guru: ${teacherPart}  |  Entri: ${journals.length}`,
    14,
    44
  );

  autoTable(doc, {
    startY: 48,
    head: [['No', 'Tanggal', 'Jam', 'Kelas', 'Mata Pelajaran', 'Guru Pengampu', 'Materi / Kegiatan', 'H/S/I/A', 'Catatan & Ketidakhadiran']],
    body: journals.map((j, idx) => {
      const nonPresentText = (j.studentAttendances || [])
        .filter((a) => a.status !== 'H')
        .map(
          (a) =>
            `${a.studentName} (${a.status === 'S' ? 'Sakit' : a.status === 'I' ? 'Izin' : 'Alpa'})`
        )
        .join(', ');
      const notesCombined = [nonPresentText, j.notes].filter(Boolean).join('\n') || '—';
      return [
        idx + 1,
        `${j.journalDate} (${j.dayName})`,
        j.periodLabel,
        j.className,
        j.subjectName,
        j.teacherName,
        j.activities ? `${j.topic}\n${j.activities}` : j.topic,
        `${j.presentCount}/${j.sickCount}/${j.permitCount}/${j.absentCount}`,
        notesCombined,
      ];
    }),
    styles: { fontSize: 7.5, cellPadding: 2, valign: 'top' },
    columnStyles: {
      0: { cellWidth: 9, halign: 'center' },
      1: { cellWidth: 26 },
      2: { cellWidth: 23 },
      3: { cellWidth: 15, halign: 'center', fontStyle: 'bold' },
      4: { cellWidth: 31 },
      5: { cellWidth: 34 },
      6: { cellWidth: 66 },
      7: { cellWidth: 18, halign: 'center' },
      8: { cellWidth: 46 },
    },
    headStyles: { fillColor: NAVY, textColor: [255, 255, 255] },
    alternateRowStyles: { fillColor: [248, 250, 252] },
  });

  doc.save(`Rekap_Jurnal_Mengajar_${meta.semesterName}_${meta.yearName.replace('/', '-')}.pdf`);
}

function formatAbsenceDetailList(row: StudentAttendanceReportRow): string {
  if (!row.absenceDetails || row.absenceDetails.length === 0) {
    return row.totalSessions > 0 ? 'Hadir penuh' : 'Belum ada data jurnal';
  }
  return row.absenceDetails
    .map((d) => {
      const lbl = d.status === 'S' ? 'Sakit' : d.status === 'I' ? 'Izin' : 'Alpa';
      return `${d.journalDate} (${lbl} · ${d.subjectName})`;
    })
    .join('; ');
}

export async function downloadStudentAttendancePdf(
  school: SchoolSettings,
  rows: StudentAttendanceReportRow[],
  meta: {
    yearName: string;
    semesterName: string;
    classLabel: string;
    teacherLabel: string;
    periodLabel: string;
  }
) {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  await drawKopSurat(doc, school, 297);

  doc.setTextColor(...NAVY);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.text('LAPORAN KEHADIRAN MURID BERDASARKAN NAMA', 148.5, 38, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.3);
  doc.text(
    `Tahun Pelajaran: ${meta.yearName} (${meta.semesterName})   |   Kelas: ${meta.classLabel}   |   Guru: ${meta.teacherLabel}   |   Periode: ${meta.periodLabel}`,
    14,
    44
  );

  const totalSessions = rows.reduce((acc, r) => acc + r.totalSessions, 0);
  const totalPresent = rows.reduce((acc, r) => acc + r.presentCount, 0);
  const totalSick = rows.reduce((acc, r) => acc + r.sickCount, 0);
  const totalPermit = rows.reduce((acc, r) => acc + r.permitCount, 0);
  const totalAbsent = rows.reduce((acc, r) => acc + r.absentCount, 0);
  const overallRate =
    totalSessions > 0 ? `${((totalPresent / totalSessions) * 100).toFixed(1)}%` : '—';

  const body: Array<Array<string | number>> = rows.map((r, idx) => [
    idx + 1,
    r.studentName,
    r.gender,
    r.className,
    r.totalSessions,
    r.presentCount,
    r.sickCount,
    r.permitCount,
    r.absentCount,
    r.attendanceRate !== null ? `${r.attendanceRate.toFixed(1)}%` : '—',
    formatAbsenceDetailList(r),
  ]);

  body.push([
    '',
    `TOTAL KESELURUHAN (${rows.length} Murid)`,
    '',
    '',
    totalSessions,
    totalPresent,
    totalSick,
    totalPermit,
    totalAbsent,
    overallRate,
    '',
  ]);

  autoTable(doc, {
    startY: 48,
    head: [
      [
        'No',
        'Nama Murid',
        'JK',
        'Kelas',
        'Sesi',
        'Hadir',
        'Sakit',
        'Izin',
        'Alpa',
        '% Hadir',
        'Rincian Ketidakhadiran (Tanggal · Status · Mapel)',
      ],
    ],
    body,
    styles: { fontSize: 7.5, cellPadding: 2, valign: 'top' },
    columnStyles: {
      0: { cellWidth: 10, halign: 'center' },
      1: { cellWidth: 50, fontStyle: 'bold' },
      2: { cellWidth: 10, halign: 'center' },
      3: { cellWidth: 17, halign: 'center', fontStyle: 'bold' },
      4: { cellWidth: 12, halign: 'center' },
      5: { cellWidth: 13, halign: 'center' },
      6: { cellWidth: 12, halign: 'center' },
      7: { cellWidth: 12, halign: 'center' },
      8: { cellWidth: 12, halign: 'center' },
      9: { cellWidth: 17, halign: 'center', fontStyle: 'bold' },
      10: { cellWidth: 104 },
    },
    headStyles: { fillColor: NAVY, textColor: [255, 255, 255] },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    didParseCell: (hookData) => {
      if (hookData.section === 'body' && hookData.row.index === rows.length) {
        hookData.cell.styles.fillColor = [238, 242, 248];
        hookData.cell.styles.fontStyle = 'bold';
        hookData.cell.styles.textColor = NAVY;
      }
    },
  });

  const lastY = (doc as any).lastAutoTable?.finalY || 160;
  const sigY = lastY + 12 > 180 ? (doc.addPage(), 24) : lastY + 12;
  const todayFormatted = new Date().toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  const city = school.documentCity || 'Amahai';
  doc.setTextColor(...NAVY);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(`${city}, ${todayFormatted}`, 225, sigY);
  doc.text('Kepala Sekolah,', 225, sigY + 5);
  doc.setFont('helvetica', 'bold');
  doc.text(school.principalName || 'JACOBA N. PASANEA, S.Pd.,Gr', 225, sigY + 23);
  if (school.principalNip) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.text(`NIP. ${school.principalNip}`, 225, sigY + 27.5);
  }

  const safeClass = meta.classLabel.replace(/[^a-zA-Z0-9_-]+/g, '_');
  doc.save(
    `Laporan_Kehadiran_Murid_${safeClass}_${meta.semesterName}_${meta.yearName.replace('/', '-')}.pdf`
  );
}

export async function exportStudentAttendanceXlsx(
  school: SchoolSettings,
  rows: StudentAttendanceReportRow[],
  meta: {
    yearName: string;
    semesterName: string;
    classLabel: string;
    teacherLabel: string;
    periodLabel: string;
  }
) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Laporan Kehadiran Murid');

  const titleRow = ws.addRow([`LAPORAN KEHADIRAN MURID — ${school.schoolName.toUpperCase()}`]);
  titleRow.font = { bold: true, size: 13, color: { argb: 'FF0B1F3A' } };
  ws.mergeCells('A1:K1');

  const infoRow = ws.addRow([
    `TA ${meta.yearName} · Semester ${meta.semesterName} · Kelas: ${meta.classLabel} · Guru: ${meta.teacherLabel} · Periode: ${meta.periodLabel}`,
  ]);
  infoRow.font = { italic: true, size: 10, color: { argb: 'FF475569' } };
  ws.mergeCells('A2:K2');

  ws.addRow([]);

  const headerRow = ws.addRow([
    'No',
    'Nama Murid',
    'JK',
    'Kelas',
    'Total Sesi',
    'Hadir (H)',
    'Sakit (S)',
    'Izin (I)',
    'Alpa (A)',
    'Persentase Hadir (%)',
    'Rincian Ketidakhadiran',
  ]);
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF0B1F3A' },
  };

  rows.forEach((r, idx) => {
    ws.addRow([
      idx + 1,
      r.studentName,
      r.gender,
      r.className,
      r.totalSessions,
      r.presentCount,
      r.sickCount,
      r.permitCount,
      r.absentCount,
      r.attendanceRate !== null ? Number(r.attendanceRate.toFixed(1)) : '-',
      formatAbsenceDetailList(r),
    ]);
  });

  const totalSessions = rows.reduce((acc, r) => acc + r.totalSessions, 0);
  const totalPresent = rows.reduce((acc, r) => acc + r.presentCount, 0);
  const totalSick = rows.reduce((acc, r) => acc + r.sickCount, 0);
  const totalPermit = rows.reduce((acc, r) => acc + r.permitCount, 0);
  const totalAbsent = rows.reduce((acc, r) => acc + r.absentCount, 0);
  const overallRate =
    totalSessions > 0 ? Number(((totalPresent / totalSessions) * 100).toFixed(1)) : '-';

  const sumRow = ws.addRow([
    '',
    `TOTAL KESELURUHAN (${rows.length} Murid)`,
    '',
    '',
    totalSessions,
    totalPresent,
    totalSick,
    totalPermit,
    totalAbsent,
    overallRate,
    '',
  ]);
  sumRow.font = { bold: true, color: { argb: 'FF0B1F3A' } };
  sumRow.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFEEF2F8' },
  };

  const widths = [6, 30, 6, 12, 11, 11, 11, 11, 11, 19, 54];
  widths.forEach((w, i) => {
    ws.getColumn(i + 1).width = w;
  });

  const safeClass = meta.classLabel.replace(/[^a-zA-Z0-9_-]+/g, '_');
  await triggerWorkbookDownload(
    wb,
    `Laporan_Kehadiran_Murid_${safeClass}_${meta.semesterName}_${meta.yearName.replace('/', '-')}.xlsx`
  );
}

export async function downloadJournalMonitoringPdf(
  school: SchoolSettings,
  rows: JournalMonitoringTeacherRow[],
  meta: {
    yearName: string;
    semesterName: string;
    monitorDate: string;
    classLabel: string;
    periodLabel: string;
  }
) {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  await drawKopSurat(doc, school, 297);

  doc.setTextColor(...NAVY);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.text('LAPORAN MONITORING INPUT JURNAL GURU MATA PELAJARAN', 148.5, 38, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.text(
    `TA: ${meta.yearName} (${meta.semesterName})   |   Kelas: ${meta.classLabel}   |   Periode: ${meta.periodLabel}   |   Pantau Harian: ${meta.monitorDate}`,
    14,
    44
  );

  const totalWeekly = rows.reduce((s, r) => s + r.weeklyScheduleCount, 0);
  const totalJournals = rows.reduce((s, r) => s + r.journalCount, 0);
  const totalTodaySch = rows.reduce((s, r) => s + r.todayScheduled, 0);
  const totalTodaySub = rows.reduce((s, r) => s + r.todaySubmitted, 0);
  const submittedTeachers = rows.filter((r) => r.journalCount > 0).length;

  const body: Array<Array<string | number>> = rows.map((r, idx) => [
    idx + 1,
    r.teacherName,
    r.assignedSubjects.length > 0 ? r.assignedSubjects.join(', ') : '—',
    r.assignedClasses.length > 0 ? r.assignedClasses.join(', ') : '—',
    r.weeklyScheduleCount,
    r.journalCount,
    `${r.todaySubmitted}/${r.todayScheduled}`,
    r.lastSubmittedDate || 'Belum ada',
    r.attendanceRate !== null ? `${r.attendanceRate.toFixed(1)}%` : '—',
    r.status === 'SUDAH_INPUT' ? 'Sudah Input' : 'Belum Input',
  ]);

  body.push([
    '',
    `TOTAL (${submittedTeachers}/${rows.length} Guru Sudah Input)`,
    '',
    '',
    totalWeekly,
    totalJournals,
    `${totalTodaySub}/${totalTodaySch}`,
    '',
    '',
    '',
  ]);

  autoTable(doc, {
    startY: 48,
    head: [
      [
        'No',
        'Nama Guru Mapel',
        'Mata Pelajaran Diampu',
        'Kelas',
        'Jadwal/Mg',
        'Jurnal Diinput',
        'Harian (Isi/Jdw)',
        'Terakhir Input',
        '% Hadir',
        'Status',
      ],
    ],
    body,
    styles: { fontSize: 7.4, cellPadding: 2, valign: 'top' },
    columnStyles: {
      0: { cellWidth: 9, halign: 'center' },
      1: { cellWidth: 48, fontStyle: 'bold' },
      2: { cellWidth: 56 },
      3: { cellWidth: 32 },
      4: { cellWidth: 16, halign: 'center' },
      5: { cellWidth: 18, halign: 'center', fontStyle: 'bold' },
      6: { cellWidth: 22, halign: 'center' },
      7: { cellWidth: 24, halign: 'center' },
      8: { cellWidth: 18, halign: 'center' },
      9: { cellWidth: 26, halign: 'center', fontStyle: 'bold' },
    },
    headStyles: { fillColor: NAVY, textColor: [255, 255, 255] },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    didParseCell: (hookData) => {
      if (hookData.section === 'body' && hookData.row.index === rows.length) {
        hookData.cell.styles.fillColor = [238, 242, 248];
        hookData.cell.styles.fontStyle = 'bold';
        hookData.cell.styles.textColor = NAVY;
      }
    },
  });

  const lastY = (doc as any).lastAutoTable?.finalY || 160;
  const sigY = lastY + 12 > 180 ? (doc.addPage(), 24) : lastY + 12;
  const todayFormatted = new Date().toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  const city = school.documentCity || 'Amahai';
  doc.setTextColor(...NAVY);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(`${city}, ${todayFormatted}`, 225, sigY);
  doc.text('Kepala Sekolah,', 225, sigY + 5);
  doc.setFont('helvetica', 'bold');
  doc.text(school.principalName || 'JACOBA N. PASANEA, S.Pd.,Gr', 225, sigY + 23);
  if (school.principalNip) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.text(`NIP. ${school.principalNip}`, 225, sigY + 27.5);
  }

  doc.save(
    `Monitoring_Jurnal_Guru_${meta.semesterName}_${meta.yearName.replace('/', '-')}.pdf`
  );
}

export async function exportJournalMonitoringXlsx(
  school: SchoolSettings,
  teacherRecap: JournalMonitoringTeacherRow[],
  journals: TeachingJournal[],
  meta: {
    yearName: string;
    semesterName: string;
    monitorDate: string;
    classLabel: string;
    periodLabel: string;
  }
) {
  const wb = new ExcelJS.Workbook();

  // Sheet 1: Rekap Per Guru Mapel
  const ws1 = wb.addWorksheet('Rekap Per Guru Mapel');
  const title1 = ws1.addRow([
    `MONITORING INPUT JURNAL GURU MATA PELAJARAN — ${school.schoolName.toUpperCase()}`,
  ]);
  title1.font = { bold: true, size: 13, color: { argb: 'FF0B1F3A' } };
  ws1.mergeCells('A1:J1');

  const sub1 = ws1.addRow([
    `TA ${meta.yearName} · Semester ${meta.semesterName} · Kelas: ${meta.classLabel} · Periode: ${meta.periodLabel} · Pantau Harian: ${meta.monitorDate}`,
  ]);
  sub1.font = { italic: true, size: 10, color: { argb: 'FF475569' } };
  ws1.mergeCells('A2:J2');
  ws1.addRow([]);

  const h1 = ws1.addRow([
    'No',
    'Nama Guru Mapel',
    'Mata Pelajaran Diampu',
    'Kelas Diampu',
    'Jadwal/Minggu',
    'Total Jurnal Diinput',
    'Jadwal Hari Ini',
    'Input Hari Ini',
    'Terakhir Input',
    'Status',
  ]);
  h1.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  h1.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0B1F3A' } };

  teacherRecap.forEach((r, idx) => {
    ws1.addRow([
      idx + 1,
      r.teacherName,
      r.assignedSubjects.join(', ') || '-',
      r.assignedClasses.join(', ') || '-',
      r.weeklyScheduleCount,
      r.journalCount,
      r.todayScheduled,
      r.todaySubmitted,
      r.lastSubmittedDate || 'Belum ada',
      r.status === 'SUDAH_INPUT' ? 'Sudah Input' : 'Belum Input',
    ]);
  });

  [6, 30, 36, 22, 14, 18, 15, 14, 16, 15].forEach((w, i) => {
    ws1.getColumn(i + 1).width = w;
  });

  // Sheet 2: Rincian Jurnal Diinput
  const ws2 = wb.addWorksheet('Rincian Jurnal Masuk');
  const h2 = ws2.addRow([
    'No',
    'Tanggal',
    'Hari',
    'Jam Pelajaran',
    'Kelas',
    'Mata Pelajaran',
    'Guru Pengampu',
    'Materi / Pokok Bahasan',
    'Kegiatan',
    'Hadir',
    'Sakit',
    'Izin',
    'Alpa',
    'Catatan',
  ]);
  h2.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  h2.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0B1F3A' } };

  journals.forEach((j, idx) => {
    ws2.addRow([
      idx + 1,
      j.journalDate,
      j.dayName,
      j.periodLabel,
      j.className,
      j.subjectName,
      j.teacherName,
      j.topic,
      j.activities || '-',
      j.presentCount,
      j.sickCount,
      j.permitCount,
      j.absentCount,
      j.notes || '-',
    ]);
  });

  [6, 13, 10, 22, 10, 24, 28, 34, 34, 8, 8, 8, 8, 28].forEach((w, i) => {
    ws2.getColumn(i + 1).width = w;
  });

  await triggerWorkbookDownload(
    wb,
    `Monitoring_Jurnal_Guru_${meta.semesterName}_${meta.yearName.replace('/', '-')}.xlsx`
  );
}

export async function downloadCertificatePdf(
  school: SchoolSettings,
  entries: LegerStudentRow[],
  className: string,
  homeroomTeacherName: string,
  semesterName: string,
  yearName: string
) {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const logoData = await loadImageAsDataUrl(school.logoUrl);

  entries.forEach((student, idx) => {
    if (idx > 0) doc.addPage();

    // Crisp white canvas with navy & gold ornamental double frame
    doc.setFillColor(255, 255, 255);
    doc.rect(0, 0, 297, 210, 'F');

    // Outer deep navy border
    doc.setDrawColor(...NAVY);
    doc.setLineWidth(3.2);
    doc.rect(10, 10, 277, 190);

    // Inner gold decorative frame
    doc.setDrawColor(...GOLD);
    doc.setLineWidth(1.1);
    doc.rect(14.5, 14.5, 268, 181);
    doc.setLineWidth(0.35);
    doc.rect(16.5, 16.5, 264, 177);

    // Subtle navy corner accents
    doc.setFillColor(...NAVY);
    doc.triangle(10, 10, 28, 10, 10, 28, 'F');
    doc.triangle(287, 10, 269, 10, 287, 28, 'F');
    doc.triangle(10, 200, 28, 200, 10, 182, 'F');
    doc.triangle(287, 200, 269, 200, 287, 182, 'F');

    if (logoData) {
      try {
        doc.addImage(logoData, 'JPEG', 136.5, 22, 24, 24);
      } catch {
        // fallback skip
      }
    }

    doc.setTextColor(...NAVY);
    doc.setFont('times', 'bold');
    doc.setFontSize(12);
    doc.text(school.schoolName.toUpperCase(), 148.5, 53, { align: 'center' });

    doc.setTextColor(...GOLD);
    doc.setFontSize(26);
    doc.text('SERTIFIKAT PENGHARGAAN', 148.5, 68, { align: 'center' });

    doc.setDrawColor(...GOLD);
    doc.setLineWidth(0.6);
    doc.line(95, 72, 202, 72);

    doc.setTextColor(...SLATE);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(11);
    doc.text('Diberikan kepada:', 148.5, 83, { align: 'center' });

    doc.setTextColor(...NAVY);
    doc.setFont('times', 'bold');
    doc.setFontSize(23);
    doc.text(student.studentName.toUpperCase(), 148.5, 96, { align: 'center' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(11.5);
    doc.setTextColor(...SLATE);
    doc.text(`Kelas: ${className}`, 148.5, 105, { align: 'center' });
    doc.text('Sebagai:', 148.5, 114, { align: 'center' });

    // Gold ribbon title for JUARA
    doc.setFillColor(251, 243, 223);
    doc.setDrawColor(...GOLD);
    doc.setLineWidth(0.5);
    doc.roundedRect(108, 118, 81, 13, 2, 2, 'FD');

    doc.setTextColor(...NAVY);
    doc.setFont('times', 'bold');
    doc.setFontSize(16);
    doc.text(`JUARA ${student.rank}`, 148.5, 126.5, { align: 'center' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(11);
    doc.setTextColor(...SLATE);
    doc.text(
      `Atas prestasi akademik yang diraih pada Semester ${semesterName} Tahun Pelajaran ${yearName}.`,
      148.5,
      141,
      { align: 'center' }
    );
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...NAVY);
    doc.text(school.schoolName.toUpperCase(), 148.5, 148, { align: 'center' });

    // Signatures
    const sigY = 162;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(...NAVY);
    doc.text('Kepala Sekolah,', 65, sigY, { align: 'center' });
    doc.setFont('helvetica', 'bold');
    doc.text(school.principalName, 65, sigY + 22, { align: 'center' });

    doc.setFont('helvetica', 'normal');
    doc.text(`${school.documentCity}, ${school.reportDate || ''}`, 232, sigY - 5, { align: 'center' });
    doc.text(`Wali Kelas ${className},`, 232, sigY, { align: 'center' });
    doc.setFont('helvetica', 'bold');
    doc.text(homeroomTeacherName || '_________________________', 232, sigY + 22, { align: 'center' });
  });

  const filename =
    entries.length === 1
      ? `Sertifikat_Juara_${entries[0].rank}_${entries[0].studentName.replace(/\s+/g, '_')}.pdf`
      : `Sertifikat_Peringkat_${className}_${semesterName}.pdf`;
  doc.save(filename);
}
