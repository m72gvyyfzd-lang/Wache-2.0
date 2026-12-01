/**
 * Bört-Vorschau (Fahrt-Planung Phase 2): reine Vorschau, welche Lotsen aus
 * der Einsatzstations-Liste der NÄCHSTEN Fahrt zugeordnet werden sollen.
 * Nichts hiervon verändert echte Lotsen-Datensätze — alles lebt nur in
 * dieser Vorschau (localStorage), bis es an anderer Stelle übernommen wird.
 *
 * Kandidaten sind die bestehende, sortierte Lotsenliste (siehe
 * lotsenOrdnung.ts) plus manuell über "Einzufügen" ergänzte Platzhalter,
 * an einer gewählten Position eingefügt. Die "Grenze" markiert das Ende
 * der aktuellen Fahrt-Gruppe in dieser Reihenfolge — ab dort beginnt der
 * natürliche Vorschlag für die nächste Fahrt (analog zur WR-Gruppe der
 * Listenvergaben, siehe listenvergabe.ts).
 *
 * Keine automatische Auffüll-/Nachrück-Logik: Häkchen setzen/entfernen
 * betrifft ausschließlich die angeklickte Zeile, nie eine andere. Die
 * Bestätigung ist reiner, direkt getoggelter Zustand (eine Menge von IDs).
 *
 * GESCHÜTZTE Zeilen (siehe geschuetzteKandidaten) sind vom Häkchen
 * ausgenommen und werden nie durchgestrichen: abgerufene Lotsen stecken
 * in einem laufenden Einsatz und dürfen nicht aus der Liste fallen,
 * Lotsen der aktuellen Fahrt wechseln beim "Fahrt erstellen" ohnehin
 * geschlossen in die nächste Fahrt.
 *
 * Durchgestrichen wird rein aus der aktuellen Bestätigung abgeleitet
 * (berechneDurchgestrichen) — jeder unbestätigte Kandidat, der POSITIONELL
 * zwischen dem ersten und dem letzten bestätigten Kandidaten liegt (nicht
 * an einer festen Anzahl/Fensterlänge festgemacht), PLUS jeder verhinderte
 * Kandidat bis zur Position des letzten bestätigten Kandidaten (also
 * innerhalb der geplanten nächsten Fahrt) — verhinderte Kandidaten DAHINTER
 * (jenseits der tatsächlichen Fahrtanforderung) bleiben Bereitschaftslotsen.
 * Ändert sich die Bestätigung, verschiebt sich diese Spanne automatisch mit
 * — ohne eigenen gespeicherten Zustand dafür.
 */
import type { AktuelleFahrt, Fahrt, LotsenEintrag } from "../data/types";
import { FAHRT_ZEILE_KLASSE } from "./lotsenOrdnung";
import type { LotseMitOrdnung } from "./lotsenOrdnung";
import { istVerhindert } from "./verhinderung";

export interface EinzufuegenEintrag {
  id: string;
  name: string;
  kategorie: string;
  /** Abrufstunden (Zeit bis zum Abruf) — wie am echten Lotsen, siehe
   *  LotsenEintrag.abrufStunden / lib/lotsenOrdnung.ts::ABRUF_OPTIONEN.
   *  undefined = kein Abruf gewählt. */
  abrufStunden?: number;
  bemerkung: string;
  /** Original-Index (aus `lotsen`) des Lotsen, HINTER dem der Eintrag in
   *  der Vorschau erscheinen soll; undefined = ans Ende der Liste. Bei
   *  einem "Auto"-Eintrag (siehe autoRang) wird dieser Wert laufend neu
   *  berechnet (siehe positioniereAutoEinfuegungen), ist also kein fester
   *  Anker, sondern nur der zuletzt ermittelte Stand. */
  nachIndex?: number;
  /** Nur bei "Auto"-Einfügen gesetzt: der ursprünglich gewählte Rang (z.B.
   *  "als 5. der AFA"). Dient als feste Referenz, anhand derer die Position
   *  (nachIndex) bei jeder Änderung der echten Bestätigung neu berechnet
   *  wird — siehe positioniereAutoEinfuegungen. Ein Eintrag OHNE autoRang
   *  ist ein "Man."-Eintrag mit fest gewähltem, nie neu berechnetem Anker. */
  autoRang?: number;
}

