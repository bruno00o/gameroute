use super::operators::short_operator_name;
use crate::models::insights::IncidentCause;
use crate::models::live_status::FaultZone;
use crate::models::severity::Severity;

const NBSP: char = '\u{a0}';

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Locale {
    En,
    Fr,
    Es,
}

impl Locale {
    pub fn from_code(code: Option<&str>) -> Self {
        match code {
            Some("fr") => Self::Fr,
            Some("es") => Self::Es,
            _ => Self::En,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Fault {
    pub status: Severity,
    pub cause: Option<IncidentCause>,
    pub zone: Option<FaultZone>,
    pub operator: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct SessionFacts {
    pub game: String,
    pub matches: u32,
    pub unmeasured: u32,
    pub trouble: Option<SessionTrouble>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct SessionTrouble {
    pub affected: u32,
    pub single_place: bool,
    pub fault: Fault,
}

pub struct AlertText {
    pub title: String,
    pub body: String,
}

fn duration(seconds: i64) -> String {
    let seconds = seconds.max(0);
    if seconds < 60 {
        format!("{seconds}{NBSP}s")
    } else {
        format!("{}{NBSP}min", seconds / 60)
    }
}

fn state(locale: Locale, fault: &Fault) -> &'static str {
    let high_ping = fault.cause == Some(IncidentCause::Latency);
    match (fault.status, high_ping, locale) {
        (Severity::Critical, true, Locale::En) => "very high ping",
        (Severity::Critical, true, Locale::Fr) => "ping très haut",
        (Severity::Critical, true, Locale::Es) => "ping muy alto",
        (Severity::Critical, false, Locale::En) => "very unstable connection",
        (Severity::Critical, false, Locale::Fr) => "connexion très instable",
        (Severity::Critical, false, Locale::Es) => "conexión muy inestable",
        (Severity::Degraded, true, Locale::En) => "high ping",
        (Severity::Degraded, true, Locale::Fr) => "ping haut",
        (Severity::Degraded, true, Locale::Es) => "ping alto",
        (Severity::Degraded, false, Locale::En) => "unstable connection",
        (Severity::Degraded, false, Locale::Fr) => "connexion instable",
        (Severity::Degraded, false, Locale::Es) => "conexión inestable",
        (_, true, Locale::En) => "ping a bit high",
        (_, true, Locale::Fr) => "ping un peu haut",
        (_, true, Locale::Es) => "ping algo alto",
        (_, false, Locale::En) => "slightly unstable connection",
        (_, false, Locale::Fr) => "connexion un peu instable",
        (_, false, Locale::Es) => "conexión algo inestable",
    }
}

fn capitalized(text: &str) -> String {
    let mut chars = text.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().chain(chars).collect(),
        None => String::new(),
    }
}

fn isp(locale: Locale) -> &'static str {
    match locale {
        Locale::En => "your internet provider",
        Locale::Fr => "votre fournisseur d’accès",
        Locale::Es => "tu proveedor de internet",
    }
}

fn at(locale: Locale, operator: &str) -> String {
    match locale {
        Locale::En => format!("at {operator}"),
        Locale::Fr => format!("chez {operator}"),
        Locale::Es => format!("en {operator}"),
    }
}

fn place(locale: Locale, fault: &Fault) -> Option<String> {
    let operator = fault.operator.as_deref().and_then(short_operator_name);
    let text = match (fault.zone?, locale) {
        (FaultZone::Unlocated, _) => return None,
        (FaultZone::Home, Locale::En) => "at your place".to_string(),
        (FaultZone::Home, Locale::Fr) => "chez vous".to_string(),
        (FaultZone::Home, Locale::Es) => "en tu casa".to_string(),
        (FaultZone::NotHome, Locale::En) => "outside your home".to_string(),
        (FaultZone::NotHome, Locale::Fr) => "hors de chez vous".to_string(),
        (FaultZone::NotHome, Locale::Es) => "fuera de tu casa".to_string(),
        (FaultZone::Isp, _) => at(locale, operator.as_deref().unwrap_or(isp(locale))),
        (FaultZone::Transit, _) => {
            let relay = match locale {
                Locale::En => "a relay",
                Locale::Fr => "un relais",
                Locale::Es => "un relé",
            };
            at(locale, operator.as_deref().unwrap_or(relay))
        }
        (FaultZone::Service, Locale::En) => "on the game’s side".to_string(),
        (FaultZone::Service, Locale::Fr) => "du côté du jeu".to_string(),
        (FaultZone::Service, Locale::Es) => "del lado del juego".to_string(),
        (FaultZone::AfterIsp, Locale::En) => format!("past {}", isp(locale)),
        (FaultZone::AfterIsp, Locale::Fr) => format!("après {}", isp(locale)),
        (FaultZone::AfterIsp, Locale::Es) => format!("después de {}", isp(locale)),
    };
    Some(text)
}

fn cleared(locale: Locale, zone: Option<FaultZone>) -> Option<String> {
    let text = match (zone?, locale) {
        (FaultZone::Isp | FaultZone::NotHome, Locale::En) => {
            "Your router is not the cause.".to_string()
        }
        (FaultZone::Isp | FaultZone::NotHome, Locale::Fr) => {
            "Votre box n’est pas en cause.".to_string()
        }
        (FaultZone::Isp | FaultZone::NotHome, Locale::Es) => {
            "Tu router no es la causa.".to_string()
        }
        (FaultZone::Transit | FaultZone::AfterIsp | FaultZone::Service, Locale::En) => {
            format!("Neither your router nor {} is the cause.", isp(locale))
        }
        (FaultZone::Transit | FaultZone::AfterIsp | FaultZone::Service, Locale::Fr) => {
            format!("Ni votre box ni {} ne sont en cause.", isp(locale))
        }
        (FaultZone::Transit | FaultZone::AfterIsp | FaultZone::Service, Locale::Es) => {
            format!("Ni tu router ni {} son la causa.", isp(locale))
        }
        (FaultZone::Home | FaultZone::Unlocated, _) => return None,
    };
    Some(text)
}

fn sentences(parts: impl IntoIterator<Item = Option<String>>) -> String {
    parts.into_iter().flatten().collect::<Vec<_>>().join(" ")
}

pub fn compose(locale: Locale, fault: &Fault, seconds: i64) -> AlertText {
    let state = capitalized(state(locale, fault));
    let elapsed = duration(seconds);
    let title = match locale {
        Locale::En => format!("{state} for {elapsed}"),
        Locale::Fr => format!("{state} depuis {elapsed}"),
        Locale::Es => format!("{state} desde hace {elapsed}"),
    };
    let origin = match (place(locale, fault), locale) {
        (Some(place), Locale::En) => format!("The problem is {place}."),
        (Some(place), Locale::Fr) => format!("Le problème est {place}."),
        (Some(place), Locale::Es) => format!("El problema está {place}."),
        (None, Locale::En) => "The measurements do not tell where it comes from yet.".to_string(),
        (None, Locale::Fr) => "Les mesures ne disent pas encore d’où ça vient.".to_string(),
        (None, Locale::Es) => "Las mediciones todavía no dicen de dónde viene.".to_string(),
    };
    AlertText {
        title,
        body: sentences([Some(origin), cleared(locale, fault.zone)]),
    }
}

fn good_session(locale: Locale, matches: u32, unmeasured: u32) -> String {
    if unmeasured > 0 {
        return match (locale, matches) {
            (Locale::En, 1) => "good connection during the match measured".to_string(),
            (Locale::Fr, 1) => "bonne connexion pendant la partie mesurée".to_string(),
            (Locale::Es, 1) => "buena conexión durante la partida medida".to_string(),
            (Locale::En, _) => format!("good connection on the {matches} matches measured"),
            (Locale::Fr, _) => format!("bonne connexion sur les {matches} parties mesurées"),
            (Locale::Es, _) => format!("buena conexión en las {matches} partidas medidas"),
        };
    }
    match (locale, matches) {
        (Locale::En, 1) => "good connection during your match".to_string(),
        (Locale::Fr, 1) => "bonne connexion pendant votre partie".to_string(),
        (Locale::Es, 1) => "buena conexión durante tu partida".to_string(),
        (Locale::En, _) => format!("good connection on your {matches} matches"),
        (Locale::Fr, _) => format!("bonne connexion sur vos {matches} parties"),
        (Locale::Es, _) => format!("buena conexión en tus {matches} partidas"),
    }
}

fn not_measured(locale: Locale, count: u32) -> Option<String> {
    Some(match (locale, count) {
        (_, 0) => return None,
        (Locale::En, 1) => "1 match could not be measured.".to_string(),
        (Locale::Fr, 1) => "1 partie n’a pas pu être mesurée.".to_string(),
        (Locale::Es, 1) => "No se pudo medir 1 partida.".to_string(),
        (Locale::En, _) => format!("{count} matches could not be measured."),
        (Locale::Fr, _) => format!("{count} parties n’ont pas pu être mesurées."),
        (Locale::Es, _) => format!("No se pudieron medir {count} partidas."),
    })
}

fn matches_hit(locale: Locale, affected: u32, matches: u32) -> String {
    match (locale, affected) {
        (Locale::En, 1) => format!("1 match out of {matches}"),
        (Locale::Fr, 1) => format!("1 partie sur {matches}"),
        (Locale::Es, 1) => format!("1 partida de {matches}"),
        (Locale::En, _) => format!("{affected} matches out of {matches}"),
        (Locale::Fr, _) => format!("{affected} parties sur {matches}"),
        (Locale::Es, _) => format!("{affected} partidas de {matches}"),
    }
}

fn bad_session(locale: Locale, trouble: &SessionTrouble, facts: &SessionFacts) -> String {
    let hit = (facts.matches + facts.unmeasured > 1)
        .then(|| matches_hit(locale, trouble.affected, facts.matches));
    let place = place(locale, &trouble.fault);
    if let (false, Some(place)) = (trouble.single_place, &place) {
        let worst = match locale {
            Locale::En => format!("the worst {place}"),
            Locale::Fr => format!("la pire {place}"),
            Locale::Es => format!("la peor {place}"),
        };
        return [Some(state(locale, &trouble.fault).to_string()), hit, Some(worst)]
            .into_iter()
            .flatten()
            .collect::<Vec<_>>()
            .join(", ");
    }
    let severe = matches!(
        trouble.fault.status,
        Severity::Degraded | Severity::Critical
    );
    if let (true, Some(place)) = (severe, &place) {
        let problem = match locale {
            Locale::En => format!("problem {place}"),
            Locale::Fr => format!("problème {place}"),
            Locale::Es => format!("problema {place}"),
        };
        return match (hit, locale) {
            (Some(hit), Locale::En) => format!("{problem} during {hit}"),
            (Some(hit), Locale::Fr) => format!("{problem} pendant {hit}"),
            (Some(hit), Locale::Es) => format!("{problem} durante {hit}"),
            (None, Locale::En) => format!("{problem} during your match"),
            (None, Locale::Fr) => format!("{problem} pendant votre partie"),
            (None, Locale::Es) => format!("{problem} durante tu partida"),
        };
    }
    [Some(state(locale, &trouble.fault).to_string()), hit, place]
        .into_iter()
        .flatten()
        .collect::<Vec<_>>()
        .join(", ")
}

pub fn compose_session(locale: Locale, facts: &SessionFacts) -> AlertText {
    let (news, body) = match &facts.trouble {
        None => {
            let calm = match locale {
                Locale::En => "Nothing to report.",
                Locale::Fr => "Rien à signaler.",
                Locale::Es => "Nada que señalar.",
            };
            (
                good_session(locale, facts.matches, facts.unmeasured),
                not_measured(locale, facts.unmeasured).unwrap_or_else(|| calm.to_string()),
            )
        }
        Some(trouble) => {
            let details = match locale {
                Locale::En => "The details are in GameRoute.",
                Locale::Fr => "Le détail est dans GameRoute.",
                Locale::Es => "El detalle está en GameRoute.",
            };
            (
                bad_session(locale, trouble, facts),
                sentences([
                    trouble
                        .single_place
                        .then(|| cleared(locale, trouble.fault.zone))
                        .flatten(),
                    not_measured(locale, facts.unmeasured),
                    Some(details.to_string()),
                ]),
            )
        }
    };
    let title = match locale {
        Locale::Fr => format!("{}{NBSP}: {news}", facts.game),
        Locale::En | Locale::Es => format!("{}: {news}", facts.game),
    };
    AlertText { title, body }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SFR: &str = "Societe Francaise Du Radiotelephone - SFR SA";

    fn fault(status: Severity, zone: Option<FaultZone>, operator: Option<&str>) -> Fault {
        Fault {
            status,
            cause: Some(IncidentCause::Loss),
            zone,
            operator: operator.map(str::to_string),
        }
    }

    fn session(matches: u32, trouble: Option<(u32, Fault)>) -> SessionFacts {
        SessionFacts {
            game: "VALORANT".to_string(),
            matches,
            unmeasured: 0,
            trouble: trouble.map(|(affected, fault)| SessionTrouble {
                affected,
                single_place: true,
                fault,
            }),
        }
    }

    #[test]
    fn a_live_alert_says_where_the_problem_is_and_clears_the_router() {
        let at_sfr = fault(Severity::Critical, Some(FaultZone::Isp), Some(SFR));

        let french = compose(Locale::Fr, &at_sfr, 40);
        assert_eq!(french.title, "Connexion très instable depuis 40\u{a0}s");
        assert_eq!(
            french.body,
            "Le problème est chez SFR. Votre box n’est pas en cause."
        );
        let english = compose(Locale::En, &at_sfr, 125);
        assert_eq!(english.title, "Very unstable connection for 2\u{a0}min");
        assert_eq!(
            english.body,
            "The problem is at SFR. Your router is not the cause."
        );
        let spanish = compose(Locale::Es, &at_sfr, 125);
        assert_eq!(
            spanish.title,
            "Conexión muy inestable desde hace 2\u{a0}min"
        );
        assert_eq!(
            spanish.body,
            "El problema está en SFR. Tu router no es la causa."
        );
    }

    #[test]
    fn matches_hit_in_different_places_are_not_all_blamed_on_the_worst() {
        let mut facts = session(
            5,
            Some((4, fault(Severity::Degraded, Some(FaultZone::Isp), Some(SFR)))),
        );
        facts.trouble.as_mut().unwrap().single_place = false;

        let french = compose_session(Locale::Fr, &facts);
        assert_eq!(
            french.title,
            "VALORANT\u{a0}: connexion instable, 4 parties sur 5, la pire chez SFR"
        );
        assert_eq!(french.body, "Le détail est dans GameRoute.");
        assert_eq!(
            compose_session(Locale::En, &facts).title,
            "VALORANT: unstable connection, 4 matches out of 5, the worst at SFR"
        );
        assert_eq!(
            compose_session(Locale::Es, &facts).title,
            "VALORANT: conexión inestable, 4 partidas de 5, la peor en SFR"
        );
    }

    #[test]
    fn matches_that_could_not_be_measured_are_told() {
        let mut one = session(1, None);
        one.unmeasured = 4;
        let text = compose_session(Locale::Fr, &one);
        assert_eq!(
            text.title,
            "VALORANT\u{a0}: bonne connexion pendant la partie mesurée"
        );
        assert_eq!(text.body, "4 parties n’ont pas pu être mesurées.");

        let mut hit = session(
            3,
            Some((1, fault(Severity::Critical, Some(FaultZone::Isp), Some(SFR)))),
        );
        hit.unmeasured = 1;
        assert_eq!(
            compose_session(Locale::En, &hit).body,
            "Your router is not the cause. 1 match could not be measured. The details are in GameRoute."
        );
    }

    #[test]
    fn a_high_ping_is_called_a_high_ping() {
        let mut high = fault(Severity::Critical, Some(FaultZone::Transit), None);
        high.cause = Some(IncidentCause::Latency);

        let text = compose(Locale::Fr, &high, 30);

        assert_eq!(text.title, "Ping très haut depuis 30\u{a0}s");
        assert_eq!(
            text.body,
            "Le problème est chez un relais. Ni votre box ni votre fournisseur d’accès ne sont en cause."
        );
    }

    #[test]
    fn nobody_is_accused_nor_cleared_without_a_known_place() {
        for zone in [None, Some(FaultZone::Unlocated)] {
            assert_eq!(
                compose(Locale::Fr, &fault(Severity::Critical, zone, None), 30).body,
                "Les mesures ne disent pas encore d’où ça vient."
            );
        }
        assert_eq!(
            compose(
                Locale::Fr,
                &fault(Severity::Critical, Some(FaultZone::Home), None),
                30
            )
            .body,
            "Le problème est chez vous."
        );
    }

    #[test]
    fn a_good_session_counts_its_matches() {
        let text = compose_session(Locale::Fr, &session(6, None));
        assert_eq!(
            text.title,
            "VALORANT\u{a0}: bonne connexion sur vos 6 parties"
        );
        assert_eq!(text.body, "Rien à signaler.");
        assert_eq!(
            compose_session(Locale::Fr, &session(1, None)).title,
            "VALORANT\u{a0}: bonne connexion pendant votre partie"
        );
        assert_eq!(
            compose_session(Locale::En, &session(6, None)).title,
            "VALORANT: good connection on your 6 matches"
        );
    }

    #[test]
    fn a_bad_session_names_the_place_and_the_matches_hit() {
        let at_sfr = fault(Severity::Critical, Some(FaultZone::Isp), Some(SFR));

        let text = compose_session(Locale::Fr, &session(5, Some((4, at_sfr.clone()))));
        assert_eq!(
            text.title,
            "VALORANT\u{a0}: problème chez SFR pendant 4 parties sur 5"
        );
        assert_eq!(
            text.body,
            "Votre box n’est pas en cause. Le détail est dans GameRoute."
        );
        assert_eq!(
            compose_session(Locale::Es, &session(1, Some((1, at_sfr)))).title,
            "VALORANT: problema en SFR durante tu partida"
        );
    }

    #[test]
    fn a_light_or_unlocated_trouble_stays_a_state() {
        let light = fault(Severity::Watch, Some(FaultZone::Home), None);
        assert_eq!(
            compose_session(Locale::Fr, &session(3, Some((1, light)))).title,
            "VALORANT\u{a0}: connexion un peu instable, 1 partie sur 3, chez vous"
        );
        let unlocated = compose_session(
            Locale::Fr,
            &session(1, Some((1, fault(Severity::Degraded, None, None)))),
        );
        assert_eq!(unlocated.title, "VALORANT\u{a0}: connexion instable");
        assert_eq!(unlocated.body, "Le détail est dans GameRoute.");
    }

    #[test]
    fn unknown_codes_fall_back_to_english() {
        assert_eq!(Locale::from_code(Some("fr")), Locale::Fr);
        assert_eq!(Locale::from_code(Some("es")), Locale::Es);
        assert_eq!(Locale::from_code(Some("de")), Locale::En);
        assert_eq!(Locale::from_code(None), Locale::En);
    }
}
