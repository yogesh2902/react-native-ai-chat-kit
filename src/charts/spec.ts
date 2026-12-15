/**
 * Charts in replies: the model writes a ```chart code block with a small JSON description and the
 * app draws it. Pure functions, shared by the app and the server (no platform APIs).
 */
export type ChartType = 'bar' | 'line' | 'pie';

export type ChartSeries = { name: string; values: (number | null)[] };

export type ChartSpec = {
  type: ChartType;
  title?: string;
  /** Shown with every value: a currency symbol goes before it, anything else after ('%', 'km', '°C'). */
  unit?: string;
  labels: string[];
  series: ChartSeries[];
};

/** Tells a model when and how to write charts. The server's `charts: true` adds it to the system prompt. */
export const CHART_INSTRUCTIONS =
  'You can show charts. When numbers are easier to see than to read (a comparison, a trend over time, parts of a whole), ' +
  'write a fenced code block with the language `chart` that contains only JSON, like this:\n' +
  '```chart\n{"type":"bar","title":"Sales by month","unit":"$","labels":["Jan","Feb","Mar"],"series":[{"name":"2026","values":[120,90,140]}]}\n```\n' +
  '"type" is "bar" to compare, "line" for a trend over time, or "pie" for parts of a whole (one series, at most 6 parts). ' +
  'Every series has one plain number per label (null if unknown). Only put series with the same unit in one chart. ' +
  'Use real numbers from the conversation or your tools, never invented ones, and do not repeat the JSON outside the block. ' +
  'Add a sentence that says what the chart shows. For one or two numbers, just write them.';

export const isChartLanguage = (lang: string) => /^chart(\s|$)/i.test(lang.trim());

const MAX_LABELS = 60;
/** As many as there are distinguishable colors. */
export const MAX_SERIES = 8;

const TYPES: Record<string, ChartType> = {
  bar: 'bar', column: 'bar', columns: 'bar', bars: 'bar',
  line: 'line', area: 'line',
  pie: 'pie', donut: 'pie', doughnut: 'pie',
};

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');

/** A number, or text a model may write instead ("1,200", "45%"). Null for anything else. */
function toNumber(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  const clean = v.replace(/[,\s%]|^[$€£¥₹]/g, '');
  return /^-?\d+(\.\d+)?$/.test(clean) ? Number(clean) : null;
}

/** Read a chart block. Undefined if it isn't a chart that can be drawn (it then shows as code). */
export function parseChart(source: string): ChartSpec | undefined {
  let raw: any;
  try {
    raw = JSON.parse(source);
  } catch {
    return undefined;
  }
  if (!raw || typeof raw !== 'object') return undefined;
  let type = TYPES[text(raw.type).toLowerCase()];
  if (!type) return undefined;

  let labels: string[] = Array.isArray(raw.labels) ? raw.labels.map(text) : [];
  let series: ChartSeries[] = [];
  if (Array.isArray(raw.series)) {
    series = raw.series.map((s: any, i: number) => ({
      name: text(s?.name) || (raw.series.length > 1 ? `${i + 1}` : ''),
      values: Array.isArray(s?.values ?? s?.data) ? (s.values ?? s.data).map(toNumber) : [],
    }));
  } else if (Array.isArray(raw.values)) {
    series = [{ name: '', values: raw.values.map(toNumber) }];
  } else if (Array.isArray(raw.data)) {
    // [{ label, value }]
    labels = raw.data.map((d: any) => text(d?.label ?? d?.name));
    series = [{ name: '', values: raw.data.map((d: any) => toNumber(d?.value)) }];
  }
  if (!labels.length || labels.length > MAX_LABELS || !series.length || series.length > MAX_SERIES) return undefined;
  if (series.some((s) => s.values.length !== labels.length || s.values.every((v) => v === null))) return undefined;

  if (type === 'pie') {
    const values = series[0]!.values;
    // Negative parts or several series can't be shares of one whole.
    if (series.length > 1 || values.some((v) => v !== null && v < 0) || !values.some((v) => v)) type = 'bar';
  }
  return {
    type,
    ...(text(raw.title) ? { title: text(raw.title) } : {}),
    ...(text(raw.unit) ? { unit: text(raw.unit) } : {}),
    labels,
    series,
  };
}

