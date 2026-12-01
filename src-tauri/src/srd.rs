//! The raw 5e-bits SRD JSON, compiled into the executable. The exe reads it locally; the server
//! includes this file too and hands it to the web client (the srd_files command).

macro_rules! srd_files {
    ($($ruleset:literal: [$($name:literal),*]),*) => {
        pub fn srd_text(ruleset: &str, name: &str) -> Option<&'static str> {
            match (ruleset, name) {
                $($(($ruleset, $name) => Some(include_str!(concat!("../../srd/raw/", $ruleset, "/5e-SRD-", $name, ".json"))),)*)*
                _ => None,
            }
        }
    };
}

srd_files! {
    "2014": ["Backgrounds", "Classes", "Conditions", "Languages", "Levels", "Races", "Spells", "Subraces"],
    "2024": ["Backgrounds", "Classes", "Conditions", "Languages", "Levels", "Species", "Spells", "Subspecies"]
}
