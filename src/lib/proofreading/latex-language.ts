// Only resolve literal language names with a corresponding Hunspell pack.
// Generic names keep a matching regional choice (e.g. English with en_GB).
const languages = new Map<string, string>(Object.entries({
  american: "en_US", usenglish: "en_US", english: "en_US",
  british: "en_GB", ukenglish: "en_GB", australian: "en_AU", canadian: "en_CA",
  german: "de_DE", ngerman: "de_DE", austrian: "de_AT", naustrian: "de_AT",
  swissgerman: "de_CH", nswissgerman: "de_CH",
  spanish: "es_ES", mexican: "es_MX", catalan: "ca_ES", valencian: "ca_ES",
  galician: "gl_ES", basque: "eu_ES", french: "fr_FR", francais: "fr_FR",
  italian: "it_IT", portuguese: "pt_PT", portuges: "pt_PT",
  brazilian: "pt_BR", brazil: "pt_BR", dutch: "nl_NL",
  swedish: "sv_SE", danish: "da_DK", norsk: "nb_NO", nynorsk: "nn_NO",
  norwegian: "nb_NO", icelandic: "is_IS",
  estonian: "et_EE", latvian: "lv_LV", lithuanian: "lt_LT",
  polish: "pl_PL", czech: "cs_CZ", slovak: "sk_SK", slovene: "sl_SI",
  slovenian: "sl_SI", croatian: "hr_HR", serbian: "sr_RS", russian: "ru_RU",
  ukrainian: "uk_UA", bulgarian: "bg_BG", greek: "el_GR", turkish: "tr_TR",
  hungarian: "hu_HU", magyar: "hu_HU", romanian: "ro_RO", irish: "ga_IE",
  welsh: "cy_GB", scottish: "gd_GB", hebrew: "he_IL", vietnamese: "vi_VN",
  latin: "la", esperanto: "eo", breton: "br_FR", persian: "fa_IR",
  faroese: "fo_FO", frisian: "fy_NL", armenian: "hy_AM", georgian: "ka_GE",
  korean: "ko_KR", macedonian: "mk_MK", mongolian: "mn_MN", nepali: "ne_NP",
  occitan: "oc_FR", turkmen: "tk_TM",
}));

const generic = new Set(["english", "spanish", "portuguese", "german", "swedish"]);

export function latexDictionaryLocale(language: string, preferred: string): string | null {
  const name = language.trim().toLowerCase();
  const locale = languages.get(name);
  if (!locale) return null;
  return generic.has(name) && preferred.startsWith(locale.slice(0, 3)) ? preferred : locale;
}
