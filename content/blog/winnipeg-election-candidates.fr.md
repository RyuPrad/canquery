La Ville de Winnipeg a recensé **54 candidatures au conseil municipal** pour le scrutin du 28 octobre 2026, contre 44 le 26 octobre 2022. Le nombre de candidatures a augmenté dans neuf quartiers, diminué dans quatre et est resté stable dans deux. En 2026, c’est à Mynarski qu’il y en a eu le plus, soit six.

Le 29 décembre 2026, CanQuery a compté les lignes portant la mention `Nominated` dans le fichier [Municipal Election Candidates](https://data.winnipeg.ca/d/2mg6-4yyj) de la Ville de Winnipeg. Pour connaître les noms, le nombre de voix et les personnes élues, consultez les [résultats officiels de 2026](https://www.winnipeg.ca/fr/gestion-municipale/quartiers-elections/elections-2026/resultats-officiels-elections-2026).

## Combien de candidatures y a-t-il eu dans chaque quartier?

Trois quartiers ont connu la plus forte hausse. À Elmwood-Kildonan-Est et à Waverley-Ouest, le nombre de candidatures est passé de deux à cinq. À Saint-Norbert-Rivière-Seine, il est passé d’une à quatre. Charleswood-Tuxedo-Westwood a connu la plus forte baisse, de cinq à deux.

| Quartier municipal | 2022 | 2026 |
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

Le tableau reprend les noms anglais du fichier pour faciliter la recherche. La comparaison repose sur ces noms. Elle ne permet pas de savoir si les mêmes adresses faisaient partie de chaque quartier lors des deux scrutins.

## Pourquoi le fichier de 2026 donne deux totaux

Pour l’ensemble des postes, le fichier contient 188 lignes en 2026. Parmi elles, 171 portent la mention `Nominated` (candidature présentée) et 17 la mention `Registered` (inscription). À River Heights-Fort Garry, par exemple, les filtres de date, de poste et de quartier donnent cinq lignes. Seules trois portent la mention `Nominated` retenue ici.

Le total des candidatures est passé de 161 à 171. La candidature de plus à la mairie et celle de moins aux commissions scolaires se compensent. Les dix candidatures supplémentaires au conseil municipal expliquent donc toute la hausse.

![De 2022 à 2026, les candidatures sont passées de 11 à 12 à la mairie, de 44 à 54 au conseil municipal et de 106 à 105 aux postes de commissaire d’écoles.](/guide-charts/winnipeg-election-candidates.fr.svg)

| Poste et année | Candidatures |
|---|---|
| Mairie 2022 | 11 |
| Mairie 2026 | 12 |
| Conseil municipal 2022 | 44 |
| Conseil municipal 2026 | 54 |
| Commissaire d’écoles 2022 | 106 |
| Commissaire d’écoles 2026 | 105 |

## Refaire le calcul dans un tableur

1. Ouvrez le [fichier CSV à cinq colonnes de la Ville](https://data.winnipeg.ca/resource/2mg6-4yyj.csv?$select=election_date,election_type,type,candidate_status,ward&$limit=5000) dans un tableur. Cet extrait exclut les noms et les coordonnées. Il contenait 525 lignes pour trois scrutins lors de la vérification.
2. Créez un tableau croisé dynamique. Placez `election_date` dans les colonnes et gardez les dates qui commencent par `2022-10-26` et `2026-10-28`. Laissez `election_type` sans filtre. En sélectionnant `General`, vous perdriez toutes les lignes de 2022, car la Ville a laissé ce champ vide.
3. Dans `candidate_status`, sélectionnez `Nominated`. Comme ce champ est vide pour 2018, cette méthode ne donne aucun chiffre comparable pour cette année-là.
4. Placez `type` dans les lignes. Dans les valeurs, comptez les cellules non vides de `candidate_status`. Vous obtiendrez les six chiffres du graphique. Un décompte basé sur `ward` omettrait les candidatures à la mairie, qui ne sont associées à aucun quartier municipal.
5. Pour reproduire le tableau par quartier, déplacez `type` dans les filtres, choisissez `Councillor` et placez `ward` dans les lignes. Vérifiez que les deux colonnes totalisent respectivement 44 et 54.

La [fiche du fichier sur CanQuery](/resources/socrata-winnipeg-open-data-resource-2mg6-4yyj) indique la source et la licence. Le [fichier CSV complet de la Ville](https://data.winnipeg.ca/api/v3/views/2mg6-4yyj/export.csv) comporte toutes les colonnes, dont **Candidate Status** et **Election Date**. Pour trouver les candidatures à un poste de commissaire d’écoles, combinez les champs **School Division** et **School Division Ward**.

Contient des renseignements visés par la [Licence du gouvernement ouvert – Winnipeg](https://data.winnipeg.ca/open-data-licence).
