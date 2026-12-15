import React, { useMemo, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useChatLabels } from '../labels';
import { fontStyle, useChatTheme, withAlpha } from '../theme';
import { CHART_COLORS } from './colors';
import { chartTicks, formatChartValue, pieParts, type ChartSpec } from './spec';

export type ChartProps = {
  spec: ChartSpec;
  /** Series colors, used in order. Default: a set that stays distinct for color-blind readers. */
  colors?: readonly string[];
  style?: StyleProp<ViewStyle>;
};

const PLOT_HEIGHT = 168;
const X_LABELS = 20;

const isDark = (hex: string) => {
  const m = /^#([0-9a-f]{6})/i.exec(hex);
  if (!m) return false;
  const n = parseInt(m[1]!, 16);
  return ((n >> 16) & 255) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114 < 140;
};

/** Roughly how wide text will be, to lay out labels before they are measured. */
const textWidth = (s: string, size: number) => {
  let units = 0;
  for (const char of s) units += /[ᄀ-ￜ]/.test(char) ? 1 : /[.,:;'il|! ]/.test(char) ? 0.32 : 0.6;
  return units * size;
};

/**
 * A bar, line or pie chart drawn with plain views (no SVG library needed). Tap a bar, a point in
 * time or a legend row to read its values; the ▦ button shows the same numbers as a table.
 */
export function Chart({ spec, colors: palette, style }: ChartProps) {
  const theme = useChatTheme();
  const labels = useChatLabels();
  const { colors } = theme;
  const [selected, setSelected] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const [width, setWidth] = useState(0);
  const series = palette ?? (isDark(colors.background) ? CHART_COLORS.dark : CHART_COLORS.light);
  const parts = useMemo(() => (spec.type === 'pie' ? pieParts(spec, labels.chartOther) : []), [spec, labels]);
  const small = theme.fontSize * 0.75;

  const summary = [
    spec.title ?? labels.chart,
    ...spec.labels
      .slice(0, 12)
      .map((l, i) => `${l}: ${spec.series.map((s) => `${s.name ? `${s.name} ` : ''}${formatChartValue(s.values[i] ?? null, spec.unit)}`).join(', ')}`),
  ].join('. ');

  const pick = (i: number) => setSelected((current) => (current === i ? null : i));
  const many = spec.series.length > 1;
  const inner = Math.max(0, width - 24);

  return (
    <View
      style={[styles.card, { borderColor: colors.border, backgroundColor: colors.background, borderRadius: theme.radius * 0.7 }, style]}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
    >
      <View style={styles.top}>
        <View style={styles.start}>
          <Text accessibilityRole="header" style={[{ color: colors.text, fontSize: theme.fontSize * 0.95 }, fontStyle(theme, 'bold')]}>
            {spec.title ?? labels.chart}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={table ? labels.showChart : labels.showTable}
          hitSlop={10}
          onPress={() => setTable((t) => !t)}
          style={({ pressed }) => [styles.toggle, { backgroundColor: table ? colors.inputBackground : 'transparent', opacity: pressed ? 0.6 : 1 }]}
        >
          <Text style={{ color: colors.textMuted, fontSize: 15 }}>{table ? '◔' : '▦'}</Text>
        </Pressable>
      </View>

      {table ? (
        <DataTable spec={spec} />
      ) : (
        <View accessible={false}>
          {/* One readable description instead of dozens of bars. */}
          <View accessible accessibilityRole="image" accessibilityLabel={summary} style={styles.srOnly} />
          {many ? <Legend names={spec.series.map((s) => s.name)} colors={series} size={small} line={spec.type === 'line'} /> : null}
          {inner <= 0 ? (
            <View style={{ height: PLOT_HEIGHT + X_LABELS }} />
          ) : spec.type === 'pie' ? (
            <Pie spec={spec} parts={parts} colors={series} width={inner} selected={selected} onSelect={pick} />
          ) : (
            <Plot spec={spec} colors={many ? series : [palette?.[0] ?? colors.accent]} width={inner} selected={selected} onSelect={pick} onHover={setSelected} />
          )}
        </View>
      )}
    </View>
  );
}

function Legend({ names, colors, size, line }: { names: string[]; colors: readonly string[]; size: number; line: boolean }) {
  const theme = useChatTheme();
  return (
    <View style={styles.legend}>
      {names.map((name, i) => (
        <View key={i} style={styles.legendItem}>
          <View style={[line ? styles.lineKey : styles.swatch, { backgroundColor: colors[i] }]} />
          <Text style={[{ color: theme.colors.textMuted, fontSize: size }, fontStyle(theme)]}>{name}</Text>
        </View>
      ))}
    </View>
  );
}

/** The selected column's values. Keeps its height so the chart doesn't jump. */
function Readout({ spec, index, colors, size }: { spec: ChartSpec; index: number | null; colors: readonly string[]; size: number }) {
  const theme = useChatTheme();
  const many = spec.series.length > 1;
  return (
    <View accessibilityLiveRegion="polite" style={[styles.readout, { minHeight: size * 1.5 }]}>
      {index !== null && spec.labels[index] !== undefined ? (
        <>
          <Text style={[{ color: theme.colors.textMuted, fontSize: size }, fontStyle(theme)]}>{spec.labels[index]}</Text>
          {spec.series.map((s, i) => (
            <View key={i} style={styles.legendItem}>
              {many ? <View style={[styles.swatch, { backgroundColor: colors[i] }]} /> : null}
              <Text style={[{ color: theme.colors.text, fontSize: size }, fontStyle(theme, 'bold')]}>{formatChartValue(s.values[index] ?? null, spec.unit)}</Text>
            </View>
          ))}
        </>
      ) : null}
    </View>
  );
}

type PlotProps = {
  spec: ChartSpec;
  colors: readonly string[];
  width: number;
  selected: number | null;
  onSelect: (index: number) => void;
  onHover: (index: number | null) => void;
};

function Plot(props: PlotProps) {
  const { spec, width } = props;
  const theme = useChatTheme();
  const size = theme.fontSize * 0.68;
  const values = spec.series.flatMap((s) => s.values).filter((v): v is number => v !== null);
  const ticks = chartTicks(values, spec.type === 'bar');
  const tickText = ticks.map((t) => formatChartValue(t, spec.unit, { compact: true }));
  const axis = Math.ceil(Math.max(...tickText.map((t) => textWidth(t, size)))) + 8;
  const plotWidth = width - axis;
  const band = plotWidth / spec.labels.length;
  const widest = Math.max(...spec.labels.map((l) => textWidth(l, size)));
  // Long category names read better beside lying bars than cut off under standing ones.
  if (spec.type === 'bar' && (widest > band - 3 || (spec.series.length * 5 + 4 > band))) return <LyingBars {...props} size={size} />;

  const min = ticks[0]!;
  const max = ticks[ticks.length - 1]!;
  const y = (v: number) => PLOT_HEIGHT - ((v - min) / (max - min)) * PLOT_HEIGHT;
  const every = Math.max(1, Math.ceil((widest + 8) / band));
  const { colors } = theme;

  return (
    <>
      <Readout spec={spec} index={props.selected} colors={props.colors} size={theme.fontSize * 0.75} />
      {/* Charts read left to right in every language. */}
      <View style={[styles.plotRow, { direction: 'ltr' }]} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        <View style={{ width: axis, height: PLOT_HEIGHT + X_LABELS + 6 }}>
          {ticks.map((t, i) => (
            <Text key={t} numberOfLines={1} maxFontSizeMultiplier={1.2} style={[styles.tick, { top: y(t) - size * 0.7 + 6, width: axis - 6, color: colors.textMuted, fontSize: size, lineHeight: size * 1.4 }, fontStyle(theme)]}>
              {tickText[i]}
            </Text>
          ))}
        </View>
        <View style={{ width: plotWidth, height: PLOT_HEIGHT + X_LABELS + 6, paddingTop: 6 }}>
          <View style={{ height: PLOT_HEIGHT }}>
            {ticks.map((t) => (
              <View key={t} style={[styles.grid, { top: y(t), backgroundColor: t === 0 ? withAlpha(colors.textMuted, 0.55) : colors.border }]} />
            ))}
            {spec.type === 'bar' ? <Columns {...props} band={band} y={y} /> : <Lines {...props} band={band} y={y} />}
            {/* Each column of the chart is one large tap target. */}
            <View style={[StyleSheet.absoluteFill, styles.row]}>
              {spec.labels.map((_, i) => (
                <Pressable
                  key={i}
                  style={{ flex: 1 }}
                  onPress={() => props.onSelect(i)}
                  onHoverIn={Platform.OS === 'web' ? () => props.onHover(i) : undefined}
                  onHoverOut={Platform.OS === 'web' ? () => props.onHover(null) : undefined}
                />
              ))}
            </View>
          </View>
          <View style={{ height: X_LABELS }}>
            {spec.labels.map((label, i) => {
              if (i % every !== 0) return null;
              const w = Math.max(band, widest + 8);
              const left = Math.min(Math.max(0, band * (i + 0.5) - w / 2), plotWidth - w);
              return (
                <Text
                  key={i}
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.2}
                  style={[styles.xLabel, { left, width: w, color: i === props.selected ? colors.text : colors.textMuted, fontSize: size }, fontStyle(theme, i === props.selected ? 'bold' : undefined)]}
                >
                  {label}
                </Text>
              );
            })}
          </View>
        </View>
      </View>
    </>
  );
}