export type KandidatZeile =
  | { art: "lotse"; id: string; index: number; eintrag: LotsenEintrag; fahrtNr?: number; bb?: number }
  | { art: "einfuegung"; id: string; eintrag: EinzufuegenEintrag };

/** Fügt die "Einzufügen"-Platzhalter an ihrer gewählten Position in die
 *  sortierte Lotsenliste ein. */
export function mergeKandidaten(geordnet: LotseMitOrdnung[], einfuegungen: EinzufuegenEintrag[]): KandidatZeile[] {
  const ergebnis: KandidatZeile[] = [];
  const nachIndexEinfuegen = (index: number) => {
    for (const e of einfuegungen) {
      if (e.nachIndex === index) ergebnis.push({ art: "einfuegung", id: `n${e.id}`, eintrag: e });
    }
  };
  for (const g of geordnet) {
    ergebnis.push({ art: "lotse", id: `l${g.index}`, index: g.index, eintrag: g.eintrag, fahrtNr: g.fahrtNr, bb: g.bb });
    nachIndexEinfuegen(g.index);
  }
  for (const e of einfuegungen) {
    if (e.nachIndex === undefined) ergebnis.push({ art: "einfuegung", id: `n${e.id}`, eintrag: e });
  }
  return ergebnis;
}

/** Index der ersten Zeile NACH der aktuellen Fahrt-Gruppe — ab hier beginnt
 *  der natürliche Kandidatenpool für die nächste Fahrt. */
export function boertGrenze(kandidaten: KandidatZeile[], aktuelleFahrt: AktuelleFahrt): number {
  let i = 0;
  while (i < kandidaten.length) {
    const zeile = kandidaten[i];
    if (zeile.art !== "lotse" || zeile.eintrag.fahrt !== aktuelleFahrt) break;
    i += 1;
  }
  return i;
}

/**
 * Zeilen, deren Häkchen gesperrt ist und die nie durchgestrichen werden:
 *  - abgerufene Lotsen: sie sind in einem laufenden Einsatz. Würden sie
 *    beim "Fahrt erstellen" gelöscht, bliebe ihre Abteilung in der
 *    Versetzliste ohne zugehörigen Lotsen zurück.
 *  - Lotsen der aktuellen Fahrt: die wechseln beim "Fahrt erstellen"
 *    geschlossen in die nächste Fahrt, ein Häkchen ändert daran nichts.
 * "Aus Verhinderung"-Einträge sind nie geschützt.
 */
export function geschuetzteKandidaten(kandidaten: KandidatZeile[], aktuelleFahrt: AktuelleFahrt): Set<string> {
  const ergebnis = new Set<string>();
  for (const z of kandidaten) {
    if (z.art !== "lotse") continue;
    if (z.eintrag.abgerufen || z.eintrag.fahrt === aktuelleFahrt) ergebnis.add(z.id);
  }
  return ergebnis;
}

/** Zeilen, die "Fahrtaufmachung: Nein" tragen (§30/FT/TA-FT, siehe
 *  lib/verhinderung.ts) — ihr Häkchen bleibt gesperrt, "Vorschau
 *  generieren" schlägt sie nie vor. Anders als geschuetzteKandidaten
 *  betrifft das NICHT das Durchstreichen: ein verhinderter Lotse kann wie
 *  jeder andere nicht bestätigte Kandidat aus der Liste fallen. */
