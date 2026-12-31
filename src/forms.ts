/** Forms the assistant can show in a reply. Pure functions; the look is in components/FormCard. */

export type ChatFormFieldType = 'text' | 'multiline' | 'number' | 'date' | 'time' | 'select' | 'multiselect' | 'toggle';

export type ChatFormField = {
  name: string;
  label: string;
  type: ChatFormFieldType;
  /** For 'select' and 'multiselect'. */
  options?: string[];
  required?: boolean;
  placeholder?: string;
  /** Numbers, or dates as YYYY-MM-DD. */
  min?: number | string;
  max?: number | string;
  /** Filled in to start with. */
  value?: ChatFormValue;
};

export type ChatForm = { title?: string; submitLabel?: string; fields: ChatFormField[] };
/** Dates are YYYY-MM-DD and times HH:MM (24 hours), whatever the user's language. */
export type ChatFormValue = string | number | boolean | string[];
export type ChatFormAnswers = Record<string, ChatFormValue | undefined>;

export const FORM_FIELD_TYPES: ChatFormFieldType[] = ['text', 'multiline', 'number', 'date', 'time', 'select', 'multiselect', 'toggle'];
const MAX_FIELDS = 12;
const MAX_OPTIONS = 30;

const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().replace(/\s+/g, ' ').slice(0, max) : undefined);

export function isDate(value: unknown): value is string {
  const m = typeof value === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null;
  if (!m) return false;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]);
}
export const isTime = (value: unknown): value is string => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

/** Is `value` something this field accepts? An empty value isn't. */
export function isValidAnswer(field: ChatFormField, value: ChatFormValue | undefined): boolean {
  switch (field.type) {
    case 'number':
      return (
        typeof value === 'number' &&
        Number.isFinite(value) &&
        (typeof field.min !== 'number' || value >= field.min) &&
        (typeof field.max !== 'number' || value <= field.max)
      );
    case 'date':
      return isDate(value) && (typeof field.min !== 'string' || value >= field.min) && (typeof field.max !== 'string' || value <= field.max);
    case 'time':
      return isTime(value);
    case 'select':
      return typeof value === 'string' && !!field.options?.includes(value);
    case 'multiselect':
      return Array.isArray(value) && value.length > 0 && value.every((v) => field.options?.includes(v));
    case 'toggle':
      return typeof value === 'boolean';
    default:
      return typeof value === 'string' && !!value.trim();
  }
}

/** A form as the model wrote it, checked and tidied. Undefined if nothing usable is left. */
export function parseForm(raw: unknown): ChatForm | undefined {
  const r = raw as Record<string, unknown> | null | undefined;
  if (!r || typeof r !== 'object' || !Array.isArray(r.fields)) return undefined;
  const fields: ChatFormField[] = [];
  const names = new Set<string>();
  for (const f of r.fields.slice(0, MAX_FIELDS) as (Record<string, unknown> | null)[]) {
    const label = text(f?.label, 120) ?? text(f?.name, 120);
    const name = text(f?.name, 60) ?? label;
    const type = FORM_FIELD_TYPES.find((t) => t === f?.type) ?? (f?.type === undefined ? 'text' : undefined);
    if (!f || !label || !name || !type || names.has(name)) continue;
    const field: ChatFormField = { name, label, type };
    if (type === 'select' || type === 'multiselect') {
      const options = [...new Set((Array.isArray(f.options) ? f.options : []).map((o) => text(typeof o === 'number' ? String(o) : o, 100)).filter((o): o is string => !!o))];
      if (!options.length) continue;
      field.options = options.slice(0, MAX_OPTIONS);
    }
    if (f.required === true) field.required = true;
    const placeholder = text(f.placeholder, 120);
    if (placeholder) field.placeholder = placeholder;
    const bound = (v: unknown) => (type === 'number' && typeof v === 'number' && Number.isFinite(v) ? v : type === 'date' && isDate(v) ? v : undefined);
    const [min, max] = [bound(f.min), bound(f.max)];
    if (min !== undefined) field.min = min;
    if (max !== undefined) field.max = max;
    if (isValidAnswer(field, f.value as ChatFormValue)) field.value = f.value as ChatFormValue;
    names.add(name);
    fields.push(field);
  }
  if (!fields.length) return undefined;
  const title = text(r.title, 120);
  const submitLabel = text(r.submitLabel, 40);
  return { ...(title ? { title } : {}), ...(submitLabel ? { submitLabel } : {}), fields };
}

export const startingAnswers = (form: ChatForm): ChatFormAnswers =>
  Object.fromEntries(form.fields.map((f) => [f.name, f.value ?? (f.type === 'toggle' ? false : undefined)]));

/** Fields that stop the form from being sent: required ones left empty, and values that don't fit. */
export function invalidFields(form: ChatForm, answers: ChatFormAnswers): string[] {
  const empty = (v: ChatFormValue | undefined) => v === undefined || (typeof v === 'string' && !v.trim()) || (Array.isArray(v) && !v.length);
  return form.fields
    .filter((f) => {
      const value = answers[f.name];
      return empty(value) ? !!f.required : !isValidAnswer(f, value);
    })
    .map((f) => f.name);
}

/** The answers as the user's message: one "Label: value" per line, which people and models both read easily. */
export function formatAnswers(form: ChatForm, answers: ChatFormAnswers, words: { yes: string; no: string } = { yes: 'Yes', no: 'No' }): string {
  return form.fields
    .map((f) => {
      const value = answers[f.name];
      const shown = typeof value === 'boolean' ? (value ? words.yes : words.no) : Array.isArray(value) ? value.join(', ') : value === undefined ? '' : String(value).trim();
      return shown ? `${f.label.replace(/[:?]\s*$/, '')}: ${shown}` : '';
    })
    .filter(Boolean)
    .join('\n');
}
