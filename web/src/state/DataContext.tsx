import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { getAbteilzeitSettings } from "@wache/core";
import { mockJobs, mockLotsenliste, mockSeeSchiffe } from "../data/mockData";
import type {
  Abteilung,
  AktuelleFahrt,
  EhListe,
  HwBrbEingabe,
  JobEintrag,
  LotsenEintrag,
  SeeAbteilung,
  SeeSchiff,
  SeestationLotse,
} from "../data/types";
import { agAbteilzeitVon, setHwBrbAktuell, setZeitrechnung } from "../lib/coreJob";
import type { ZeitOverrides, ZeitrechnungsModus } from "../lib/coreJob";
import { setAgPlanungEinstellungen as setAgPlanungEinstellungenSingleton } from "../lib/seestation";
import type { AgPlanungEinstellungen } from "../lib/seestation";
import { toernFeldFuerTypLabel } from "../lib/listenvergabe";
import { fuegeLotseEin, tauschePositionen, verschiebeHinter } from "../lib/lotsenOrdnung";
import { erweitereZuordnung, namenInStores, pseudonymisiereEingaben, zuEcht, zuPseudonym } from "../lib/pseudonym";
import type { DsgvoZustand, PseudonymZuordnung, Umbenenner } from "../lib/pseudonym";
import {
  benenneFahrtPlanungUm,
  DSGVO_KEY,
  ladeAbteilungen,
  ladeAktuelleFahrt,
  ladeANrZaehler,
  ladeDsgvo,
  ladeEhListe,
  ladeHwBrb,
  ladeVorschauAktiv,
  loescheFahrtPlanung,
  speichereEhListe,
  speichereVorschauAktiv,
  ladeJobIdZaehler,
  ladeJobs,
  ladeLetzteVNr,
  ladeLotsen,
  ladeSeeAbteilungen,
  ladeSeeSchiffe,
  ladeSeestationLotsen,
  ladeVerbrauchteVNrn,
  ladeVNrStart,
  namenInFahrtPlanung,
  speichereAbteilungen,
  speichereAktuelleFahrt,
  speichereANrZaehler,
  speichereDsgvo,
  speichereHwBrb,
  speichereJobIdZaehler,
  speichereJobs,
  speichereLetzteVNr,
  speichereLotsen,
  speichereSeeAbteilungen,
  speichereSeeSchiffe,
  speichereSeestationLotsen,
  speichereVerbrauchteVNrn,
  speichereVNrStart,
} from "./storage";

