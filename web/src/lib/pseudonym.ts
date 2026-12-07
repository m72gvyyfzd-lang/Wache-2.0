/**
 * DSGVO-/Demo-Modus: Pseudonyme für Lotsennamen.
 *
 * Ist beim "Wache übernehmen" der DSGVO-Schalter aktiv (siehe
 * pages/Wachbeginn.tsx), bekommt jeder Lotsenname ein Pseudonym — den Namen
 * eines Musikers. Getauscht wird in den gespeicherten Daten selbst (nicht
 * erst in der Anzeige): so kann keine der vielen Stellen, die Namen
 * ausgeben, einen echten Namen durchlassen. Die Zuordnung echt ↔ Pseudonym
 * bleibt gespeichert, damit der Schalter die Namen jederzeit in einem Rutsch
 * hin- und zurücktauschen kann (siehe state/DataContext.tsx).
 *
 * Die Zuordnung ist bijektiv (jeder Musiker höchstens einmal) und hängt am
 * exakten Namens-String — mehrere Stores sind über exakte Namensgleichheit
 * verknüpft (z.B. Lotsenliste ↔ Abteilungen), ein gemeinsamer Tausch mit
 * derselben Tabelle hält diese Verknüpfungen intakt.
 *
 * Das Pseudonym folgt der Schreibweise des Originals: die Tafel schreibt
 * "Nachname" (ggf. mit Initialen), die Tendertafel "Nachname, Vorname".
 */
import type { Abteilung, LotsenEintrag, SeeAbteilung, SeestationLotse } from "../data/types";

export interface PseudonymZuordnung {
  echt: string;
  pseudonym: string;
}

/** Schalterstellung + Zuordnung der aktuellen Wache. `zuordnung === null`:
 *  die Wache wurde ohne DSGVO-Schalter übernommen — es gibt nichts zu
 *  tauschen, der Schalter merkt sich dann nur die Wahl für die nächste
 *  Übernahme. Mit Zuordnung gilt: die Stores enthalten genau dann
 *  Pseudonyme, wenn `schalter` an ist — auch Handeingaben werden dann
 *  sofort getauscht (siehe pseudonymisiereEingaben). */
export interface DsgvoZustand {
  schalter: boolean;
  zuordnung: PseudonymZuordnung[] | null;
}

/** "Vorname Nachname" — der Nachname ist das letzte Wort und im Pool
 *  eindeutig. Bewusst ohne Nachnamen, die auch als deutsche Familiennamen
 *  gängig sind (ein Pseudonym soll nicht wie ein echter Lotse aussehen). */
