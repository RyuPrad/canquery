//! Row label rules from the public core's services/charts/tokens.js.
//! See vocab.rs for the constant string sets and compatible regular expressions.
use crate::vocab::*;
use regex::Regex;
use std::borrow::Cow;
use std::sync::LazyLock;
use unicode_normalization::UnicodeNormalization;

fn compact(s: impl Iterator<Item = char>, clean: bool) -> String {
    let mut space = false;
    let mut out = String::new();
    for c in s {
        if js_space(c) || clean && c.is_control() {
            space = !out.is_empty();
        } else {
            if space {
                out.push(' ');
                space = false;
            }
            out.push(c);
        }
    }
    out
}

#[inline]
pub fn clean_label(text: &str) -> String {
    compact(text.chars(), true)
}

fn plain(text: &str) -> Cow<'_, str> {
    if text.is_ascii()
        && !text.starts_with(' ')
        && !text.ends_with(' ')
        && !text.as_bytes().iter().any(|c| (9..=13).contains(c))
        && !text.contains("  ")
    {
        return if text.bytes().any(|b| b.is_ascii_uppercase()) {
            Cow::Owned(text.to_ascii_lowercase())
        } else {
            Cow::Borrowed(text)
        };
    }
    Cow::Owned(
        compact(
            text.nfkd()
                .filter(|c| !('\u{0300}'..='\u{036f}').contains(c)),
            false,
        )
        .to_lowercase(),
    )
}

pub fn is_missing_token(value: &str) -> bool {
    let x = value.trim_matches(js_space);
    if x.is_empty() || x.as_bytes()[0].is_ascii_digit() {
        return false;
    }
    if x.is_ascii() {
        if x.len() > 22 {
            return false;
        }
        if x.bytes().any(|b| b.is_ascii_uppercase()) {
            let mut buf = [0u8; 22];
            buf[..x.len()].copy_from_slice(x.as_bytes());
            buf[..x.len()].make_ascii_lowercase();
            return in_missing_tokens(std::str::from_utf8(&buf[..x.len()]).unwrap());
        }
        return in_missing_tokens(x);
    }
    in_missing_tokens(&x.to_lowercase())
}

fn trim_label(s: &str) -> &str {
    s.trim_start_matches(js_space)
        .trim_end_matches(|c| js_space(c) || matches!(c, ':' | '.' | '*'))
}

fn province(s: &str) -> bool {
    if in_provinces(s) {
        return true;
    }
    if !s.contains('.') {
        return in_province_forms(s);
    }
    let bare = compact(s.chars().filter(|&c| c != '.'), false);
    in_provinces(&bare) || in_province_forms(&bare)
}

pub fn is_province_name(s: &str) -> bool {
    province(&plain(s))
}
pub fn is_national_label(s: &str) -> bool {
    NATIONAL_RE.is_match(&plain(s))
}
pub fn is_region_label(s: &str) -> bool {
    let x = plain(s);
    if x.contains(['\'', '’']) {
        REGION_RE.is_match(&x.replace(['\'', '’'], " "))
    } else {
        REGION_RE.is_match(&x)
    }
}

pub fn is_total_label(s: &str) -> bool {
    let text = trim_label(s);
    if !matches!(
        text.as_bytes().first(),
        Some(b'T' | b't' | b'S' | b's' | b'G' | b'g')
    ) {
        return false;
    }
    if TOTAL_RE.is_match(text) {
        return true;
    }
    static UPPER: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^(?:SOUS-?|SUB-?|GRAND ?)?TOTAL([A-Z0-9].*)").unwrap());
    if let Some(m) = UPPER.captures(text) {
        let tail = &m[1];
        if ![
            "LY", "ITY", "ITIES", "ITARIAN", "ISE", "ISATION", "IZE", "IZATION",
        ]
        .iter()
        .any(|prefix| tail.starts_with(prefix))
        {
            return true;
        }
    }
    let Some(m) = TOTAL_OF_RE.captures(text) else {
        return false;
    };
    static ART: LazyLock<Regex> = LazyLock::new(|| js_regex(r"(?i)^(?:the|la|le|les|l['’])\s*"));
    static PLACES: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?i)^(?:all|tous|toutes|ensemble)(?-u:\b)|^(?:the |les )?(?:provinces|territories|territoires)(?: (?:and|et) (?:territories|territoires))?$").unwrap()
    });
    let place = ART.replace(&m[1], "");
    is_province_name(&place)
        || is_region_label(&place)
        || is_national_label(&place)
        || PLACES.is_match(&place)
}
pub fn is_aggregate_label(s: &str) -> bool {
    AGGREGATE_RE.is_match(trim_label(s))
}
pub fn is_all_label(s: &str) -> bool {
    let text = trim_label(s);
    if ALL_ALONE_RE.is_match(text) {
        return true;
    }
    let Some(m) = ALL_LEAD_RE.captures(text) else {
        return false;
    };
    let rest = compact(
        m[1].to_lowercase()
            .nfkd()
            .filter(|c| !('\u{0300}'..='\u{036f}').contains(c))
            .map(|c| {
                if matches!(c, '\'' | '’' | '-') {
                    ' '
                } else {
                    c
                }
            }),
        false,
    );
    in_breakdown_names(&rest)
}

