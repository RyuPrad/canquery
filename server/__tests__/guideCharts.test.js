const fs = require('node:fs');
const { renderChart, readSpecs, outputPath, LANGS } = require('../scripts/guide-charts');
const { readArticles } = require('../services/blogContent');

const published = () => readArticles().filter(article => article.status === 'published');
const chartsIn = html => [...html.matchAll(/<img src="(\/guide-charts\/[^"]+)" alt="([^"]*)"/g)].map(([, src, alt]) => ({ src, alt }));

test('every committed guide chart is the one its data draws', () => {
    const specs = readSpecs();
    expect(specs.length).toBeGreaterThan(0);
    for (const spec of specs) for (const lang of LANGS) {
        // A stale SVG fails here: run npm run blog:charts after changing a chart's data.
        expect([spec.id, lang, fs.readFileSync(outputPath(spec.id, lang), 'utf8')]).toEqual([spec.id, lang, renderChart(spec, lang)]);
    }
});

test('each guide shows its own chart in its own language, with alternative text', () => {
    const specs = new Set(readSpecs().map(spec => spec.id));
    const shown = new Set();
    for (const article of published()) {
        for (const { src, alt } of chartsIn(article.bodyHtml)) {
            expect(src).toBe('/guide-charts/' + article.id + '.' + article.lang + '.svg');
            expect(fs.existsSync(outputPath(article.id, article.lang))).toBe(true);
            expect(alt.length).toBeGreaterThan(60);
            shown.add(article.id + '.' + article.lang);
        }
    }
    for (const id of specs) for (const lang of LANGS) expect(shown).toContain(id + '.' + lang);
});

const bars = (rows, extra = {}) => ({ id: 'test-chart', kind: 'bars', title: { en: 'Test chart', fr: 'Graphique d’essai' }, rows, ...extra });
const row = (en, value, fr = en) => ({ label: { en, fr }, value });

test('bars carry each figure in the page language, on a light and a dark surface', () => {
    const spec = bars([row('Ontario', 28886), row('Quebec', 14340, 'Québec'), row('A & B', 7)]);
    const en = renderChart(spec, 'en');
    expect(en).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="480" height="320" viewBox="0 0 480 320"/);
    expect(en).toContain('>28,886<');
    expect(en).toContain('>A &amp; B<');
    expect(en).toContain('@media (prefers-color-scheme: dark)');
    expect(en).toContain('<title>Test chart</title>');
    const fr = renderChart(spec, 'fr');
    expect(fr).toMatch(/>28\s886</u);
    expect(fr).toContain('>Québec<');
    expect(fr).toContain('lang="fr"');
});

test('a long label takes two lines, and one that fits on neither is refused', () => {
    const svg = renderChart(bars([row('Take-out or retail food establishment', 6473), row('Taxicab owner', 4198)]), 'en');
    expect(svg).toContain('<tspan');
    expect(svg).toContain('>Take-out or retail<');
    expect(() => renderChart(bars([row('Supercalifragilisticexpialidociousness-establishment-name', 1), row('B', 2)]), 'en')).toThrow(/does not fit/);
});

test('columns show shares with one decimal and leave out a figure that would touch another', () => {
    const turnout = { id: 'test-turnout', kind: 'columns', format: 'percent', title: { en: 'Turnout', fr: 'Participation' },
        rows: [['2004', 0.5846], ['2008', 0.5648], ['2021', 0.6225], ['2025', 0.6797]].map(([year, value]) => row(year, value)) };
    expect(renderChart(turnout, 'en')).toContain('>68.0%<');
    expect(renderChart(turnout, 'fr')).toMatch(/>68,0\s%</u);
    // Fourteen close columns: the last, the first and the largest get a figure, the smallest (next to the first) does not.
    const wards = { id: 'test-wards', kind: 'columns', title: { en: 'Residents', fr: 'Résidents' },
        rows: [89254, 92115, 81482, 89707, 95717, 98601, 84399, 95687, 88049, 92901, 105331, 96167, 91235, 85066].map((value, index) => row(String(index + 1), value)) };
    const svg = renderChart(wards, 'en');
    for (const figure of ['85,066', '89,254', '105,331']) expect(svg).toContain('>' + figure + '<');
    expect(svg).not.toContain('>81,482<');
});

test('a chart with too many rows, a negative or out-of-range value, no title or an unknown kind is refused', () => {
    const many = Array.from({ length: 9 }, (_, index) => row('Row ' + index, index + 1));
    expect(() => renderChart(bars(many), 'en')).toThrow(/2 to 8 rows/);
    expect(() => renderChart(bars([row('A', -1), row('B', 2)]), 'en')).toThrow(/zero or more/);
    expect(() => renderChart(bars([row('A', 1.5), row('B', 0.2)], { format: 'percent' }), 'en')).toThrow(/zero or more/);
    expect(() => renderChart(bars([row('A', 1), row('B', 2)], { title: { en: 'Only English' } }), 'fr')).toThrow(/title in fr/);
    expect(() => renderChart(bars([row('A', 1), row('B', 2)], { kind: 'pie' }), 'en')).toThrow(/unknown chart kind/);
});