const MUSIKER_ROH = [
  "Mick Jagger", "Keith Richards", "Paul McCartney", "John Lennon", "George Harrison", "Ringo Starr",
  "David Bowie", "Freddie Mercury", "John Deacon", "Billy Joel", "Bruce Springsteen", "Bob Dylan",
  "Neil Young", "Eric Clapton", "Jimi Hendrix", "Jim Morrison", "Janis Joplin", "Tina Turner",
  "Aretha Franklin", "Stevie Wonder", "James Brown", "Marvin Gaye", "Otis Redding",
  "Sam Cooke", "Chuck Berry", "Buddy Holly", "Elvis Presley", "Johnny Cash", "Willie Nelson",
  "Dolly Parton", "Kenny Rogers", "Frank Sinatra", "Nat Cole", "Louis Armstrong", "Ella Fitzgerald",
  "Billie Holiday", "Miles Davis", "John Coltrane", "Duke Ellington", "Count Basie", "Charlie Parker",
  "Dizzy Gillespie", "Herbie Hancock", "Chet Baker", "Nina Simone", "Diana Ross",
  "Lionel Richie", "Whitney Houston", "Mariah Carey", "Celine Dion", "Barbra Streisand", "Bette Midler",
  "Carole King", "Joni Mitchell", "Joan Baez", "Art Garfunkel", "James Taylor", "Cat Stevens",
  "Rod Stewart", "Phil Collins", "Peter Gabriel", "Mark Knopfler", "Richie Sambora", "Tom Petty",
  "Don Henley", "Joe Walsh", "Stevie Nicks", "Lindsey Buckingham", "Mick Fleetwood", "Robert Plant",
  "Jimmy Page", "Ozzy Osbourne", "Tony Iommi", "Brian Johnson", "Axl Rose", "Kurt Cobain",
  "Dave Grohl", "Eddie Vedder", "Chris Cornell", "Anthony Kiedis", "Larry Mullen", "Michael Stipe",
  "Johnny Marr", "Robert Smith", "Dave Gahan", "Martin Gore", "Annie Lennox", "Kate Bush",
  "Chrissie Hynde", "Joan Jett", "Pat Benatar", "Cyndi Lauper", "Rick Astley",
  "Kylie Minogue", "Robbie Williams", "Gary Barlow", "Noel Gallagher", "Damon Albarn", "Paul Weller",
  "Thom Yorke", "Ed Sheeran", "Amy Winehouse", "Dua Lipa", "Harry Styles", "Taylor Swift",
  "Katy Perry", "Britney Spears", "Christina Aguilera", "Justin Timberlake", "Bruno Mars", "Alicia Keys",
  "Norah Jones", "John Legend", "Billie Eilish", "Shawn Mendes", "Lewis Capaldi", "Leonard Cohen",
  "Lou Reed", "Iggy Pop", "Tom Waits", "Nick Cave", "Frank Zappa", "Carlos Santana",
  "Gloria Estefan", "Enrique Iglesias", "Jennifer Lopez", "Luciano Pavarotti", "Placido Domingo",
  "Jose Carreras", "Andrea Bocelli", "Maria Callas", "Eros Ramazzotti", "Adriano Celentano", "Gianna Nannini",
  "Charles Aznavour", "Edith Piaf", "Jacques Brel", "Serge Gainsbourg", "Agnetha Fältskog", "Björn Ulvaeus",
  "Benny Andersson", "Frida Lyngstad", "Per Gessle", "Marie Fredriksson", "Morten Harket", "Udo Lindenberg",
  "Herbert Grönemeyer", "Peter Maffay", "Marius Westernhagen", "Wolfgang Niedecken", "Hildegard Knef", "James Hetfield",
  "Kirk Hammett", "Bruce Dickinson", "Rob Halford", "Lemmy Kilmister", "Alice Cooper", "Gene Simmons",
  "Paul Stanley", "Steven Tyler", "David Coverdale", "Ian Gillan", "Ritchie Blackmore", "Jon Lord",
  "Roger Waters", "David Gilmour", "Syd Barrett", "Nick Mason", "Pete Townshend", "Roger Daltrey",
  "Keith Moon", "Ray Davies", "Brian Wilson", "Jerry Garcia", "Gregg Allman",
  "Billy Gibbons", "John Fogerty", "Bob Seger", "John Mellencamp", "Warren Zevon", "Randy Newman",
  "Harry Nilsson", "Don McLean", "Jim Croce", "John Denver", "Gordon Lightfoot", "Kris Kristofferson",
  "Waylon Jennings", "Merle Haggard", "Patsy Cline", "Loretta Lynn", "Tammy Wynette", "Emmylou Harris",
  "Linda Ronstadt", "Bonnie Raitt", "Sheryl Crow", "Alanis Morissette", "Shania Twain", "Garth Brooks",
  "Tim McGraw", "Faith Hill", "Carrie Underwood", "Miranda Lambert", "Chris Stapleton", "Luke Combs",
  "Al Green", "Bill Withers", "Curtis Mayfield", "Isaac Hayes", "Barry White", "Luther Vandross",
  "Teddy Pendergrass", "Smokey Robinson", "Gladys Knight", "Dionne Warwick", "Donna Summer", "Chaka Khan",
  "Erykah Badu", "Mary Blige", "Toni Braxton", "Janet Jackson", "Lenny Kravitz", "Beyonce Knowles",
  "Robyn Fenty", "Barry Gibb", "Giorgio Moroder", "Belinda Carlisle", "Jennifer Rush", "Nik Kershaw",
  "Tony Hadley", "Midge Ure", "Billy Idol", "Bryan Ferry", "Brian Eno", "David Byrne",
  "Stewart Copeland", "Huey Lewis", "Daryl Hall", "John Oates", "Kenny Loggins", "Christopher Cross",
  "Steve Lukather", "Peter Cetera", "Lou Gramm", "Neal Schon", "Richard Marx", "Michael Bolton",
  "Chris Rea", "Joe Cocker", "Eric Burdon", "Steve Winwood", "Gary Moore", "Phil Lynott",
  "Bob Geldof", "Stevie Vaughan", "Thelonious Monk", "Charles Mingus", "Bill Evans",
  "Dave Brubeck", "Stan Getz", "Benny Goodman", "Glenn Miller", "Louis Prima", "Tony Bennett",
  "Bing Crosby", "Perry Como", "Harry Belafonte", "Bobby Darin", "Paul Anka", "Neil Sedaka",
  "Roy Orbison", "Fats Domino", "Bo Diddley", "Gene Vincent", "Eddie Cochran", "Ritchie Valens",
  "Del Shannon", "Dusty Springfield", "Petula Clark", "Shirley Bassey", "Demis Roussos", "Nana Mouskouri",
  "Mireille Mathieu", "Vicky Leandros", "Caterina Valente", "Olivia Rodrigo", "Ariana Grande", "Selena Gomez",
  "Miley Cyrus", "Demi Lovato", "Justin Bieber", "Florence Welch", "George Ezra", "James Blunt",
  "Jason Mraz", "Dave Matthews", "Chad Kroeger", "Brandon Flowers", "Tom DeLonge", "Mark Hoppus",
  "Travis Barker", "Avril Lavigne", "Gwen Stefani", "Kelly Clarkson", "Nelly Furtado", "Natalie Imbruglia",
  "Melanie Chisholm", "Geri Halliwell", "Emma Bunton", "Victoria Beckham", "Ronan Keating", "Nick Carter",
  "Lance Bass", "Sade Adu", "Tracy Chapman", "Suzanne Vega", "Tori Amos", "Fiona Apple",
  "Sarah McLachlan", "Melissa Etheridge", "Natalie Merchant", "Shirley Manson", "Polly Harvey", "Kim Gordon",
  "Frank Black", "Billy Corgan", "Trent Reznor", "Maynard Keenan", "Tom Morello", "Serj Tankian",
  "Chester Bennington", "Mike Shinoda", "Fred Durst", "Dave Mustaine", "Ronnie Dio", "Yngwie Malmsteen",
  "Joe Satriani", "Steve Vai", "Peter Frampton", "Alex Lifeson", "Neil Peart",
  "Rick Wakeman", "Keith Emerson", "Greg Lake", "Robert Fripp", "Mike Oldfield", "Jean Jarre",
  "Loreena McKennitt", "Chris Isaak", "Ry Cooder", "Leon Russell", "Randy Travis", "George Strait",
  "Reba McEntire", "Brad Paisley", "Blake Shelton", "Kenny Chesney", "Glen Campbell", "Roger Whittaker",
  "Engelbert Humperdinck", "Barry Manilow", "Neil Diamond", "Johnny Mathis", "Burt Bacharach", "Henry Mancini",
  "Ennio Morricone", "Astor Piazzolla", "Luis Fonsi", "Camila Cabello", "Manu Chao", "Bob Marley",
  "Peter Tosh", "Jimmy Cliff", "Fela Kuti", "Miriam Makeba", "Cesaria Evora", "Ravi Shankar",
] as const;

