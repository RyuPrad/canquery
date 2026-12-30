Looking for what a federal department spent on a construction project in 2024–25? Open the [2025 acquisition file](/resources/cd134b68-8181-4067-8e4d-87e2b22d99a8) and use the current-year expense column. The other two amounts on the same line can tell a very different story.

## Read one project across three columns

In the [2025 CSV from Public Services and Procurement Canada](https://donnees-data.tpsgc-pwgsc.gc.ca/ba1/atbt-albw/atbt-albw-2025.csv), filter `Proj-desc_eng` for **Access Control Modernization**. Find the row for Fleming Communications Inc in Ottawa. In the file checked on December 29, 2026, it shows the following amounts in Canadian dollars.

| Column | Amount | What the number represents |
| --- | ---: | --- |
| Contract-amt_Mnt-contrat | $485,419 | Contract amount |
| Xpnd-current-yr_Dep-ex-courant | $0 | Payments and accrued charges for this fiscal year |
| Xpnd-to-date_Dep-a-jour | $455,868 | Expenditures accumulated to date |

The zero in the middle is easy to miss. Counting the full contract as spending for the year would add $485,419 to this row’s contribution. The file gives no completion date here. You cannot tell from a zero alone whether work has finished.

## Separate grouped rows before counting

The [2025 Public Accounts file](/datasets/8776785b-445c-42bb-bb53-c29a1bff44dd) contains 1,448 rows, all labelled `2024/2025` in `Fscl-yr_Ex-fin`. We found 29 rows where the English contractor field starts with **Contracts under**. These combine smaller contracts. Only 28 of those rows say **Total** in the project field. The National Battlefields Commission row says **Various works and developments**.

For the counts below, exclude those 29 grouped rows using `Contractor-details_Details-entrepr_eng`. Group the remaining 1,419 rows by `Dept-name_Nom-min_eng` and count the rows in each group. Here are the five largest counts in the December 29 download.

![National Defence has 555 rows, Fisheries and Oceans 218, Parks Canada 139, Correctional Service 126 and Transport 77.](/guide-charts/public-accounts-land-buildings.en.svg)

| Department or agency | Detail rows |
| --- | --- |
| National Defence | 555 |
| Fisheries and Oceans | 218 |
| Parks Canada | 139 |
| Correctional Service of Canada | 126 |
| Transport | 77 |

These are counts of entries. One contractor can appear on multiple lines. To measure spending, include applicable grouped amounts and keep the three dollar columns separate. Of the 1,419 detail rows, 256 show zero for the current year.

## Check the reporting limits

[Public Services and Procurement Canada](https://open.canada.ca/data/en/dataset/8776785b-445c-42bb-bb53-c29a1bff44dd) describes the reporting thresholds for Volume III of the Public Accounts. Individual details generally start at $250,000, or $25,000 for cost-plus contracts. A contractor below a threshold may be included only in a group. When comparing annual files, use each year’s current expenditure column. Adding cumulative amounts across years can count the same spending twice.

Contains information licensed under the [Open Government Licence – Canada](https://open.canada.ca/en/open-government-licence-canada).
