import { useData } from "../state/DataContext";

/** Hinweis unter Namens-Eingabefeldern: Im DSGVO-/Pseudonym-Modus wird ein
 *  eingetippter Name beim Speichern durch ein Pseudonym ersetzt (siehe
 *  DataContext::nameFuerEingabe) — ohne den Hinweis stünde nach dem
 *  Speichern überraschend ein anderer Name in der Liste. */
export function DsgvoHinweis() {
  const { dsgvo } = useData();
  if (!dsgvo.schalter || dsgvo.zuordnung === null) return null;
  return (
    <span className="dsgvo-hinweis" data-testid="dsgvo-hinweis">
      DSGVO aktiv: Der Name wird durch ein Pseudonym ersetzt.
    </span>
  );
}