export interface Musiker {
  vorname: string;
  nachname: string;
}

export const MUSIKER: readonly Musiker[] = MUSIKER_ROH.map((eintrag) => {
  const trenner = eintrag.lastIndexOf(" ");
  return { vorname: eintrag.slice(0, trenner), nachname: eintrag.slice(trenner + 1) };
});

/** Pseudonym in der Schreibweise des Originals: mit Komma "Nachname,
 *  Vorname" (Tendertafel), sonst nur der Nachname (Tafel). */
function pseudonymFuer(echt: string, musiker: Musiker): string {
  return echt.includes(",") ? `${musiker.nachname}, ${musiker.vorname}` : musiker.nachname;
}

/** Nachname eines Namens-Strings in beiden Schreibweisen ("Behnke J.H.",
 *  "Behnke, Jan-Hinrich") — kleingeschrieben, für den Kollisions-Abgleich. */
function nachnameVon(name: string): string {
  return (name.split(",")[0].trim().split(/\s+/)[0] ?? "").toLowerCase();
}

/**
 * Ergänzt die Zuordnung um alle `namen`, die noch kein Pseudonym haben, und
 * gibt die vollständige Zuordnung zurück (bestehende Einträge bleiben
 * unverändert vorn). Die Musiker werden zufällig verteilt (`zufall` wie
 * Math.random — injiziert, damit Tests deterministisch laufen).
 *
 * Ausgeschlossen sind Musiker, die schon vergeben sind oder deren Nachname
 * unter den echten Namen selbst vorkommt (ein Pseudonym darf nie mit einem
 * echten Namen der Wache zusammenfallen). Reicht der Pool nicht, geht es
 * mit "Lotse 1", "Lotse 2", … weiter.
 */
