use std::sync::LazyLock;

use regex::Regex;
use serde::Deserialize;

const OPERATOR_NAMES: &str = include_str!("../../../src/lib/operator-names.json");

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct NameList {
    names: Vec<(String, String)>,
    legal_suffix: String,
}

struct Shortener {
    names: Vec<(Regex, String)>,
    legal_suffix: Regex,
    as_suffix: Regex,
}

fn insensitive(pattern: &str) -> Regex {
    Regex::new(&format!("(?i){pattern}")).expect("operator patterns are valid")
}

static SHORTENER: LazyLock<Shortener> = LazyLock::new(|| {
    let list: NameList = serde_json::from_str(OPERATOR_NAMES).expect("operator names are valid");
    Shortener {
        names: list
            .names
            .iter()
            .map(|(pattern, short)| (insensitive(pattern), short.clone()))
            .collect(),
        legal_suffix: insensitive(&list.legal_suffix),
        as_suffix: insensitive(r"-AS\d*$"),
    }
});

pub fn short_operator_name(raw: &str) -> Option<String> {
    let name = raw.trim();
    if name.is_empty() {
        return None;
    }
    let shortener = &*SHORTENER;
    if let Some((_, short)) = shortener.names.iter().find(|(known, _)| known.is_match(name)) {
        return Some(short.clone());
    }

    let mut cleaned = name.to_string();
    loop {
        let without_legal = shortener.legal_suffix.replace(&cleaned, "").into_owned();
        let without_as = shortener.as_suffix.replace(&without_legal, "").into_owned();
        let next = without_as
            .trim_end_matches([' ', ',', '.', '-'])
            .to_string();
        if next == cleaned {
            break;
        }
        cleaned = next;
    }
    Some(if cleaned.is_empty() {
        name.to_string()
    } else {
        cleaned
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_an_operator_like_the_pages_do() {
        for (raw, short) in [
            ("Societe Francaise Du Radiotelephone - SFR SA", "SFR"),
            ("France Telecom - Orange", "Orange"),
            ("Free Mobile SAS", "Free"),
            ("Level 3 Parent, LLC", "Lumen"),
            ("OVH SAS", "OVHcloud"),
            ("Hetzner Online GmbH", "Hetzner Online"),
            ("Example Networks Pty Ltd.", "Example Networks"),
            ("Scaleway S.A.S.", "Scaleway"),
            ("EXAMPLE-AS", "EXAMPLE"),
            ("Limited", "Limited"),
        ] {
            assert_eq!(short_operator_name(raw).as_deref(), Some(short), "{raw}");
        }
        assert_eq!(short_operator_name("  "), None);
    }
}
