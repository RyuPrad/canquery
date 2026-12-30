Winnipeg recorded **54 nominations for city council** for the October 28, 2026 election, up from 44 for the October 26, 2022 election. Nine wards had more nominations, four had fewer and two had the same number. Mynarski had the most in 2026, with six.

CanQuery counted rows marked `Nominated` in the City of Winnipeg’s [Municipal Election Candidates](https://data.winnipeg.ca/d/2mg6-4yyj) dataset on December 29, 2026. For names, vote totals and winners, see the City’s [official 2026 results](https://www.winnipeg.ca/city-governance/wards-elections/2026-election/official-results).

## How many candidates did each ward have?

Three wards tied for the largest increase. Elmwood-East Kildonan and Waverley West each went from two council nominations to five. St. Norbert-Seine River went from one to four. Charleswood-Tuxedo-Westwood saw the largest drop, from five to two.

| Council ward | 2022 | 2026 |
|---|---|---|
| Charleswood-Tuxedo-Westwood | 5 | 2 |
| Daniel McIntyre | 3 | 2 |
| Elmwood-East Kildonan | 2 | 5 |
| Fort Rouge-East Fort Garry | 2 | 4 |
| Mynarski | 5 | 6 |
| North Kildonan | 2 | 3 |
| Old Kildonan | 1 | 3 |
| Point Douglas | 3 | 2 |
| River Heights-Fort Garry | 3 | 3 |
| St. Boniface | 3 | 4 |
| St. James | 5 | 3 |
| St. Norbert-Seine River | 1 | 4 |
| St. Vital | 3 | 3 |
| Transcona | 4 | 5 |
| Waverley West | 2 | 5 |

The table matches wards by the name in the file. It does not check whether the same addresses fell inside each ward in both years.

## Why the 2026 file gives two different counts

The City lists 188 records for the 2026 election across all offices. Of those, 171 have the status `Nominated` and 17 have the status `Registered`. In River Heights-Fort Garry, for example, filtering by date, office and ward gives five rows. Only three carry the nomination status used here.

For the three offices combined, nominations rose from 161 to 171. The extra mayoral nomination and the drop of one school trustee nomination cancel each other out. The ten additional council nominations account for the entire increase.

![Winnipeg nominations in 2022 and 2026 rose from 11 to 12 for mayor and from 44 to 54 for councillor. School trustee nominations fell from 106 to 105.](/guide-charts/winnipeg-election-candidates.en.svg)

| Office and year | Nominations |
|---|---|
| Mayor 2022 | 11 |
| Mayor 2026 | 12 |
| Councillor 2022 | 44 |
| Councillor 2026 | 54 |
| School trustee 2022 | 106 |
| School trustee 2026 | 105 |

## Reproduce the counts in a spreadsheet

1. Open the City’s [five-column CSV](https://data.winnipeg.ca/resource/2mg6-4yyj.csv?$select=election_date,election_type,type,candidate_status,ward&$limit=5000) in a spreadsheet. This extract omits names and contact details. It returned 525 rows across three elections when checked.
2. Create a pivot table. Put `election_date` in Columns and keep the dates beginning with `2022-10-26` and `2026-10-28`. Leave `election_type` unfiltered. Selecting `General` would drop all the 2022 records because the City left that field blank.
3. Filter `candidate_status` to `Nominated`. The 2018 records have no status, so this method cannot produce a comparable count for 2018.
4. Put `type` in Rows. In Values, count non-empty entries in `candidate_status`. This gives the six figures in the chart. Counting `ward` would miss the mayoral entries, which have no council ward.
5. To reproduce the ward table, move `type` to Filters, select `Councillor` and put `ward` in Rows. Check that the two column totals are 44 and 54.

The [CanQuery file details](/resources/socrata-winnipeg-open-data-resource-2mg6-4yyj) identify the publisher and licence. For all columns, use the [City’s full CSV export](https://data.winnipeg.ca/api/v3/views/2mg6-4yyj/export.csv). It uses headings such as **Candidate Status** and **Election Date**. To look up a school trustee race, use **School Division** and **School Division Ward** together.

Contains information licensed under the [Open Government Licence – Winnipeg](https://data.winnipeg.ca/open-data-licence).