function Columns({ spec, colors, selected, band, y }: PlotProps & { band: number; y: (v: number) => number }) {
  const n = spec.series.length;
  const bar = Math.max(3, Math.min(24, (band * 0.72 - (n - 1) * 2) / n));
  const groupWidth = bar * n + (n - 1) * 2;
  const zero = y(0);
  return (
    <>
      {spec.labels.map((_, i) =>
        spec.series.map((s, k) => {
          const v = s.values[i];
          if (v === null || v === undefined) return null;
          const top = Math.min(y(v), zero);
          const height = Math.max(v === 0 ? 0 : 1, Math.abs(y(v) - zero));
          const r = Math.min(4, height, bar / 2);
          return (
            <View
              key={`${i}-${k}`}
              style={{
                position: 'absolute',
                left: band * (i + 0.5) - groupWidth / 2 + k * (bar + 2),
                top,
                width: bar,
                height,
                backgroundColor: colors[k],
                opacity: selected === null || selected === i ? 1 : 0.35,
                ...(v < 0 ? { borderBottomLeftRadius: r, borderBottomRightRadius: r } : { borderTopLeftRadius: r, borderTopRightRadius: r }),
              }}
            />
          );
        }),
      )}
    </>
  );
}

function Lines({ spec, colors, selected, band, y }: PlotProps & { band: number; y: (v: number) => number }) {
  const theme = useChatTheme();
  const surface = theme.colors.background;
  const x = (i: number) => band * (i + 0.5);
  return (
    <>
      {selected !== null ? <View style={[styles.crosshair, { left: x(selected) - 0.5, backgroundColor: withAlpha(theme.colors.textMuted, 0.6) }]} /> : null}
      {spec.series.map((s, k) => {
        const color = colors[k];
        const points = s.values.map((v, i) => (v === null ? null : { x: x(i), y: y(v), i }));
        const lastPoint = [...points].reverse().find((p) => p !== null);
        return (
          <React.Fragment key={k}>
            {points.map((p, i) => {
              const next = points[i + 1];
              if (!p || !next) return null;
              const length = Math.hypot(next.x - p.x, next.y - p.y);
              const angle = Math.atan2(next.y - p.y, next.x - p.x);
              return (
                <View
                  key={`s${i}`}
                  // A little longer than the gap, with round ends, so the joins look smooth.
                  style={{
                    position: 'absolute',
                    left: (p.x + next.x) / 2 - (length + 2) / 2,
                    top: (p.y + next.y) / 2 - 1,
                    width: length + 2,
                    height: 2,
                    borderRadius: 1,
                    backgroundColor: color,
                    transform: [{ rotate: `${angle}rad` }],
                  }}
                />
              );
            })}
            {points.map((p, i) => {
              if (!p) return null;
              const alone = !points[i - 1] && !points[i + 1];
              if (p !== lastPoint && p.i !== selected && !alone) return null;
              return <View key={`d${i}`} style={[styles.dot, { left: p.x - 6, top: p.y - 6, backgroundColor: color, borderColor: surface }]} />;
            })}
          </React.Fragment>
        );
      })}
    </>
  );
}

