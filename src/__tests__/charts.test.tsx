import React from 'react';
import { act, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Chart } from '../charts/Chart';
import { chartTicks, chartToMarkdown, CHART_INSTRUCTIONS, formatChartValue, parseChart, pieParts, replaceCharts } from '../charts/spec';
import { toSpeakableText } from '../markdown/plainText';
import { StreamingMarkdown } from '../markdown/StreamingMarkdown';
import { buildProviderRequest } from '../providers';
import { exportChat } from '../sessions/export';
import { derivePreview } from '../sessions/store';
import type { ChatMessage } from '../types';
import { render, unmountAll } from './helpers/chat';

afterEach(unmountAll);

const bar = { type: 'bar', title: 'Sales', unit: '$', labels: ['Jan', 'Feb'], series: [{ name: '2026', values: [1200, 900] }] };
const block = (spec: unknown) => '```chart\n' + JSON.stringify(spec) + '\n```';
const texts = (r: ReactTestRenderer) => r.root.findAll((n) => (n.type as unknown) === 'Text').map((n) => [n.props.children].flat(5).filter((c) => typeof c !== 'object').join(''));
const laidOut = async (r: ReactTestRenderer, width = 340) => {
  await act(async () => r.root.findAll((n) => (n.type as unknown) === 'View' && n.props.onLayout)[0]!.props.onLayout({ nativeEvent: { layout: { width } } }));
  return r;
};

describe('parseChart', () => {
  it('reads the documented form and common shortcuts', () => {
    expect(parseChart(JSON.stringify(bar))).toEqual(bar);
    expect(parseChart('{"type":"pie","labels":["a","b"],"values":[1,"2"]}')).toMatchObject({ type: 'pie', series: [{ name: '', values: [1, 2] }] });
    expect(parseChart('{"type":"doughnut","data":[{"label":"a","value":"1,200"},{"name":"b","value":"45%"}]}')).toMatchObject({ type: 'pie', labels: ['a', 'b'], series: [{ values: [1200, 45] }] });
    expect(parseChart('{"type":"line","labels":[2024,2025],"series":[{"data":[1,null]}]}')).toMatchObject({ labels: ['2024', '2025'], series: [{ values: [1, null] }] });
    // Shares of a whole can't be negative or have several series.
    expect(parseChart('{"type":"pie","labels":["a","b"],"values":[1,-2]}')!.type).toBe('bar');
    expect(parseChart('{"type":"pie","labels":["a"],"series":[{"values":[1]},{"values":[2]}]}')!.type).toBe('bar');
  });

  it('refuses what cannot be drawn', () => {
    for (const bad of ['', '{', 'null', '[]', '{"type":"radar","labels":["a"],"values":[1]}', '{"type":"bar","labels":["a","b"],"values":[1]}', '{"type":"bar","labels":["a"],"values":["x"]}', '{"type":"bar","labels":[],"series":[]}', '{"type":"bar","labels":["a"],"series":[null]}', JSON.stringify({ type: 'bar', labels: Array(61).fill('a'), values: Array(61).fill(1) })]) {
      expect(parseChart(bad), bad).toBeUndefined();
    }
  });

  it('reads the example it gives to models', () => {
    const example = /```chart\n([\s\S]*?)\n```/.exec(CHART_INSTRUCTIONS)![1]!;
    expect(parseChart(example)).toBeDefined();
  });
});

describe('numbers', () => {
  it('formats values with their unit', () => {
    expect([formatChartValue(1284), formatChartValue(12900, '$', { compact: true }), formatChartValue(-4.256, '%'), formatChartValue(1500000, '₹', { compact: true }), formatChartValue(3, 'km'), formatChartValue(null), formatChartValue(0.1 + 0.2), formatChartValue(999960, undefined, { compact: true })]).toEqual([
      '1,284', '$12.9K', '-4.26%', '₹1.5M', '3 km', '–', '0.3', '1M',
    ]);
  });
  it('picks clean axis steps that cover the data', () => {
    expect(chartTicks([120, 90, 140], true)).toEqual([0, 50, 100, 150]);
    expect(chartTicks([0.1, 0.3], true)).toEqual([0, 0.1, 0.2, 0.3]);
    for (const values of [[-30, 50], [1000000, 3], [5], [0], [-5], [0.001, 0.0042], [71.2, 71.9]]) {
      for (const zero of [true, false]) {
        const t = chartTicks(values, zero);
        expect(t[0]!, String(values)).toBeLessThanOrEqual(Math.min(...values));
        expect(t.at(-1)!, String(values)).toBeGreaterThanOrEqual(Math.max(...values));
        expect(t.length).toBeGreaterThan(1);
        expect(t.length).toBeLessThan(9);
      }
    }
  });
  it('adds up the small parts of a crowded pie', () => {
    const spec = parseChart(JSON.stringify({ type: 'pie', labels: 'abcdefghij'.split(''), values: [10, 1, 9, 8, 7, 6, 5, 4, 2, 3] }))!;
    const parts = pieParts(spec, 'Other');
    expect(parts).toHaveLength(8);
    expect(parts.at(-1)).toMatchObject({ label: 'Other', value: 6, other: true });
    expect(parts.reduce((s, p) => s + p.share, 0)).toBeCloseTo(1);
  });
});

