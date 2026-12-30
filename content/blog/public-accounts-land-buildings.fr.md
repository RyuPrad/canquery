Combien un ministère fédéral a-t-il dépensé pour un chantier en 2024-2025? Dans le [fichier des acquisitions de 2025](/resources/cd134b68-8181-4067-8e4d-87e2b22d99a8), repérez la colonne des dépenses de l’exercice courant. Les deux autres montants de la même ligne répondent à des questions différentes.

## Lire les trois montants d’un projet

Dans le [fichier CSV de Services publics et Approvisionnement Canada](https://donnees-data.tpsgc-pwgsc.gc.ca/ba1/atbt-albw/atbt-albw-2025.csv), cherchez **Modernisation du contrôle d’accès** dans `Proj-desc_fra`. Le fichier utilise une apostrophe droite. Vous pouvez aussi chercher simplement **Modernisation du contrôle**. Repérez la ligne de Fleming Communications Inc à Ottawa. Voici les montants en dollars canadiens du fichier vérifié le 29 décembre 2026.

| Colonne | Montant | Signification |
| --- | ---: | --- |
| Contract-amt_Mnt-contrat | 485 419 $ | Montant du contrat |
| Xpnd-current-yr_Dep-ex-courant | 0 $ | Paiements et charges à payer pour cet exercice |
| Xpnd-to-date_Dep-a-jour | 455 868 $ | Dépenses cumulées à ce jour |

Le zéro au milieu passe facilement inaperçu. En attribuant le montant du contrat à cet exercice, on ajouterait 485 419 $ aux dépenses de la ligne. Le fichier ne donne ici aucune date de fin des travaux. Le zéro à lui seul ne permet donc pas de savoir si le chantier est terminé.

## Repérer les lignes regroupées avant de compter

Le [fichier de 2025 des Comptes publics](/datasets/8776785b-445c-42bb-bb53-c29a1bff44dd) contient 1 448 lignes. Toutes portent la mention `2024/2025` dans `Fscl-yr_Ex-fin`. Le champ français de l’entrepreneur commence par **Contrats inférieurs** sur 29 lignes qui regroupent de petits contrats. Seulement 28 portent la mention **Total** dans le champ anglais du projet. Pour la Commission des champs de bataille nationaux, ce champ indique **Various works and developments**.

Pour reproduire le décompte, écartez les 29 lignes regroupées à l’aide de `Contractor-details_Details-entrepr_fra`. Regroupez les 1 419 autres lignes par ministère avec `Dept-name_Nom-min_eng`. Le champ voisin `Dept-name_Nom-min_fra` donne le nom français. Voici les cinq groupes les plus nombreux le 29 décembre.

![La Défense nationale compte 555 lignes, Pêches et Océans 218, Parcs Canada 139, le Service correctionnel 126 et Transports 77.](/guide-charts/public-accounts-land-buildings.fr.svg)

| Ministère ou organisme | Lignes détaillées |
| --- | --- |
| Défense nationale | 555 |
| Pêches et Océans | 218 |
| Parcs Canada | 139 |
| Service correctionnel du Canada | 126 |
| Transports | 77 |

Un entrepreneur peut figurer sur plusieurs lignes. Pour mesurer les dépenses, incluez les montants regroupés pertinents et traitez séparément les trois colonnes de montants. Parmi les 1 419 lignes détaillées, 256 indiquent zéro pour l’exercice courant.

## Vérifier les seuils de déclaration

[Services publics et Approvisionnement Canada](https://open.canada.ca/data/fr/dataset/8776785b-445c-42bb-bb53-c29a1bff44dd) décrit les seuils du volume III des Comptes publics. Les contrats sont généralement détaillés à partir de 250 000 $, ou de 25 000 $ pour les contrats à prix coûtant majoré. Sous ces seuils, un entrepreneur peut figurer uniquement dans un groupe. Pour comparer les exercices, retenez les dépenses de chaque exercice courant. Additionner les montants cumulatifs d’une année à l’autre risque de compter deux fois les mêmes dépenses.

Contient des renseignements visés par la [Licence du gouvernement ouvert – Canada](https://ouvert.canada.ca/fr/licence-du-gouvernement-ouvert-canada).
