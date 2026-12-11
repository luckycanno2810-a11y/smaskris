import {
  ALL_COMPONENT_CODES,
  AssessmentConfig,
  CapaianPembelajaran,
  ComponentCode,
  ComponentRule,
  FORMATIF_CODES,
  GradeStatus,
  PredicateRule,
  StudentCpAchievement,
  SUMATIF_CODES,
} from '../types/academic';

export const DEFAULT_COMPONENTS: ComponentRule[] = [
  { code: 'F1', group: 'FORMATIF', enabled: true, required: true, label: 'Formatif 1' },
  { code: 'F2', group: 'FORMATIF', enabled: true, required: true, label: 'Formatif 2' },
  { code: 'F3', group: 'FORMATIF', enabled: true, required: false, label: 'Formatif 3' },
  { code: 'F4', group: 'FORMATIF', enabled: true, required: false, label: 'Formatif 4' },
  { code: 'F5', group: 'FORMATIF', enabled: true, required: false, label: 'Formatif 5' },
  { code: 'F6', group: 'FORMATIF', enabled: true, required: false, label: 'Formatif 6' },
  { code: 'F7', group: 'FORMATIF', enabled: true, required: false, label: 'Formatif 7' },
  { code: 'F8', group: 'FORMATIF', enabled: true, required: false, label: 'Formatif 8' },
  { code: 'S1', group: 'SUMATIF', enabled: true, required: true, label: 'Sumatif 1' },
  { code: 'S2', group: 'SUMATIF', enabled: true, required: true, label: 'Sumatif 2' },
  { code: 'S3', group: 'SUMATIF', enabled: true, required: false, label: 'Sumatif 3' },
  { code: 'S4', group: 'SUMATIF', enabled: true, required: false, label: 'Sumatif 4' },
  { code: 'S5', group: 'SUMATIF', enabled: true, required: false, label: 'Sumatif 5' },
  { code: 'S6', group: 'SUMATIF', enabled: true, required: false, label: 'Sumatif 6' },
  { code: 'SAS', group: 'SAS', enabled: true, required: true, label: 'SAS' },
];

export const DEFAULT_PREDICATES: PredicateRule[] = [
  { id: 'pred-1', label: 'Sangat Baik', minScore: 90, maxScore: 100, sortOrder: 1 },
  { id: 'pred-2', label: 'Baik', minScore: 80, maxScore: 89.99, sortOrder: 2 },
  { id: 'pred-3', label: 'Cukup', minScore: 75, maxScore: 79.99, sortOrder: 3 },
  { id: 'pred-4', label: 'Perlu Penguatan', minScore: 0, maxScore: 74.99, sortOrder: 4 },
];

export function formatScoreId(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return value.toFixed(2).replace('.', ',');
}

export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function getPredicateForScore(
  score: number | null,
  predicates: PredicateRule[]
): string {
  if (score === null || Number.isNaN(score)) return '—';
  const sorted = [...predicates].sort((a, b) => b.minScore - a.minScore);
  for (const p of sorted) {
    if (score >= p.minScore && score <= p.maxScore + 0.0001) {
      return p.label;
    }
  }
  const fallback = sorted[sorted.length - 1];
  return fallback ? fallback.label : '—';
}

export interface CalculatedGradeResult {
  avgFormatif: number | null;
  avgSumatif: number | null;
  sasScore: number | null;
  finalScore: number | null;
  predicate: string;
  status: GradeStatus;
  missingRequired: ComponentCode[];
}

