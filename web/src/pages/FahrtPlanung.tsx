/**
 * Fahrt-Planung: Vorausplanung der nächsten Fahrt.
 *
 * Oben die Steuerleiste (aktuelle/nächste Fahrt + "Daten ermitteln"),
 * darunter drei Kacheln: "Jobs Brb" (editierbare Zählfelder, per Knopf
 * aus den Listen befüllt — der vorherige Wert bleibt dezent in Klammern
 * sichtbar), "Lotsen aktuell" und "Seestation" (reine Info, live
 * berechnet) sowie "Fahrt" (Bedarf/Anforderung je Richtung).
 *
 * Darunter Phase 2, die Karte "Bört-Vorschau": eine reine Vorschau, welche
 * Lotsen der Einsatzstations-Liste der nächsten Fahrt zugeordnet werden
 * sollen — nichts davon verändert echte Lotsen-Datensätze (siehe
 * lib/boertVorschau.ts für die Ableitungslogik). "Vorschau generieren"
 * schlägt einmalig die ersten `fahrtAnforderung` Kandidaten ab der
 * aktuellen Fahrt-Gruppe vor; danach ist jedes Häkchen rein manuell — kein
 * automatisches Nachrücken oder Verdrängen. Ein unbestätigter Kandidat
 * zwischen dem ersten und letzten bestätigten wird dezent durchgestrichen
 * dargestellt (reine Ableitung aus der aktuellen Bestätigung, nicht an
 * einer festen Anzahl festgemacht). "Einzufügen" ergänzt die Vorschau um
 * neue, noch nicht in der Einsatzstation geführte Lotsen (z.B. aus
 * Urlaub) an einer frei wählbaren Position.
 */
import { useEffect, useMemo, useState } from "react";
import { getAbteilzeitSettings, LOTSEN_KATEGORIEN } from "@wache/core";
import { DsgvoHinweis } from "../components/DsgvoHinweis";
import { FrageModal } from "../components/FrageModal";
import { Modal } from "../components/Modal";
import { PageHeader } from "../components/PageHeader";
import type { AktuelleFahrt, LotsenEintrag } from "../data/types";
import {
  berechneDurchgestrichen,
  boertGrenze,
  boertVorschlag,
  geschuetzteKandidaten,
  mergeKandidaten,
  positioniereAutoEinfuegungen,
  verhinderteKandidaten,
  vorschauFahrtKlasse,
  type EinzufuegenEintrag,
} from "../lib/boertVorschau";
import {
  endeNaechsterFahrt,
  folgeFahrt,
  PLANBARE_FAHRTEN,
  zaehleJobsBrb,
  zaehleLotsenAktuell,
  zaehleSeestation,
} from "../lib/fahrtplanung";
import { formatUhrzeit } from "../lib/format";
import { ABRUF_OPTIONEN, formatAbrufOption, formatAbrufzeit, sortiereUndNummeriere } from "../lib/lotsenOrdnung";
import { useData } from "../state/DataContext";
import {
  FAHRT_PLANUNG_KEY,
  ladeFahrtRueckgaengig,
  loescheFahrtRueckgaengig,
  speichereFahrtRueckgaengig,
} from "../state/storage";
// Gruppenrahmen der "Fahrt"-Kachel nutzen die Dashboard-Klassen; die
// Bört-Vorschau-Tabelle nutzt Tabellen-/Fahrt-Farb-Klassen der Einsatzstation.
import "../components/ZahlenTile.css";
import "./Einsatzstation.css";
import "./FahrtPlanung.css";

const settings = getAbteilzeitSettings("Wechsel Tide");

/** So lange lässt sich ein "Fahrt erstellen" zurücknehmen. Danach ist die
 *  neue Fahrt im Betrieb angekommen (Lotsen abgerufen, abgeteilt) — ein
 *  Zurückrollen richtete mehr Schaden an, als es behebt. Der Schnappschuss
 *  wird dann verworfen. */
const RUECKGAENGIG_FRIST_MS = 30 * 60_000;

interface FeldDef {
  key: FeldKey;
  label: string;
  /** wird von "Daten ermitteln" aus den Listen befüllt — die übrigen
   *  Felder (lose Abgänge, im Zulauf, Reserve) sind reine Handeingaben. */
  ermittelt: boolean;
}

/** Linker Block: zwei dezent umrahmte Paare (Hamburg-Seite / NOK-Seite). */
const LINKE_RAHMEN: FeldDef[][] = [
  [
    { key: "hamburg", label: "aus HH", ermittelt: true },
    { key: "loseAbgaenge", label: "lose Abgänge", ermittelt: false },
  ],
  [
    { key: "nok", label: "im NOK", ermittelt: true },
    { key: "imZulauf", label: "im Zulauf", ermittelt: false },
  ],
];

/** Rechter Block: Liegende oben, dann Radar/Vergaben/AG/Reserve. */
const RECHTE_FELDER: FeldDef[] = [
  { key: "liegend", label: "Liegende Schiffe", ermittelt: true },
  { key: "radar", label: "Radar", ermittelt: true },
  { key: "vergaben", label: "Listenvergaben", ermittelt: true },
  { key: "ag", label: "AG", ermittelt: true },
  { key: "reserve", label: "Reserve", ermittelt: false },
];

type FeldKey = "hamburg" | "loseAbgaenge" | "nok" | "imZulauf" | "liegend" | "radar" | "vergaben" | "ag" | "reserve";
type Werte = Record<FeldKey, string>;

/** Auswahl im "Lotse hinzufügen"-Fenster: Einsortierung manuell (bestehendes
 *  "nach X"-Dropdown) oder automatisch über eine Rang-Zahl (siehe
 *  lib/boertVorschau.ts::autoEinfuegePosition). */
type EinfuegenModus = "auto" | "man";

/** Rang-Auswahl für "Auto": 1–40 deckt jede realistische Bört-Länge ab —
 *  eine Zahl jenseits der tatsächlichen Kandidatenzahl landet einfach ganz
 *  am Ende (siehe autoEinfuegePosition). */
const RANG_OPTIONEN = Array.from({ length: 40 }, (_, i) => i + 1);

const LEERE_WERTE: Werte = {
  hamburg: "",
  loseAbgaenge: "",
  nok: "",
  imZulauf: "",
  liegend: "",
  radar: "",
  vergaben: "",
  ag: "",
  reserve: "",
};

interface Gespeichert {
  aktuelle?: AktuelleFahrt;
  naechste?: AktuelleFahrt;
  werte?: Partial<Werte>;
  vorherige?: Partial<Werte>;
  einfuegungen?: EinzufuegenEintrag[];
  bestaetigt?: string[];
  /** Platzhalter-Kandidat (Kandidaten-ID) — nur Vorbereitung, siehe
   *  Punkt 2.2.2, lebt rein in dieser Planung. */
  platzhalterId?: string | null;
  /** Aktivierungskette der Ablauf-Knöpfe: "Daten ermitteln" schaltet
   *  "Vorschau generieren" frei (datenErmittelt), das wiederum
   *  "Fahrt erstellen" (generiert). */
  datenErmittelt?: boolean;
  generiert?: boolean;
}

/** Anzeige des Vorwerts neben dem Feld: leer bleibt leer, eine 0 wird —
 *  wie bei allen anderen leeren Werten der App — als "–" gezeigt. */
function vorwertText(wert: string | undefined): string {
  if (wert === undefined || wert === "") return "";
  return Number(wert) === 0 ? "(–)" : `(${wert})`;
}

