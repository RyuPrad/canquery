Vous cherchez le résultat officiel d’une élection fédérale dans votre circonscription : la personne élue, sa majorité, la participation et la part de chaque candidat. Élections Canada publie les **Résultats officiels du scrutin** de chaque élection générale sous forme de tableaux CSV sur le portail de données ouvertes du gouvernement du Canada. Ce guide utilise la **44e élection générale** (20 septembre 2021); les tableaux des 43e et 42e élections générales suivent la même présentation. Élections Canada a publié les résultats officiels de la 45e élection générale (28 avril 2025) sur son propre site (voir plus bas).

## Trouver le résultat de votre circonscription

1. [Ouvrez le tableau 11, résultats du scrutin par circonscription, dans CanQuery](/resources/d9ff2144-4591-4ef5-b313-be5012eca3be). Il compte une ligne par circonscription (338 pour la 44e élection générale) avec **Province**, **Nom de circonscription**, **Numéro de circonscription**, **Population**, **Électeurs**, **Bureaux de scrutin**, **Bulletins valides**, **Bulletins rejetés**, **Total des bulletins déposés**, **Pourcentage de la participation électorale** et **Candidat élu**.
2. Saisissez le nom de la circonscription, ou une ville, dans le champ de recherche. Les noms de circonscription sont bilingues dans le fichier : `Gatineau` et `Ottawa` trouvent leurs lignes.
3. Pour la liste complète des candidats, [ouvrez le tableau 12](/resources/8d6380a6-c1a3-4a19-b2ca-df0228ab4ddd) et cherchez la même circonscription. Chaque ligne est un candidat avec **Votes obtenus**, **Pourcentage des votes obtenus**, **Majorité** et **Pourcentage de majorité** pour la personne élue, ainsi que la résidence et la profession du candidat telles qu’enregistrées par Élections Canada.
4. Triez **Pourcentage de la participation électorale** pour comparer les circonscriptions, tracez un graphique d’une colonne pour une province, ou exportez l’un des tableaux en CSV. Les deux sont petits et bien en dessous de la limite d’export de 10 000 lignes.

Les deux tableaux sont lus en direct depuis le DataStore du portail et ne nécessitent aucune préparation. Les en-têtes de colonnes portent ensemble l’anglais et le français, séparés par une barre oblique.

## Lire correctement les tableaux

Le tableau 11 distingue les bulletins **valides**, **rejetés** et le **total** des bulletins. La participation est le total des bulletins déposés divisé par le nombre d’électeurs inscrits; ce n’est pas la part de la population en âge de voter. La **Majorité** du tableau 12 est l’écart entre la personne élue et le deuxième candidat, en votes et en points de pourcentage.

L’appartenance politique fait partie du champ **Candidat** dans ce tableau, tel que publié par Élections Canada. Comparez les candidats au sein d’une même circonscription; comparer des totaux de votes entre circonscriptions de tailles différentes dit peu de choses sans le nombre d’électeurs du tableau 11.

## Autres tableaux et autres élections

Les autres tableaux du jeu résument la même élection : électeurs et bureaux de scrutin (tableau 1), participation aux élections de 2021, 2019, 2015 et 2011 (tableau 4), votes selon la méthode de vote (tableau 5) et sièges par appartenance politique (tableau 7). Les jeux de la [43e élection générale](/datasets/199e5070-2fd5-49d3-aa21-aece08964d18) (2019) et de la [42e élection générale](/datasets/775f3136-1aa3-4854-a51e-1a2dab362525) (2015) utilisent les mêmes numéros de tableau. Les résultats par bureau de vote font l’objet de [jeux distincts](/datasets/d5512235-cfb2-4ccf-a886-547913f4aa52).

Les limites des circonscriptions ont changé avec le décret de représentation de 2023, appliqué pour la première fois à l’élection de 2025 avec 343 circonscriptions : un nom de circonscription dans ces tableaux peut ne pas correspondre à celle où vous votez aujourd’hui.

## L’élection de 2025 et la participation depuis 2004

Au 7 décembre 2026, le portail de données ouvertes ne contenait pas de tableaux des Résultats officiels du scrutin pour la 45e élection générale du 28 avril 2025; ce guide s’en tient donc à la 44e. Élections Canada publie les résultats de 2025 sur son propre site, notamment le [tableau 11, résultats du scrutin par circonscription](https://www.elections.ca/res/rep/off/ovrGE45/62/table11F.html), qui compte une ligne pour chacune des 343 circonscriptions, et le [tableau 3, nombre de bulletins déposés et participation électorale](https://www.elections.ca/res/rep/off/ovrGE45/62/table3F.html) : 19 811 520 bulletins ont été déposés et 28 731 275 électeurs étaient inscrits sur les listes, une participation de 69,0 %.

Pour la participation dans le temps, Élections Canada publie [Participation électorale selon l’âge, le sexe et la province – 38e EG à la 45e EG](/datasets/b545fe25-5cf5-4488-9923-b5c2ebeeb8cc), une table en direct sur CanQuery. Elle divise les bulletins déposés par le nombre estimé de citoyens canadiens en âge de voter plutôt que par les électeurs inscrits, parce que la part des électeurs admissibles inscrits sur les listes change avec le temps (95,2 % en 2025, selon son dictionnaire de données). Avec 29 145 393 électeurs admissibles estimés en 2025, sa participation pour cette année est de 68,0 %, contre 69,0 % des électeurs inscrits.

![Graphique à colonnes de la participation estimée des électeurs admissibles au Canada à chaque élection générale de 2004 à 2025 : 58,5 % en 2004, un creux de 56,5 % en 2008 et 68,0 % en 2025; le tableau ci-dessous donne tous les chiffres.](/guide-charts/federal-election-results-by-riding.fr.svg)

| Élection générale | Participation estimée des électeurs admissibles |
|---|---|
| 38e, 2004 | 58,5 % |
| 39e, 2006 | 62,8 % |
| 40e, 2008 | 56,5 % |
| 41e, 2011 | 58,5 % |
| 42e, 2015 | 66,1 % |
| 43e, 2019 | 67,0 % |
| 44e, 2021 | 62,2 % |
| 45e, 2025 | 68,0 % |

Pour comparer les groupes d’âge, les genres ou les provinces, filtrez **AGE_GROUP_F**, **GENDER_F** et **PROVINCE_F**; les chiffres ci-dessus sont les lignes **Canada**, **Tous les genres** et **Tous les âges**.

## Vérifier la source officielle

La [page du jeu de données du gouvernement du Canada](https://ouvert.canada.ca/data/fr/dataset/065439a9-c194-4259-9c95-245a852be4a1) présente la description d’Élections Canada et les fichiers d’origine. La date du catalogue indique une modification de la fiche, pas une modification des résultats, qui sont définitifs. Les questions sur l’administration d’une élection relèvent d’Élections Canada.

Lorsque vous partagez un résultat, indiquez la [fiche du jeu de données dans CanQuery](/datasets/065439a9-c194-4259-9c95-245a852be4a1), le numéro du tableau et la date de consultation.

Contient des renseignements visés par la [Licence du gouvernement ouvert – Canada](https://ouvert.canada.ca/fr/licence-du-gouvernement-ouvert-canada).