describe('charts outside the chat bubble', () => {
  const reply = `Here you go:\n\n${block(bar)}\n\nJan was best.`;
  const message = { id: 'a', role: 'assistant', createdAt: 0, status: 'done', parts: [{ type: 'text', text: reply }] } as ChatMessage;
  it('become a table when copied or exported, and a title when read aloud', () => {
    const table = '|  | 2026 |\n| --- | --- |\n| Jan | $1,200 |\n| Feb | $900 |';
    expect(chartToMarkdown(parseChart(JSON.stringify(bar))!)).toBe(`**Sales**\n\n${table}`);
    expect(replaceCharts(reply)).toBe(`Here you go:\n\n**Sales**\n\n${table}\n\nJan was best.`);
    expect(exportChat([message])).toContain(table);
    expect(exportChat([message], { format: 'text' })).toContain('Jan, $1,200');
    expect(toSpeakableText(reply)).toBe('Here you go:\nSales.\nJan was best.');
    expect(derivePreview([message])).toBe('Here you go: 📊 Sales Jan was best.');
  });
  it('leaves other code and broken charts alone', () => {
    for (const s of ['```js\nchart()\n```', '```chart\nnot json\n```', '```chartjs\n{}\n```']) expect(replaceCharts(s)).toBe(s);
  });
});

describe('charts in a reply', () => {
  const md = (text: string, props: object = {}) => <StreamingMarkdown {...props}>{text}</StreamingMarkdown>;

  it('shows a placeholder while the block is being written, then the chart', async () => {
    const r = await render(md('```chart\n{"type":"bar","la', { streaming: true }));
    expect(texts(r)).toEqual(['Drawing chart…']);
    await act(async () => r.update(md(block(bar))));
    await laidOut(r);
    expect(texts(r)).toEqual(expect.arrayContaining(['Sales', 'Jan', 'Feb', '$0', '$500', '$1,500']));
    expect(r.root.findAllByProps({ accessibilityLabel: 'Sales. Jan: 2026 $1,200. Feb: 2026 $900' }).length).toBeGreaterThan(0);
  });

  it('shows broken charts as code, and all of them with charts={false}', async () => {
    const broken = await render(md('```chart\nnope\n```'));
    expect(texts(broken).join(' ')).toContain('nope');
    const off = await render(md(block(bar), { charts: false }));
    expect(texts(off).join(' ')).toContain('"type"');
  });

  it('can be drawn by the app', async () => {
    const draw = vi.fn(() => 'mine' as unknown as React.ReactNode);
    await render(md(block(bar), { charts: { render: draw } }));
    expect(draw).toHaveBeenCalledWith(bar);
  });

  it('reads values on tap and switches to a table', async () => {
    const spec = parseChart(JSON.stringify({ type: 'line', title: 'Temp', unit: '°C', labels: ['Mon', 'Tue'], series: [{ name: 'Goa', values: [31, 32] }, { name: 'Manali', values: [4, null] }] }))!;
    const r = await laidOut(await render(<Chart spec={spec} />));
    expect(texts(r)).toEqual(expect.arrayContaining(['Goa', 'Manali'])); // legend
    const columns = r.root.findAll((n) => (n.type as unknown) === 'Pressable' && !n.props.accessibilityRole);
    expect(columns).toHaveLength(2);
    await act(async () => columns[1]!.props.onPress());
    expect(texts(r)).toEqual(expect.arrayContaining(['32°C', '–']));
    await act(async () => r.root.findAllByProps({ accessibilityLabel: 'Show as table' })[0]!.props.onPress());
    expect(texts(r)).toEqual(expect.arrayContaining(['Mon', '31°C', '4°C']));
    expect(r.root.findAllByProps({ accessibilityLabel: 'Show chart' }).length).toBeGreaterThan(0);
  });

  it('lays long category names out as lying bars', async () => {
    const spec = parseChart(JSON.stringify({ type: 'bar', labels: ['Customer acquisition cost', 'Average order value'], values: [12, 48] }))!;
    const r = await laidOut(await render(<Chart spec={spec} />), 300);
    expect(texts(r)).toEqual(expect.arrayContaining(['Customer acquisition cost', '48']));
  });

  it('draws pies with shares and a total', async () => {
    const spec = parseChart('{"type":"pie","unit":"$","labels":["Rent","Food","Fun"],"values":[600,300,100]}')!;
    const r = await laidOut(await render(<Chart spec={spec} />));
    expect(texts(r)).toEqual(expect.arrayContaining(['Rent', '60%', '30%', '10%', '$1,000', 'Total']));
    await act(async () => r.root.findAllByProps({ accessibilityLabel: 'Food: $300, 30%' })[0]!.props.onPress());
    expect(texts(r).filter((t) => t === 'Food')).toHaveLength(2); // also in the middle
  });
});

describe('teaching the model', () => {
  it('adds the instructions only when asked, next to your own prompt', () => {
    const request = (charts?: boolean) => JSON.stringify(buildProviderRequest({ provider: 'openai', apiKey: 'k', model: 'm', system: 'Be nice.', charts }, [{ role: 'user', content: 'x' }]).body);
    expect(request(true)).toContain('```chart');
    expect(request(true)).toContain('Be nice.');
    expect(request()).not.toContain('chart');
  });
});