/** Horizontal bars with the name above and the value at the end. */
function LyingBars({ spec, colors, width, selected, onSelect, size }: PlotProps & { size: number }) {
  const theme = useChatTheme();
  const values = spec.series.flatMap((s) => s.values).filter((v): v is number => v !== null);
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values);
  const valueSpace = Math.ceil(Math.max(...values.map((v) => textWidth(formatChartValue(v, spec.unit), size * 1.08)))) + 10;
  const track = Math.max(40, width - valueSpace);
  const scale = track / (max - min || 1);
  const zero = -min * scale;
  return (
    <View style={[styles.lying, { direction: 'ltr' }]} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      {spec.labels.map((label, i) => (
        <Pressable key={i} onPress={() => onSelect(i)} style={{ opacity: selected === null || selected === i ? 1 : 0.4 }}>
          <Text numberOfLines={2} style={[{ color: theme.colors.text, fontSize: size * 1.1, marginBottom: 3 }, fontStyle(theme)]}>
            {label}
          </Text>
          {spec.series.map((s, k) => {
            const v = s.values[i] ?? null;
            const length = v === null ? 0 : Math.max(v === 0 ? 0 : 2, Math.abs(v) * scale);
            const start = v !== null && v < 0 ? zero - length : zero;
            return (
              <View key={k} style={styles.lyingRow}>
                <View
                  style={[
                    { marginLeft: start, width: length, height: spec.series.length > 1 ? 10 : 14, backgroundColor: colors[k] },
                    v !== null && v < 0 ? styles.roundLeft : styles.roundRight,
                  ]}
                />
                <Text numberOfLines={1} style={[{ color: theme.colors.textMuted, fontSize: size * 1.08, marginLeft: 6 }, fontStyle(theme)]}>
                  {formatChartValue(v, spec.unit)}
                </Text>
              </View>
            );
          })}
        </Pressable>
      ))}
    </View>
  );
}