export function calculateStudentGrade(
  scores: Partial<Record<ComponentCode, number | null>>,
  config: Pick<AssessmentConfig, 'weightFormatif' | 'weightSumatif' | 'weightSas' | 'components'>,
  kktp: number,
  predicates: PredicateRule[]
): CalculatedGradeResult {
  const ruleMap = new Map<ComponentCode, ComponentRule>();
  for (const c of config.components) {
    ruleMap.set(c.code, c);
  }

  const enabledComponents = ALL_COMPONENT_CODES.filter((code) => ruleMap.get(code)?.enabled !== false);
  const filledAny = enabledComponents.some((code) => {
    const val = scores[code];
    return val !== null && val !== undefined && !Number.isNaN(val);
  });

  // Collect filled enabled values without treating empty cells as zero
  const filledFormatif: number[] = [];
  for (const code of FORMATIF_CODES) {
    const rule = ruleMap.get(code);
    if (!rule || !rule.enabled) continue;
    const val = scores[code];
    if (val !== null && val !== undefined && !Number.isNaN(val)) {
      filledFormatif.push(val);
    }
  }

  const filledSumatif: number[] = [];
  for (const code of SUMATIF_CODES) {
    const rule = ruleMap.get(code);
    if (!rule || !rule.enabled) continue;
    const val = scores[code];
    if (val !== null && val !== undefined && !Number.isNaN(val)) {
      filledSumatif.push(val);
    }
  }

  const sasRule = ruleMap.get('SAS');
  const sasRaw = sasRule && sasRule.enabled ? scores.SAS : null;
  const sasScore =
    sasRaw !== null && sasRaw !== undefined && !Number.isNaN(sasRaw) ? sasRaw : null;

  // Unrounded averages for exact final calculation
  const rawAvgF =
    filledFormatif.length > 0
      ? filledFormatif.reduce((a, b) => a + b, 0) / filledFormatif.length
      : null;
  const rawAvgS =
    filledSumatif.length > 0
      ? filledSumatif.reduce((a, b) => a + b, 0) / filledSumatif.length
      : null;

  const missingRequired: ComponentCode[] = [];
  for (const code of ALL_COMPONENT_CODES) {
    const rule = ruleMap.get(code);
    if (!rule || !rule.enabled || !rule.required) continue;
    const val = scores[code];
    if (val === null || val === undefined || Number.isNaN(val)) {
      missingRequired.push(code);
    }
  }

  // Also ensure active weighted groups have at least one value before finalizing
  const needF = config.weightFormatif > 0;
  const needS = config.weightSumatif > 0;
  const needSas = config.weightSas > 0 && sasRule?.enabled !== false;

  const groupsComplete =
    (!needF || rawAvgF !== null) &&
    (!needS || rawAvgS !== null) &&
    (!needSas || sasScore !== null);

  if (!filledAny) {
    return {
      avgFormatif: null,
      avgSumatif: null,
      sasScore: null,
      finalScore: null,
      predicate: '—',
      status: 'BELUM DIINPUT',
      missingRequired,
    };
  }

  if (missingRequired.length > 0 || !groupsComplete) {
    // Distinguish PROSES PENILAIAN vs BELUM LENGKAP:
    // If at least one group is complete or partial required missing -> BELUM LENGKAP if SAS/sumatif started, else PROSES PENILAIAN
    const hasProgressAcrossGroups =
      (rawAvgF !== null ? 1 : 0) + (rawAvgS !== null ? 1 : 0) + (sasScore !== null ? 1 : 0);
    const status: GradeStatus = hasProgressAcrossGroups >= 2 ? 'BELUM LENGKAP' : 'PROSES PENILAIAN';
    return {
      avgFormatif: rawAvgF !== null ? round2(rawAvgF) : null,
      avgSumatif: rawAvgS !== null ? round2(rawAvgS) : null,
      sasScore: sasScore !== null ? round2(sasScore) : null,
      finalScore: null,
      predicate: '—',
      status,
      missingRequired,
    };
  }

  const fContribution = needF && rawAvgF !== null ? rawAvgF * (config.weightFormatif / 100) : 0;
  const sContribution = needS && rawAvgS !== null ? rawAvgS * (config.weightSumatif / 100) : 0;
  const sasContribution = needSas && sasScore !== null ? sasScore * (config.weightSas / 100) : 0;
  const finalScore = round2(fContribution + sContribution + sasContribution);
  const predicate = getPredicateForScore(finalScore, predicates);
  const status: GradeStatus = finalScore >= kktp ? 'TUNTAS' : 'BELUM TUNTAS';

  return {
    avgFormatif: rawAvgF !== null ? round2(rawAvgF) : null,
    avgSumatif: rawAvgS !== null ? round2(rawAvgS) : null,
    sasScore: sasScore !== null ? round2(sasScore) : null,
    finalScore,
    predicate,
    status,
    missingRequired: [],
  };
}