pub fn band_of(value: &str) -> Option<(f64, f64)> {
    if value.len() > 60 && value.encode_utf16().count() > 60 {
        return None;
    }
    if value.is_ascii() && !value.bytes().any(|b| b.is_ascii_digit()) {
        return None;
    }
    let text = plain(value);
    let text = if text.contains('$') {
        Cow::Owned(compact(text.chars().filter(|c| *c != '$'), false))
    } else {
        text
    };
    // Remove a comma preceded by a digit and followed by exactly three digits.
    let text = if text.contains(',') {
        let b = text.as_bytes();
        let mut filtered = String::with_capacity(text.len());
        for (i, c) in text.char_indices() {
            if c == ','
                && i > 0
                && b[i - 1].is_ascii_digit()
                && i + 3 < b.len()
                && b[i + 1..=i + 3].iter().all(u8::is_ascii_digit)
                && (i + 4 == b.len() || !b[i + 4].is_ascii_digit())
            {
                continue;
            }
            filtered.push(c);
        }
        Cow::Owned(filtered)
    } else {
        text
    };
    static MONTH: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?:^|[^a-z])(?:mois|months?)(?:[^a-z]|$)").unwrap());
    let scale = if MONTH.is_match(&text) {
        1.0 / 12.0
    } else {
        1.0
    };
    let num = |s: &str| s.replace(',', ".").parse::<f64>().ok().map(|x| x * scale);
    if let Some(m) = BAND_RANGE_RE.captures(&text) {
        let low = num(&m[1])?;
        let high = num(&m[2])?;
        if low >= 1800. && high <= 2100. && scale == 1. {
            return None;
        }
        return (high > low).then_some((low, high));
    }
    if let Some(m) = BAND_ABOVE_RE.captures(&text) {
        return Some((num(&m[1])?, f64::INFINITY));
    }
    if let Some(m) = BAND_BELOW_RE.captures(&text) {
        return Some((f64::NEG_INFINITY, num(m.get(1).or(m.get(2))?.as_str())?));
    }
    if let Some(m) = BAND_ONE_RE.captures(&text) {
        let x = num(&m[1])?;
        return Some((x, x + scale));
    }
    None
}
pub fn bands_overlap(bands: &[(f64, f64)]) -> bool {
    bands.iter().enumerate().any(|(i, &(lo, hi))| {
        bands[..i]
            .iter()
            .any(|&(l, h)| hi.min(h) - lo.max(l) > 1e-9)
    })
}

pub fn label_kind(s: &str) -> Option<&'static str> {
    let x = plain(s);
    let apostrophes = x.contains(['\'', '’']);
    let text = if apostrophes {
        Cow::Owned(x.replace(['\'', '’'], " "))
    } else {
        x
    };
    if text.is_empty() {
        return None;
    }
    // The JS place predicates normalize again after the apostrophes have
    // become spaces. Age and sex labels use the untrimmed replacement.
    let place = if apostrophes {
        Cow::Owned(compact(text.chars(), false))
    } else {
        Cow::Borrowed(text.as_ref())
    };
    if province(&place) || NATIONAL_RE.is_match(&place) || REGION_RE.is_match(&place) {
        return Some("place");
    }
    if SEX_LABEL_RE.is_match(&text) {
        return Some("sex");
    }
    if AGE_LABEL_RE.is_match(&text) {
        return Some("age");
    }
    None
}

pub fn is_measure_label(value: &str) -> bool {
    static UNITS: LazyLock<Regex> = LazyLock::new(|| {
        js_regex(
            r"\((?:\$|%|#|k\$|m\$|\$000|000\s*\$|dollars|number|nombre|nbre|per cent|pour cent)\)\s*$",
        )
    });
    let text = plain(value);
    !text.is_empty()
        && (text.len() <= 120 || text.encode_utf16().count() <= 120)
        && (MEASURE_LABEL_RE.is_match(&text) || UNITS.is_match(&text))
}
pub fn is_garbled(s: &str) -> bool {
    !s.is_ascii() && GARBLED_RE.is_match(s)
}
pub fn is_footnote_label(s: &str) -> bool {
    FOOTNOTE_RE.is_match(s.trim_matches(js_space))
}
pub fn is_marked_note(s: &str) -> bool {
    MARKED_NOTE_RE.is_match(s.trim_matches(js_space))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn javascript_spaces_inside_totals_and_notes() {
        assert!(is_total_label("Total\u{feff}Canada"));
        assert!(is_aggregate_label("Québec\u{feff}Total"));
        assert!(is_footnote_label("Note\u{feff}: provisional"));
        assert!(is_marked_note("1.\u{feff}Données révisées"));
        assert!(!is_total_label("Total\u{85}Canada"));
        assert!(!is_aggregate_label("Québec\u{85}Total"));
        assert!(!is_footnote_label("Note\u{85}: provisional"));
        assert!(!is_marked_note("1.\u{85}Données révisées"));
        assert!(!is_total_label("Total: all\u{2028}ages"));
        assert!(!is_all_label("All age\u{2029}groups"));
    }

    #[test]
    fn place_names_normalize_spaces_introduced_by_quotes() {
        assert_eq!(label_kind("'Québec'"), Some("place"));
        assert_eq!(label_kind("l’ Atlantique"), Some("place"));
        assert_eq!(label_kind("’Canada’"), Some("place"));
        assert_eq!(label_kind("'Femmes'"), None);
        assert!(!is_province_name("'Québec'"));
    }
}