function ladeGespeichert(): Gespeichert {
  try {
    return JSON.parse(localStorage.getItem(FAHRT_PLANUNG_KEY) ?? "{}") as Gespeichert;
  } catch {
    return {};
  }
}

export function FahrtPlanung() {
  const {
    jobs,
    lotsen,
    abteilungen,
    seeSchiffe,
    seeAbteilungen,
    seestationLotsen,
    aktuelleFahrt,
    setAktuelleFahrt,
    setLotsenListe,
    nameFuerEingabe,
  } = useData();

  const [gespeichert] = useState<Gespeichert>(() => ladeGespeichert());
  const [aktuelle, setAktuelle] = useState<AktuelleFahrt>(gespeichert.aktuelle ?? aktuelleFahrt);
  const [naechste, setNaechste] = useState<AktuelleFahrt>(gespeichert.naechste ?? folgeFahrt(gespeichert.aktuelle ?? aktuelleFahrt));
  const [werte, setWerte] = useState<Werte>({ ...LEERE_WERTE, ...gespeichert.werte });
  const [vorherige, setVorherige] = useState<Partial<Werte>>(gespeichert.vorherige ?? {});

  // --- Bört-Vorschau (Phase 2) — siehe lib/boertVorschau.ts. Reine Vorschau,
  // "bestaetigt" ist der einzige vom User direkt getoggelte Zustand: ein
  // Häkchen betrifft ausschließlich die eigene Zeile, keine automatische
  // Nachpflege anderer Zeilen. "einfuegungenEingabe" ist die ROHE Eingabe
  // (Name/Kat./Bemerkung + entweder fester Anker ("Man.") oder gewählter
  // Rang ("Auto")) — die tatsächliche Position der Auto-Einträge wird
  // daraus laufend neu abgeleitet (siehe positioniereAutoEinfuegungen
  // unten), nicht hier gespeichert.
  const [einfuegungenEingabe, setEinfuegungenEingabe] = useState<EinzufuegenEintrag[]>(gespeichert.einfuegungen ?? []);
  const [bestaetigt, setBestaetigt] = useState<Set<string>>(new Set(gespeichert.bestaetigt ?? []));
  const [datenErmittelt, setDatenErmittelt] = useState(gespeichert.datenErmittelt ?? false);
  const [generiert, setGeneriert] = useState(gespeichert.generiert ?? false);
  // --- "Fahrt erstellen": Bestätigungsdialog + einstufiges Rückgängig über
  // einen localStorage-Schnappschuss (siehe storage.ts) — er überlebt auch
  // ein Neuladen der Seite.
  const [fahrtDialogOffen, setFahrtDialogOffen] = useState(false);
  const [resetFrage, setResetFrage] = useState(false);
  const [rueckgaengigDa, setRueckgaengigDa] = useState(() => {
    const snap = ladeFahrtRueckgaengig();
    return snap !== undefined && Date.now() - snap.zeit <= RUECKGAENGIG_FRIST_MS;
  });
  const [einfuegenOffen, setEinfuegenOffen] = useState(false);
  const [neuModus, setNeuModus] = useState<EinfuegenModus>("auto");
  const [neuName, setNeuName] = useState("");
  const [neuKat, setNeuKat] = useState("");
  const [neuAbruf, setNeuAbruf] = useState("");
  const [neuBemerkung, setNeuBemerkung] = useState("");
  const [neuNachIndex, setNeuNachIndex] = useState("");
  const [neuAutoRang, setNeuAutoRang] = useState("");

  // --- Platzhalter (PH): rein für die Bört-Vorschau-Einsortierung, lebt
  // NICHT am Lotsen selbst und wird bei "Fahrt erstellen" nicht übernommen.
  // Höchstens ein Kandidat gleichzeitig, deshalb ein einzelner Wert statt
  // einer Markierung pro Zeile.
  const [platzhalterId, setPlatzhalterId] = useState<string | null>(gespeichert.platzhalterId ?? null);
  const [phDialog, setPhDialog] = useState<{ id: string; name: string } | null>(null);
  const [phAuswahl, setPhAuswahl] = useState<"setzen" | "entfernen" | null>(null);

  // Minuten-Tick: das Fahrt-Fenster und die Info-Kacheln hängen an der Uhr.
  const [jetzt, setJetzt] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setJetzt(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);

  // Abgelaufene Rückgängig-Schnappschüsse verwerfen — beim Laden der Seite
  // und danach an jedem Zeit-Tick, damit der Knopf ohne Neuladen ausgeht
  // und der Schnappschuss nicht liegen bleibt.
  useEffect(() => {
    const snap = ladeFahrtRueckgaengig();
    if (snap === undefined) {
      if (rueckgaengigDa) setRueckgaengigDa(false);
      return;
    }
    if (jetzt.getTime() - snap.zeit > RUECKGAENGIG_FRIST_MS) {
      loescheFahrtRueckgaengig();
      setRueckgaengigDa(false);
    }
  }, [jetzt, rueckgaengigDa]);

  useEffect(() => {
    const daten: Gespeichert = {
      aktuelle,
      naechste,
      werte,
      vorherige,
      einfuegungen: einfuegungenEingabe,
      bestaetigt: [...bestaetigt],
      platzhalterId,
      datenErmittelt,
      generiert,
    };
    localStorage.setItem(FAHRT_PLANUNG_KEY, JSON.stringify(daten));
  }, [aktuelle, naechste, werte, vorherige, einfuegungenEingabe, bestaetigt, platzhalterId, datenErmittelt, generiert]);

  function handleAktuelle(fahrt: AktuelleFahrt) {
    setAktuelle(fahrt);
    // Die nächste Fahrt folgt dem Schema automatisch — der User kann sie
    // danach bewusst abweichend setzen (mit Hinweis).
    setNaechste(folgeFahrt(fahrt));
  }

  const schemaBruch = naechste !== folgeFahrt(aktuelle);
  const endeNaechste = endeNaechsterFahrt(naechste, jetzt);

  function handleErmitteln() {
    const zaehlung = zaehleJobsBrb(jobs, abteilungen, settings, endeNaechste);
    const neu: Partial<Werte> = {
      hamburg: String(zaehlung.hamburg),
      nok: String(zaehlung.nok),
      liegend: String(zaehlung.liegend),
      radar: String(zaehlung.radar),
      vergaben: String(zaehlung.vergaben),
      ag: String(zaehlung.ag),
    };
    // Vorwerte für ALLE Felder merken, auch für die von Hand gepflegten
    // (lose Abgänge, im Zulauf, Reserve): beim erneuten Einlesen soll
    // überall der bisherige Stand zum Vergleich danebenstehen. Nur beim
    // allerersten Einlesen gibt es nichts zu vergleichen.
    const alteVorwerte: Partial<Werte> = {};
    for (const key of Object.keys(LEERE_WERTE) as FeldKey[]) {
      if (werte[key] !== "") alteVorwerte[key] = werte[key];
    }
    setVorherige(alteVorwerte);
    setWerte((w) => ({ ...w, ...neu }));
    // Schritt 1 der Ablauf-Kette erledigt — schaltet "Vorschau generieren" frei.
    setDatenErmittelt(true);
  }

  const lotsenAktuell = zaehleLotsenAktuell(lotsen, abteilungen, seestationLotsen, aktuelle);
  const seestation = zaehleSeestation(seeSchiffe, seeAbteilungen, endeNaechste);

  // "Fahrt"-Kachel: je Richtung Bedarf und Anforderung.
  //
  // ausgehend — Bedarf ist die Summe aller Zählfelder der Jobs-Brb-Kachel
  // (leere Felder zählen als 0; das AG-Feld enthält bereits Lotsen, nicht
  // Jobs). Die Anforderung zieht davon die Lotsen ab, die noch in der
  // laufenden Fahrt sind: sie deckt nur, was darüber hinaus gebraucht
  // wird — reichen sie aus, ist nichts anzufordern (0 statt negativ).
  const zahl = (key: FeldKey) => Number(werte[key]) || 0;
  const bedarfAusgehend = (Object.keys(LEERE_WERTE) as FeldKey[]).reduce((summe, key) => summe + zahl(key), 0);
  const anforderungAusgehend = Math.max(0, bedarfAusgehend - lotsenAktuell.inFahrt);

  // einkommend — Bedarf sind die bis zum Planungsende benötigten Lotsen
  // (dieselbe Zahl wie in der Seestations-Kachel). Die Anforderung zieht
  // davon ab, was bis dahin ohnehin zur Verfügung steht: alle Lotsen der
  // Kachel "Lotsen aktuell" (in der Fahrt, im Fahrwasser, auf Seestation)
  // plus die für ausgehend bereits angeforderten Lotsen — die kommen mit
  // ihrem Job zur Seestation und stehen dort anschließend bereit. Deckt
  // das den Bedarf, ist nichts anzufordern (0 statt negativ).
  //
  // Nicht jeder ausgehend angeforderte Lotse landet aber auf der
  // Seestation: Listenvergaben und Radar-Jobs enden im Revier. Für die
  // einkommende Rechnung zählt deshalb nur die Anforderung ohne diese
  // beiden Felder.
  const seestationsWirksamerBedarf = bedarfAusgehend - zahl("vergaben") - zahl("radar");
  const anforderungAusgehendSeestation = Math.max(0, seestationsWirksamerBedarf - lotsenAktuell.inFahrt);
  const vorhandenEinkommend =
    lotsenAktuell.inFahrt + lotsenAktuell.fahrwasser + lotsenAktuell.aufSeestation + anforderungAusgehendSeestation;
  const anforderungEinkommend = Math.max(0, seestation.lotsenBedarf - vorhandenEinkommend);

  // Was insgesamt für die nächste Fahrt anzufordern ist: beide Richtungen
  // zusammen.
  const fahrtAnforderung = anforderungAusgehend + anforderungEinkommend;

  // --- Bört-Vorschau: Kandidaten = sortierte Lotsenliste (bezogen auf die
  // hier gewählte "aktuelle Fahrt") plus die "Einzufügen"-Platzhalter an
  // ihrer gewählten Position. "bestaetigt" ist reiner, direkt getoggelter
  // Zustand (für ECHTE Lotsen und "Man."-Einträge) — "durchgestrichen" eine
  // reine Ableitung daraus (siehe lib/boertVorschau.ts): jeder Unbestätigte
  // zwischen dem ersten und letzten Bestätigten, unabhängig von einer
  // festen Anzahl.
  const geordnet = useMemo(() => sortiereUndNummeriere(lotsen, aktuelle), [lotsen, aktuelle]);

  // Basis-Kandidaten OHNE Einzufügen-Einträge: Grenze/Geschützt/Verhindert
  // hängen ausschließlich an den ECHTEN Lotsen (siehe jeweilige Funktion —
  // Einzufügen-Zeilen werden dort stets übersprungen) und müssen deshalb
  // unabhängig von den (davon selbst abhängigen) Auto-Positionen berechnet
  // werden — sonst entstünde ein Zirkelbezug. Das Ergebnis ist identisch zu
  // einer Berechnung aus den vollen Kandidaten.
  const kandidatenOhneEinfuegen = useMemo(() => mergeKandidaten(geordnet, []), [geordnet]);
  const grenze = useMemo(() => boertGrenze(kandidatenOhneEinfuegen, aktuelle), [kandidatenOhneEinfuegen, aktuelle]);
  // Gesperrte Zeilen: abgerufene Lotsen (stecken in einem Einsatz) und
  // alle Lotsen der aktuellen Fahrt (wechseln ohnehin geschlossen mit).
  // Sie bekommen kein Häkchen und werden nie durchgestrichen.
  const geschuetzt = useMemo(
    () => geschuetzteKandidaten(kandidatenOhneEinfuegen, aktuelle),
    [kandidatenOhneEinfuegen, aktuelle],
  );
  // "Fahrtaufmachung: Nein" (§30/FT/TA-FT, siehe lib/verhinderung.ts): kein
  // Häkchen, nie als Vorschlag — anders als geschuetzt aber weiterhin ganz
  // normal durchstreichbar (siehe verhinderteKandidaten).
  const verhindert = useMemo(
    () => verhinderteKandidaten(kandidatenOhneEinfuegen, aktuelle, jetzt),
    [kandidatenOhneEinfuegen, aktuelle, jetzt],
  );

  // "Auto"-Einträge laufend neu positionieren: bei jeder Änderung der
  // echten Bestätigung (Häkchen) neu durchgerechnet, damit ein "als 5. der
  // AFA" auch nach nachträglichen Häkchen-Änderungen noch an der 5.
  // Position sitzt (siehe lib/boertVorschau.ts). "Man."-Einträge bleiben an
  // ihrem fest gewählten Anker unberührt.
  const autoPositioniert = useMemo(
    () =>
      positioniereAutoEinfuegungen(
        einfuegungenEingabe,
        geordnet,
        aktuelle,
        jetzt,
        fahrtAnforderung,
        bestaetigt,
        platzhalterId,
      ),
    [einfuegungenEingabe, geordnet, aktuelle, jetzt, fahrtAnforderung, bestaetigt, platzhalterId],
  );
  const einfuegungen = autoPositioniert.einfuegungen;
  const kandidaten = useMemo(() => mergeKandidaten(geordnet, einfuegungen), [geordnet, einfuegungen]);

  // Anzeige-Name des tatsächlich VORANGEHENDEN Kandidaten je Einzufügen-
  // Eintrag (für die Kachel "Aus Verhinderung", "Man."-Anzeige "nach X"):
  // nachIndex zeigt immer auf einen ECHTEN Lotsen, auch wenn als Anker ein
  // Auto-Eintrag gewählt wurde (dessen eigener Anker) — hier wird stattdessen
  // der tatsächlich davorstehende Kandidat in der aktuellen Reihenfolge
  // aufgelöst, damit "nach NEU" auch wirklich "nach NEU" anzeigt.
  const einfuegungVorgaengerName = useMemo(() => {
    const map = new Map<string, string>();
    for (let i = 1; i < kandidaten.length; i += 1) {
      const z = kandidaten[i];
      if (z.art === "einfuegung") map.set(z.eintrag.id, kandidaten[i - 1].eintrag.name);
    }
    return map;
  }, [kandidaten]);

  // IDs aller "Auto"-Einträge (unabhängig davon, ob sie gerade innerhalb der
  // Fahrtanforderung liegen): ihr Häkchen ist rein automatisch abgeleitet
  // und für den User gesperrt — wäre es frei togglebar UND gleichzeitig von
  // seiner eigenen, laufend neu berechneten Position abhängig, entstünde
  // ein Zirkelbezug (Toggle ändert Anforderung → ändert Position → ändert
  // Häkchen → ...). Deshalb leben diese IDs nie in der rohen "bestaetigt".
  const autoEingefuegtIds = useMemo(
    () => new Set(einfuegungenEingabe.filter((e) => e.autoRang !== undefined).map((e) => `n${e.id}`)),
    [einfuegungenEingabe],
  );
  // Effektive Bestätigung für Anzeige/Ableitung: die rohe, direkt
  // getoggelte Bestätigung PLUS die automatisch abgeleitete der
  // Auto-Einträge (autoPositioniert.autoBestaetigt).
  const bestaetigtEffektiv = useMemo(
    () => new Set([...bestaetigt, ...autoPositioniert.autoBestaetigt]),
    [bestaetigt, autoPositioniert],
  );

  const durchgestrichen = useMemo(
    () => berechneDurchgestrichen(kandidaten, bestaetigtEffektiv, geschuetzt, verhindert),
    [kandidaten, bestaetigtEffektiv, geschuetzt, verhindert],
  );
  // Positions-Auswahl für "Einzufügen" (Punkt 4.1): echte, bestätigte Lotsen
  // ("die vorgeschlagene nächste Fahrt") UND bereits bestätigte frühere
  // Einzufügen-Einträge selbst (sowohl "Man." als auch "Auto") — sonst
  // ließe sich ein weiterer Lotse "aus Verhinderung" nicht hinter einen
  // schon hinzugefügten setzen. Technisch bekommt der neue Eintrag denselben
  // nachIndex wie der gewählte Eintrag (eine Momentaufnahme der aktuell
  // gültigen Position): mehrere Einzufügen-Einträge mit gleichem nachIndex
  // reihen sich in mergeKandidaten() ohnehin in Einfüge-Reihenfolge
  // hintereinander ein. Wandert ein als Anker gewählter Auto-Eintrag später
  // durch eine weitere Häkchen-Änderung an eine andere Position, bleibt der
  // neue "Man."-Eintrag bewusst an seinem fest gewählten Anker stehen —
  // "Man." bedeutet gerade: einmal gewählt, dauerhaft fix. Durchgestrichene
  // sind per Definition nicht bestätigt und damit schon ausgenommen.
  const fensterLotsenOptionen = useMemo(() => {
    const optionen: { id: string; name: string; nachIndex: number | undefined }[] = [];
    // Der letzte Lotse der bestehenden Fahrt selbst ist geschützt (kein
    // Häkchen möglich, siehe geschuetzteKandidaten) und taucht deshalb sonst
    // gar nicht als "nach X"-Ziel auf — ohne ihn startet die Auswahl eine
    // Position zu spät (erst ab dem ersten bestätigten Kandidaten).
    const letzterBestehender = grenze > 0 ? kandidaten[grenze - 1] : undefined;
    if (letzterBestehender?.art === "lotse") {
      optionen.push({ id: letzterBestehender.id, name: letzterBestehender.eintrag.name, nachIndex: letzterBestehender.index });
    }
    for (const z of kandidaten) {
      if (!bestaetigtEffektiv.has(z.id)) continue;
      if (z.art === "lotse") optionen.push({ id: z.id, name: z.eintrag.name, nachIndex: z.index });
      else optionen.push({ id: z.id, name: z.eintrag.name, nachIndex: z.eintrag.nachIndex });
    }
    return optionen;
  }, [kandidaten, bestaetigtEffektiv, grenze]);

  function handleVorschauGenerieren() {
    setBestaetigt(boertVorschlag(kandidaten, grenze, fahrtAnforderung, new Set([...geschuetzt, ...verhindert, ...autoEingefuegtIds])));
    // Platzhalter-Vorbereitung: ein Kandidat, dessen Bemerkung bereits "PH"
    // enthält, gilt automatisch als gesetzt (siehe Punkt 2.2.2) — wie beim
    // übrigen Erst-Vorschlag ein einmaliger Schritt, kein laufender Abgleich.
    const phKandidat = kandidaten.find((z) => z.eintrag.bemerkung.includes("PH"));
    setPlatzhalterId(phKandidat?.id ?? null);
    setGeneriert(true);
  }

  /** Ein Häkchen betrifft ausschließlich die eigene Zeile — keine
   *  automatische Auffüll- oder Verdrängungslogik. Auto-Einträge haben kein
   *  direkt togglebares Häkchen (siehe autoEingefuegtIds). */
  function toggleHaekchen(id: string) {
    if (geschuetzt.has(id) || verhindert.has(id) || autoEingefuegtIds.has(id)) return;
    setBestaetigt((s) => {
      const neu = new Set(s);
      if (neu.has(id)) neu.delete(id);
      else neu.add(id);
      return neu;
    });
  }

  // --- "Fahrt erstellen": Zähler für den Bestätigungsdialog.
  const anzahlGestrichen = useMemo(
    () => kandidaten.filter((z) => z.art === "lotse" && durchgestrichen.has(z.id)).length,
    [kandidaten, durchgestrichen],
  );
  const anzahlNeu = useMemo(
    () => einfuegungen.filter((e) => bestaetigtEffektiv.has(`n${e.id}`)).length,
    [einfuegungen, bestaetigtEffektiv],
  );

  /**
   * Überträgt die Vorschau in die echte Einsatzstations-Liste:
   * - jeder Kandidat mit Häkchen bekommt fahrt = nächste Fahrt,
   * - ALLE Lotsen der bisherigen aktuellen Fahrt wechseln ebenfalls in die
   *   nächste Fahrt (auch abgeteilte) — die alte und die neue Besatzung
   *   bilden zusammen die neue Fahrt,
   * - Durchgestrichene werden komplett aus der Liste gelöscht,
   * - bestätigte "Aus Verhinderung"-Einträge werden als neue Lotsen an
   *   ihrer gewählten Position angelegt (Törn-Zähler 0, per Quick-Edit
   *   pflegbar),
   * - alle übrigen bleiben unverändert,
   * - die aktuelle Fahrt (global + Seite) springt auf die nächste Fahrt,
   * - danach wird die Planung geleert (Zählfelder, Häkchen, Verhinderungs-
   *   Einträge, Ablauf-Kette) — der Rückgängig-Schnappschuss sichert den
   *   kompletten Stand von davor, Aufräumen und Rückgängig vertragen sich
   *   also.
   */
  function handleFahrtErstellen() {
    const vorher: Gespeichert = {
      aktuelle,
      naechste,
      werte,
      vorherige,
      einfuegungen: einfuegungenEingabe,
      bestaetigt: [...bestaetigt],
      platzhalterId,
      datenErmittelt,
      generiert,
    };
    speichereFahrtRueckgaengig({ lotsen, aktuelleFahrt, zeit: Date.now(), fahrtPlanung: vorher });

    const geloescht = new Set<number>();
    const uebernommen = new Set<number>();
    for (const z of kandidaten) {
      if (z.art !== "lotse") continue;
      if (bestaetigtEffektiv.has(z.id)) uebernommen.add(z.index);
      else if (durchgestrichen.has(z.id)) geloescht.add(z.index);
    }
    const neu: { origIndex?: number; eintrag: LotsenEintrag }[] = [];
    lotsen.forEach((l, i) => {
      if (geloescht.has(i)) return;
      const wechselt = uebernommen.has(i) || l.fahrt === aktuelle;
      neu.push({ origIndex: i, eintrag: wechselt ? { ...l, fahrt: naechste } : l });
    });
    for (const e of einfuegungen) {
      if (!bestaetigtEffektiv.has(`n${e.id}`)) continue;
      const neuerLotse: LotsenEintrag = {
        name: e.name,
        kategorie: e.kategorie,
        fahrt: naechste,
        abrufStunden: e.abrufStunden,
        elbehafen: false,
        toern2Plus2: 0,
        toernWb: 0,
        toernWr: 0,
        toernHulo: 0,
        bemerkung: e.bemerkung,
      };
      const pos = e.nachIndex === undefined ? -1 : neu.findIndex((n) => n.origIndex === e.nachIndex);
      if (pos === -1) neu.push({ eintrag: neuerLotse });
      else neu.splice(pos + 1, 0, { eintrag: neuerLotse });
    }

    setLotsenListe(neu.map((n) => n.eintrag));
    setAktuelleFahrt(naechste);
    setAktuelle(naechste);
    setNaechste(folgeFahrt(naechste));
    // Planung aufräumen: alles zurück auf leer für die nächste Runde.
    setWerte({ ...LEERE_WERTE });
    setVorherige({});
    setEinfuegungenEingabe([]);
    setBestaetigt(new Set());
    setPlatzhalterId(null);
    setDatenErmittelt(false);
    setGeneriert(false);
    setRueckgaengigDa(true);
    setFahrtDialogOffen(false);
  }

  /** Stellt den Stand von unmittelbar vor dem letzten "Fahrt erstellen"
   *  wieder her — Lotsen-Liste, aktuelle Fahrt und den Zustand dieser
   *  Seite. Einstufig: danach ist der Schnappschuss verbraucht. */
  function handleRueckgaengig() {
    const snap = ladeFahrtRueckgaengig();
    if (!snap || Date.now() - snap.zeit > RUECKGAENGIG_FRIST_MS) {
      loescheFahrtRueckgaengig();
      setRueckgaengigDa(false);
      return;
    }
    setLotsenListe(snap.lotsen);
    setAktuelleFahrt(snap.aktuelleFahrt);
    const fp = snap.fahrtPlanung as Gespeichert | undefined;
    if (fp) {
      if (fp.aktuelle) setAktuelle(fp.aktuelle);
      if (fp.naechste) setNaechste(fp.naechste);
      setWerte({ ...LEERE_WERTE, ...fp.werte });
      setVorherige(fp.vorherige ?? {});
      setEinfuegungenEingabe(fp.einfuegungen ?? []);
      setBestaetigt(new Set(fp.bestaetigt ?? []));
      setPlatzhalterId(fp.platzhalterId ?? null);
      setDatenErmittelt(fp.datenErmittelt ?? false);
      setGeneriert(fp.generiert ?? false);
    }
    loescheFahrtRueckgaengig();
    setRueckgaengigDa(false);
  }

  /** Setzt NUR den Entwurf dieser Seite zurück (Fahrt-Auswahl, Zählfelder,
   *  Bört-Vorschau, Ablauf-Kette) — unabhängig von "Rückgängig": eine
   *  bereits vollzogene "Fahrt erstellen" bleibt über deren eigenen
   *  Schnappschuss weiter rücknehmbar. Der persistierende Effekt oben
   *  schreibt den geleerten Stand automatisch in den localStorage. */
  function handleFahrtPlanungReset() {
    setAktuelle(aktuelleFahrt);
    setNaechste(folgeFahrt(aktuelleFahrt));
    setWerte({ ...LEERE_WERTE });
    setVorherige({});
    setEinfuegungenEingabe([]);
    setBestaetigt(new Set());
    setPlatzhalterId(null);
    setDatenErmittelt(false);
    setGeneriert(false);
    setResetFrage(false);
  }

  /** "Man.": wie bisher — nachIndex der gewählten Option (siehe
   *  fensterLotsenOptionen) wird 1:1 übernommen, auch wenn die Option
   *  selbst ein zuvor bestätigter "Einzufügen"-Eintrag war (siehe
   *  dortiger Kommentar). Keine Rückwirkung auf die Bestätigung, der Anker
   *  bleibt dauerhaft fest (keine laufende Neuberechnung).
   *
   *  "Auto": nur der gewählte Rang wird gespeichert (autoRang) — die
   *  tatsächliche Position wird laufend von positioniereAutoEinfuegungen
   *  abgeleitet (siehe dort und die Memo-Kette oben), nicht hier einmalig
   *  berechnet. Landet der neue Eintrag innerhalb der EFFEKTIVEN
   *  Anforderung (berücksichtigt ein manuelles Häkchen-Override über die
   *  berechnete Fahrtanforderung hinaus), wird die Bestätigung der ECHTEN
   *  Lotsen/"Man."-Einträge ab der Grenze komplett neu durchgerechnet —
   *  bewusst kein chirurgischer Einzel-Tausch, der neue Lotse reiht sich so
   *  ein, als wäre er von Anfang an Teil des Kandidatenpools gewesen, auch
   *  auf die Gefahr hin, dass ein vorher von Hand abweichend gesetztes
   *  Häkchen zurückgesetzt wird. Auto-Einträge selbst werden dabei aus dem
   *  Auswahl-Pool ausgenommen (siehe autoEingefuegtIds) — ihr eigener
   *  bestätigt-Status kommt ausschließlich aus autoBestaetigt. */
  function handleEinfuegenHinzufuegen() {
    const eingabe = neuName.trim();
    if (!eingabe) return;
    if (neuModus === "auto" && !Number(neuAutoRang)) return;
    // Der Entwurf liegt außerhalb des Context — im DSGVO-Modus den Namen
    // deshalb hier schon gegen sein Pseudonym tauschen.
    const name = nameFuerEingabe(eingabe);

    if (neuModus === "auto") {
      const rang = Number(neuAutoRang);
      if (!rang) return;
      const eintrag: EinzufuegenEintrag = {
        id: crypto.randomUUID(),
        name,
        kategorie: neuKat,
        abrufStunden: neuAbruf === "" ? undefined : Number(neuAbruf),
        bemerkung: neuBemerkung.trim(),
        autoRang: rang,
      };
      const neueEingabe = [...einfuegungenEingabe, eintrag];
      const neuPositioniert = positioniereAutoEinfuegungen(
        neueEingabe,
        geordnet,
        aktuelle,
        jetzt,
        fahrtAnforderung,
        bestaetigt,
        platzhalterId,
      );
      if (neuPositioniert.autoBestaetigt.has(`n${eintrag.id}`)) {
        // Ziel-Gesamtzahl bleibt STABIL (wird durch das Einfügen nicht
        // größer) — Grundlage ist die Lage VOR diesem Einfügen (rohe
        // Bestätigung + bereits zuvor bestätigte Auto-Einträge). Der neue
        // Eintrag verdrängt damit einen echten Kandidaten, statt die
        // Gesamtzahl um eins zu erhöhen (sonst würde jedes weitere
        // Einfügen die Bilanz künstlich aufblähen).
        const kandidatenNeu = mergeKandidaten(geordnet, neuPositioniert.einfuegungen);
        const effektiveAnforderungNeu = Math.max(fahrtAnforderung, bestaetigt.size + autoPositioniert.autoBestaetigt.size);
        const autoIdsNeu = new Set(
          neuPositioniert.einfuegungen.filter((e) => e.autoRang !== undefined).map((e) => `n${e.id}`),
        );
        const anzahlReal = Math.max(0, effektiveAnforderungNeu - neuPositioniert.autoBestaetigt.size);
        setBestaetigt(boertVorschlag(kandidatenNeu, grenze, anzahlReal, new Set([...geschuetzt, ...verhindert, ...autoIdsNeu])));
      }
      setEinfuegungenEingabe(neueEingabe);
    } else {
      const gewaehlt = fensterLotsenOptionen.find((o) => o.id === neuNachIndex);
      const eintrag: EinzufuegenEintrag = {
        id: crypto.randomUUID(),
        name,
        kategorie: neuKat,
        abrufStunden: neuAbruf === "" ? undefined : Number(neuAbruf),
        bemerkung: neuBemerkung.trim(),
        nachIndex: neuNachIndex === "" ? undefined : gewaehlt?.nachIndex,
      };
      setEinfuegungenEingabe((liste) => [...liste, eintrag]);
    }

    setNeuName("");
    setNeuBemerkung("");
    setNeuAutoRang("");
    setEinfuegenOffen(false);
  }

  function handleEinfuegenEntfernen(id: string) {
    setEinfuegungenEingabe((liste) => liste.filter((e) => e.id !== id));
    const kid = `n${id}`;
    setBestaetigt((s) => (s.has(kid) ? new Set([...s].filter((x) => x !== kid)) : s));
    setPlatzhalterId((p) => (p === kid ? null : p));
  }

  function feldZeile(feld: FeldDef) {
    return (
      <label key={feld.key} className="fahrt-feld">
        <span className="fahrt-feld__label">{feld.label}</span>
        <input
          type="number"
          min={0}
          inputMode="numeric"
          value={werte[feld.key]}
          onChange={(e) => setWerte((w) => ({ ...w, [feld.key]: e.target.value }))}
        />
        {/* Vorwert des letzten Einlesens — für ermittelte wie für von
            Hand gepflegte Felder. Eine 0 steht wie überall sonst als "–". */}
        <span className="fahrt-feld__vorwert">{vorwertText(vorherige[feld.key])}</span>
      </label>
    );
  }

  return (
    <div>
      <PageHeader title="Fahrt-Planung" centered />

      <div className="fahrt-kachel fahrt-steuer">
        <label className="fahrt-steuer__feld">
          aktuelle Fahrt
          <select value={aktuelle} onChange={(e) => handleAktuelle(e.target.value as AktuelleFahrt)}>
            {PLANBARE_FAHRTEN.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
        </label>
        <label className="fahrt-steuer__feld">
          nächste Fahrt
          <select value={naechste} onChange={(e) => setNaechste(e.target.value as AktuelleFahrt)}>
            {PLANBARE_FAHRTEN.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
        </label>
        {schemaBruch && (
          <span className="fahrt-steuer__hinweis">
            ⚠ passt nicht zum Schema — nach {aktuelle} folgt üblicherweise {folgeFahrt(aktuelle)}
          </span>
        )}
        <span className="fahrt-steuer__spacer" />
        <span className="fahrt-steuer__fenster">Fenster bis {formatUhrzeit(endeNaechste)}</span>
        {/* Ablauf-Kette: die Knöpfe schalten sich der Reihe nach frei —
            Daten einlesen → Vorschau generieren → Fahrt erstellen →
            Rückgängig. */}
        <button type="button" className="btn btn--accent" onClick={handleErmitteln}>
          Daten einlesen
        </button>
        <button type="button" className="btn btn--accent" disabled={!datenErmittelt} onClick={handleVorschauGenerieren}>
          Vorschau generieren
        </button>
        <button type="button" className="btn btn--accent" disabled={!generiert} onClick={() => setFahrtDialogOffen(true)}>
          Fahrt erstellen
        </button>
        <button
          type="button"
          className="btn"
          disabled={!rueckgaengigDa}
          onClick={handleRueckgaengig}
          title={`Letztes 'Fahrt erstellen' rückgängig machen (bis ${RUECKGAENGIG_FRIST_MS / 60_000} Min. danach)`}
        >
          Rückgängig
        </button>
        <button type="button" className="btn btn--danger" onClick={() => setResetFrage(true)} title="Nur den Entwurf dieser Seite zurücksetzen">
          Reset
        </button>
      </div>

      <div className="fahrt-reihe">
        <section className="fahrt-kachel fahrt-jobs">
          <h3 className="fahrt-kachel__titel">Jobs Brb</h3>
          <div className="fahrt-jobs__gruppen">
            <div className="fahrt-jobs__links">
              {LINKE_RAHMEN.map((rahmen, ri) => (
                <div key={ri} className="fahrt-jobs__rahmen">
                  {rahmen.map((feld) => feldZeile(feld))}
                </div>
              ))}
            </div>
            <div className="fahrt-jobs__gruppe">{RECHTE_FELDER.map((feld) => feldZeile(feld))}</div>
          </div>
        </section>

        <div className="fahrt-rechts">
          <div className="fahrt-info-reihe">
            <section className="fahrt-kachel fahrt-info">
              <h3 className="fahrt-kachel__titel">Lotsen aktuell</h3>
              <div className="fahrt-info__zeilen">
                <div className="fahrt-feld">
                  <span className="fahrt-feld__label">in der Fahrt</span>
                  <output>{lotsenAktuell.inFahrt}</output>
                </div>
                <div className="fahrt-feld">
                  <span className="fahrt-feld__label">im Fahrwasser</span>
                  <output>{lotsenAktuell.fahrwasser}</output>
                </div>
                <div className="fahrt-feld">
                  <span className="fahrt-feld__label">Auf Seestation</span>
                  <output>{lotsenAktuell.aufSeestation}</output>
                </div>
              </div>
            </section>

            <section className="fahrt-kachel fahrt-info">
              <h3 className="fahrt-kachel__titel">Seestation</h3>
              <div className="fahrt-info__zeilen">
                <div className="fahrt-feld">
                  <span className="fahrt-feld__label">aktuelle ETAs</span>
                  <output>
                    {seestation.etasBis}
                    <span className="fahrt-info__gesamt"> / {seestation.etasGesamt}</span>
                  </output>
                </div>
                <div className="fahrt-feld">
                  <span className="fahrt-feld__label">benötigte Lotsen</span>
                  <output>
                    {seestation.lotsenBedarf}
                    <span className="fahrt-info__gesamt"> / {seestation.lotsenBedarfGesamt}</span>
                  </output>
                </div>
              </div>
            </section>
          </div>

          {/* Zusammenfassung beider Richtungen — Gruppenrahmen im Stil der
              Dashboard-Kacheln (siehe components/ZahlenTile.css). Wächst
              mit (siehe CSS), damit die rechte Spalte insgesamt so hoch
              wird wie "Jobs Brb" links. */}
          <section className="fahrt-kachel fahrt-bilanz" data-testid="kachel-fahrt">
            <h3 className="fahrt-kachel__titel">Fahrt</h3>
            <div className="fahrt-bilanz__inhalt">
              <div className="fahrt-bilanz__gruppen">
                <fieldset className="zahlen-tile__gruppe" data-testid="fahrt-ausgehend">
                  <legend className="zahlen-tile__titel">ausgehend</legend>
                  <div className="zahlen-tile__werte">
                    <div className="zahlen-tile__spalte">
                      <span className="zahlen-tile__kuerzel">Bedarf</span>
                      <span className="zahlen-tile__zahl">{bedarfAusgehend}</span>
                    </div>
                    <div className="zahlen-tile__spalte">
                      <span className="zahlen-tile__kuerzel">Anforderung</span>
                      <span className="zahlen-tile__zahl">{anforderungAusgehend}</span>
                    </div>
                  </div>
                </fieldset>
                <fieldset className="zahlen-tile__gruppe" data-testid="fahrt-einkommend">
                  <legend className="zahlen-tile__titel">einkommend</legend>
                  <div className="zahlen-tile__werte">
                    <div className="zahlen-tile__spalte">
                      <span className="zahlen-tile__kuerzel">Bedarf</span>
                      <span className="zahlen-tile__zahl">{seestation.lotsenBedarf}</span>
                    </div>
                    <div className="zahlen-tile__spalte">
                      <span className="zahlen-tile__kuerzel">Anforderung</span>
                      <span className="zahlen-tile__zahl">{anforderungEinkommend}</span>
                    </div>
                  </div>
                </fieldset>
              </div>
              {/* Gesamtanforderung beider Richtungen — ein Rahmen im selben
                  Stil, so hoch wie die beiden links zusammen. Beide Spalten
                  füllen die Zeilenhöhe aus (siehe CSS), damit sie unabhängig
                  von Gerät und Schriftgröße bündig abschließen. */}
              <div className="fahrt-bilanz__gesamt-zelle">
                <fieldset className="zahlen-tile__gruppe fahrt-bilanz__gesamt" data-testid="fahrt-anforderung">
                  <legend className="zahlen-tile__titel">Fahrtanforderung</legend>
                  <span className="fahrt-bilanz__gesamt-zahl">{fahrtAnforderung}</span>
                </fieldset>
              </div>
            </div>
          </section>
        </div>
      </div>

      {/* Bört-Vorschau und Aus Verhinderung erst zeigen, wenn "Vorschau
          generieren" gelaufen ist — vorher gibt es nichts zu bestätigen
          und die Positions-Auswahl in "Aus Verhinderung" wäre leer. */}
      {generiert && (
      <div className="boert-reihe">
        <section className="fahrt-kachel boert-vorschau">
          <div className="boert-kopf">
            <h3 className="boert-kopf__titel">Bört-Vorschau</h3>
            <span className={`boert-bilanz ${bestaetigtEffektiv.size === fahrtAnforderung ? "boert-bilanz--ok" : "boert-bilanz--fehlt"}`}>
              bestätigt {bestaetigtEffektiv.size} / {fahrtAnforderung}
            </span>
          </div>

          <div className="tabelle-scroll boert-tabelle-scroll">
            <table className="lotsen-table">
              <thead>
                <tr>
                  <th className="num">Fahrt #</th>
                  <th>Name</th>
                  <th className="num">Kat.</th>
                  <th className="num">Abr.</th>
                  <th className="num">BB</th>
                  <th>Bemerkungen</th>
                  <th className="num ph-spalte">PH</th>
                  <th className="num">Confirm</th>
                </tr>
              </thead>
              <tbody>
                {/* Laufender Zähler für die Fahrt-#-Spalte: beginnt bei 0 und
                    zählt für jeden bestätigten Kandidaten eins weiter —
                    zeigt so dessen Position INNERHALB der neuen Fahrt
                    (beginnend bei 1), unabhängig von der Nummerierung der
                    aktuellen Fahrt. Die eigentliche, fortlaufende
                    Fahrt-Nummerierung beim "Fahrt erstellen" ist davon
                    unberührt — das betrifft nur diese Vorschau-Spalte. */}
                {(() => {
                  let neueFahrtZaehler = 0;
                  return kandidaten.map((zeile) => {
                  const istEingefuegt = zeile.art === "einfuegung";
                  const eintrag = zeile.eintrag;
                  const istDurchgestrichen = durchgestrichen.has(zeile.id);
                  const fahrtKlasse = vorschauFahrtKlasse(zeile, bestaetigtEffektiv, istDurchgestrichen, naechste);
                  // Platzhalter-Vorbereitung (Punkt 2.2.2): Lotsen der
                  // aktuellen Fahrt wechseln ohnehin geschlossen mit —
                  // für sie ist kein Platzhalter sinnvoll setzbar.
                  const gehoertAktuellerFahrt = zeile.art === "lotse" && zeile.eintrag.fahrt === aktuelle;
                  const istBestaetigtZeile = bestaetigtEffektiv.has(zeile.id);
                  if (istBestaetigtZeile) neueFahrtZaehler += 1;
                  return (
                    <tr
                      key={zeile.id}
                      className={`${fahrtKlasse} ${istDurchgestrichen ? "boert-zeile--abgelehnt" : ""}`}
                      onDoubleClick={() => {
                        if (gehoertAktuellerFahrt) return;
                        setPhAuswahl(null);
                        setPhDialog({ id: zeile.id, name: eintrag.name });
                      }}
                    >
                      <td className="num muted">
                        {istBestaetigtZeile ? neueFahrtZaehler : zeile.art === "lotse" ? zeile.fahrtNr ?? "·" : "–"}
                      </td>
                      <td className="cell-name">
                        {eintrag.name}
                        {istEingefuegt && (
                          <>
                            <span className="boert-neu-badge">neu</span>
                            <button
                              type="button"
                              className="btn btn--icon boert-entfernen"
                              title="Einzufügen-Eintrag entfernen"
                              onClick={() => handleEinfuegenEntfernen((zeile.eintrag as EinzufuegenEintrag).id)}
                            >
                              ✕
                            </button>
                          </>
                        )}
                      </td>
                      <td className="num">{eintrag.kategorie === "" ? "–" : eintrag.kategorie}</td>
                      <td className="num muted">{formatAbrufzeit(zeile.eintrag.abrufStunden) || "·"}</td>
                      <td className="num muted">{zeile.art === "lotse" ? zeile.bb ?? "·" : "–"}</td>
                      <td className="muted">{eintrag.bemerkung}</td>
                      <td className="num ph-spalte">{platzhalterId === zeile.id ? "⚠️" : ""}</td>
                      <td className="num">
                        <input
                          type="checkbox"
                          checked={bestaetigtEffektiv.has(zeile.id)}
                          disabled={geschuetzt.has(zeile.id) || verhindert.has(zeile.id) || autoEingefuegtIds.has(zeile.id)}
                          title={
                            geschuetzt.has(zeile.id)
                              ? zeile.art === "lotse" && zeile.eintrag.abgerufen
                                ? "abgerufen — bleibt in der Liste"
                                : "in der aktuellen Fahrt — wechselt ohnehin mit"
                              : verhindert.has(zeile.id)
                                ? "verhindert (§30 / FT / TA-FT) — Fahrtaufmachung: Nein"
                                : autoEingefuegtIds.has(zeile.id)
                                  ? "automatisch eingefügt — Häkchen folgt der berechneten Position"
                                  : undefined
                          }
                          onChange={() => toggleHaekchen(zeile.id)}
                        />
                      </td>
                    </tr>
                  );
                  });
                })()}
                {kandidaten.length === 0 && (
                  <tr>
                    <td colSpan={8} style={{ textAlign: "center", padding: 20 }} className="muted">
                      keine Lotsen
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* Eigene Karte (1/4 Breite, rechts neben der Bört-Vorschau) — die
            Ablauf-Knöpfe sitzen oben in der Steuerleiste. */}
        <section className="fahrt-kachel boert-einfuegen">
          <h3 className="fahrt-kachel__titel">Aus Verhinderung</h3>
          <button
            type="button"
            className="btn btn--accent boert-einfuegen__oeffnen"
            onClick={() => {
              setNeuModus("auto");
              setNeuName("");
              setNeuKat("");
              setNeuAbruf("");
              setNeuBemerkung("");
              setNeuNachIndex("");
              setNeuAutoRang("");
              setEinfuegenOffen(true);
            }}
          >
            Lotse hinzufügen
          </button>

            {einfuegungen.length > 0 && (
              <ul className="boert-einfuegen__liste">
                {einfuegungen.map((e) => (
                  <li key={e.id}>
                    <div className="boert-einfuegen__eintrag-zeile1">
                      <span className="boert-einfuegen__eintrag-name">{e.name}</span>
                      <span className="boert-einfuegen__eintrag-kat">{e.kategorie === "" ? "Volllotse" : e.kategorie}</span>
                    </div>
                    <span className="muted boert-einfuegen__eintrag-position">
                      {e.autoRang !== undefined
                        ? `als ${e.autoRang}. der ${naechste}`
                        : e.nachIndex === undefined
                          ? "am Ende"
                          : `nach ${einfuegungVorgaengerName.get(e.id) ?? lotsen[e.nachIndex]?.name ?? "?"}`}
                      {e.bemerkung ? ` · ${e.bemerkung}` : ""}
                    </span>
                    <button type="button" className="btn btn--small btn--danger" onClick={() => handleEinfuegenEntfernen(e.id)}>
                      Entfernen
                    </button>
                  </li>
                ))}
              </ul>
            )}
        </section>
      </div>
      )}

      {fahrtDialogOffen && (
        <Modal title="Fahrt erstellen" onClose={() => setFahrtDialogOffen(false)} maxWidth="420px" titelZentriert>
          <div className="fahrt-dialog">
            {/* Die Fahrt-Kürzel (MoFa/MiFa/AFA) tragen das Wort "Fahrt"
                bereits in sich — deshalb kein "-Fahrt" dahinter. */}
            <p className="fahrt-dialog__hinweis">
              Die Fahrt wird von {aktuelle} auf {naechste} umgestellt
            </p>
            <ul className="fahrt-dialog__punkte">
              <li>
                {bestaetigtEffektiv.size} {bestaetigtEffektiv.size === 1 ? "Lotse" : "Lotsen"} in die {naechste} nehmen
              </li>
              <li>
                {anzahlGestrichen} {anzahlGestrichen === 1 ? "Lotse fällt" : "Lotsen fallen"} raus
              </li>
              <li>
                {anzahlNeu} {anzahlNeu === 1 ? "Lotse kommt" : "Lotsen kommen"} aus Verhinderung dazu
              </li>
            </ul>
            <div className="fahrt-dialog__knoepfe">
              <button type="button" className="btn" onClick={() => setFahrtDialogOffen(false)}>
                Abbrechen
              </button>
              <button type="button" className="btn btn--accent" onClick={handleFahrtErstellen}>
                Fahrt erstellen
              </button>
            </div>
          </div>
        </Modal>
      )}

      {resetFrage && (
        <Modal title="Fahrt-Planung zurücksetzen" onClose={() => setResetFrage(false)} maxWidth="420px" titelZentriert>
          <FrageModal
            frage="Soll der aktuelle Entwurf der Fahrt-Planung zurückgesetzt werden? Zählfelder, Bört-Vorschau und Verhinderungs-Einträge gehen verloren. Eine bereits erstellte Fahrt bleibt über 'Rückgängig' weiter rücknehmbar."
            zentriert
            onJa={handleFahrtPlanungReset}
            onNein={() => setResetFrage(false)}
          />
        </Modal>
      )}

      {einfuegenOffen && (
        <Modal title="Lotse hinzufügen" onClose={() => setEinfuegenOffen(false)} maxWidth="420px" titelZentriert>
          <div className="job-form boert-einfuegen-dialog">
            <div className="job-form__row">
              <label className="job-form__grow2">
                Name
                <input type="text" value={neuName} onChange={(e) => setNeuName(e.target.value)} autoFocus />
              </label>
              <label>
                Kat.
                <select value={neuKat} onChange={(e) => setNeuKat(e.target.value)}>
                  {LOTSEN_KATEGORIEN.map((kat) => (
                    <option key={kat} value={kat}>
                      {kat === "" ? "Volllotse" : kat}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Abr.
                <select value={neuAbruf} onChange={(e) => setNeuAbruf(e.target.value)}>
                  {ABRUF_OPTIONEN.map((wert) => (
                    <option key={wert ?? "leer"} value={wert ?? ""}>
                      {formatAbrufOption(wert)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <DsgvoHinweis />

            <div className="job-form__row">
              <div className="boert-toggle boert-einfuegen-dialog__modus" role="group" aria-label="Einsortierung">
                <button
                  type="button"
                  className={"boert-toggle__btn" + (neuModus === "auto" ? " boert-toggle__btn--aktiv" : "")}
                  onClick={() => setNeuModus("auto")}
                >
                  Auto
                </button>
                <button
                  type="button"
                  className={"boert-toggle__btn" + (neuModus === "man" ? " boert-toggle__btn--aktiv" : "")}
                  onClick={() => setNeuModus("man")}
                >
                  Man.
                </button>
              </div>
              {neuModus === "auto" ? (
                <select
                  className="boert-einfuegen-dialog__position"
                  value={neuAutoRang}
                  onChange={(e) => setNeuAutoRang(e.target.value)}
                  required
                >
                  <option value="" disabled>
                    – bitte wählen –
                  </option>
                  {RANG_OPTIONEN.map((n) => (
                    <option key={n} value={n}>
                      als {n}. der {naechste}
                    </option>
                  ))}
                </select>
              ) : (
                <select
                  className="boert-einfuegen-dialog__position"
                  value={neuNachIndex}
                  onChange={(e) => setNeuNachIndex(e.target.value)}
                >
                  <option value="">am Ende</option>
                  {fensterLotsenOptionen.map(({ id, name }) => (
                    <option key={id} value={id}>
                      nach {name}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <label>
              Bemerkungen
              <input
                type="text"
                placeholder="z.B. aus Urlaub"
                value={neuBemerkung}
                onChange={(e) => setNeuBemerkung(e.target.value)}
              />
            </label>

            <div className="job-form__actions">
              <span className="job-form__spacer" />
              <button
                type="button"
                className="btn btn--accent"
                onClick={handleEinfuegenHinzufuegen}
                disabled={!neuName.trim() || (neuModus === "auto" && neuAutoRang === "")}
              >
                Hinzufügen
              </button>
            </div>
          </div>
        </Modal>
      )}

      {phDialog && (
        <Modal title="Platzhalter setzen" onClose={() => setPhDialog(null)} maxWidth="320px" titelZentriert>
          <div className="job-form">
            <p className="boert-ph-dialog__name">{phDialog.name}</p>
            <div className="boert-toggle" role="group" aria-label="Platzhalter">
              <button
                type="button"
                className={"boert-toggle__btn" + (phAuswahl === "setzen" ? " boert-toggle__btn--aktiv" : "")}
                disabled={platzhalterId === phDialog.id}
                onClick={() => setPhAuswahl("setzen")}
              >
                PH setzen
              </button>
              <button
                type="button"
                className={"boert-toggle__btn" + (phAuswahl === "entfernen" ? " boert-toggle__btn--aktiv" : "")}
                disabled={platzhalterId !== phDialog.id}
                onClick={() => setPhAuswahl("entfernen")}
              >
                PH entfernen
              </button>
            </div>
            <div className="job-form__actions">
              <button type="button" className="btn btn--ghost" onClick={() => setPhDialog(null)}>
                Abbrechen
              </button>
              <span className="job-form__spacer" />
              <button
                type="button"
                className="btn btn--accent"
                disabled={phAuswahl === null}
                onClick={() => {
                  setPlatzhalterId(phAuswahl === "setzen" ? phDialog.id : null);
                  setPhDialog(null);
                }}
              >
                Übernehmen
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