export function verhinderteKandidaten(
  kandidaten: KandidatZeile[],
  aktuelleFahrt: AktuelleFahrt,
  jetzt: Date,
): Set<string> {
  const ergebnis = new Set<string>();
  for (const z of kandidaten) {
    if (z.art !== "lotse") continue;
    if (istVerhindert(z.eintrag, aktuelleFahrt, jetzt)) ergebnis.add(z.id);
  }
  return ergebnis;
}

/** Erst-Vorschlag für "Vorschau generieren": die ersten `anzahl` Kandidaten
 *  ab der Grenze — nur ein Startpunkt, danach rein manuell per Häkchen
 *  gepflegt (keine automatische Nachpflege). Geschützte Zeilen werden
 *  übersprungen (ihr Häkchen ließe sich nachträglich nicht abwählen), der
 *  nächste freie Kandidat rückt an ihre Stelle. */
export function boertVorschlag(
  kandidaten: KandidatZeile[],
  grenze: number,
  anzahl: number,
  geschuetzt: ReadonlySet<string> = new Set(),
): Set<string> {
  const ergebnis = new Set<string>();
  for (let i = grenze; i < kandidaten.length && ergebnis.size < anzahl; i += 1) {
    if (!geschuetzt.has(kandidaten[i].id)) ergebnis.add(kandidaten[i].id);
  }
  return ergebnis;
}

/**
 * Durchgestrichen sind alle NICHT bestätigten Kandidaten, die positionell
 * zwischen dem ersten und dem letzten bestätigten Kandidaten liegen —
 * unabhängig von einer festen Anzahl. Ohne mindestens zwei bestätigte
 * Kandidaten gibt es keine Spanne und damit nichts Durchgestrichenes.
 * Geschützte Zeilen bleiben immer außen vor (siehe
 * geschuetzteKandidaten) — sonst führte gerade die gesperrte Zeile in die
 * Löschung, vor der die Sperre schützen soll.
 *
 * Verhinderte Kandidaten (siehe verhinderteKandidaten) werden zusätzlich
 * bis zur Position des LETZTEN bestätigten Kandidaten durchgestrichen,
 * auch wenn sie VOR dem ersten bestätigten Kandidaten liegen (ihr Häkchen
 * ist dauerhaft gesperrt, sie können diese Position nie einnehmen und
 * fallen deshalb wie jeder andere unbestätigte Kandidat innerhalb der
 * geplanten Fahrt heraus). Liegen sie HINTER dem letzten Bestätigten —
 * also jenseits der tatsächlichen Fahrtanforderung — bleiben sie bewusst
 * unangetastet: sie werden (vorerst) Bereitschaftslotsen, nicht gelöscht.
 */
export function berechneDurchgestrichen(
  kandidaten: KandidatZeile[],
  bestaetigt: ReadonlySet<string>,
  geschuetzt: ReadonlySet<string> = new Set(),
  verhindert: ReadonlySet<string> = new Set(),
): Set<string> {
  let erste = -1;
  let letzte = -1;
  for (let i = 0; i < kandidaten.length; i += 1) {
    if (!bestaetigt.has(kandidaten[i].id)) continue;
    if (erste === -1) erste = i;
    letzte = i;
  }
  const ergebnis = new Set<string>();
  for (let i = erste + 1; i < letzte; i += 1) {
    const id = kandidaten[i].id;
    if (!bestaetigt.has(id) && !geschuetzt.has(id)) ergebnis.add(id);
  }
  // Verhinderte Kandidaten INNERHALB der geplanten nächsten Fahrt (bis zur
  // Position des letzten bestätigten Kandidaten) fallen ebenfalls raus —
  // ihr Häkchen ist dauerhaft gesperrt, sie können diese Position nie
  // einnehmen. Verhinderte Kandidaten AUSSERHALB (hinter dem letzten
  // Bestätigten, jenseits der tatsächlichen Fahrtanforderung) bleiben
  // unangetastet als Bereitschaftslotsen stehen, nicht durchgestrichen.
  if (letzte !== -1) {
    for (let i = 0; i <= letzte; i += 1) {
      const zeile = kandidaten[i];
      if (verhindert.has(zeile.id) && !geschuetzt.has(zeile.id)) ergebnis.add(zeile.id);
    }
  }
  return ergebnis;
}