interface DataContextValue {
  jobs: JobEintrag[];
  lotsen: LotsenEintrag[];
  /** vergibt die interne Job-ID selbst — eine im Eintrag gesetzte id wird ignoriert */
  addJob: (job: JobEintrag) => void;
  updateJob: (id: number, job: JobEintrag) => void;
  deleteJob: (id: number) => void;
  /** nachIndex: Original-Index, hinter dem eingefügt wird (-1 = ganz an
   *  den Anfang, undefined = ans Ende) — siehe lib/lotsenOrdnung.ts. */
  addLotse: (lotse: LotsenEintrag, nachIndex?: number) => void;
  updateLotse: (index: number, lotse: LotsenEintrag) => void;
  deleteLotse: (index: number) => void;
  /** Tauscht die Positionen zweier Lotsen (inkl. gegenseitiger Fahrt-Übernahme) */
  tauscheLotsen: (indexA: number, indexB: number) => void;
  /** Verschiebt den Lotsen an quellIndex hinter den an zielIndex (inkl. Fahrt-Übernahme) */
  verschiebeLotse: (quellIndex: number, zielIndex: number) => void;
  /** Ersetzt die komplette Lotsen-Liste in einem Schritt — für Massen-
   *  Umbauten wie "Fahrt erstellen" (Fahrt-Planung) und deren Rückgängig. */
  setLotsenListe: (liste: LotsenEintrag[]) => void;
  aktuelleFahrt: AktuelleFahrt;
  setAktuelleFahrt: (fahrt: AktuelleFahrt) => void;
  /** letzte vergebene V-Nr. (0–999), Settings-Tab */
  letzteVNr: number;
  setLetzteVNr: (wert: number) => void;
  /** Start-V-Nr. der Lotsen-Liste in der Einsatzplanung — einmalig aus
   *  letzteVNr+1 gebildet, bleibt danach fest bis zu einem künftigen Reset. */
  vNrStart: number;
  /** Versetzliste: alle Abteilungen (Job-Lotse-Verbindungen) */
  abteilungen: Abteilung[];
  /** Teilt den Lotsen (Index in der Lotsenliste) dem Job ab: legt den
   *  Abteilungs-Datensatz an und blendet den Lotsen aus. */
  teileAb: (abteilung: Omit<Abteilung, "id">, lotsenIndex: number) => void;
  /** Macht eine Abteilung rückgängig: entfernt den Datensatz und blendet
   *  den Lotsen wieder ein. */
  macheAbteilungRueckgaengig: (id: number) => void;
  /** Entfernt nur den Abteilungs-Datensatz, OHNE den Lotsen wieder
   *  einzublenden oder einen Törn-Zähler zurückzudrehen — anders als
   *  macheAbteilungRueckgaengig keine "Rückgängig"-Aktion, sondern der
   *  Abschluss auf einem anderen Weg (z.B. 1+1/2+2-Lotse wird "letzter
   *  Mann" auf der Seestation, siehe pages/Versetzlisten.tsx). */
  entferneAbteilung: (id: number) => void;
  /** Ändert einzelne Felder einer Abteilung (z.B. aufSeestation, ETA Stn) */
  updateAbteilung: (id: number, aenderung: Partial<Abteilung>) => void;
  /** Persistente Liste bereits per teileAb vergebener V-Nrn — bleibt auch
   *  nach Verschieben (Seestation) oder Rückgängig verbraucht, bis zu einem
   *  künftigen Reset. */
  verbrauchteVNrn: number[];
  /** Seestation: Schiffe von See (Liste "ETAs Seestation") */
  seeSchiffe: SeeSchiff[];
  addSeeSchiff: (schiff: Omit<SeeSchiff, "id">) => void;
  /** ETA-Update (Tendertafel-Re-Upload): ersetzt die komplette Schiffsliste
   *  in einem Schritt — bestehende IDs bleiben erhalten, damit die
   *  SeeAbteilungs-Verweise (seeSchiffId) gültig bleiben. */
  ersetzeSeeSchiffe: (schiffe: SeeSchiff[]) => void;
  updateSeeSchiff: (id: number, schiff: SeeSchiff) => void;
  deleteSeeSchiff: (id: number) => void;
  /** Seestation: manuell hinzugefügte Lotsen (nur auf dieser Liste) */
  seestationLotsen: SeestationLotse[];
  addSeestationLotse: (lotse: Omit<SeestationLotse, "id">) => void;
  updateSeestationLotse: (id: number, aenderung: Partial<SeestationLotse>) => void;
  deleteSeestationLotse: (id: number) => void;
  /** Versetzliste Seestation: alle SeeAbteilungen (Schiff-Lotse-Verbindungen) */
  seeAbteilungen: SeeAbteilung[];
  /** Teilt den Lotsen (Abteilung oder SeestationLotse) dem See-Schiff ab:
   *  legt den SeeAbteilung-Datensatz mit neuer A-Nr. an und blendet den
   *  Quell-Lotsen aus "Auf Seestation" aus. */
  teileSeeAb: (
    seeAbteilung: Omit<SeeAbteilung, "id" | "aNr">,
    lotsenQuelle: "abteilung" | "manuell",
    lotsenId: number,
  ) => void;
  /** Macht eine SeeAbteilung rückgängig: entfernt den Datensatz und blendet
   *  den Quell-Lotsen wieder in "Auf Seestation" ein. */
  macheSeeAbteilungRueckgaengig: (id: number) => void;
  /** Reset (Settings): leert ALLE Listen (Jobs, Lotsen, Abteilungen,
   *  See-Schiffe, Seestation-Lotsen, SeeAbteilungen, verbrauchte V-Nrn)
   *  sowie die HW-Zeiten Brunsbüttel und den Entwurf der Fahrt-Planungs-
   *  Seite (inkl. eines offenen Rückgängig-Schnappschusses) und setzt die
   *  Zähler zurück — die V-Nr.-Zählung beginnt wieder bei "letzte V-Nr."
   *  + 1. Die übrigen Einstellungen (letzte V-Nr., aktuelle Fahrt,
   *  Alarm-Ton) bleiben erhalten. */
  resetAlles: () => void;
  /** Wachbeginn-Import (nach resetAlles): setzt Jobs, Lotsen, See-Schiffe,
   *  Auf-Seestation-Lotsen, Abteilungen (Fahrwasser-Lotsen der Tendertafel)
   *  sowie aktuelle Fahrt und letzte V-Nr. (inkl. neuem vNrStart) in einem
   *  Schritt aus den PDF-Exporten. `zuordnung`: die Pseudonym-Tabelle,
   *  falls `daten` bereits pseudonymisiert übergeben wird (DSGVO-Schalter
   *  aktiv) — sonst null, die Wache hat dann keine Zuordnung. */
  importiereWache: (daten: WachImportDaten, zuordnung: PseudonymZuordnung[] | null) => void;
  /** DSGVO-/Demo-Modus (siehe lib/pseudonym.ts): Schalterstellung und
   *  Zuordnung echt ↔ Pseudonym der aktuellen Wache. */
  dsgvo: DsgvoZustand;
  /** Legt den DSGVO-Schalter um. Hat die aktuelle Wache eine Zuordnung,
   *  werden dabei ALLE gespeicherten Lotsennamen in einem Rutsch getauscht
   *  (an = Pseudonyme, aus = echte Namen); ohne Zuordnung merkt sich der
   *  Schalter nur die Wahl für die nächste Wache-Übernahme. */
  setDsgvoSchalter: (an: boolean) => void;
  /** Übersetzt einen Namen aus den Stores in den echten Namen — nur im
   *  Pseudonym-Modus anders als die Eingabe. Für Stellen, die mit dauerhaft
   *  echt gespeicherten Daten abgleichen (EH-Liste). */
  echterName: (name: string) => string;
  /** Der Name, unter dem eine Handeingabe gespeichert wird: im
   *  Pseudonym-Modus ihr Pseudonym (siehe
   *  lib/pseudonym.ts::pseudonymisiereEingaben), sonst die Eingabe selbst.
   *  Die Lotsen-Mutatoren dieses Context wenden das selbst an — direkt
   *  aufrufen müssen es nur Stellen, die Namen AUSSERHALB der Stores halten
   *  (Entwurf der Fahrt-Planung). */
  nameFuerEingabe: (name: string) => string;
  /** HW-Paar Brunsbüttel (Settings) für die matrixbasierte Brb-Prognose der
   *  HH-Jobs. Ohne HW_1 rechnen alle HH-Jobs mit den festen Offsets. */
  hwBrb: HwBrbEingabe;
  setHwBrb: (hwBrb: HwBrbEingabe) => void;
  /** Zeitrechnung (Settings-Kachel): wirksamer Modus — ohne HW-Paar
   *  zwingend "manuell", die Wahl "automatisch" bleibt dann gemerkt und
   *  greift, sobald wieder ein HW-Paar eingetragen ist. */
  zeitModus: ZeitrechnungsModus;
  /** true, solange ein HW-Paar eingetragen ist — nur dann ist
   *  "automatisch" wählbar. */
  zeitAutomatikMoeglich: boolean;
  setZeitModus: (modus: ZeitrechnungsModus) => void;
  /** Session-Overrides der Fallback-Offsets (nicht persistiert) */
  zeitOverrides: ZeitOverrides;
  setZeitOverrides: (overrides: ZeitOverrides) => void;
  /** Settings-Knopf der AG-Planungs-Kachel: Planungshorizont, Vorlauf-Ziel,
   *  Anfahrt zur Seestation (Session-Override, nicht persistiert — wie
   *  zeitOverrides gilt er nur für die laufende Sitzung). */
  agPlanungEinstellungen: AgPlanungEinstellungen;
  setAgPlanungEinstellungen: (einstellungen: AgPlanungEinstellungen) => void;
  /** Vorschau-Projektion aktiv — geteilt zwischen der Seestations-Seite und
   *  der Seestations-Kachel des Dashboards, damit beide dasselbe zeigen. */
  vorschau: boolean;
  setVorschau: (aktiv: boolean) => void;
  /** EH-Liste (Seite "EH-Liste" unter Einsatzstation): dauerhaft gemerkte
   *  Elbehafen-Zugehörigkeiten. Überlebt bewusst resetAlles und
   *  importiereWache; beim Wachbeginn-Import belegt sie das EH-Häkchen der
   *  Einsatzstations-Lotsen per Namensabgleich nur vor. */
  ehListe: EhListe;
  setEhListe: (liste: EhListe) => void;
}

