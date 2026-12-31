import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { formatAnswers, invalidFields, startingAnswers, type ChatForm, type ChatFormAnswers, type ChatFormField, type ChatFormValue } from '../forms';
import { formatDayLabel, formatMonthLabel, useChatLabels } from '../labels';
import { fontStyle, useChatTheme, withAlpha } from '../theme';
import { readableOn } from './contrast';

export type FormCardProps = {
  form: ChatForm;
  /** Gets the answers as text (one "Label: value" per line) and as values. */
  onSubmit: (text: string, answers: ChatFormAnswers) => void;
  /** Answers typed so far, e.g. before the card scrolled out of view. */
  draft?: ChatFormAnswers;
  onDraft?: (answers: ChatFormAnswers) => void;
};

/** A form in a reply: text, numbers, dates, times and choices, drawn with plain views. */
export function FormCard({ form, onSubmit, draft, onDraft }: FormCardProps) {
  const theme = useChatTheme();
  const labels = useChatLabels();
  const [answers, setAnswers] = useState<ChatFormAnswers>(() => draft ?? startingAnswers(form));
  const [tried, setTried] = useState(false);
  const invalid = invalidFields(form, answers);
  const text = formatAnswers(form, answers, { yes: labels.yes, no: labels.no });

  const set = (name: string, value: ChatFormValue | undefined) => {
    const next = { ...answers, [name]: value };
    setAnswers(next);
    onDraft?.(next);
  };
  const submit = () => {
    setTried(true);
    if (!invalid.length && text) onSubmit(text, answers);
  };

  return (
    <View style={[styles.card, { borderColor: theme.colors.border, backgroundColor: theme.colors.toolCardBackground, borderRadius: theme.radius }]}>
      {form.title ? (
        <Text accessibilityRole="header" style={[{ color: theme.colors.text, fontSize: theme.fontSize * 1.05 }, fontStyle(theme, 'bold')]}>
          {form.title}
        </Text>
      ) : null}
      {form.fields.map((field) => {
        const wrong = tried && invalid.includes(field.name);
        return (
          <View key={field.name} style={styles.field}>
            <Text style={[{ color: theme.colors.text, fontSize: theme.fontSize * 0.88 }, fontStyle(theme, 'bold')]}>
              {field.label}
              {field.required ? <Text style={{ color: theme.colors.danger }}> *</Text> : null}
            </Text>
            <FieldInput field={field} value={answers[field.name]} wrong={wrong} onChange={(v) => set(field.name, v)} />
            {wrong ? (
              <Text accessibilityLiveRegion="polite" style={[{ color: theme.colors.danger, fontSize: theme.fontSize * 0.8 }, fontStyle(theme)]}>
                {answers[field.name] === undefined || answers[field.name] === '' ? labels.fieldRequired : labels.fieldInvalid}
              </Text>
            ) : null}
          </View>
        );
      })}
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: !text }}
        disabled={!text}
        onPress={submit}
        style={({ pressed }) => [
          styles.submit,
          { backgroundColor: theme.colors.accent, opacity: !text ? 0.4 : pressed ? 0.8 : 1, borderRadius: Math.max(10, theme.radius * 0.7) },
        ]}
      >
        <Text style={[{ color: readableOn(theme.colors.accent), fontSize: theme.fontSize * 0.94 }, fontStyle(theme, 'bold')]}>{form.submitLabel ?? labels.submitForm}</Text>
      </Pressable>
    </View>
  );
}

type FieldProps = { field: ChatFormField; value: ChatFormValue | undefined; wrong: boolean; onChange: (value: ChatFormValue | undefined) => void };

function FieldInput(props: FieldProps) {
  switch (props.field.type) {
    case 'select':
    case 'multiselect':
      return <Choices {...props} />;
    case 'toggle':
      return <YesNo {...props} />;
    case 'date':
      return <DateField {...props} />;
    default:
      return <Typed {...props} />;
  }
}

/** "1930" → "19:30" and "930" → "9:30", so the number pad is enough. */
const typedTime = (text: string) => {
  if (/^\d:\d{0,2}$/.test(text)) return text;
  const digits = text.replace(/\D/g, '').slice(0, 4);
  if (digits.length === 3 && Number(digits.slice(0, 2)) > 23) return `${digits[0]}:${digits.slice(1)}`;
  return digits.length > 2 ? `${digits.slice(0, 2)}:${digits.slice(2)}` : digits;
};

/** "20" → "20:00", "9:30" → "09:30". Anything else stays as it is, to be checked. */
const fullTime = (text: string) => {
  const m = /^(\d{1,2})(?::(\d{2}))?$/.exec(text);
  return m ? `${m[1]!.padStart(2, '0')}:${m[2] ?? '00'}` : text;
};

