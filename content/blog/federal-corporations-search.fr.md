Vous voulez vérifier si une entreprise est constituée en société de régime fédéral, trouver son numéro de société ou son numéro d’entreprise, savoir si elle est active et quand elle a produit son dernier dépôt, ou dresser la liste des sociétés fédérales enregistrées dans une ville. Corporations Canada, qui relève d’Innovation, Sciences et Développement économique Canada (ISDE), publie le jeu de données **Sociétés de régime fédéral** à cette fin. Depuis avril 2026, il est divisé en quatre sous-ensembles, chacun dans les deux langues officielles, et les fichiers sont généralement mis à jour chaque jour. CanQuery prépare le fichier **Sociétés par actions actives** sous forme de table consultable lorsque vous l’ouvrez.

## Rechercher les sociétés par actions actives

1. [Ouvrez la table française des sociétés par actions actives dans CanQuery](/resources/a1cbafa3-df2b-44c9-8488-833b31b76e01). Le fichier du 6 décembre 2026 compte 646 294 sociétés (112 Mo). Si aucune copie n’est prête, ouvrir la table en prépare une, ce qui prend un certain temps pour un fichier de cette taille; la page affiche la progression. L’[édition anglaise du même fichier](/resources/7b6dd154-aa04-46ce-8880-ce4a5fa0a680) fonctionne de la même façon.
2. Saisissez le nom de la société dans le champ de recherche. Le fichier enregistre deux formes de nom, **Dénomination sociale - version 1** et **Dénomination sociale - version 2** : une société bilingue ou numérotée peut apparaître sous l’une ou l’autre.
3. Lisez ensemble **Numéro de société**, **Numéro d’entreprise (NE)**, **Régime législatif**, **Statut** et **Détail du statut**, puis **Date d’anniversaire**, **Année du dernier dépôt annuel** et **Date de la dernière assemblée annuelle** pour voir si la société tient ses dépôts à jour.
4. Pour lister les sociétés enregistrées dans une ville, filtrez **Municipalité/ville** avec une valeur exacte comme `=WINNIPEG` et, au besoin, **Province/territoire**. Le signe `=` sélectionne l’égalité selon l’orthographe du fichier, qui inscrit Terre-Neuve-et-Labrador sous le code `NF`. Exportez jusqu’à 10 000 lignes en CSV; pour une grande ville, affinez par ville et par début de code postal afin d’obtenir un extrait complet.

Les champs d’adresse (**Rue**, **Municipalité/ville**, **Province/territoire**, **Pays**, **Code postal**) correspondent au siège social déclaré. **Nombre minimal d’administrateurs** et **Nombre maximal d’administrateurs** proviennent des statuts.

## Savoir quel sous-ensemble vous lisez

Les quatre sous-ensembles sont **Sociétés par actions actives**, **Sociétés par actions inactives**, **Autres sociétés actives** (comme les organisations à but non lucratif et les coopératives) et **Autres sociétés inactives**. Corporations Canada définit une société active comme une société qui n’a pas été dissoute ni autrement éteinte légalement, et une société inactive comme une société qui n’existe plus ou qui n’est plus régie par une loi qu’il administre. Une entreprise absente du fichier des sociétés par actions actives peut être inactive, être un organisme sans but lucratif, ou être constituée sous un régime provincial.

Le jeu n’inclut pas les sociétés créées en vertu des lois sur les institutions financières, comme les banques, les sociétés d’assurance et les sociétés de fiducie. Les huit fichiers CSV sont répertoriés sur la [fiche du jeu de données](/datasets/0032ce54-c5dd-4b66-99a0-320a7b5e99f2), avec la documentation de l’API publiée par Corporations Canada pour l’accès programmatique.

## Les quatre sous-ensembles au 6 décembre 2026

Les fichiers de Corporations Canada du 6 décembre 2026 comptaient 646 294 sociétés par actions actives, 51 512 autres sociétés actives, 843 386 sociétés par actions inactives et 43 132 autres sociétés inactives. Parmi les sociétés par actions actives, 29 809 avaient un **Détail du statut**, dont 28 782 « Actif - Dissolution en attente (non-conformité) ». Selon la province de leur siège, 447 312 étaient en Ontario et 117 171 au Québec.

![Graphique à barres des 646 294 sociétés par actions fédérales actives par province du siège dans le fichier de Corporations Canada du 6 décembre 2026 : l’Ontario (447 312), le Québec (117 171), la Colombie-Britannique (28 481) et l’Alberta (25 141) en tête; le tableau ci-dessous donne tous les chiffres.](/guide-charts/federal-corporations-search.fr.svg)

| Province ou territoire (**Province/territoire**) | Sociétés par actions actives |
|---|---|
| Ontario (ON) | 447 312 |
| Québec (QC) | 117 171 |
| Colombie-Britannique (BC) | 28 481 |
| Alberta (AB) | 25 141 |
| Manitoba (MB) | 9 240 |
| Nouvelle-Écosse (NS) | 5 764 |
| Saskatchewan (SK) | 5 080 |
| Nouveau-Brunswick (NB) | 3 733 |
| Île-du-Prince-Édouard (PE) | 2 136 |
| Terre-Neuve-et-Labrador (NF) | 1 472 |
| Nunavut (NU) | 292 |
| Territoires du Nord-Ouest (NT) | 241 |
| Yukon (YT) | 231 |

## Vérifier la source officielle

La copie de CanQuery reprend le fichier du producteur tel qu’il était lors de sa préparation, et CanQuery retire une copie après une journée sans utilisation. La page de la ressource indique quand la copie a été préparée, et comme le producteur met le fichier à jour chaque jour, un dépôt effectué aujourd’hui peut ne pas encore y figurer. Pour un certificat, une recherche officielle ou le statut en vigueur d’une société, utilisez la recherche en ligne de Corporations Canada; la [page du jeu de données du gouvernement du Canada](https://ouvert.canada.ca/data/fr/dataset/0032ce54-c5dd-4b66-99a0-320a7b5e99f2) présente la description complète.

Lorsque vous partagez un résultat, indiquez la [fiche du jeu de données dans CanQuery](/datasets/0032ce54-c5dd-4b66-99a0-320a7b5e99f2), le sous-ensemble, le numéro de société et la date de consultation.

Contient des renseignements visés par la [Licence du gouvernement ouvert – Canada](https://ouvert.canada.ca/fr/licence-du-gouvernement-ouvert-canada).