/**
 * Anzahl der Kandidaten direkt ab der Grenze, die über "Neuer Lotse" mit
 * Position "Aus §30" eingefügt wurden (siehe lib/lotsenOrdnung.ts ::
 * positionAusParagraph30: fahrt "" + Bemerkung exakt "Aus §30"). Diese
 * Funktion reiht neue §30-Lotsen IMMER ans Ende einer bereits bestehenden
 * §30-Kette direkt im Anschluss an die aktuelle Fahrt — sie bilden also
 * stets einen zusammenhängenden Block unmittelbar ab der Grenze.
 */
export function paragraph30Block(kandidaten: KandidatZeile[], grenze: number): number {
  let i = grenze;
  while (i < kandidaten.length) {
    const zeile = kandidaten[i];
    if (zeile.art !== "lotse" || zeile.eintrag.fahrt !== "" || zeile.eintrag.bemerkung !== "Aus §30") break;
    i += 1;
  }
  return i - grenze;
}

/**
 * "Auto"-Einfügen (Fahrt-Planung, Kachel "Aus Verhinderung"): ermittelt, wo
 * ein neuer Lotse eingefügt werden muss, damit er als `rang`-ter ab der
 * Grenze zählt. Gezählt wird wie beim Erst-Vorschlag (siehe boertVorschlag):
 * solange die Fahrtanforderung noch nicht erreicht ist, zählen nur NICHT
 * verhinderte Kandidaten; ist sie erreicht, zählt jeder weitere Kandidat
 * mit, ungeachtet der Verhinderung (so lässt sich auch "weit hinten",
 * jenseits des tatsächlichen Bedarfs, gezielt einsortieren).
 *
 * Ein "Aus §30"-Block direkt ab der Grenze (siehe paragraph30Block) gilt
 * dabei immer schon als besetzt: die Zählung beginnt erst DAHINTER, ein neu
 * eingefügter Lotse darf einen §30-Lotsen also nie überholen. `rang` meint
 * dabei weiterhin die ABSOLUTE Position in der ganzen Fahrt (der §30-Block
 * zählt mit) — er wird deshalb um die Blockgröße reduziert (mindestens 1),
 * bevor ab der verschobenen Zählgrenze gezählt wird: "als 1." und "als 2."
 * landen bei einem einzelnen §30-Lotsen beide direkt dahinter (nie davor),
 * "als 4." entspricht dann dem 3. Kandidaten nach dem Block.
 *
 * Liegt der Rang innerhalb der Fahrtanforderung (innerhalbAnforderung),
 * muss die Bestätigung ab der Grenze anschließend komplett neu berechnet
 * werden (siehe boertVorschlag mit den neuen Kandidaten) — bewusst kein
 * chirurgischer Einzel-Tausch: der neue Lotse reiht sich so ein, als wäre
 * er von Anfang an Teil des Kandidatenpools gewesen, auch auf die Gefahr
 * hin, dass das vorher von Hand abweichend gesetzte Häkchen zurückgesetzt
 * wird. Liegt er dahinter, ändert sich an der Bestätigung nichts.
 *
 * Platzhalter (PH, siehe FahrtPlanung.tsx): ist ein PH gesetzt UND liegt er
 * selbst (nach derselben Zählung) innerhalb der Fahrtanforderung — sonst ist
 * er wirkungslos, siehe phAktiv unten —, dann überholt kein "Aus
 * Verhinderung"-Lotse mehr den PH: liegt sein gewählter Rang auf oder vor
 * der Position des PH, wird er stattdessen direkt HINTER den PH (bzw.
 * hinter bereits dort gestapelte frühere Umleitungen) einsortiert; liegt der
 * Rang dahinter, zählt die normale Zählung unverändert weiter, der PH spielt
 * dann keine Rolle. Da sowohl die PH-Position als auch "liegt er innerhalb
 * der Fahrtanforderung" bei jedem Aufruf neu ermittelt werden, ist das von
 * selbst dynamisch: rutscht der PH durch spätere Änderungen in die
 * Fahrtanforderung rein oder raus, greift bzw. verschwindet die Umleitung
 * automatisch. Das betrifft NUR die Einsortierungsposition — welche
 * Kandidaten am Ende bestätigt sind und die Fahrt#-Nummerierung ergeben
 * sich unverändert aus der bestehenden Logik (boertVorschlag).
 *
 * nachIndex/einfuegungenSpliceIndex sind bewusst getrennt von der eigentlichen
 * EinzufuegenEintrag-Erzeugung (die kennt Name/Kat./Bemerkung aus dem
 * Formular) — der Aufrufer baut daraus den fertigen Eintrag und splict ihn
 * an der gelieferten Position in seine `einfuegungen`-Liste.
 */