function Typed({ field, value, wrong, onChange }: FieldProps) {
  const theme = useChatTheme();
  // Numbers are kept as typed ("1." on the way to "1.5"); the answer is the number.
  const [typed, setTyped] = useState(value === undefined ? '' : String(value));
  const change = (text: string) => {
    if (field.type === 'number') {
      setTyped(text);
      const clean = text.trim().replace(',', '.');
      const n = Number(clean);
      onChange(!clean ? undefined : Number.isFinite(n) ? n : text);
    } else {
      const next = field.type === 'time' ? typedTime(text) : text;
      setTyped(next);
      onChange((field.type === 'time' ? fullTime(next) : next) || undefined);
    }
  };
  return (
    <TextInput
      accessibilityLabel={field.label}
      value={typed}
      onChangeText={change}
      onBlur={field.type === 'time' ? () => setTyped(fullTime(typed)) : undefined}
      multiline={field.type === 'multiline'}
      keyboardType={field.type === 'number' ? 'decimal-pad' : field.type === 'time' ? 'number-pad' : 'default'}
      placeholder={field.placeholder ?? (field.type === 'time' ? '19:30' : undefined)}
      placeholderTextColor={theme.colors.textMuted}
      style={[
        styles.input,
        field.type === 'multiline' && styles.multiline,
        { color: theme.colors.text, backgroundColor: theme.colors.inputBackground, borderColor: wrong ? theme.colors.danger : theme.colors.border, fontSize: theme.fontSize, borderRadius: theme.radius * 0.6 },
        fontStyle(theme),
      ]}
    />
  );
}

function Chip({ label, selected, role, onPress }: { label: string; selected: boolean; role: 'radio' | 'checkbox'; onPress: () => void }) {
  const theme = useChatTheme();
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityState={role === 'radio' ? { selected } : { checked: selected }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.chip,
        {
          borderColor: selected ? theme.colors.accent : theme.colors.border,
          backgroundColor: selected ? theme.colors.accent : withAlpha(theme.colors.accent, pressed ? 0.12 : 0),
          borderRadius: Math.max(10, theme.radius * 0.6),
        },
      ]}
    >
      <Text style={[{ color: selected ? readableOn(theme.colors.accent) : theme.colors.text, fontSize: theme.fontSize * 0.92 }, fontStyle(theme)]}>{label}</Text>
    </Pressable>
  );
}

function Choices({ field, value, onChange }: FieldProps) {
  const many = field.type === 'multiselect';
  const chosen = Array.isArray(value) ? value : [];
  return (
    <View style={styles.chips} accessibilityLabel={field.label} accessibilityRole={many ? undefined : 'radiogroup'}>
      {field.options!.map((option) => {
        const selected = many ? chosen.includes(option) : value === option;
        return (
          <Chip
            key={option}
            label={option}
            selected={selected}
            role={many ? 'checkbox' : 'radio'}
            onPress={() => {
              if (!many) onChange(selected && !field.required ? undefined : option);
              // In the order the form lists them, not the order they were tapped.
              else onChange(field.options!.filter((o) => (o === option ? !selected : chosen.includes(o))));
            }}
          />
        );
      })}
    </View>
  );
}

function YesNo({ field, value, onChange }: FieldProps) {
  const labels = useChatLabels();
  return (
    <View style={styles.chips} accessibilityLabel={field.label} accessibilityRole="radiogroup">
      <Chip label={labels.yes} selected={value === true} role="radio" onPress={() => onChange(true)} />
      <Chip label={labels.no} selected={value === false} role="radio" onPress={() => onChange(false)} />
    </View>
  );
}

const pad = (n: number) => String(n).padStart(2, '0');
const toKey = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;