const group = (n: string) => n.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const trim = (n: number, digits: number) => String(Number(n.toFixed(digits)));

/** 1284 → '1,284', 12900 → '12.9K', with the unit in its place. */
export function formatChartValue(value: number | null, unit?: string, options: { compact?: boolean } = {}): string {
  if (value === null) return '–';
  const abs = Math.abs(value);
  let digits: string;
  if (options.compact && abs >= 10_000) {
    const [size, suffix] = abs >= 999_950_000 ? [1e9, 'B'] : abs >= 999_950 ? [1e6, 'M'] : [1e3, 'K'];
    digits = `${trim(abs / (size as number), 1)}${suffix}`;
  } else {
    const [whole, fraction] = trim(abs, abs < 1 ? 3 : 2).split('.');
    digits = `${group(whole!)}${fraction ? `.${fraction}` : ''}`;
  }
  const sign = value < 0 && digits !== '0' ? '-' : '';
  if (!unit) return `${sign}${digits}`;
  if (/^(\p{Sc}|[A-Z]{1,2}\p{Sc}|Rs\.?)$/u.test(unit)) return `${sign}${unit}${digits}`;
  return `${sign}${digits}${/^[%°]/.test(unit) ? '' : ' '}${unit}`;
}

/** Clean axis steps (0, 50, 100…) that cover the values and always include zero for bars. */
export function chartTicks(values: number[], includeZero: boolean, count = 4): number[] {
  let min = Math.min(...values);
  let max = Math.max(...values);
  if (includeZero) {
    min = Math.min(0, min);
    max = Math.max(0, max);
  }
  if (min === max) {
    if (min === 0) max = 1;
    else if (min > 0) min = 0;
    else max = 0;
  }
  const rough = (max - min) / count;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = ([1, 2, 2.5, 5, 10].find((m) => m * power >= rough * 0.999) ?? 10) * power;
  const out: number[] = [];
  const last = Math.ceil(max / step - 1e-9);
  for (let i = Math.floor(min / step + 1e-9); i <= last; i++) out.push(Number((i * step).toPrecision(12)));
  return out;
}

/** Parts of a pie, largest problem first: past 8 parts the smallest are added up as "Other". */
export function pieParts(spec: ChartSpec, other: string): { label: string; value: number; share: number; other?: boolean }[] {
  const all = spec.labels.map((label, i) => ({ label, value: spec.series[0]!.values[i] ?? 0 })).filter((p) => p.value > 0);
  const total = all.reduce((sum, p) => sum + p.value, 0);
  let parts: { label: string; value: number; other?: boolean }[] = all;
  if (all.length > MAX_SERIES) {
    const kept = new Set([...all].sort((a, b) => b.value - a.value).slice(0, MAX_SERIES - 1));
    const rest = all.filter((p) => !kept.has(p)).reduce((sum, p) => sum + p.value, 0);
    parts = [...all.filter((p) => kept.has(p)), { label: other, value: rest, other: true }];
  }
  return parts.map((p) => ({ ...p, share: p.value / total }));
}

/** The chart as a Markdown table, for copying, exporting and screen readers. */
export function chartToMarkdown(spec: ChartSpec): string {
  const cell = (s: string) => s.replace(/\|/g, '\\|');
  const names = spec.series.map((s) => cell(s.name || spec.unit || 'Value'));
  return [
    ...(spec.title ? [`**${spec.title}**`, ''] : []),
    `|  | ${names.join(' | ')} |`,
    `| --- |${' --- |'.repeat(names.length)}`,
    ...spec.labels.map((label, i) => `| ${cell(label)} | ${spec.series.map((s) => formatChartValue(s.values[i] ?? null, spec.unit)).join(' | ')} |`),
  ].join('\n');
}

const CHART_BLOCK = /^[ \t]*(`{3,}|~{3,})[ \t]*chart[ \t]*\n([\s\S]*?)\n[ \t]*\1[ \t]*$/gim;

/** Replace chart blocks in a reply with something readable: a Markdown table by default. */
export function replaceCharts(markdown: string, render: (spec: ChartSpec) => string = chartToMarkdown): string {
  return markdown.replace(CHART_BLOCK, (block, _fence, body: string) => {
    const spec = parseChart(body);
    return spec ? render(spec) : block;
  });
}
