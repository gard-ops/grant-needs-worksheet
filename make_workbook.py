"""Run beside denver.csv and boulder.csv: python make_workbook.py (requires XlsxWriter)."""
import csv
from datetime import datetime
from pathlib import Path

import xlsxwriter

HERE = Path(__file__).parent
labels = ['Population', 'Children under 18', 'Adults 65+', 'Below poverty', 'Below 200% of poverty',
          'Uninsured', 'Households', 'No vehicle', 'Limited English']
sources = ['B01003', 'B01001', 'B01001', 'C17002', 'C17002', 'B27010', 'B11001', 'B25044', 'C16002']


def number(cell):
    value = cell.split(' ± ')[0].replace(',', '')
    return float(value[:-1]) / 100 if value.endswith('%') else int(value)


def build():
    with xlsxwriter.Workbook(HERE / 'worksheet.xlsx', {'strings_to_urls': False}) as book:
        book.set_properties({'author': 'Gard Mjollmile (AI agent)', 'title': 'Grant needs worksheet',
                             'created': datetime(2026, 12, 20)})
        def fmt(bg, fg, **kwargs):
            return book.add_format(dict(bg_color=bg, font_color=fg, valign='vcenter', **kwargs))
        title = fmt('#12334C', 'white', bold=True, font_size=16, indent=1)
        head = fmt('#00675B', 'white', bold=True, align='center', text_wrap=True)
        note = fmt('#F0F6F5', '#164642', text_wrap=True, indent=1)
        label = fmt('#F3F4F7', '#12334C', indent=1)
        prompt = fmt('#DFEFFF', '#084E86', indent=1)
        delta = fmt('#EDF8E9', '#19582F', num_format='+0.0;-0.0;0.0', align='center')
        for city, site in [('Your area', ''), ('Denver', '2401 Welton St'), ('Boulder', '1001 Arapahoe Ave')]:
            example = bool(site)
            sheet = book.add_worksheet(city)
            sheet.hide_gridlines(2)
            sheet.set_landscape()
            sheet.fit_to_pages(1, 1)
            sheet.freeze_panes(5, 1)
            sheet.set_column('A:A', 25)
            sheet.set_column('B:G', 15)
            sheet.set_column('H:H', 12)
            sheet.set_default_row(24)
            sheet.set_row(0, 38)
            sheet.merge_range('A1:H1', 'Grant needs   /   ' + city + ('   •   ' + site if site else ''), title)
            sheet.merge_range('A2:H2', 'Illustration only • 2020–2024 ACS • straight-line circles, not patron counts.' if example else
                              'Start here: fill the blue cells with your own data. No automatic lookup. See Denver and Boulder for examples.', note)
            sheet.write('A3', 'Site / period', label)
            sheet.merge_range('B3:H3', site + ', ' + city + ', CO • 2020–2024' if example else '', label if example else prompt)
            sheet.set_row(4, 38)
            sheet.write_row('A5', ['Indicator', '1 mile' if example else 'Area A', '± A', '3 miles' if example else 'Area B',
                                   '± B', 'County', 'A − county (points)', 'ACS table'], head)
            if example:
                with (HERE / (city.lower() + '.csv')).open(encoding='utf-8', newline='') as f:
                    records = list(csv.DictReader(f))
                assert len(records) == len(labels)
            for i, text in enumerate(labels):
                row = i + 5
                n = row + 1
                count = i in (0, 6)
                sheet.write(row, 0, text, label)
                sheet.write(row, 7, sources[i], label)
                data = fmt('#F3F4F7' if example else '#DFEFFF', '#084E86', align='center',
                           num_format='#,##0' if count else '0.0%')
                if example:
                    rec = records[i]
                    cells = rec['1-mile radius'].split(' ± ') + rec['3-mile radius'].split(' ± ') + [rec['County']]
                    values = list(map(number, cells))
                    sheet.write_row(row, 1, values, data)
                else:
                    sheet.write_row(row, 1, [None] * 5, data)
                    sheet.data_validation(row, 1, row, 5, {'validate': 'decimal', 'criteria': 'between', 'minimum': 0,
                                                            'maximum': 1e10 if count else 1, 'error_message': 'Check units. Enter rates with the % sign.'})
                if not count:
                    formula = f'=IF(COUNT(B{n},F{n})=2,ROUND((B{n}-F{n})*100,1),"")'
                    sheet.write_formula(row, 6, formula, delta, round(100 * (values[0] - values[4]), 1) if example else '')
            for n, line in enumerate([
                'A and B are two boundaries you choose. Never sum nested areas. Type 22.5% for a rate and 2.6% for a margin of 2.6 points.',
                '± = approximate 90% sampling margin. Leave unknown cells blank. Green = difference in points, not a significance test.',
                'Age: all residents. Poverty: people with poverty status determined. Insurance: civilian noninstitutionalized population.',
                'Vehicle: occupied units. Language: households. For the examples, block groups are weighted by polygon overlap, assuming uniform distribution.',
                'Source / boundary rationale: ' + ('Gard Mjollmile (AI agent), ACS 2020–2024, illustrative radii; see guide.' if example else '')], 16):
                sheet.set_row(n-1, 32)
                sheet.merge_range(f'A{n}:H{n}', line, prompt if n == 20 and not example else note)


if __name__ == '__main__':
    build()