function DateField({ field, value, wrong, onChange }: FieldProps) {
  const theme = useChatTheme();
  const labels = useChatLabels();
  const [open, setOpen] = useState(false);
  const now = new Date();
  const today = toKey(now.getFullYear(), now.getMonth(), now.getDate());
  const chosen = typeof value === 'string' ? value : undefined;
  const min = typeof field.min === 'string' ? field.min : undefined;
  const max = typeof field.max === 'string' ? field.max : undefined;
  const startAt = chosen ?? (min && min > today ? min : max && max < today ? max : today);
  const [month, setMonth] = useState({ y: Number(startAt.slice(0, 4)), m: Number(startAt.slice(5, 7)) - 1 });

  const say = (key: string) => formatDayLabel(labels, Number(key.slice(8)), labels.months[Number(key.slice(5, 7)) - 1]!, Number(key.slice(0, 4)));
  const move = (by: number) => {
    const d = new Date(month.y, month.m + by, 1);
    setMonth({ y: d.getFullYear(), m: d.getMonth() });
  };
  const days = new Date(month.y, month.m + 1, 0).getDate();
  const firstWeekday = labels.firstWeekday;
  const lead = (new Date(month.y, month.m, 1).getDay() - firstWeekday + 7) % 7;
  const cells: (number | null)[] = [...Array<null>(lead).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);
  const canGoBack = !min || toKey(month.y, month.m, 1) > min;
  const canGoOn = !max || toKey(month.y, month.m, days) < max;

  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${field.label}. ${chosen ? say(chosen) : labels.pickDate}`}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={[styles.input, styles.dateButton, { backgroundColor: theme.colors.inputBackground, borderColor: wrong ? theme.colors.danger : theme.colors.border, borderRadius: theme.radius * 0.6 }]}
      >
        <Text style={[{ color: chosen ? theme.colors.text : theme.colors.textMuted, fontSize: theme.fontSize }, fontStyle(theme)]}>{chosen ? say(chosen) : field.placeholder ?? labels.pickDate}</Text>
        <Text style={{ color: theme.colors.textMuted, fontSize: 12 }}>{open ? '▲' : '▼'}</Text>
      </Pressable>
      {open ? (
        <View style={styles.calendar}>
          <View style={styles.monthRow}>
            <MonthArrow glyph="‹" label={labels.previousMonth} disabled={!canGoBack} onPress={() => move(-1)} />
            <Text accessibilityLiveRegion="polite" style={[{ color: theme.colors.text, fontSize: theme.fontSize * 0.95 }, fontStyle(theme, 'bold')]}>
              {formatMonthLabel(labels, labels.months[month.m]!, month.y)}
            </Text>
            <MonthArrow glyph="›" label={labels.nextMonth} disabled={!canGoOn} onPress={() => move(1)} />
          </View>
          <View style={styles.week} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            {Array.from({ length: 7 }, (_, i) => (
              <Text key={i} style={[styles.weekday, { color: theme.colors.textMuted, fontSize: theme.fontSize * 0.75 }, fontStyle(theme)]}>
                {labels.weekdays[(i + firstWeekday) % 7]}
              </Text>
            ))}
          </View>
          {Array.from({ length: cells.length / 7 }, (_, w) => (
            <View key={w} style={styles.week}>
              {cells.slice(w * 7, w * 7 + 7).map((day, i) => {
                if (!day) return <View key={i} style={styles.day} />;
                const key = toKey(month.y, month.m, day);
                const off = (!!min && key < min) || (!!max && key > max);
                const selected = key === chosen;
                return (
                  <Pressable
                    key={i}
                    accessibilityRole="button"
                    accessibilityLabel={say(key)}
                    accessibilityState={{ selected, disabled: off }}
                    disabled={off}
                    onPress={() => {
                      onChange(key);
                      setOpen(false);
                    }}
                    style={({ pressed }) => [
                      styles.day,
                      {
                        backgroundColor: selected ? theme.colors.accent : pressed ? withAlpha(theme.colors.accent, 0.15) : 'transparent',
                        borderColor: key === today ? theme.colors.accent : 'transparent',
                        opacity: off ? 0.3 : 1,
                      },
                    ]}
                  >
                    <Text style={[{ color: selected ? readableOn(theme.colors.accent) : theme.colors.text, fontSize: theme.fontSize * 0.9 }, fontStyle(theme)]}>{day}</Text>
                  </Pressable>
                );
              })}
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function MonthArrow({ glyph, label, disabled, onPress }: { glyph: string; label: string; disabled: boolean; onPress: () => void }) {
  const theme = useChatTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={[styles.arrow, { opacity: disabled ? 0.25 : 1 }]}>
      <Text style={{ color: theme.colors.text, fontSize: 22, fontWeight: '600' }}>{glyph}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: StyleSheet.hairlineWidth, padding: 14, gap: 14, marginTop: 10, maxWidth: 440 },
  field: { gap: 6 },
  input: { borderWidth: 1, paddingHorizontal: 12, paddingVertical: 10, minHeight: 44 },
  multiline: { minHeight: 76, textAlignVertical: 'top' },
  dateButton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { borderWidth: 1, paddingHorizontal: 14, minHeight: 40, justifyContent: 'center' },
  submit: { minHeight: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 18 },
  calendar: { marginTop: 8 },
  monthRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 },
  arrow: { width: 44, height: 40, alignItems: 'center', justifyContent: 'center' },
  week: { flexDirection: 'row' },
  weekday: { flex: 1, textAlign: 'center', paddingVertical: 4 },
  day: { flex: 1, height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 10, borderWidth: 1, borderColor: 'transparent' },
});