export function erweitereZuordnung(
  vorhandene: PseudonymZuordnung[],
  namen: string[],
  zufall: () => number,
): PseudonymZuordnung[] {
  const bekannt = new Set(vorhandene.map((z) => z.echt));
  const neue = [...new Set(namen)].filter((n) => n.trim() !== "" && !bekannt.has(n));
  if (neue.length === 0) return vorhandene;

  const gesperrt = new Set<string>();
  for (const z of vorhandene) {
    gesperrt.add(nachnameVon(z.echt));
    gesperrt.add(nachnameVon(z.pseudonym));
  }
  for (const n of neue) gesperrt.add(nachnameVon(n));

  const frei = MUSIKER.filter((m) => !gesperrt.has(m.nachname.toLowerCase()));
  // Fisher-Yates: gleichmäßig gemischt, ohne die Pool-Konstante anzufassen.
  for (let i = frei.length - 1; i > 0; i -= 1) {
    const j = Math.floor(zufall() * (i + 1));
    [frei[i], frei[j]] = [frei[j], frei[i]];
  }

  const vergeben = new Set(vorhandene.map((z) => z.pseudonym));
  let ersatzNr = 0;
  const ergebnis = [...vorhandene];
  for (const echt of neue) {
    // Jeder Nachname nur einmal — auch falls der Pool selbst einmal einen
    // doppelten Nachnamen enthielte: zwei Lotsen mit demselben Pseudonym
    // ließen sich nicht mehr eindeutig zurücktauschen.
    let musiker = frei.pop();
    while (musiker && gesperrt.has(musiker.nachname.toLowerCase())) musiker = frei.pop();
    let pseudonym: string;
    if (musiker) {
      gesperrt.add(musiker.nachname.toLowerCase());
      pseudonym = pseudonymFuer(echt, musiker);
    } else {
      do {
        ersatzNr += 1;
        pseudonym = `Lotse ${ersatzNr}`;
      } while (vergeben.has(pseudonym) || bekannt.has(pseudonym) || neue.includes(pseudonym));
    }
    vergeben.add(pseudonym);
    ergebnis.push({ echt, pseudonym });
  }
  return ergebnis;
}

export type Umbenenner = (name: string) => string;

