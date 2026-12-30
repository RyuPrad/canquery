Looking for the master list in the Tobique River Atlantic salmon data? In the Excel workbook, open **MasterListTOB_FromDataSheets**. If you downloaded the bilingual ZIP, look for **MAsterListTob.csv**. The unusual capital A is part of the filename.

Fisheries and Oceans Canada (DFO) publishes both files alongside a separate CSV that explains the column headings. CanQuery checked the [federal catalogue entry](https://open.canada.ca/data/en/dataset/39acf317-c6c1-4ee6-a474-15a1979e140a), the dictionary, the workbook tabs and the files inside the ZIP on December 29, 2026.

## Which file should I download?

Open the [Tobique River dataset](/datasets/39acf317-c6c1-4ee6-a474-15a1979e140a) and search its file list for `TOBSAS` to find the workbook and the archive. Clear the search to see the dictionary.

| What you need | File in the catalogue | What opens |
|---|---|---|
| Definitions in English and French | [Data Dictionary](/resources/8156058f-a8ae-4ec7-992b-89572cf6c78c) | A CSV with 166 rows after the header. Each description belongs to a specific file and, where applicable, a sheet. |
| Several sheets in one spreadsheet | [TOBSAS Metadata File](/resources/2b81eca4-e3e4-42fe-b5db-6f3c582b6a12) | An Excel workbook with seven tabs. Download the original XLSX to see them all. |
| Separate CSV files | [TOBSAS_MetadataFile_Ficher_Eng_Fra](/resources/0d7111d3-1c98-422f-b603-9d060edd8fdf) | A ZIP containing seven CSV files. Save and unzip it first, even though the catalogue lists the format as CSV. |

## Find a column when the names differ

1. In the [DFO dictionary CSV](https://api-proxy.edh-cde.dfo-mpo.gc.ca/catalogue/records/39acf317-c6c1-4ee6-a474-15a1979e140a/attachments/Holborn_TOB_SAS_DataDictionary.csv), filter **File/Fichier** to `TOBSAS_MetadataFile`. This leaves 51 rows describing the workbook.
2. Filter **Sheet/Feuille** to the sheet you want. For the ages tab, the dictionary uses `CR_ages` and the workbook displays `CR ages` with a space.
3. Look up the heading in **Column Header/En-tête de colonne**. The next two columns explain it in English and French. When working from the ZIP, filter **File/Fichier** by the CSV filename instead and clear the sheet filter.

For example, the collection year appears under three different headings across these files.

| Workbook tab | Year column in Excel | File inside the ZIP | Year heading in the CSV |
|---|---|---|---|
| MasterListTOB_FromDataSheets | E, `Year` | MAsterListTob.csv | `YearAnnée` |
| CR ages | D, `Year` | CRAges.csv | `Year_Année` |
| 1SW-MSW Fishway Spawners | D, `Year` | 1SW-MSW Fishway Spawners.csv | `YearAnnée` |

Check the first row of the file before importing it. The dictionary lists 18 headings for the master sheet. The workbook has 19, with **Comments** in column S. A script that expects exactly 18 columns would miss those notes.

## Which identifier am I reading?

On the master sheet, column A holds `UniversalFishID` and column B holds `NewUniversalFishID`. DFO describes the second as the updated version of the first under its current naming convention. Keep both headings when you save a copy so a reader can tell which version you used.

Column C, `FishWayFishNumber`, can repeat in different years. Keep column E, `Year`, visible when looking up a number. Two rows with the same number in different years are insufficient evidence of a duplicate. The `Year_FishType` column combines a year and a category, so several records can share it.

When citing a column, include the filename, the sheet if there is one, the exact heading and the download date. That lets another reader find the same field even when the archive and workbook spell it differently.

Contains information licensed under the [Open Government Licence – Canada](https://open.canada.ca/en/open-government-licence-canada).
