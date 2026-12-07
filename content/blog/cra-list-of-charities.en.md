You want to check that a charity is registered with the Canada Revenue Agency (CRA), find its business number before you donate, or build a list of registered charities in your city or in a category. The CRA publishes the **List of charities** as open data, one dataset per year, compiled from the annual return (form T3010) every registered charity files. This guide uses the **2025 List of charities**, which the CRA last refreshed on November 4, 2026; CanQuery offers its files as live tables you can search in the browser.

| At a glance | |
|---|---|
| Publisher | Canada Revenue Agency (CRA) |
| What it lists | Registered charities, compiled from the annual T3010 return |
| Edition in this guide | 2025 List of charities: 79,174 charities in the Identification table on December 7, 2026 |
| Search by | **BN**, **Legal Name**, **Account Name**, **Category**, **City**, **Province** |
| Earlier years | One list per year, back to 1990 |
| On CanQuery | A live table you can search, filter and chart, with CSV export of up to 10,000 rows |
| Current status | Confirm it in the CRA's online charities listing |

## Look up a charity

1. [Open the Identification table in CanQuery](/resources/1c9fc27b-1d1c-4c48-81ef-f2a5b341694b). It lists 79,174 charities with **BN** (the business number and registration suffix), **Legal Name**, **Account Name**, **Category**, **Sub Category**, **Designation** and the address fields **City**, **Province**, **Postal Code** and **Country**.
2. Type the charity's name in the search box. Names are recorded as the charity registered them, so try a shorter form or the account name if the legal name does not match.
3. To list charities in one place, filter the **City** column with an exact value such as `=OTTAWA`. The leading `=` selects equality using the CRA's spelling (city names are in capitals); a plain word requests a contains filter.
4. Export the filtered rows as CSV, up to 10,000 rows per export. For a province-wide list, filter by **Province** and **Category** together to stay under the limit.

The table is read live from the Government of Canada's DataStore, so it needs no preparation step.

## What the 2025 list holds

On December 7, 2026 the Identification table of the 2025 list held 79,174 charities: 68,273 charitable organizations (designation **C**), 6,579 private foundations (**B**) and 4,322 public foundations (**A**). The 2024 list held 83,761 the same day. A difference between two years' lists is not by itself a count of charities that opened or closed: each list is compiled from the returns charities file, and the CRA gives the date of a list's last refresh as its "Date Published" (November 4, 2026 for the 2025 list).

![Bar chart of the charities in the CRA's 2025 List of charities by province on December 7, 2026: Ontario 28,886, Quebec 14,340, British Columbia 11,594 and Alberta 8,757 lead; the table below gives every figure.](/guide-charts/cra-list-of-charities.en.svg)

| Province or territory (**Province**) | Charities |
|---|---|
| Ontario (ON) | 28,886 |
| Quebec (QC) | 14,340 |
| British Columbia (BC) | 11,594 |
| Alberta (AB) | 8,757 |
| Manitoba (MB) | 4,359 |
| Saskatchewan (SK) | 3,757 |
| Nova Scotia (NS) | 3,294 |
| New Brunswick (NB) | 2,350 |
| Newfoundland and Labrador (NL) | 1,027 |
| Prince Edward Island (PE) | 525 |
| Yukon (YT) | 123 |
| Northwest Territories (NT) | 99 |
| Nunavut (NU) | 33 |
| Other values or blank | 30 |

The province is the one in the charity's address on file. Filter **Province** with its two-letter code, such as `=NS`, to list one province's charities.

## Read the other files

The 2025 dataset has 19 CSV tables that share the **BN** column, so you can join them in a spreadsheet. **General information** holds the fiscal period end and the programme codes from the return; **Financial data** carries the T3010 financial lines; **Charities Businesses Directors/Officers**, **Compensation**, **Disbursement Quota** and **Charitable Programs** cover the other sections. The column names of the financial tables are the T3010 line numbers, such as **4700** for total revenue, so keep the CRA's [data dictionary and code lists](/datasets/4b60228a-2b78-45d3-8e05-f7150b8fe8d8), published as PDFs with the dataset, next to your work.

Each table is a live table on CanQuery with the same search, filter, chart and export tools.

## What the list does and does not confirm

A row in the Identification table shows that the CRA recorded the charity in its 2025 list; it does not show the charity's status today. The CRA's online charities listing is the authoritative place to confirm current registration, revocation or annulment before issuing or claiming a receipt. The data reflects what each organization reported on its return, and the CRA publishes it as provided.

The CRA publishes a list for each year back to 1990. Compare the same charity across years using the [2024](/datasets/80c00cdb-1358-415c-bb8b-0de7f12675b8) and [2023](/datasets/05b3abd0-e70f-4b3b-a9c5-acc436bd15b6) lists, but read the fiscal period end in **General information** rather than assuming a calendar year.

## Check the official source

The [Government of Canada's dataset page](https://open.canada.ca/data/en/dataset/4b60228a-2b78-45d3-8e05-f7150b8fe8d8) carries the CRA's description, the data dictionary and the code lists. The catalogue date describes a change to the listing, not the date a charity's information was verified. Questions about a specific charity belong with the CRA.

When you share a finding, include the [CanQuery dataset page](/datasets/4b60228a-2b78-45d3-8e05-f7150b8fe8d8), the year of the list, the table and the date you consulted it.

Contains information licensed under the [Open Government Licence – Canada](https://open.canada.ca/en/open-government-licence-canada).