export function analyzeStudentCpAchievements(
  scores: Partial<Record<ComponentCode, number | null>>,
  cps: CapaianPembelajaran[],
  kktp: number,
  enabledCodes: Set<ComponentCode>
): StudentCpAchievement[] {
  return cps.map((cp) => {
    const validMapped = cp.mappedComponents.filter((code) => enabledCodes.has(code));
    const filledComponents: ComponentCode[] = [];
    const values: number[] = [];

    for (const code of validMapped) {
      const val = scores[code];
      if (val !== null && val !== undefined && !Number.isNaN(val)) {
        filledComponents.push(code);
        values.push(val);
      }
    }

    const averageScore =
      values.length > 0 ? round2(values.reduce((a, b) => a + b, 0) / values.length) : null;

    return {
      cpId: cp.id,
      cpCode: cp.code,
      competency: cp.competency,
      description: cp.description,
      mappedComponents: validMapped,
      filledComponents,
      averageScore,
      achieved: averageScore !== null ? averageScore >= kktp : null,
    };
  });
}

function cleanCompetencyPhrase(cp: StudentCpAchievement): string {
  // Extract core competency phrase without leading "Murid mampu " / "Mampu " so sentences read naturally
  const raw = (cp.description || cp.competency || '').trim();
  let phrase = raw
    .replace(/^(murid|siswa|peserta didik)\s+(mampu|dapat|menunjukkan kemampuan)\s+/i, '')
    .replace(/^mampu\s+/i, '')
    .replace(/\.+$/, '')
    .trim();
  if (!phrase) phrase = cp.competency.trim();
  // Ensure lowercase initial unless acronym (like PAK, PKN, DNA, ATP, etc.)
  if (phrase.length > 1 && phrase[0] === phrase[0].toUpperCase() && phrase[1] === phrase[1].toLowerCase()) {
    phrase = phrase[0].toLowerCase() + phrase.slice(1);
  }
  // Enforce strict "Murid" diction even inside teacher-typed CP text
  phrase = phrase.replace(/\b(peserta didik|siswa)\b/gi, 'murid');
  return phrase;
}

function joinIndonesianList(items: string[]): string {
  if (items.length === 0) return '';
  if (items.length === 1) return items[0];
  if (items.length === 2) return `${items[0]} serta ${items[1]}`;
  return `${items.slice(0, -1).join(', ')}, serta ${items[items.length - 1]}`;
}

function deterministicVariant(seed: string, modulo: number): number {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return hash % modulo;
}

export function computeCpSourceSignature(
  scores: Partial<Record<ComponentCode, number | null>>,
  cps: CapaianPembelajaran[],
  kktp: number
): string {
  const scoreSig = ALL_COMPONENT_CODES.map((c) => `${c}:${scores[c] ?? ''}`).join('|');
  const cpSig = cps
    .map((cp) => `${cp.id}:${cp.description}:${[...cp.mappedComponents].sort().join(',')}`)
    .join(';');
  return `${kktp}#${scoreSig}#${cpSig}`;
}

export interface GeneratedDescriptionResult {
  status: 'DATA CAPAIAN BELUM LENGKAP' | 'DRAFT';
  text: string;
  achievements: StudentCpAchievement[];
  sourceSignature: string;
}

/**
 * Deterministic, pedagogically grounded automatic report card description generator.
 * Rules enforced:
 * - Always uses "Murid" (never "siswa" or "peserta didik").
 * - Based strictly on CPs that have real mapped assessment evidence.
 * - Never fabricates unassessed competencies.
 * - Returns DATA CAPAIAN BELUM LENGKAP if no CPs exist or no mapped assessments have scores.
 */