export function autoEinfuegePosition(
  kandidaten: KandidatZeile[],
  einfuegungen: EinzufuegenEintrag[],
  grenze: number,
  rang: number,
  fahrtAnforderung: number,
  verhindert: ReadonlySet<string>,
  platzhalterId?: string,
): { nachIndex: number | undefined; einfuegungenSpliceIndex: number; innerhalbAnforderung: boolean } {
  // 1. Ziel-Position in `kandidaten` ermitteln — der Index, VOR dem
  //    eingefügt wird (alles ab dort rückt eine Rang-Stufe weiter). Reicht
  //    die Kandidatenliste nicht bis zum gewünschten Rang, landet das
  //    Ergebnis hinter dem letzten Kandidaten (wie "ans Ende"). Die Zählung
  //    startet erst nach einem etwaigen §30-Block (siehe oben) — und der
  //    gesuchte Rang wird um dessen Größe reduziert, da er sich weiterhin
  //    auf die GESAMTE Fahrt bezieht, deren erste Positionen der Block
  //    bereits (fest) belegt.
  const paragraph30 = paragraph30Block(kandidaten, grenze);
  const zaehlStart = grenze + paragraph30;
  const rangNachBlock = Math.max(1, rang - paragraph30);
  const fahrtAnforderungNachBlock = Math.max(0, fahrtAnforderung - paragraph30);

  // Platzhalter-Position bestimmen (siehe Dokumentation oben): der
  // zaehler-Wert, mit dem der PH-Kandidat selbst gezählt würde. Taucht er in
  // dieser Zählung gar nicht auf (nicht mehr unter den Kandidaten, oder kein
  // PH gesetzt), bleibt phPosition undefined — der PH ist dann automatisch
  // wirkungslos.
  let phPosition: number | undefined;
  let phArrayIndex: number | undefined;
  if (platzhalterId !== undefined) {
    let z = 0;
    for (let i = zaehlStart; i < kandidaten.length; i += 1) {
      const zaehltImmer = z >= fahrtAnforderungNachBlock;
      if (zaehltImmer || !verhindert.has(kandidaten[i].id)) {
        z += 1;
        if (kandidaten[i].id === platzhalterId) {
          phPosition = z;
          phArrayIndex = i;
          break;
        }
      }
    }
  }
  const phAktiv = phPosition !== undefined && phPosition <= fahrtAnforderungNachBlock;

  let ziel = kandidaten.length;
  if (phAktiv && rangNachBlock <= (phPosition as number)) {
    // Rang liegt auf oder vor der PH-Position: direkt hinter den PH (und
    // hinter bereits dort gestapelte frühere Umleitungen, erkennbar als
    // zusammenhängende Einfügungen direkt im Anschluss an ihn) einsortieren
    // — die Anker/Geschwister-Logik unten sortiert mehrere Umleitungen
    // dann automatisch in Rang-Reihenfolge untereinander ein.
    let i = (phArrayIndex as number) + 1;
    while (i < kandidaten.length && kandidaten[i].art === "einfuegung") i += 1;
    ziel = i;
  } else {
    let zaehler = 0;
    for (let i = zaehlStart; i < kandidaten.length; i += 1) {
      const zaehltImmer = zaehler >= fahrtAnforderungNachBlock;
      if (zaehltImmer || !verhindert.has(kandidaten[i].id)) {
        zaehler += 1;
        if (zaehler === rangNachBlock) {
          ziel = i;
          break;
        }
      }
    }
  }

  // 2. Anker: der letzte ECHTE Lotse vor der Ziel-Position — sein
  //    Original-Index wird zum nachIndex. Bereits vorhandene
  //    Einzufügen-Einträge am selben Anker (Geschwister) dazwischen
  //    bestimmen die genaue Splice-Position innerhalb von `einfuegungen`:
  //    der letzte Geschwister-Eintrag VOR der Ziel-Position ist der
  //    unmittelbare Vorgänger, dahinter wird gesplict.
  let ankerPos = -1;
  for (let i = ziel - 1; i >= 0; i -= 1) {
    if (kandidaten[i].art === "lotse") {
      ankerPos = i;
      break;
    }
  }
  const nachIndex = ankerPos === -1 ? undefined : (kandidaten[ankerPos] as { index: number }).index;

  let vorgaengerId: string | undefined;
  for (let i = ankerPos + 1; i < ziel; i += 1) {
    if (kandidaten[i].art === "einfuegung") vorgaengerId = kandidaten[i].id.slice(1);
  }

  let einfuegungenSpliceIndex: number;
  if (vorgaengerId !== undefined) {
    einfuegungenSpliceIndex = einfuegungen.findIndex((e) => e.id === vorgaengerId) + 1;
  } else {
    // Kein Geschwister vor der Ziel-Position — liegt eines DAHINTER (selber
    // Anker), muss unser neuer Eintrag davor gesplict werden, sonst würde
    // er sich hinter es sortieren.
    const nachfolgerIdx = einfuegungen.findIndex((e) => e.nachIndex === nachIndex);
    einfuegungenSpliceIndex = nachfolgerIdx === -1 ? einfuegungen.length : nachfolgerIdx;
  }

  return { nachIndex, einfuegungenSpliceIndex, innerhalbAnforderung: rang <= fahrtAnforderung };
}