/** Nutzdaten des Wachbeginn-Imports (siehe lib/wachbeginnImport.ts —
 *  hier ohne die reine Analyse-Ausgabe `meldungen`). */
export interface WachImportDaten {
  aktuelleFahrt?: AktuelleFahrt;
  letzteVNr?: number;
  jobs: Omit<JobEintrag, "id">[];
  lotsen: LotsenEintrag[];
  seeSchiffe: Omit<SeeSchiff, "id">[];
  seestationLotsen: Omit<SeestationLotse, "id">[];
  /** Fahrwasser-Lotsen der Tendertafel als reguläre Abteilungen (Schiff
   *  "WACHBEGINN", wachbeginn-Flag gesetzt) */
  abteilungen: Omit<Abteilung, "id">[];
}

const DataContext = createContext<DataContextValue | null>(null);
const settings = getAbteilzeitSettings("Wechsel Tide");

export function DataProvider({ children }: { children: ReactNode }) {
  const [jobs, setJobs] = useState<JobEintrag[]>(() => ladeJobs(mockJobs));
  const [lotsen, setLotsen] = useState<LotsenEintrag[]>(() => ladeLotsen(mockLotsenliste));
  const [aktuelleFahrt, setAktuelleFahrtState] = useState<AktuelleFahrt>(() => ladeAktuelleFahrt("MoFa"));
  const [letzteVNr, setLetzteVNrState] = useState<number>(() => ladeLetzteVNr(0));
  const [vNrStart, setVNrStartState] = useState<number>(() => ladeVNrStart(letzteVNr));
  const [abteilungen, setAbteilungen] = useState<Abteilung[]>(() => ladeAbteilungen());
  const [seeSchiffe, setSeeSchiffe] = useState<SeeSchiff[]>(() => ladeSeeSchiffe(mockSeeSchiffe));
  const [seestationLotsen, setSeestationLotsen] = useState<SeestationLotse[]>(() => ladeSeestationLotsen());
  const [seeAbteilungen, setSeeAbteilungen] = useState<SeeAbteilung[]>(() => ladeSeeAbteilungen());
  const [verbrauchteVNrn, setVerbrauchteVNrn] = useState<number[]>(() => ladeVerbrauchteVNrn());
  const [hwBrb, setHwBrbState] = useState<HwBrbEingabe>(() => ladeHwBrb());
  const [vorschau, setVorschauState] = useState<boolean>(() => ladeVorschauAktiv());
  const [ehListe, setEhListeState] = useState<EhListe>(() => ladeEhListe());
  const [dsgvo, setDsgvo] = useState<DsgvoZustand>(() => ladeDsgvo());

  const setVorschau = useCallback((aktiv: boolean) => {
    setVorschauState(aktiv);
    speichereVorschauAktiv(aktiv);
  }, []);

  const setEhListe = useCallback((liste: EhListe) => {
    setEhListeState(liste);
    speichereEhListe(liste);
  }, []);

  // Das HW-Paar fließt über ein Modul-Singleton in alle abteilzeitVon-
  // Aufrufstellen (siehe coreJob.ts). Direkt im Render gesetzt (idempotent),
  // damit es garantiert VOR dem Rendern der Kinder aktuell ist — ein
  // useEffect liefe erst NACH deren Render, die Kinder würden also einmal
  // mit dem veralteten Wert rechnen.
  setHwBrbAktuell(hwBrb);

  // Zeitrechnung: Modus + Session-Overrides (bewusst NICHT persistiert —
  // ein Override gilt nur für die laufende Sitzung). Ohne HW-Paar ist die
  // Matrix nicht rechenbar, der wirksame Modus dann zwingend "manuell".
  const [zeitModusWahl, setZeitModus] = useState<ZeitrechnungsModus>("automatisch");
  const [zeitOverrides, setZeitOverrides] = useState<ZeitOverrides>({});
  const zeitAutomatikMoeglich = hwBrb.hw1 !== undefined;
  const zeitModus: ZeitrechnungsModus = zeitAutomatikMoeglich ? zeitModusWahl : "manuell";
  // Synchron im Render (wie setHwBrbAktuell): die Kinder rechnen im selben
  // Durchlauf bereits mit dem neuen Stand.
  setZeitrechnung(zeitModus, zeitOverrides);

  // AG-Planungs-Einstellungen: derselbe Session-Override-Mechanismus wie
  // die Zeitrechnung (Modul-Singleton, nicht persistiert).
  const [agPlanungEinstellungen, setAgPlanungEinstellungen] = useState<AgPlanungEinstellungen>({});
  setAgPlanungEinstellungenSingleton(agPlanungEinstellungen);

  // Persistenter ID-Zähler: einmal vergebene IDs werden nie wiederverwendet,
  // damit spätere Verweise (z.B. AG-Verknüpfung) eindeutig bleiben.
  const naechsteJobId = useRef<number | null>(null);
  if (naechsteJobId.current === null) naechsteJobId.current = ladeJobIdZaehler(jobs);
  // Persistenter A-Nr.-Zähler (Versetzliste Seestation) — analog zur Job-ID,
  // startet bei 1000, wird nie wiederverwendet.
  const naechsteANr = useRef<number | null>(null);
  if (naechsteANr.current === null) naechsteANr.current = ladeANrZaehler(seeAbteilungen);

  useEffect(() => speichereJobs(jobs), [jobs]);
  useEffect(() => speichereLotsen(lotsen), [lotsen]);
  useEffect(() => speichereAbteilungen(abteilungen), [abteilungen]);
  useEffect(() => speichereSeeSchiffe(seeSchiffe), [seeSchiffe]);
  useEffect(() => speichereSeestationLotsen(seestationLotsen), [seestationLotsen]);
  useEffect(() => speichereSeeAbteilungen(seeAbteilungen), [seeAbteilungen]);
  useEffect(() => speichereVerbrauchteVNrn(verbrauchteVNrn), [verbrauchteVNrn]);
  useEffect(() => speichereDsgvo(dsgvo), [dsgvo]);

  // Ein anderes Fenster/Tab hat den DSGVO-Schalter umgelegt oder eine Wache
  // übernommen: dieses Fenster hält dann noch die jeweils anderen Namen und
  // würde sie beim nächsten Speichern zurückschreiben. Deshalb neu laden.
  // Das Ereignis feuert nur in FREMDEN Fenstern; die Stores schreibt das
  // andere Fenster vor diesem Schlüssel, beim Eintreffen ist also alles da.
  useEffect(() => {
    const beiFremdAenderung = (e: StorageEvent) => {
      if (e.key === DSGVO_KEY && e.newValue !== e.oldValue) window.location.reload();
    };
    window.addEventListener("storage", beiFremdAenderung);
    return () => window.removeEventListener("storage", beiFremdAenderung);
  }, []);

  const addJob = useCallback((job: JobEintrag) => {
    const id = naechsteJobId.current!;
    naechsteJobId.current = id + 1;
    speichereJobIdZaehler(naechsteJobId.current);
    setJobs((prev) => [...prev, { ...job, id }]);
  }, []);
  const updateJob = useCallback((id: number, job: JobEintrag) => {
    setJobs((prev) => {
      const aktualisiert = prev.map((j) => (j.id === id ? { ...job, id } : j));
      // Kaskade: AG-Jobs (inkl. AG (EHF)), die mit diesem Job verknüpft sind,
      // übernehmen dessen (neu berechnete) Abteilzeit — Hamburg/NOK-Jobs
      // können selbst nicht AG-verknüpft sein, daher keine Rekursionsgefahr.
      if (job.liste === "andere") return aktualisiert;
      const neueAbteilzeit = agAbteilzeitVon({ ...job, id }, settings);
      return aktualisiert.map((j) =>
        j.liste === "andere" && (j.typ === "AG" || j.typ === "AG (EHF)") && j.agJobId === id
          ? { ...j, abtZeitManuell: neueAbteilzeit }
          : j,
      );
    });
  }, []);
  const deleteJob = useCallback((id: number) => setJobs((prev) => prev.filter((j) => j.id !== id)), []);

  // DSGVO-/Pseudonym-Modus: Namen, die von Hand in die Stores kommen, werden
  // sofort getauscht (Regeln siehe lib/pseudonym.ts::pseudonymisiereEingaben)
  // — sonst stünde ein echter Name zwischen den Pseudonymen. Bereits
  // gespeicherte Namen sind im Pseudonym-Modus vergebene Pseudonyme und
  // laufen unverändert durch. Außerhalb des Modus: null (nichts zu tun).
  // Je Bedienschritt genau ein Aufruf — die Zuordnung wird hier mit dem
  // Stand des letzten Renders fortgeschrieben.
  const fuerEingabe = useCallback(
    (namen: string[]): Umbenenner | null => {
      if (!dsgvo.schalter || dsgvo.zuordnung === null) return null;
      const { zuordnung, umbenennen } = pseudonymisiereEingaben(dsgvo.zuordnung, namen, Math.random);
      if (zuordnung !== dsgvo.zuordnung) setDsgvo({ schalter: true, zuordnung });
      return umbenennen;
    },
    [dsgvo],
  );
  const nameFuerEingabe = useCallback((name: string) => fuerEingabe([name])?.(name) ?? name, [fuerEingabe]);

  // nachIndex: Original-Index, hinter dem der neue Lotse eingefügt wird
  // (-1 = ganz an den Anfang, undefined = ans Ende — siehe lib/lotsenOrdnung.ts).
  const addLotse = useCallback(
    (lotse: LotsenEintrag, nachIndex?: number) => {
      const eintrag = { ...lotse, name: nameFuerEingabe(lotse.name) };
      setLotsen((prev) => fuegeLotseEin(prev, eintrag, nachIndex));
    },
    [nameFuerEingabe],
  );
  const updateLotse = useCallback(
    (index: number, lotse: LotsenEintrag) => {
      const eintrag = { ...lotse, name: nameFuerEingabe(lotse.name) };
      setLotsen((prev) => prev.map((l, i) => (i === index ? eintrag : l)));
    },
    [nameFuerEingabe],
  );
  const deleteLotse = useCallback((index: number) => setLotsen((prev) => prev.filter((_, i) => i !== index)), []);
  const tauscheLotsen = useCallback(
    (indexA: number, indexB: number) => setLotsen((prev) => tauschePositionen(prev, indexA, indexB)),
    [],
  );
  const verschiebeLotse = useCallback(
    (quellIndex: number, zielIndex: number) => setLotsen((prev) => verschiebeHinter(prev, quellIndex, zielIndex)),
    [],
  );
  const setLotsenListe = useCallback(
    (liste: LotsenEintrag[]) => {
      const umbenennen = fuerEingabe(liste.map((l) => l.name));
      setLotsen(umbenennen ? liste.map((l) => ({ ...l, name: umbenennen(l.name) })) : liste);
    },
    [fuerEingabe],
  );

  const teileAb = useCallback((abteilung: Omit<Abteilung, "id">, lotsenIndex: number) => {
    setAbteilungen((prev) => {
      const id = prev.reduce((max, a) => Math.max(max, a.id), 0) + 1;
      return [...prev, { ...abteilung, id }];
    });
    // Listenvergabe: der passende Törn-Zähler des Lotsen zählt beim
    // Abteilen automatisch +1 (Rückgängig zählt wieder runter).
    const toernFeld = toernFeldFuerTypLabel(abteilung.typLabel);
    setLotsen((prev) =>
      prev.map((l, i) =>
        i === lotsenIndex
          ? { ...l, abgeteilt: true, ...(toernFeld ? { [toernFeld]: l[toernFeld] + 1 } : {}) }
          : l,
      ),
    );
    // V-Nr. dauerhaft als verbraucht markieren — bleibt es auch, wenn die
    // Abteilung später rückgängig gemacht oder ihre vNr durch Verschieben
    // (Seestation) geändert wird.
    if (abteilung.vNr !== undefined) {
      const vNr = abteilung.vNr;
      setVerbrauchteVNrn((prev) => (prev.includes(vNr) ? prev : [...prev, vNr]));
    }
  }, []);

  const macheAbteilungRueckgaengig = useCallback(
    (id: number) => {
      const abteilung = abteilungen.find((a) => a.id === id);
      setAbteilungen((prev) => prev.filter((a) => a.id !== id));
      if (!abteilung) return;
      // Lotse über den Namen wiederfinden — Indizes können sich seit dem
      // Abteilen verschoben haben (z.B. durch Löschen anderer Lotsen).
      // Listenvergabe: der beim Abteilen automatisch erhöhte Törn-Zähler
      // zählt wieder herunter.
      const toernFeld = toernFeldFuerTypLabel(abteilung.typLabel);
      setLotsen((prev) => {
        const index = prev.findIndex((l) => l.name === abteilung.lotsenName && l.abgeteilt);
        return index === -1
          ? prev
          : prev.map((l, i) =>
              i === index
                ? { ...l, abgeteilt: false, ...(toernFeld ? { [toernFeld]: Math.max(0, l[toernFeld] - 1) } : {}) }
                : l,
            );
      });
    },
    [abteilungen],
  );

  const entferneAbteilung = useCallback((id: number) => {
    setAbteilungen((prev) => prev.filter((a) => a.id !== id));
  }, []);

  const updateAbteilung = useCallback((id: number, aenderung: Partial<Abteilung>) => {
    setAbteilungen((prev) => prev.map((a) => (a.id === id ? { ...a, ...aenderung, id } : a)));
  }, []);

  const addSeeSchiff = useCallback((schiff: Omit<SeeSchiff, "id">) => {
    setSeeSchiffe((prev) => {
      const id = prev.reduce((max, s) => Math.max(max, s.id), 0) + 1;
      return [...prev, { ...schiff, id }];
    });
  }, []);
  const updateSeeSchiff = useCallback((id: number, schiff: SeeSchiff) => {
    setSeeSchiffe((prev) => prev.map((s) => (s.id === id ? { ...schiff, id } : s)));
  }, []);
  const deleteSeeSchiff = useCallback((id: number) => setSeeSchiffe((prev) => prev.filter((s) => s.id !== id)), []);
  const ersetzeSeeSchiffe = useCallback((schiffe: SeeSchiff[]) => setSeeSchiffe(schiffe), []);

  const addSeestationLotse = useCallback(
    (lotse: Omit<SeestationLotse, "id">) => {
      const eintrag = { ...lotse, name: nameFuerEingabe(lotse.name) };
      setSeestationLotsen((prev) => {
        const id = prev.reduce((max, l) => Math.max(max, l.id), 0) + 1;
        return [...prev, { ...eintrag, id }];
      });
    },
    [nameFuerEingabe],
  );
  const updateSeestationLotse = useCallback(
    (id: number, aenderung: Partial<SeestationLotse>) => {
      const eintrag = aenderung.name === undefined ? aenderung : { ...aenderung, name: nameFuerEingabe(aenderung.name) };
      setSeestationLotsen((prev) => prev.map((l) => (l.id === id ? { ...l, ...eintrag, id } : l)));
    },
    [nameFuerEingabe],
  );
  const deleteSeestationLotse = useCallback(
    (id: number) => setSeestationLotsen((prev) => prev.filter((l) => l.id !== id)),
    [],
  );

  const teileSeeAb = useCallback(
    (seeAbteilung: Omit<SeeAbteilung, "id" | "aNr">, lotsenQuelle: "abteilung" | "manuell", lotsenId: number) => {
      const aNr = naechsteANr.current!;
      naechsteANr.current = aNr + 1;
      speichereANrZaehler(naechsteANr.current);
      setSeeAbteilungen((prev) => {
        const id = prev.reduce((max, a) => Math.max(max, a.id), 0) + 1;
        return [...prev, { ...seeAbteilung, id, aNr }];
      });
      if (lotsenQuelle === "abteilung") {
        setAbteilungen((prev) => prev.map((a) => (a.id === lotsenId ? { ...a, seeAbgeteilt: true } : a)));
      } else {
        setSeestationLotsen((prev) => prev.map((l) => (l.id === lotsenId ? { ...l, seeAbgeteilt: true } : l)));
      }
    },
    [],
  );

  const macheSeeAbteilungRueckgaengig = useCallback(
    (id: number) => {
      const seeAbteilung = seeAbteilungen.find((a) => a.id === id);
      setSeeAbteilungen((prev) => prev.filter((a) => a.id !== id));
      if (!seeAbteilung) return;
      if (seeAbteilung.lotsenQuelle === "abteilung") {
        setAbteilungen((prev) =>
          prev.map((a) => (a.id === seeAbteilung.lotsenId ? { ...a, seeAbgeteilt: false } : a)),
        );
      } else {
        setSeestationLotsen((prev) =>
          prev.map((l) => (l.id === seeAbteilung.lotsenId ? { ...l, seeAbgeteilt: false } : l)),
        );
      }
    },
    [seeAbteilungen],
  );

  const setAktuelleFahrt = useCallback((fahrt: AktuelleFahrt) => {
    setAktuelleFahrtState(fahrt);
    speichereAktuelleFahrt(fahrt);
  }, []);

  const setLetzteVNr = useCallback((wert: number) => {
    setLetzteVNrState(wert);
    speichereLetzteVNr(wert);
  }, []);

  const setHwBrb = useCallback((wert: HwBrbEingabe) => {
    setHwBrbState(wert);
    speichereHwBrb(wert);
  }, []);

  // Reset: alle Listen leeren, Zähler zurücksetzen. Die ID-/A-Nr.-Zähler
  // dürfen NUR deshalb neu starten, weil alle Listen, die auf sie
  // verweisen (Jobs, Abteilungen, SeeAbteilungen), im selben Schritt
  // geleert werden. Die HW-Zeiten Brunsbüttel gehören zur Wache und werden
  // mit geleert; die übrigen Einstellungen (letzte V-Nr., aktuelle Fahrt,
  // Alarm-Ton) bleiben unangetastet.
  const resetAlles = useCallback(() => {
    setJobs([]);
    setLotsen([]);
    setAbteilungen([]);
    setSeeSchiffe([]);
    setSeestationLotsen([]);
    setSeeAbteilungen([]);
    setVerbrauchteVNrn([]);
    setHwBrb({});
    // Fahrt-Planung (eigener Speicherschlüssel, kein Context-State) gehört
    // ebenso zur Wache — ihr Entwurf und ein offener Rückgängig-
    // Schnappschuss würden sich sonst auf die gerade geleerten Listen
    // beziehen.
    loescheFahrtPlanung();
    // Die Pseudonym-Zuordnung gehört zu den gerade geleerten Namen — die
    // Schalterstellung selbst bleibt als Wahl für die nächste Übernahme.
    setDsgvo((prev) => ({ ...prev, zuordnung: null }));
    // Zeitrechnungs-Kachel: Session-Overrides und Moduswahl gehören zur
    // Wache — Reset und "Neue Wache" stellen die Standardwerte wieder her.
    setZeitModus("automatisch");
    setZeitOverrides({});
    setAgPlanungEinstellungen({});
    const neuerStart = letzteVNr + 1;
    setVNrStartState(neuerStart);
    speichereVNrStart(neuerStart);
    naechsteJobId.current = 1;
    speichereJobIdZaehler(1);
    naechsteANr.current = 1000;
    speichereANrZaehler(1000);
  }, [letzteVNr, setHwBrb]);

  const importiereWache = useCallback((daten: WachImportDaten, zuordnung: PseudonymZuordnung[] | null) => {
    setDsgvo((prev) => ({ ...prev, zuordnung }));
    let jobId = naechsteJobId.current!;
    setJobs(daten.jobs.map((j) => ({ ...j, id: jobId++ })));
    naechsteJobId.current = jobId;
    speichereJobIdZaehler(jobId);
    setLotsen(daten.lotsen);
    setSeeSchiffe(daten.seeSchiffe.map((s, i) => ({ ...s, id: i + 1 })));
    setSeestationLotsen(daten.seestationLotsen.map((l, i) => ({ ...l, id: i + 1 })));
    // Fahrwasser-Lotsen aus der Tendertafel als reguläre Abteilungen —
    // resetAlles() hat die Liste unmittelbar zuvor geleert, die IDs
    // starten also frisch bei 1.
    setAbteilungen(daten.abteilungen.map((a, i) => ({ ...a, id: i + 1 })));
    if (daten.aktuelleFahrt) {
      setAktuelleFahrtState(daten.aktuelleFahrt);
      speichereAktuelleFahrt(daten.aktuelleFahrt);
    }
    if (daten.letzteVNr !== undefined) {
      setLetzteVNrState(daten.letzteVNr);
      speichereLetzteVNr(daten.letzteVNr);
      // Der Import ersetzt die Wache komplett — die V-Nr.-Zählung der
      // Einsatzplanung startet direkt hinter der importierten letzten V-Nr.
      setVNrStartState(daten.letzteVNr + 1);
      speichereVNrStart(daten.letzteVNr + 1);
    }
  }, []);

  const setDsgvoSchalter = useCallback(
    (an: boolean) => {
      if (dsgvo.zuordnung === null || an === dsgvo.schalter) {
        setDsgvo((prev) => ({ ...prev, schalter: an }));
        return;
      }
      // Beim Einschalten bekommt jeder Name ohne Eintrag ein neues Pseudonym
      // (nachträglich angelegte oder umbenannte Lotsen) — sonst bliebe ein
      // echter Name im Pseudonym-Modus sichtbar.
      const zuordnung = an
        ? erweitereZuordnung(
            dsgvo.zuordnung,
            [...namenInStores({ lotsen, abteilungen, seestationLotsen, seeAbteilungen }), ...namenInFahrtPlanung()],
            Math.random,
          )
        : dsgvo.zuordnung;
      const umbenennen = an ? zuPseudonym(zuordnung) : zuEcht(zuordnung);
      setLotsen((prev) => prev.map((l) => ({ ...l, name: umbenennen(l.name) })));
      setAbteilungen((prev) => prev.map((a) => ({ ...a, lotsenName: umbenennen(a.lotsenName) })));
      setSeestationLotsen((prev) => prev.map((l) => ({ ...l, name: umbenennen(l.name) })));
      setSeeAbteilungen((prev) => prev.map((a) => ({ ...a, lotsenName: umbenennen(a.lotsenName) })));
      // Entwurf und Rückgängig-Schnappschuss der Fahrt-Planung liegen
      // außerhalb des Context — der Schalter sitzt auf der Wachbeginn-Seite,
      // die Fahrt-Planungs-Seite ist dabei nie geöffnet.
      benenneFahrtPlanungUm(umbenennen);
      setDsgvo({ schalter: an, zuordnung });
    },
    [dsgvo, lotsen, abteilungen, seestationLotsen, seeAbteilungen],
  );

  const echterName = useCallback(
    (name: string) => (dsgvo.schalter && dsgvo.zuordnung !== null ? zuEcht(dsgvo.zuordnung)(name) : name),
    [dsgvo],
  );

  return (
    <DataContext.Provider
      value={{
        jobs,
        lotsen,
        addJob,
        updateJob,
        deleteJob,
        addLotse,
        updateLotse,
        deleteLotse,
        tauscheLotsen,
        verschiebeLotse,
        setLotsenListe,
        aktuelleFahrt,
        setAktuelleFahrt,
        letzteVNr,
        setLetzteVNr,
        hwBrb,
        zeitModus,
        zeitAutomatikMoeglich,
        setZeitModus,
        zeitOverrides,
        setZeitOverrides,
        agPlanungEinstellungen,
        setAgPlanungEinstellungen,
        setHwBrb,
        vorschau,
        setVorschau,
        vNrStart,
        abteilungen,
        teileAb,
        macheAbteilungRueckgaengig,
        entferneAbteilung,
        updateAbteilung,
        verbrauchteVNrn,
        seeSchiffe,
        addSeeSchiff,
        ersetzeSeeSchiffe,
        updateSeeSchiff,
        deleteSeeSchiff,
        seestationLotsen,
        addSeestationLotse,
        updateSeestationLotse,
        deleteSeestationLotse,
        seeAbteilungen,
        teileSeeAb,
        macheSeeAbteilungRueckgaengig,
        resetAlles,
        importiereWache,
        dsgvo,
        setDsgvoSchalter,
        echterName,
        nameFuerEingabe,
        ehListe,
        setEhListe,
      }}
    >
      {children}
    </DataContext.Provider>
  );
}

export function useData(): DataContextValue {
  const ctx = useContext(DataContext);
  if (!ctx) throw new Error("useData() muss innerhalb von <DataProvider> aufgerufen werden");
  return ctx;
}
