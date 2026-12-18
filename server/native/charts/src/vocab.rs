// Keep the value vocabulary and patterns aligned with services/charts/tokens.js.
use regex::Regex;
use std::sync::LazyLock;

// ECMAScript counts the byte-order mark as whitespace and leaves NEXT LINE
// alone. Use these rules in both the token patterns and the column patterns.
pub fn js_space(c: char) -> bool {
    c == '\u{feff}' || (c != '\u{85}' && c.is_whitespace())
}

pub fn js_regex(source: &str) -> Regex {
    let pattern = source
        .replace(r"\s", r"[\t-\r \u{a0}\u{1680}\u{2000}-\u{200a}\u{2028}\u{2029}\u{202f}\u{205f}\u{3000}\u{feff}]")
        .replace(r"\S", r"[^\t-\r \u{a0}\u{1680}\u{2000}-\u{200a}\u{2028}\u{2029}\u{202f}\u{205f}\u{3000}\u{feff}]");
    Regex::new(&pattern).expect("static chart profile regular expression")
}

pub fn in_missing_tokens(text: &str) -> bool {
    matches!(
        text,
        "-" | "--"
            | "---"
            | "—"
            | "–"
            | "."
            | ".."
            | "..."
            | "…"
            | "*"
            | "**"
            | "***"
            | "?"
            | "n/a"
            | "na"
            | "n.a."
            | "n.a"
            | "n/d"
            | "n.d."
            | "nd"
            | "n/p"
            | "null"
            | "nil"
            | "none"
            | "nan"
            | "#n/a"
            | "#value!"
            | "#div/0!"
            | "x"
            | "f"
            | "s.o."
            | "s.o"
            | "so"
            | "s/o"
            | "nc"
            | "n.c."
            | "n/c"
            | "nr"
            | "tbd"
            | "(blank)"
            | "blank"
            | "missing"
            | "not available"
            | "not applicable"
            | "non disponible"
            | "sans objet"
            | "non applicable"
            | "suppressed"
            | "supprimé"
            | "no data"
            | "nodata"
            | "aucune donnée"
            | "aucune donnee"
            | "pas de données"
            | "pas de donnees"
            | "not reported"
            | "non déclaré"
            | "unavailable"
            | "indisponible"
            | "n/r"
            | "n.d"
            | "n.r."
    )
}
pub fn in_breakdown_names(text: &str) -> bool {
    matches!(
        text,
        "ages"
            | "age groups"
            | "sexes"
            | "genders"
            | "persons"
            | "people"
            | "individuals"
            | "industries"
            | "occupations"
            | "regions"
            | "provinces"
            | "territories"
            | "provinces and territories"
            | "countries"
            | "areas"
            | "categories"
            | "types"
            | "groups"
            | "levels"
            | "sectors"
            | "classes"
            | "sizes"
            | "origins"
            | "languages"
            | "incomes"
            | "income groups"
            | "households"
            | "families"
            | "respondents"
            | "canadians"
            | "establishments"
            | "businesses"
            | "enterprises"
            | "products"
            | "commodities"
            | "causes"
            | "diseases"
            | "conditions"
            | "offences"
            | "offenses"
            | "departments"
            | "organizations"
            | "organisations"
            | "institutions"
            | "programs"
            | "programmes"
            | "ranks"
            | "grades"
            | "immigrants"
            | "citizenships"
            | "destinations"
            | "sources"
            | "modes"
            | "fuels"
            | "species"
            | "vehicles"
            | "years"
            | "months"
            | "quarters"
            | "cities"
            | "municipalities"
            | "communities"
            | "divisions"
            | "districts"
            | "zones"
            | "wards"
            | "ridings"
            | "schools"
            | "students"
            | "employees"
            | "workers"
            | "members"
            | "groupes d age"
            | "genres"
            | "personnes"
            | "individus"
            | "professions"
            | "territoires"
            | "provinces et territoires"
            | "pays"
            | "groupes"
            | "niveaux"
            | "secteurs"
            | "tailles"
            | "origines"
            | "langues"
            | "revenus"
            | "menages"
            | "familles"
            | "repondants"
            | "canadiens"
            | "etablissements"
            | "entreprises"
            | "produits"
            | "maladies"
            | "infractions"
            | "ministeres"
            | "annees"
            | "mois"
            | "trimestres"
            | "villes"
            | "municipalites"
            | "collectivites"
            | "ecoles"
            | "eleves"
            | "employes"
            | "travailleurs"
            | "membres"
            | "canada"
    )
}
pub fn in_provinces(text: &str) -> bool {
    matches!(
        text,
        "alberta"
            | "british columbia"
            | "colombie-britannique"
            | "colombie britannique"
            | "manitoba"
            | "new brunswick"
            | "nouveau-brunswick"
            | "nouveau brunswick"
            | "newfoundland and labrador"
            | "newfoundland"
            | "terre-neuve-et-labrador"
            | "terre-neuve"
            | "nova scotia"
            | "nouvelle-ecosse"
            | "nouvelle ecosse"
            | "ontario"
            | "prince edward island"
            | "ile-du-prince-edouard"
            | "ile du prince edouard"
            | "quebec"
            | "saskatchewan"
            | "northwest territories"
            | "territoires du nord-ouest"
            | "nunavut"
            | "yukon"
            | "yukon territory"
            | "ab"
            | "bc"
            | "mb"
            | "nb"
            | "nl"
            | "ns"
            | "nt"
            | "nu"
            | "on"
            | "pe"
            | "pei"
            | "qc"
            | "sk"
            | "yt"
    )
}
pub fn in_province_forms(text: &str) -> bool {
    matches!(
        text,
        "que"
            | "ont"
            | "alta"
            | "sask"
            | "man"
            | "nfld"
            | "nwt"
            | "tno"
            | "yk"
            | "yuk"
            | "p e i"
            | "ipe"
            | "tnl"
    )
}
pub static TOTAL_RE: LazyLock<Regex> = LazyLock::new(|| {
    js_regex(
        r#"(?i)^(?:(?:(?:grand|sub|sous)[ -]?)?(?:totals?|totaux)(?: g[ée]n[ée]ral| g[ée]n[ée]raux| partiels?| global| globaux)?|totals?(?:\s*[,:–—]\s*|\s+-\s+)\S[^\n\r\u{2028}\u{2029}]*)$"#,
    )
});
pub static TOTAL_OF_RE: LazyLock<Regex> = LazyLock::new(|| {
    js_regex(
        r#"(?i)^(?:(?:grand|sub|sous)[ -]?)?(?:totals?|totaux)\s+(?:(?:for|of|de|des|du|pour)\s+)?([^\n\r\u{2028}\u{2029}]+)$"#,
    )
});
pub static ALL_ALONE_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?i)^(?:all|both|tous|toutes|ensemble|les deux|overall|all combined|combined|(?:both|les deux|deux) sexes)$"#).unwrap()
});
pub static ALL_LEAD_RE: LazyLock<Regex> = LazyLock::new(|| {
    js_regex(
        r#"(?i)^(?:all|tous les|toutes les|tous|toutes|(?:l['’])?ensemble d(?:es|e la|e l['’]|u|['’]))\s*([^\n\r\u{2028}\u{2029}]+)$"#,
    )
});
pub static AGGREGATE_RE: LazyLock<Regex> = LazyLock::new(|| {
    js_regex(
        r#"(?i)^(?:(?:grand|sub|sous)[ -]?)?(?:totals?|totaux)\s+\S|\S\s+(?:totals?|totaux|totale|totales)$"#,
    )
});
pub static NATIONAL_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"^(?:canada|total canada|canada total|canada, total|ensemble du canada|national|nationale|all provinces|toutes les provinces)$"#).unwrap()
});
pub static REGION_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"^(?:atlantic|atlantique|atlantic canada|canada atlantique|l atlantique|atlantic provinces|provinces de l atlantique|provinces atlantiques|maritimes|maritime provinces|prairies|prairie provinces|provinces des prairies|territories|territoires|the territories|les territoires|western canada|eastern canada|central canada|northern canada|ouest canadien|est du canada|nord canadien|pacific|pacifique|the north|le nord)$"#).unwrap()
});
pub static SEX_LABEL_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"^(?:men|women|male|males|female|females|man|woman|boys|girls|hommes?|femmes?|garcons|filles|both sexes|les deux sexes|total[ ,-]+both sexes|sexes confondus|men\+|women\+|hommes\+|femmes\+)$"#).unwrap()
});
pub static AGE_LABEL_RE: LazyLock<Regex> = LazyLock::new(|| {
    js_regex(
        r#"(?:^|\s)[0-9]{1,3}\s*(?:to|-|–|à|a)\s*[0-9]{1,3}(?:\s*(?:years?|yrs|ans))?(?:\s|$)|[0-9]{1,3}\s*(?:years?|ans)\s*(?:and|et)\s*(?:over|older|plus)|^(?:under|less than|moins de)\s+[0-9]{1,3}\s*(?:years?|ans)?|^[0-9]{1,3}\s*\+$|^[0-9]{1,3}\s*(?:years?|ans)\s*(?:\+|and over|et plus)$"#,
    )
});
pub static MEASURE_LABEL_RE: LazyLock<Regex> = LazyLock::new(|| {
    js_regex(
        r#"^(?:number|numbers|nombre|nombres|nb|nbre|no\.?|#|count|counts|total|totals|amount|amounts|montant|montants|average|avg|mean|moyenne|median|mediane|rate|rates|taux|percent|percentage|pourcentage|proportion|ratio|share|part|index|indice|value|valeur|sum|somme|dollars|value of|valeur de)(?:\s|$|\s*\()"#,
    )
});
pub static GARBLED_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"\u00C3[\u0080-\u00BF]|\u00C2[\u00A0-\u00BF]|\u00E2\u20AC|[a-z\u00E9][\u017D\u0192\u02C6\u2122\u0152\u0153][a-z]|\uFFFD"#).unwrap()
});
pub static FOOTNOTE_RE: LazyLock<Regex> = LazyLock::new(|| {
    js_regex(
        r#"(?i)^(?:for (?:further|more) information|pour (?:plus|de plus amples) (?:de |d[’'])?(?:informations?|renseignements)|(?:notes?|sources?|footnotes?|nota|remarques?|commentaires?|copyright)\s*[:：–—-]|footnotes?(?-u:\b)|notes? de bas de page|see (?:note|table)|voir (?:la |les )?(?:note|tableau)|©)"#,
    )
});
pub static MARKED_NOTE_RE: LazyLock<Regex> =
    LazyLock::new(|| js_regex(r#"^(?:[0-9]{1,2}[.)]\s|[(][0-9]{1,2}[)]\s|[*†‡§¹²³]+\s*\S)"#));
pub static BAND_RANGE_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"^(?:from |de )?([0-9]+(?:[.,][0-9]+)?)(?: ?(?:years? old|years?|yrs?|ans?|mois|months?))? ?(?:to|a|au|-|–|—|through|thru) ?([0-9]+(?:[.,][0-9]+)?)(?: ?(?:years? old|years?|yrs?|ans?|mois|months?))?$"#).unwrap()
});
pub static BAND_ABOVE_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"^([0-9]+(?:[.,][0-9]+)?)(?: ?(?:years? old|years?|yrs?|ans?|mois|months?))?(?: ?\+| and (?:over|older|above|up)| or (?:more|older|over)| et (?:\+|plus)| ou plus| plus)$"#).unwrap()
});
pub static BAND_BELOW_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"^(?:(?:under|less than|moins de|below|younger than|<) ?([0-9]+(?:[.,][0-9]+)?)(?: ?(?:years? old|years?|yrs?|ans?|mois|months?))?|([0-9]+(?:[.,][0-9]+)?)(?: ?(?:years? old|years?|yrs?|ans?|mois|months?))?(?: and (?:under|younger|below)| or (?:less|younger)| et moins| ou moins))$"#).unwrap()
});
pub static BAND_ONE_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"^([0-9]+) ?(?:an|ans|year|years|mois|month|months)$"#).unwrap());