/**
 * Hält die Positionen aller "Auto"-eingefügten Lotsen dynamisch aktuell:
 * läuft komplett neu durch, sobald sich die echte Bestätigung (Häkchen der
 * ECHTEN Lotsen bzw. "Man."-Einträge) ändert, und setzt jeden Auto-Eintrag
 * erneut an die Position, die seinem ursprünglich gewählten Rang entspricht
 * (siehe autoEinfuegePosition) — so bleibt ein "als 5. der AFA" auch dann
 * an der 5. Position, wenn sich die Zusammensetzung davor durch manuelle
 * Häkchen-Änderungen verschiebt. Mehrere Auto-Einträge werden dabei in
 * aufsteigender Rang-Reihenfolge neu einsortiert (wie bei mehreren
 * einzelnen Einfüge-Vorgängen hintereinander).
 *
 * "Man."-Einträge (ohne autoRang) sind davon unberührt: ihr Anker wurde vom
 * User bewusst fest gewählt und wandert nie automatisch mit.
 *
 * Gibt zusätzlich zurück, welche Auto-Einträge aktuell innerhalb der
 * Fahrtanforderung liegen (autoBestaetigt) — ihr Häkchen ist rein
 * automatisch abgeleitet und für den User gesperrt (siehe FahrtPlanung.tsx:
 * das Häkchen eines Auto-Eintrags darf nicht gleichzeitig frei togglebar
 * UND von seiner eigenen, laufend neu berechneten Position abhängig sein —
 * das wäre ein Zirkelbezug). Es lebt deshalb nicht in der normalen, direkt
 * getoggelten "bestaetigt"-Menge, sondern wird dort separat hinzugefügt.
 *
 * platzhalterId wird unverändert an jeden autoEinfuegePosition-Aufruf
 * weitergegeben (siehe dort) — gilt nur für "Auto"-Einträge, "Man."-Anker
 * bleiben davon komplett unberührt.
 */
