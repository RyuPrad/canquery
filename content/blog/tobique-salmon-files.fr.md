Vous cherchez la liste principale dans les données sur le saumon atlantique de la rivière Tobique? Dans le classeur Excel, ouvrez l’onglet **MasterListTOB_FromDataSheets**. Dans l’archive ZIP bilingue, cherchez **MAsterListTob.csv**. Le A majuscule fait partie du nom du fichier.

Pêches et Océans Canada (MPO) publie aussi un fichier CSV qui explique les en-têtes de colonnes. Le 29 décembre 2026, CanQuery a vérifié la [fiche du catalogue fédéral](https://ouvert.canada.ca/data/fr/dataset/39acf317-c6c1-4ee6-a474-15a1979e140a), le dictionnaire, les onglets du classeur et le contenu de l’archive.

## Quel fichier télécharger?

Ouvrez le [jeu de données de la rivière Tobique](/datasets/39acf317-c6c1-4ee6-a474-15a1979e140a). Dans la liste des fichiers, cherchez `TOBSAS` pour trouver le classeur et l’archive. Effacez ensuite votre recherche pour voir le dictionnaire.

| Ce que vous cherchez | Fichier du catalogue | Contenu |
|---|---|---|
| Les définitions en français et en anglais | [Dictionnaire de données](/resources/8156058f-a8ae-4ec7-992b-89572cf6c78c) | Un CSV de 166 lignes après l’en-tête. Chaque description se rapporte à un fichier précis et, s’il y a lieu, à une feuille. |
| Plusieurs feuilles dans un même classeur | [TOBSAS Fichier de métadonnées](/resources/2b81eca4-e3e4-42fe-b5db-6f3c582b6a12) | Un classeur Excel à sept onglets. Téléchargez le fichier XLSX original pour les consulter tous. |
| Des fichiers CSV distincts | [TOBSAS_MetadataFile_Ficher_Eng_Fra](/resources/0d7111d3-1c98-422f-b603-9d060edd8fdf) | Une archive ZIP contenant sept fichiers CSV. Même si le catalogue indique le format CSV, il faut d’abord télécharger et décompresser l’archive. |

## Retrouver une colonne quand son nom varie

1. Dans le [dictionnaire du MPO au format CSV](https://api-proxy.edh-cde.dfo-mpo.gc.ca/catalogue/records/39acf317-c6c1-4ee6-a474-15a1979e140a/attachments/Holborn_TOB_SAS_DataDictionary.csv), filtrez **File/Fichier** sur `TOBSAS_MetadataFile`. Il reste 51 lignes qui décrivent le classeur.
2. Dans **Sheet/Feuille**, choisissez la feuille voulue. Pour les âges, le dictionnaire indique `CR_ages` et l’onglet du classeur s’appelle `CR ages`, avec une espace.
3. Repérez l’en-tête dans **Column Header/En-tête de colonne**. Les deux colonnes suivantes en donnent le sens en anglais puis en français. Si vous utilisez un CSV de l’archive, effacez le filtre de feuille et sélectionnez le nom du fichier CSV dans **File/Fichier**.

L’année de collecte, par exemple, figure sous trois en-têtes différents selon le fichier.

| Onglet du classeur | Année dans Excel | Fichier dans l’archive | En-tête dans le CSV |
|---|---|---|---|
| MasterListTOB_FromDataSheets | E, `Year` | MAsterListTob.csv | `YearAnnée` |
| CR ages | D, `Year` | CRAges.csv | `Year_Année` |
| 1SW-MSW Fishway Spawners | D, `Year` | 1SW-MSW Fishway Spawners.csv | `YearAnnée` |

Vérifiez la première ligne du fichier avant de l’importer. Le dictionnaire donne 18 en-têtes pour la feuille principale. Le classeur en contient 19, dont **Comments** en colonne S. Un programme qui s’arrêterait à la dix-huitième colonne omettrait ces commentaires.

## À quel identifiant correspond chaque colonne?

Dans la feuille principale, la colonne A contient `UniversalFishID` et la colonne B, `NewUniversalFishID`. Selon le MPO, le deuxième identifiant est la version mise à jour du premier selon la convention de nommage actuelle. Conservez les deux en-têtes dans votre copie pour que la version utilisée soit claire.

Le numéro de la colonne C, `FishWayFishNumber`, peut revenir d’une année à l’autre. Gardez la colonne E, `Year`, à l’écran lorsque vous cherchez un numéro. Si deux lignes d’années différentes portent le même numéro, cela ne suffit pas pour conclure à un doublon. La colonne `Year_FishType` réunit une année et une catégorie que plusieurs lignes peuvent avoir en commun.

Pour citer une colonne, indiquez le nom du fichier, la feuille s’il y a lieu, l’en-tête exact et la date du téléchargement. La prochaine personne pourra ainsi retrouver le champ, même si son nom varie entre l’archive et le classeur.

Contient des renseignements visés par la [Licence du gouvernement ouvert – Canada](https://ouvert.canada.ca/fr/licence-du-gouvernement-ouvert-canada).
