/**
 * What the type settings are called where they are listed rather than set:
 * the settings a style defines, the languages type can be set in.
 */
import type { TypeLanguage } from "../../types";
import { TYPE_LANGUAGES } from "../typography";
import type { StyleKey } from "./styles";
import { tr } from "../../i18n";

/** The languages type can be set in, by their own names where the editor's are not theirs. */
export const languageOptions = (): { label: string; value: TypeLanguage }[] =>
  TYPE_LANGUAGES.map((value) => ({
    value,
    label:
      value === "en-US"
        ? tr("typeFields.languageEnUs")
        : value === "en-GB"
          ? tr("typeFields.languageEnGb")
          : value === "de"
            ? tr("typeFields.languageDe")
            : value === "fr"
              ? tr("typeFields.languageFr")
              : value === "es"
                ? tr("typeFields.languageEs")
                : tr("typeFields.languageNl"),
  }));

/** What each setting is called where a style lists what it defines. */
export const styleKeyLabel = (key: StyleKey): string => {
  switch (key) {
    case "fontFamily":
      return tr("typeFields.font");
    case "fontWeight":
      return tr("typeFields.weight");
    case "fontSize":
      return tr("common.size");
    case "italic":
      return tr("typeFields.italic");
    case "underline":
      return tr("typeFields.underline");
    case "strikethrough":
      return tr("typeFields.strikethrough");
    case "smallCaps":
      return tr("typeFields.smallCaps");
    case "textTransform":
      return tr("typeFields.capitalisation");
    case "color":
      return tr("typeFields.textColour");
    case "letterSpacing":
      return tr("typeFields.tracking");
    case "lineHeight":
      return tr("typeFields.lineHeight");
    case "baselineShift":
      return tr("typeFields.baselineShift");
    case "language":
      return tr("typeFields.language");
    case "align":
      return tr("common.align");
    case "alignLast":
      return tr("textStyles.lastLine");
    case "indentLeft":
      return tr("typeFields.indentLeft");
    case "indentRight":
      return tr("typeFields.indentRight");
    case "indentFirst":
      return tr("typeFields.firstLineIndent");
    case "spaceBefore":
      return tr("typeFields.spaceBefore");
    case "spaceAfter":
      return tr("typeFields.spaceAfter");
    case "wordSpacing":
      return tr("typeFields.wordSpacing");
    case "hyphenate":
      return tr("typeFields.hyphenate");
    case "hyphenMinWord":
      return tr("typeFields.hyphenWordsLonger");
    case "hyphenBefore":
      return tr("typeFields.hyphenAfterFirst");
    case "hyphenAfter":
      return tr("typeFields.hyphenBeforeLast");
    case "hyphenSkipCaps":
      return tr("typeFields.hyphenateCapitalised");
    case "tabs":
      return tr("typeFields.tabStops");
  }
};