/** echter Name → Pseudonym; Namen ohne Eintrag bleiben unverändert. */
export function zuPseudonym(zuordnung: PseudonymZuordnung[]): Umbenenner {
  const tabelle = new Map(zuordnung.map((z) => [z.echt, z.pseudonym]));
  return (name) => tabelle.get(name) ?? name;
}

/** Pseudonym → echter Name; Namen ohne Eintrag bleiben unverändert. */
export function zuEcht(zuordnung: PseudonymZuordnung[]): Umbenenner {
  const tabelle = new Map(zuordnung.map((z) => [z.pseudonym, z.echt]));
  return (name) => tabelle.get(name) ?? name;
}

/**
 * Handeingaben im Pseudonym-Modus (Schalter an, Zuordnung vorhanden) — auch
 * dann darf kein echter Name in den Daten stehen bleiben:
 *  - Ein Name, der bereits als Pseudonym vergeben ist, meint genau diesen
 *    Lotsen und bleibt stehen. So lässt sich ein zurückkehrender Lotse unter
 *    dem angezeigten Musikernamen wieder eintragen; beim Ausschalten
 *    erscheint sein echter Name.
 *  - Jeder andere Name gilt als echter Name: ein schon bekannter bekommt
 *    sein bisheriges Pseudonym, ein neuer ein eigenes.
 * Liefert die (ggf. erweiterte) Zuordnung und den Umbenenner für genau
 * diese Eingaben.
 */
export function pseudonymisiereEingaben(
  zuordnung: PseudonymZuordnung[],
  namen: string[],
  zufall: () => number,
): { zuordnung: PseudonymZuordnung[]; umbenennen: Umbenenner } {
  const vergeben = new Set(zuordnung.map((z) => z.pseudonym));
  const erweitert = erweitereZuordnung(
    zuordnung,
    namen.filter((n) => !vergeben.has(n)),
    zufall,
  );
  const tausch = zuPseudonym(erweitert);
  return { zuordnung: erweitert, umbenennen: (name) => (vergeben.has(name) ? name : tausch(name)) };
}

/** Die Stores, in denen Lotsennamen stehen und die gemeinsam getauscht
 *  werden müssen (Lotsenliste ↔ Abteilungen sind über den exakten Namen
 *  verknüpft, siehe DataContext::macheAbteilungRueckgaengig). */
export interface NamensStores {
  lotsen: LotsenEintrag[];
  abteilungen: Abteilung[];
  seestationLotsen: SeestationLotse[];
  seeAbteilungen: SeeAbteilung[];
}

export function namenInStores(stores: NamensStores): string[] {
  return [
    ...stores.lotsen.map((l) => l.name),
    ...stores.abteilungen.map((a) => a.lotsenName),
    ...stores.seestationLotsen.map((l) => l.name),
    ...stores.seeAbteilungen.map((a) => a.lotsenName),
  ];
}

/** Die Namensfelder des Wachbeginn-Imports (Lotsenliste, Auf-Seestation-
 *  Lotsen, Fahrwasser-Abteilungen) — alles andere bleibt unangetastet. */
interface ImportMitNamen {
  lotsen: LotsenEintrag[];
  seestationLotsen: Omit<SeestationLotse, "id">[];
  abteilungen: Omit<Abteilung, "id">[];
}

export function namenImImport(daten: ImportMitNamen): string[] {
  return [
    ...daten.lotsen.map((l) => l.name),
    ...daten.seestationLotsen.map((l) => l.name),
    ...daten.abteilungen.map((a) => a.lotsenName),
  ];
}

export function benenneImportUm<T extends ImportMitNamen>(daten: T, umbenennen: Umbenenner): T {
  return {
    ...daten,
    lotsen: daten.lotsen.map((l) => ({ ...l, name: umbenennen(l.name) })),
    seestationLotsen: daten.seestationLotsen.map((l) => ({ ...l, name: umbenennen(l.name) })),
    abteilungen: daten.abteilungen.map((a) => ({ ...a, lotsenName: umbenennen(a.lotsenName) })),
  };
}
