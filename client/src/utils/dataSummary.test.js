import { describe, expect, test } from 'vitest';
import { STRINGS } from '../i18n.jsx';
import fixtures from './dataSummary.fixtures.json';
import { chartAxisHeading, columnsCaption, isDataSummary, periodText, roleText, summaryChart, summarySentences, typeText, uniformType } from './dataSummary.js';

const translate = (lang) => (key) => (Object.prototype.hasOwnProperty.call(STRINGS[lang], key) ? STRINGS[lang][key] : key);
const en = translate('en');
const fr = translate('fr');
const group = (value) => new Intl.NumberFormat('fr-CA').format(value);

describe('the words of a summary', () => {
  test.each(fixtures.map((fixture) => [fixture.name, fixture]))('says what the server says, in English: %s', (_name, fixture) => {
    expect(summarySentences(fixture.summary, en, 'en')).toEqual(fixture.en);
  });

  test('says the same in French, with French numbers', () => {
    const [live, , copy, year, open] = fixtures.map((fixture) => fixture.summary);
    expect(summarySentences(live, fr, 'fr')).toEqual([
      'Quand CanQuery l’a lue le 2026-12-05, la table en direct de l’éditeur comptait ' + group(13456) + ' lignes et 12 colonnes.',
      'Selon l’éditeur, les données couvrent la période de 2011 à 2025.',
      'Fréquence de mise à jour indiquée par l’éditeur : annuelle.',
    ]);
    expect(summarySentences(copy, fr, 'fr').slice(0, 3)).toEqual([
      'La copie de ce fichier préparée par CanQuery compte 1 ligne et 3 colonnes.',
      'CanQuery l’a préparée le 2026-10-01.',
      'CanQuery la lit comme une table d’enregistrements, un par ligne.',
    ]);
    expect(periodText(year.coverage, fr)).toBe('l’année 2024');
    expect(periodText(open.coverage, fr)).toBe('la période à partir de 2011');
  });

  test('names columns, types and roles, and picks the chart of the page\'s language', () => {
    const table = { columns: [{ id: 'a' }, { id: 'b' }], columns_total: 45, charts: { en: { id: 'en' }, fr: null } };
    expect(columnsCaption(table, en, 'en')).toBe('The first 2 of its 45 columns');
    expect(columnsCaption({ ...table, columns_total: 2 }, fr, 'fr')).toBe('Ses colonnes');
    expect([typeText('datetime', en), typeText(null, fr), typeText('weird', en)]).toEqual(['Date and time', 'Non enregistré', 'Not recorded']);
    expect([roleText('measure', fr), roleText('mystery', en), roleText(null, en)]).toEqual(['Nombres', null, null]);
    // A French page shows the French chart, else the English one worded in French; an English page only
    // the English chart, as the server's HTML does.
    expect(summaryChart(table, 'fr')).toEqual({ id: 'en' });
    expect(summaryChart({ ...table, charts: { en: { id: 'en' }, fr: { id: 'fr' } } }, 'fr')).toEqual({ id: 'fr' });
    expect(summaryChart({ charts: { en: null, fr: { id: 'fr' } } }, 'en')).toBeNull();
    expect(summaryChart({ charts: null }, 'en')).toBeNull();
    expect(chartAxisHeading({ x: { type: 'time', label: null } }, fr)).toBe('Période');
    expect(chartAxisHeading({ x: { type: 'category', label: 'ward_name' } }, en)).toBe('Ward name');
  });

  test('names a type once when every listed column has it, as the server does', () => {
    const table = { columns: [{ id: 'a', type: 'text' }, { id: 'b', type: 'text' }], columns_total: 30 };
    expect(uniformType(table)).toBe('text');
    expect(columnsCaption(table, en, 'en')).toBe('The first 2 of its 30 columns, all recorded as text');
    expect(columnsCaption({ ...table, columns_total: 2 }, fr, 'fr')).toBe('Ses colonnes, toutes de type texte');
    expect(columnsCaption({ columns: [{ type: 'boolean' }], columns_total: 1 }, fr, 'fr')).toBe('Ses colonnes, toutes de type booléen');
    expect(uniformType({ columns: [{ type: 'text' }, { type: 'date' }] })).toBeNull();
    expect(uniformType({ columns: [{ type: null }] })).toBeNull();
  });

  test('accepts what the server sends and nothing else', () => {
    for (const fixture of fixtures) expect(isDataSummary(fixture.summary)).toBe(true);
    const [live] = fixtures.map((fixture) => fixture.summary);
    for (const broken of [null, [], { ...live, version: 2 }, { ...live, resource: null }, { ...live, table: { ...live.table, rows: -1 } },
      { ...live, table: { ...live.table, columns: [{ id: 'a' }] } }, { ...live, table: { ...live.table, preview: [[1]] } },
      { ...live, table: { ...live.table, charts: { en: { id: 'x' } } } }, { ...live, coverage: { start: '2011' } },
      { version: 1, resource: null, table: null, coverage: null, frequency: null }]) {
      expect(isDataSummary(broken)).toBe(false);
    }
  });
});