export function positioniereAutoEinfuegungen(
  einfuegungenEingabe: EinzufuegenEintrag[],
  geordnet: LotseMitOrdnung[],
  aktuelleFahrt: AktuelleFahrt,
  jetzt: Date,
  fahrtAnforderung: number,
  bestaetigtEcht: ReadonlySet<string>,
  platzhalterId?: string | null,
): { einfuegungen: EinzufuegenEintrag[]; autoBestaetigt: Set<string> } {
  const manEintraege = einfuegungenEingabe.filter((e) => e.autoRang === undefined);
  const autoEintraege = einfuegungenEingabe
    .filter((e) => e.autoRang !== undefined)
    .sort((a, b) => (a.autoRang as number) - (b.autoRang as number));

  let ergebnis: EinzufuegenEintrag[] = [...manEintraege];
  const autoBestaetigt = new Set<string>();

  for (const auto of autoEintraege) {
    const kandidatenZwischenstand = mergeKandidaten(geordnet, ergebnis);
    const grenzeZwischenstand = boertGrenze(kandidatenZwischenstand, aktuelleFahrt);
    const verhindertZwischenstand = verhinderteKandidaten(kandidatenZwischenstand, aktuelleFahrt, jetzt);
    const effektiveAnforderung = Math.max(fahrtAnforderung, bestaetigtEcht.size + autoBestaetigt.size);
    const platz = autoEinfuegePosition(
      kandidatenZwischenstand,
      ergebnis,
      grenzeZwischenstand,
      auto.autoRang as number,
      effektiveAnforderung,
      verhindertZwischenstand,
      platzhalterId ?? undefined,
    );
    const positioniert: EinzufuegenEintrag = { ...auto, nachIndex: platz.nachIndex };
    ergebnis = [
      ...ergebnis.slice(0, platz.einfuegungenSpliceIndex),
      positioniert,
      ...ergebnis.slice(platz.einfuegungenSpliceIndex),
    ];
    if (platz.innerhalbAnforderung) autoBestaetigt.add(`n${auto.id}`);
  }

  return { einfuegungen: ergebnis, autoBestaetigt };
}

/**
 * Zeilenfarbe der Bört-Vorschau-Tabelle: rein visuelle Vorschau, ändert
 * nichts an der echten Fahrt-Zuweisung. Bestätigte Kandidaten zeigen die
 * Farbe der NÄCHSTEN Fahrt (Vorschau, wohin sie wechseln würden);
 * durchgestrichene (siehe berechneDurchgestrichen) zeigen "Bereitschaft"
 * (keine Farbe); alle anderen zeigen unverändert ihre eigene, echte
 * Fahrt-Farbe.
 */
export function vorschauFahrtKlasse(
  zeile: KandidatZeile,
  bestaetigt: ReadonlySet<string>,
  istDurchgestrichen: boolean,
  naechste: AktuelleFahrt,
): string {
  if (bestaetigt.has(zeile.id)) return FAHRT_ZEILE_KLASSE[naechste] ?? "";
  if (istDurchgestrichen) return "";
  const fahrt: Fahrt = zeile.art === "lotse" ? zeile.eintrag.fahrt : "";
  return FAHRT_ZEILE_KLASSE[fahrt] ?? "";
}