function Pie({
  spec,
  parts,
  colors,
  width,
  selected,
  onSelect,
}: {
  spec: ChartSpec;
  parts: ReturnType<typeof pieParts>;
  colors: readonly string[];
  width: number;
  selected: number | null;
  onSelect: (index: number) => void;
}) {
  const theme = useChatTheme();
  const labels = useChatLabels();
  const surface = theme.colors.background;
  const beside = width >= 300;
  const d = beside ? 132 : 150;
  const size = theme.fontSize * 0.8;
  const color = (i: number) => (parts[i]!.other ? withAlpha(theme.colors.textMuted, 0.7) : colors[i % colors.length]!);
  const ends: number[] = [];
  parts.reduce((sum, p) => {
    ends.push(sum + p.share * 360);
    return sum + p.share * 360;
  }, 0);
  const total = parts.reduce((sum, p) => sum + p.value, 0);
  const focus = selected !== null ? parts[selected] : undefined;
  const percent = (share: number) => (share > 0 && share < 0.01 ? '<1%' : `${Math.round(share * 100)}%`);

  return (
    <View style={[styles.pie, beside && styles.pieBeside]}>
      <View style={{ width: d, height: d, direction: 'ltr' }} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        {/* Painted from the last part to the first, each from 12 o'clock to where it ends. */}
        {parts.map((_, i) => parts.length - 1 - i).map((i) => (
          <Sector key={i} d={d} angle={ends[i]!} color={color(i)} faded={selected !== null && selected !== i ? surface : undefined} />
        ))}
        {parts.length > 1
          ? ends.map((end, i) => (
              <View key={i} pointerEvents="none" style={[StyleSheet.absoluteFill, { transform: [{ rotate: `${end}deg` }] }]}>
                <View style={{ position: 'absolute', left: d / 2 - 1, top: 0, width: 2, height: d / 2, backgroundColor: surface }} />
              </View>
            ))
          : null}
        {/* Hides the thin fringe where the painted circles overlap. */}
        <View pointerEvents="none" style={{ position: 'absolute', top: -2, left: -2, right: -2, bottom: -2, borderRadius: d, borderWidth: 3, borderColor: surface }} />
        <View style={[styles.hole, { left: d * 0.2, top: d * 0.2, width: d * 0.6, height: d * 0.6, borderRadius: d, backgroundColor: surface }]}>
          <Text numberOfLines={1} adjustsFontSizeToFit style={[{ color: theme.colors.text, fontSize: theme.fontSize * 1.05 }, fontStyle(theme, 'bold')]}>
            {focus ? percent(focus.share) : formatChartValue(total, spec.unit, { compact: true })}
          </Text>
          <Text numberOfLines={1} style={[{ color: theme.colors.textMuted, fontSize: theme.fontSize * 0.68 }, fontStyle(theme)]}>
            {focus ? focus.label : labels.chartTotal}
          </Text>
        </View>
      </View>
      <View style={[styles.pieLegend, beside ? { flex: 1 } : { alignSelf: 'stretch' }]}>
        {parts.map((p, i) => (
          <Pressable
            key={i}
            accessibilityRole="button"
            accessibilityState={{ selected: selected === i }}
            accessibilityLabel={`${p.label}: ${formatChartValue(p.value, spec.unit)}, ${percent(p.share)}`}
            onPress={() => onSelect(i)}
            style={[styles.pieRow, { backgroundColor: selected === i ? theme.colors.inputBackground : 'transparent' }]}
          >
            <View style={[styles.swatch, { backgroundColor: color(i) }]} />
            <View style={styles.start}>
              <Text numberOfLines={2} style={[{ color: theme.colors.text, fontSize: size }, fontStyle(theme)]}>
                {p.label}
              </Text>
            </View>
            <Text style={[{ color: theme.colors.textMuted, fontSize: size }, fontStyle(theme)]}>{percent(p.share)}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

/** A slice from 12 o'clock to `angle`, made of two half circles turning inside clipped halves. */
function Sector({ d, angle, color, faded }: { d: number; angle: number; color: string; faded?: string }) {
  const r = d / 2;
  const half = (side: 'left' | 'right', turn: number) => (
    <View style={{ position: 'absolute', top: 0, left: side === 'right' ? r : 0, width: r, height: d, overflow: 'hidden' }}>
      <View style={{ position: 'absolute', top: 0, left: side === 'right' ? -r : 0, width: d, height: d, transform: [{ rotate: `${turn}deg` }] }}>
        <View
          style={[
            { position: 'absolute', top: 0, width: r, height: d, left: side === 'right' ? 0 : r, backgroundColor: color, overflow: 'hidden' },
            side === 'right' ? { borderTopLeftRadius: r, borderBottomLeftRadius: r } : { borderTopRightRadius: r, borderBottomRightRadius: r },
          ]}
        >
          {faded ? <View style={[StyleSheet.absoluteFill, { backgroundColor: withAlpha(faded, 0.65) }]} /> : null}
        </View>
      </View>
    </View>
  );
  return (
    <>
      {half('right', Math.min(angle, 180))}
      {angle > 180 ? half('left', angle - 180) : null}
    </>
  );
}

function DataTable({ spec }: { spec: ChartSpec }) {
  const theme = useChatTheme();
  const { colors } = theme;
  const size = theme.fontSize * 0.82;
  const many = spec.series.length > 1;
  const cell = (value: string, bold?: boolean, key?: React.Key) => (
    <View key={key} style={styles.cell}>
      <Text style={[{ color: bold ? colors.textMuted : colors.text, fontSize: size }, fontStyle(theme, bold ? 'bold' : undefined)]}>{value}</Text>
    </View>
  );
  return (
    <View>
      {many ? (
        <View style={[styles.tableRow, { borderBottomColor: colors.border }]}>
          <View style={styles.cellName} />
          {spec.series.map((s, i) => cell(s.name, true, i))}
        </View>
      ) : null}
      {spec.labels.map((label, i) => (
        <View key={i} accessible style={[styles.tableRow, { borderBottomColor: colors.border }]}>
          <View style={styles.cellName}>
            <Text style={[{ color: colors.text, fontSize: size }, fontStyle(theme)]}>{label}</Text>
          </View>
          {spec.series.map((s, k) => cell(formatChartValue(s.values[i] ?? null, spec.unit), false, k))}
        </View>
      ))}
    </View>
  );
}

/** Shown while the model is still writing the chart. */
export function ChartPlaceholder({ style }: { style?: StyleProp<ViewStyle> }) {
  const theme = useChatTheme();
  const labels = useChatLabels();
  const { colors } = theme;
  return (
    <View
      accessibilityLabel={labels.drawingChart}
      style={[styles.card, { borderColor: colors.border, backgroundColor: colors.background, borderRadius: theme.radius * 0.7 }, style]}
    >
      <View style={styles.placeholderBars}>
        {[0.45, 0.7, 0.35, 0.9, 0.6, 0.8].map((h, i) => (
          <View key={i} style={{ width: 18, height: 88 * h, borderTopLeftRadius: 4, borderTopRightRadius: 4, backgroundColor: colors.border }} />
        ))}
      </View>
      <Text style={[{ color: colors.textMuted, fontSize: theme.fontSize * 0.8, textAlign: 'center', marginTop: 10 }, fontStyle(theme)]}>{labels.drawingChart}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  // A fixed width with a limit, so a bubble with only a chart in it grows instead of shrinking around it.
  card: { borderWidth: StyleSheet.hairlineWidth, padding: 12, width: 560, maxWidth: '100%' },
  top: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginBottom: 4 },
  // Keeps text next to its color key, also for English labels in a right-to-left chat.
  start: { flex: 1, alignItems: 'flex-start' },
  toggle: { width: 28, height: 24, borderRadius: 6, alignItems: 'center', justifyContent: 'center' },
  srOnly: { position: 'absolute', width: 1, height: 1, overflow: 'hidden' },
  legend: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 14, rowGap: 4, marginBottom: 2 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  swatch: { width: 10, height: 10, borderRadius: 3 },
  lineKey: { width: 14, height: 2, borderRadius: 1 },
  readout: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 10, alignItems: 'center', marginBottom: 4 },
  row: { flexDirection: 'row' },
  plotRow: { flexDirection: 'row' },
  tick: { position: 'absolute', left: 0, textAlign: 'right' },
  grid: { position: 'absolute', left: 0, right: 0, height: StyleSheet.hairlineWidth },
  xLabel: { position: 'absolute', top: 5, textAlign: 'center' },
  crosshair: { position: 'absolute', top: 0, bottom: 0, width: 1 },
  dot: { position: 'absolute', width: 12, height: 12, borderRadius: 6, borderWidth: 2 },
  lying: { gap: 10, paddingTop: 2 },
  lyingRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 2 },
  roundRight: { borderTopRightRadius: 4, borderBottomRightRadius: 4 },
  roundLeft: { borderTopLeftRadius: 4, borderBottomLeftRadius: 4 },
  pie: { alignItems: 'center', gap: 12, paddingTop: 6 },
  pieBeside: { flexDirection: 'row' },
  hole: { position: 'absolute', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  pieLegend: { gap: 1 },
  pieRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 6, paddingVertical: 5, borderRadius: 6 },
  tableRow: { flexDirection: 'row', borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 7, gap: 8 },
  // Aligned by the box, so both edges stay straight in right-to-left chats too.
  cellName: { flex: 1.4, alignItems: 'flex-start' },
  cell: { flex: 1, alignItems: 'flex-end' },
  placeholderBars: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'center', gap: 10, height: 92 },
});
