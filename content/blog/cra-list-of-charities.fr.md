Vous voulez vérifier qu’un organisme de bienfaisance est enregistré auprès de l’Agence du revenu du Canada (ARC), trouver son numéro d’entreprise avant de donner, ou dresser la liste des organismes enregistrés de votre ville ou d’une catégorie. L’ARC publie la **Liste des organismes de bienfaisance** en données ouvertes, un jeu par année, compilé à partir de la déclaration annuelle (formulaire T3010) que chaque organisme enregistré doit produire. Ce guide utilise la **Liste des organismes de bienfaisance 2025**, que l’ARC a actualisée pour la dernière fois le 4 novembre 2026; CanQuery en propose les fichiers comme des tables en direct consultables dans le navigateur.

| En bref | |
|---|---|
| Producteur | Agence du revenu du Canada (ARC) |
| Contenu | Les organismes de bienfaisance enregistrés, d’après la déclaration annuelle T3010 |
| Édition utilisée | Liste 2025 : 79 174 organismes dans la table Identification au 7 décembre 2026 |
| Recherche par | **BN**, **Legal Name**, **Account Name**, **Category**, **City**, **Province** |
| Années antérieures | Une liste par année, depuis 1990 |
| Dans CanQuery | Une table en direct à chercher, filtrer et représenter, avec export CSV jusqu’à 10 000 lignes |
| Statut actuel | À confirmer dans la liste en ligne des organismes de bienfaisance de l’ARC |

## Rechercher un organisme

1. [Ouvrez la table Identification dans CanQuery](/resources/1c9fc27b-1d1c-4c48-81ef-f2a5b341694b). Elle recense 79 174 organismes avec **BN** (le numéro d’entreprise et son suffixe d’enregistrement), **Legal Name**, **Account Name**, **Category**, **Sub Category**, **Designation** et les champs d’adresse **City**, **Province**, **Postal Code** et **Country**.
2. Saisissez le nom de l’organisme dans le champ de recherche. Les noms sont enregistrés tels que l’organisme les a déclarés : essayez une forme plus courte ou le nom de compte si la dénomination légale ne correspond pas.
3. Pour lister les organismes d’une ville, filtrez la colonne **City** avec une valeur exacte comme `=OTTAWA`. Le signe `=` sélectionne l’égalité selon l’orthographe de l’ARC (les noms de villes sont en majuscules); un mot seul demande un filtre de contenu.
4. Exportez les lignes filtrées en CSV, jusqu’à 10 000 lignes par export. Pour une liste provinciale, combinez les filtres **Province** et **Category** afin de rester sous la limite.

La table est lue en direct depuis le DataStore du gouvernement du Canada et ne nécessite aucune préparation. Les en-têtes de colonnes sont ceux du fichier publié.

## Ce que contient la liste 2025

Au 7 décembre 2026, la table Identification de la liste 2025 comptait 79 174 organismes enregistrés : 68 273 de désignation **C** (organisme de bienfaisance), 6 579 de désignation **B** (fondation privée) et 4 322 de désignation **A** (fondation publique). La liste 2024 en comptait 83 761 le même jour. Un écart entre les listes de deux années ne mesure pas à lui seul les organismes ouverts ou fermés : chaque liste est compilée à partir des déclarations des organismes, et l’ARC indique la date du dernier rafraîchissement d’une liste comme sa « Date de publication » (le 4 novembre 2026 pour la liste 2025).

![Graphique à barres des organismes de la Liste 2025 de l’ARC par province au 7 décembre 2026 : l’Ontario (28 886), le Québec (14 340), la Colombie-Britannique (11 594) et l’Alberta (8 757) en tête; le tableau ci-dessous donne tous les chiffres.](/guide-charts/cra-list-of-charities.fr.svg)

| Province ou territoire (**Province**) | Organismes |
|---|---|
| Ontario (ON) | 28 886 |
| Québec (QC) | 14 340 |
| Colombie-Britannique (BC) | 11 594 |
| Alberta (AB) | 8 757 |
| Manitoba (MB) | 4 359 |
| Saskatchewan (SK) | 3 757 |
| Nouvelle-Écosse (NS) | 3 294 |
| Nouveau-Brunswick (NB) | 2 350 |
| Terre-Neuve-et-Labrador (NL) | 1 027 |
| Île-du-Prince-Édouard (PE) | 525 |
| Yukon (YT) | 123 |
| Territoires du Nord-Ouest (NT) | 99 |
| Nunavut (NU) | 33 |
| Autres valeurs ou vide | 30 |

La province est celle de l’adresse de l’organisme au dossier. Filtrez **Province** avec son code à deux lettres, comme `=NS`, pour lister les organismes d’une province.

## Lire les autres fichiers

Le jeu 2025 compte 19 tables CSV qui partagent la colonne **BN**, ce qui permet de les joindre dans un tableur. **Information générale** contient la fin de l’exercice et les codes de programme de la déclaration; **Données financières** reprend les lignes financières du T3010; **Directeurs/Officiers**, **Compensation**, **Contingent des versements** et **Programmes de bienfaisance** couvrent les autres sections. Les noms de colonnes des tables financières sont les numéros de ligne du T3010, comme **4700** pour les revenus totaux : gardez à portée de main le [dictionnaire de données et les listes de codes](/datasets/4b60228a-2b78-45d3-8e05-f7150b8fe8d8) publiés en PDF avec le jeu.

Chaque table est une table en direct sur CanQuery, avec les mêmes outils de recherche, de filtre, de graphique et d’export.

## Ce que la liste confirme, et ce qu’elle ne confirme pas

Une ligne de la table Identification indique que l’ARC a inscrit l’organisme dans sa liste 2025; elle n’indique pas son statut aujourd’hui. La liste en ligne des organismes de bienfaisance de l’ARC est la source officielle pour confirmer l’enregistrement, la révocation ou l’annulation en vigueur avant d’émettre ou de réclamer un reçu. Les données reflètent ce que chaque organisme a déclaré, et l’ARC les publie telles que fournies.

L’ARC publie une liste pour chaque année depuis 1990. Comparez un même organisme d’une année à l’autre avec les listes [2024](/datasets/80c00cdb-1358-415c-bb8b-0de7f12675b8) et [2023](/datasets/05b3abd0-e70f-4b3b-a9c5-acc436bd15b6), en lisant la fin d’exercice dans **Information générale** plutôt qu’en supposant une année civile.

## Vérifier la source officielle

La [page du jeu de données du gouvernement du Canada](https://ouvert.canada.ca/data/fr/dataset/4b60228a-2b78-45d3-8e05-f7150b8fe8d8) présente la description de l’ARC, le dictionnaire de données et les listes de codes. La date du catalogue indique une modification de la fiche, pas la date de vérification des renseignements d’un organisme. Les questions sur un organisme précis relèvent de l’ARC.

Lorsque vous partagez un résultat, indiquez la [fiche du jeu de données dans CanQuery](/datasets/4b60228a-2b78-45d3-8e05-f7150b8fe8d8), l’année de la liste, la table et la date de consultation.

Contient des renseignements visés par la [Licence du gouvernement ouvert – Canada](https://ouvert.canada.ca/fr/licence-du-gouvernement-ouvert-canada).