export function generateReportDescription(
  studentId: string,
  scores: Partial<Record<ComponentCode, number | null>>,
  cps: CapaianPembelajaran[],
  kktp: number,
  enabledCodes: Set<ComponentCode>
): GeneratedDescriptionResult {
  const achievements = analyzeStudentCpAchievements(scores, cps, kktp, enabledCodes);
  const sourceSignature = computeCpSourceSignature(scores, cps, kktp);

  if (cps.length === 0) {
    return {
      status: 'DATA CAPAIAN BELUM LENGKAP',
      text: '',
      achievements,
      sourceSignature,
    };
  }

  const assessed = achievements.filter((a) => a.averageScore !== null);
  const unassessedMapped = achievements.filter(
    (a) => a.mappedComponents.length > 0 && a.averageScore === null
  );

  // Require at least one assessed CP, and if none are mapped/assessed, mark incomplete
  if (assessed.length === 0 || (unassessedMapped.length > 0 && assessed.length < Math.ceil(cps.length / 2))) {
    return {
      status: 'DATA CAPAIAN BELUM LENGKAP',
      text: '',
      achievements,
      sourceSignature,
    };
  }

  const sortedDesc = [...assessed].sort((a, b) => (b.averageScore ?? 0) - (a.averageScore ?? 0));
  const achievedList = sortedDesc.filter((a) => (a.averageScore ?? 0) >= kktp);
  const needGrowthList = [...assessed]
    .filter((a) => (a.averageScore ?? 0) < kktp)
    .sort((a, b) => (a.averageScore ?? 0) - (b.averageScore ?? 0));

  const variant = deterministicVariant(`${studentId}-${sourceSignature}`, 3);
  const overallCpAvg =
    assessed.reduce((sum, a) => sum + (a.averageScore ?? 0), 0) / assessed.length;

  let text = '';

  if (needGrowthList.length === 0) {
    // All assessed CPs are achieved
    const topPhrases = achievedList.slice(0, 2).map(cleanCompetencyPhrase);
    const otherPhrases = achievedList.slice(2, 4).map(cleanCompetencyPhrase);

    if (overallCpAvg >= 90) {
      const openings = [
        `Murid menunjukkan penguasaan yang sangat baik dalam ${joinIndonesianList(topPhrases)}.`,
        `Murid memperlihatkan pemahaman yang sangat matang dan konsisten dalam ${joinIndonesianList(topPhrases)}.`,
        `Murid mencapai penguasaan yang sangat optimal dalam ${joinIndonesianList(topPhrases)}.`,
      ];
      const followups =
        otherPhrases.length > 0
          ? [
              ` Murid juga mampu ${joinIndonesianList(otherPhrases)} secara tepat dan terstruktur.`,
              ` Selain itu, murid terampil dalam ${joinIndonesianList(otherPhrases)} dengan ketepatan yang sangat baik.`,
              ` Murid turut menunjukkan kemandirian dalam ${joinIndonesianList(otherPhrases)} secara mendalam.`,
            ]
          : [
              ` Murid didorong untuk terus mengembangkan kemampuan berpikir kritis dan eksplorasi lanjutan pada materi terkait.`,
              ` Murid dapat mempertahankan konsistensi belajar serta memperdalam penerapan konsep pada konteks yang lebih kompleks.`,
              ` Murid siap mengembangkan potensinya melalui tantangan belajar dan pemecahan masalah tingkat lanjut.`,
            ];
      text = openings[variant] + followups[variant];
    } else if (overallCpAvg >= 80) {
      const openings = [
        `Murid menunjukkan pemahaman yang baik dalam ${joinIndonesianList(topPhrases)}.`,
        `Murid mampu menguasai dengan baik kompetensi ${joinIndonesianList(topPhrases)}.`,
        `Murid memperlihatkan capaian yang baik dalam ${joinIndonesianList(topPhrases)}.`,
      ];
      const lowestAchieved = sortedDesc[sortedDesc.length - 1];
      const growthTail =
        sortedDesc.length > 1 && lowestAchieved.cpId !== achievedList[0].cpId
          ? ` Murid dapat terus memperdalam penguasaan pada ${cleanCompetencyPhrase(lowestAchieved)} agar capaian belajar semakin optimal.`
          : ` Murid dapat mempertahankan ketekunan belajar untuk mencapai penguasaan konsep yang lebih mendalam.`;
      text = openings[variant] + growthTail;
    } else {
      const openings = [
        `Murid telah mencapai ketuntasan dalam ${joinIndonesianList(topPhrases)}.`,
        `Murid mampu memahami konsep dasar dalam ${joinIndonesianList(topPhrases)}.`,
        `Murid menunjukkan perkembangan yang cukup baik dalam ${joinIndonesianList(topPhrases)}.`,
      ];
      const tail =
        otherPhrases.length > 0
          ? ` Murid perlu terus berlatih untuk memantapkan kemampuan dalam ${joinIndonesianList(otherPhrases)}.`
          : ` Murid didorong untuk rutin berlatih dan memperkuat ketelitian agar penguasaan kompetensi semakin mantap.`;
      text = openings[variant] + tail;
    }
  } else if (achievedList.length > 0) {
    // Mixed: some achieved, some need strengthening
    const strongPhrases = achievedList.slice(0, 2).map(cleanCompetencyPhrase);
    const weakPhrases = needGrowthList.slice(0, 2).map(cleanCompetencyPhrase);

    const strengthOpenings = [
      `Murid mampu ${joinIndonesianList(strongPhrases)} dengan baik.`,
      `Murid menunjukkan pemahaman yang baik dalam ${joinIndonesianList(strongPhrases)}.`,
      `Murid telah menguasai kompetensi dalam ${joinIndonesianList(strongPhrases)}.`,
    ];
    const growthClosings = [
      ` Murid perlu meningkatkan kemampuan dalam ${joinIndonesianList(weakPhrases)} melalui latihan terarah dan pendampingan belajar.`,
      ` Murid perlu memperkuat pemahaman dalam ${joinIndonesianList(weakPhrases)} secara bertahap agar penguasaan materi semakin menyeluruh.`,
      ` Murid disarankan untuk lebih memperdalam latihan dalam ${joinIndonesianList(weakPhrases)} guna mengoptimalkan capaian belajarnya.`,
    ];
    text = strengthOpenings[variant] + growthClosings[variant];
  } else {
    // All assessed CPs are currently below KKTP — constructive, non-judgmental phrasing
    const bestOfWeak = sortedDesc[0];
    const remainingWeak = needGrowthList
      .filter((c) => c.cpId !== bestOfWeak.cpId)
      .slice(0, 2)
      .map(cleanCompetencyPhrase);

    const bestPhrase = cleanCompetencyPhrase(bestOfWeak);
    const openings = [
      `Murid mulai menunjukkan pemahaman awal dalam ${bestPhrase}.`,
      `Murid sedang berkembang dalam membangun pemahaman dasar terkait ${bestPhrase}.`,
      `Murid menunjukkan upaya awal yang positif dalam mempelajari ${bestPhrase}.`,
    ];
    const growthTarget =
      remainingWeak.length > 0
        ? joinIndonesianList([bestPhrase, ...remainingWeak])
        : bestPhrase;
    const closings = [
      ` Murid perlu memperkuat pemahaman mengenai ${growthTarget} melalui latihan bertahap dan pembelajaran lanjutan.`,
      ` Murid membutuhkan penguatan dan pendampingan berkelanjutan dalam ${growthTarget} agar dapat mencapai ketuntasan belajar.`,
      ` Murid didorong untuk melakukan latihan rutin serta pengulangan konsep pada ${growthTarget} untuk meningkatkan capaian belajarnya.`,
    ];
    text = openings[variant] + closings[variant];
  }

  // Final safety guard: strictly forbid "siswa" or "peserta didik"
  text = text.replace(/\b(peserta didik|siswa)\b/gi, 'murid').trim();

  return {
    status: 'DRAFT',
    text,
    achievements,
    sourceSignature,
  };
}
