You want to know which Calgary ward an address belongs to, who the ward's councillor is or how the 14 wards compare in dwellings and residents. The City of Calgary publishes its ward boundaries as open data, with a separate dataset for each boundary set. This guide uses two of them: the general **Ward Boundaries** dataset, which names each ward's councillor, and **Ward Boundaries for 2021 October 18 General Election**, which carries civic census totals for each ward.

| At a glance | |
|---|---|
| Publisher | City of Calgary |
| Wards | 14 |
| Ward and councillor | **ward_num**, **label** and **councillor** in the general **Ward Boundaries** dataset |
| Census totals | **SUM_RES_CNT** (residents), **SUM_DWELL_CNT** (dwellings) and more in the 2021 set, by **WardNumber** |
| On CanQuery | Interactive maps and tables you can chart or export as CSV |

## Find your ward and councillor on the map

1. [Open the Calgary ward map in CanQuery](/resources/socrata-calgary-open-data-resource-tz8z-hyaz?view=map). Each polygon is one ward.
2. Zoom to an address and select the polygon covering it. **ward_num** is the ward and **councillor** names its councillor.
3. The councillor's name is the one the City recorded when it last updated the dataset. Before you write to a councillor, confirm the name on the City's website.

On December 7, 2026 the dataset, which the City last updated on December 1, 2026, named the same 14 councillors as the City's [City Council page](https://www.calgary.ca/council/citycouncil.html): the council elected on October 20, 2025.

| Ward (**ward_num**) | Councillor (**councillor**) |
|---|---|
| 1 | Kim Tyers |
| 2 | Jennifer Wyness |
| 3 | Andrew Yule |
| 4 | Daniel James (DJ) Kelly |
| 5 | Raj Dhaliwal |
| 6 | John Pantazopoulos |
| 7 | Myke Atkinson |
| 8 | Nathaniel Schmidt |
| 9 | Harrison M. Clark |
| 10 | Andre Chabot |
| 11 | Rob Ward |
| 12 | Mike Jamieson |
| 13 | Dan McLean |
| 14 | Landon Johnston |

## Compare wards with census totals

1. [Open the 2021 boundary set as a table](/resources/socrata-calgary-open-data-resource-bxgr-t8xb). It has one row per ward, identified by **WardNumber**.
2. The City attached civic census totals to each boundary: **SUM_RES_CNT** (residents), **SUM_DWELL_CNT** (dwellings) and counts by structure type such as **SUM_SING_FAMLY**, **SUM_DUPLEX**, **SUM_APARTMENT** and **SUM_TOWN_HOUSE**, followed by age-group columns such as **SUM_MF_0_4**.
3. Chart a column across the 14 rows, or export the table as CSV to work with it elsewhere.

The table has 14 rows and is prepared the first time someone opens it.

![Column chart of the residents in each of Calgary's 14 wards in the 2021 boundary set, as the City last updated it on June 15, 2020: from 81,482 in Ward 3 to 105,331 in Ward 11; the table below gives every figure.](/guide-charts/calgary-ward-map.en.svg)

| Ward (**WardNumber**) | Residents (**SUM_RES_CNT**) |
|---|---|
| 1 | 89,254 |
| 2 | 92,115 |
| 3 | 81,482 |
| 4 | 89,707 |
| 5 | 95,717 |
| 6 | 98,601 |
| 7 | 84,399 |
| 8 | 95,687 |
| 9 | 88,049 |
| 10 | 92,901 |
| 11 | 105,331 |
| 12 | 96,167 |
| 13 | 91,235 |
| 14 | 85,066 |

The City last updated the 2021 set on June 15, 2020, and its description does not name the census year. These totals describe the 2021 boundaries, which differ from the current ones in a few wards (see below).

## Read the fields

The census totals attached to the boundaries come from the City's civic census as it stood when the layer was published; they are a convenience for comparing wards, not a current population count. The City's civic census datasets, such as [Civic Census by Ward and Dwelling Structure](/datasets/calgary-open-data-yr3w-mcsu), carry the year and are the better source for a figure you intend to quote.

A ward boundary tells you the electoral ward, which is also the basis for the City's community-to-ward lists. It does not tell you a community association, a school catchment or a federal or provincial riding; those boundaries are published separately.

## Choose the right boundary set

The City publishes several ward boundary datasets. The general [Ward Boundaries](/datasets/calgary-open-data-tz8z-hyaz) dataset is the one that names the councillors. Its outlines differ from the 2021 set in a few wards: in CanQuery's comparison of the two layers on November 6, 2026, Ward 11 covered about 7% more area and Wards 12 and 13 differed slightly. Use the general dataset to find the ward of an address today, and the 2021 set for its census totals. [Ward Boundaries 2017–2021](/datasets/calgary-open-data-au4g-xjwh) and [Ward Boundaries 2013–2017](/datasets/calgary-open-data-mjit-gete) describe earlier terms. Check each dataset's title and the City's description before using a boundary for a date in the past, and treat the catalogue date as a listing date rather than the date a boundary changed.

## Check the official source

The City of Calgary's pages for the [general Ward Boundaries](https://data.calgary.ca/d/tz8z-hyaz) and the [2021 boundaries](https://data.calgary.ca/d/bxgr-t8xb) carry their descriptions and licence. Questions about ward representation belong with the City; CanQuery provides the map, the table and the link to the source.

## Continue exploring Calgary

The [Calgary place page](/places/calgary-ab) lists the City's other open datasets, including [building permits](/blog/calgary-building-permits-map) and [traffic volumes](/blog/calgary-traffic-volumes) you can read by ward. When you share a finding, include the [CanQuery dataset page](/datasets/calgary-open-data-tz8z-hyaz), the boundary set and the date you consulted it. Ontario's municipalities are covered in [Ontario ward maps 2026](/blog/ontario-ward-maps).

Contains information licensed under the [Open Government Licence – City of Calgary](https://data.calgary.ca/stories/s/Open-Calgary-Terms-of-Use/u45n-7awa/).
