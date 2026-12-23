import type { WorldClock } from "@shared/contracts";
import { isZone, wallClock, zoneOffset } from "../../../electron/src/alarmTime";
import { minutesOf, parseTimeText } from "./pickers";

export type Place = { name: string; country: string; zone: string; /** Other words that find it. */ also: string };

/** Short names people use for zones, winter and summer. The browser only knows the American ones. */
const SHORT: Record<string, [string, string?]> = {
  "Asia/Tokyo": ["JST"], "Asia/Seoul": ["KST"], "Asia/Singapore": ["SGT"], "Asia/Hong_Kong": ["HKT"], "Asia/Shanghai": ["CST"], "Asia/Taipei": ["CST"], "Asia/Manila": ["PHT"], "Asia/Kolkata": ["IST"], "Asia/Calcutta": ["IST"],
  "Asia/Dubai": ["GST"], "Asia/Karachi": ["PKT"], "Asia/Dhaka": ["BST"], "Asia/Bangkok": ["ICT"], "Asia/Ho_Chi_Minh": ["ICT"], "Asia/Saigon": ["ICT"], "Asia/Jakarta": ["WIB"], "Asia/Jerusalem": ["IST", "IDT"],
  "Europe/London": ["GMT", "BST"], "Europe/Dublin": ["GMT", "IST"], "Europe/Lisbon": ["WET", "WEST"], "Europe/Paris": ["CET", "CEST"], "Europe/Berlin": ["CET", "CEST"], "Europe/Madrid": ["CET", "CEST"], "Europe/Rome": ["CET", "CEST"], "Europe/Amsterdam": ["CET", "CEST"],
  "Europe/Brussels": ["CET", "CEST"], "Europe/Zurich": ["CET", "CEST"], "Europe/Vienna": ["CET", "CEST"], "Europe/Stockholm": ["CET", "CEST"], "Europe/Oslo": ["CET", "CEST"], "Europe/Copenhagen": ["CET", "CEST"], "Europe/Warsaw": ["CET", "CEST"], "Europe/Prague": ["CET", "CEST"], "Europe/Budapest": ["CET", "CEST"], "Europe/Belgrade": ["CET", "CEST"],
  "Europe/Kyiv": ["EET", "EEST"], "Europe/Kiev": ["EET", "EEST"], "Europe/Athens": ["EET", "EEST"], "Europe/Bucharest": ["EET", "EEST"], "Europe/Helsinki": ["EET", "EEST"], "Europe/Moscow": ["MSK"], "Africa/Lagos": ["WAT"], "Africa/Nairobi": ["EAT"], "Africa/Johannesburg": ["SAST"], "Africa/Cairo": ["EET", "EEST"],
  "Australia/Sydney": ["AEST", "AEDT"], "Australia/Melbourne": ["AEST", "AEDT"], "Australia/Brisbane": ["AEST"], "Australia/Adelaide": ["ACST", "ACDT"], "Australia/Perth": ["AWST"], "Pacific/Auckland": ["NZST", "NZDT"], "America/Sao_Paulo": ["BRT"], "America/Argentina/Buenos_Aires": ["ART"], "America/Bogota": ["COT"], "UTC": ["UTC"]
};

/** name | country | zone | other words */
const PLACES: Place[] = `
Eastern Time|United States|America/New_York|est edt et
Central Time|United States|America/Chicago|cst cdt ct
Mountain Time|United States|America/Denver|mst mdt mt
Pacific Time|United States|America/Los_Angeles|pst pdt pt
UTC|Coordinated Universal Time|UTC|gmt z zulu
New York|United States|America/New_York|nyc
Boston|United States|America/New_York|
Washington DC|United States|America/New_York|
Philadelphia|United States|America/New_York|
Miami|United States|America/New_York|
Orlando|United States|America/New_York|
Atlanta|United States|America/New_York|
Charlotte|United States|America/New_York|
Detroit|United States|America/Detroit|
Chicago|United States|America/Chicago|
Dallas|United States|America/Chicago|
Houston|United States|America/Chicago|
Austin|United States|America/Chicago|
San Antonio|United States|America/Chicago|
Minneapolis|United States|America/Chicago|
Nashville|United States|America/Chicago|
New Orleans|United States|America/Chicago|
Kansas City|United States|America/Chicago|
Denver|United States|America/Denver|
Salt Lake City|United States|America/Denver|
Phoenix|United States|America/Phoenix|arizona
Los Angeles|United States|America/Los_Angeles|la
San Francisco|United States|America/Los_Angeles|sf bay area
San Diego|United States|America/Los_Angeles|
San Jose|United States|America/Los_Angeles|silicon valley
Seattle|United States|America/Los_Angeles|
Portland|United States|America/Los_Angeles|
Las Vegas|United States|America/Los_Angeles|
Anchorage|United States|America/Anchorage|alaska akst
Honolulu|United States|Pacific/Honolulu|hawaii hst
Toronto|Canada|America/Toronto|
Montreal|Canada|America/Toronto|
Ottawa|Canada|America/Toronto|
Winnipeg|Canada|America/Winnipeg|
Calgary|Canada|America/Edmonton|
Edmonton|Canada|America/Edmonton|
Vancouver|Canada|America/Vancouver|
Halifax|Canada|America/Halifax|atlantic ast
Mexico City|Mexico|America/Mexico_City|
Bogota|Colombia|America/Bogota|
Lima|Peru|America/Lima|
Santiago|Chile|America/Santiago|
Buenos Aires|Argentina|America/Argentina/Buenos_Aires|
Sao Paulo|Brazil|America/Sao_Paulo|são
Rio de Janeiro|Brazil|America/Sao_Paulo|
London|United Kingdom|Europe/London|gmt bst uk england
Manchester|United Kingdom|Europe/London|uk
Edinburgh|United Kingdom|Europe/London|uk scotland
Dublin|Ireland|Europe/Dublin|
Lisbon|Portugal|Europe/Lisbon|
Madrid|Spain|Europe/Madrid|
Barcelona|Spain|Europe/Madrid|
Paris|France|Europe/Paris|cet cest
Brussels|Belgium|Europe/Brussels|
Amsterdam|Netherlands|Europe/Amsterdam|holland
Berlin|Germany|Europe/Berlin|cet cest
Munich|Germany|Europe/Berlin|
Frankfurt|Germany|Europe/Berlin|
Hamburg|Germany|Europe/Berlin|
Zurich|Switzerland|Europe/Zurich|
Geneva|Switzerland|Europe/Zurich|
Vienna|Austria|Europe/Vienna|
Rome|Italy|Europe/Rome|
Milan|Italy|Europe/Rome|
Stockholm|Sweden|Europe/Stockholm|
Oslo|Norway|Europe/Oslo|
Copenhagen|Denmark|Europe/Copenhagen|
Helsinki|Finland|Europe/Helsinki|
Warsaw|Poland|Europe/Warsaw|
Krakow|Poland|Europe/Warsaw|
Prague|Czechia|Europe/Prague|
Budapest|Hungary|Europe/Budapest|
Belgrade|Serbia|Europe/Belgrade|
Bucharest|Romania|Europe/Bucharest|
Sofia|Bulgaria|Europe/Sofia|
Athens|Greece|Europe/Athens|
Kyiv|Ukraine|Europe/Kiev|kiev eet
Lviv|Ukraine|Europe/Kiev|
Istanbul|Türkiye|Europe/Istanbul|turkey trt
Moscow|Russia|Europe/Moscow|msk
Cairo|Egypt|Africa/Cairo|
Lagos|Nigeria|Africa/Lagos|wat
Nairobi|Kenya|Africa/Nairobi|eat
Johannesburg|South Africa|Africa/Johannesburg|sast
Cape Town|South Africa|Africa/Johannesburg|
Casablanca|Morocco|Africa/Casablanca|
Tel Aviv|Israel|Asia/Jerusalem|
Jerusalem|Israel|Asia/Jerusalem|
Dubai|United Arab Emirates|Asia/Dubai|uae gst
Abu Dhabi|United Arab Emirates|Asia/Dubai|uae
Riyadh|Saudi Arabia|Asia/Riyadh|ast
Doha|Qatar|Asia/Qatar|
Tehran|Iran|Asia/Tehran|
Karachi|Pakistan|Asia/Karachi|pkt
Lahore|Pakistan|Asia/Karachi|
Islamabad|Pakistan|Asia/Karachi|
Delhi|India|Asia/Calcutta|ist new delhi
Mumbai|India|Asia/Calcutta|ist bombay
Bangalore|India|Asia/Calcutta|ist bengaluru
Hyderabad|India|Asia/Calcutta|ist
Chennai|India|Asia/Calcutta|ist
Kolkata|India|Asia/Calcutta|ist calcutta
Colombo|Sri Lanka|Asia/Colombo|
Kathmandu|Nepal|Asia/Katmandu|
Dhaka|Bangladesh|Asia/Dhaka|
Almaty|Kazakhstan|Asia/Almaty|
Tashkent|Uzbekistan|Asia/Tashkent|
Bangkok|Thailand|Asia/Bangkok|ict
Hanoi|Vietnam|Asia/Saigon|
Ho Chi Minh City|Vietnam|Asia/Saigon|saigon
Phnom Penh|Cambodia|Asia/Phnom_Penh|
Kuala Lumpur|Malaysia|Asia/Kuala_Lumpur|
Singapore|Singapore|Asia/Singapore|sgt
Jakarta|Indonesia|Asia/Jakarta|wib
Bali|Indonesia|Asia/Makassar|
Manila|Philippines|Asia/Manila|pht
Hong Kong|Hong Kong|Asia/Hong_Kong|hkt
Shanghai|China|Asia/Shanghai|cst
Beijing|China|Asia/Shanghai|cst
Shenzhen|China|Asia/Shanghai|cst
Shenyang|China|Asia/Shanghai|cst
Taipei|Taiwan|Asia/Taipei|
Seoul|South Korea|Asia/Seoul|kst
Busan|South Korea|Asia/Seoul|kst
Tokyo|Japan|Asia/Tokyo|jst
Osaka|Japan|Asia/Tokyo|jst
Kyoto|Japan|Asia/Tokyo|jst
Vladivostok|Russia|Asia/Vladivostok|
Perth|Australia|Australia/Perth|awst
Adelaide|Australia|Australia/Adelaide|
Brisbane|Australia|Australia/Brisbane|
Sydney|Australia|Australia/Sydney|aest aedt
Melbourne|Australia|Australia/Melbourne|
Canberra|Australia|Australia/Sydney|
Auckland|New Zealand|Pacific/Auckland|nzst nzdt
Wellington|New Zealand|Pacific/Auckland|
`.trim().split("\n").map((line) => {
  const [name, country, zone, also] = line.split("|");
  return { name, country, zone, also };
});

const plain = (text: string) => text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9+]+/g, " ").trim();

let every: { place: Place; name: string; words: string }[] | null = null;
/** The known places, and every zone the system knows that has no place yet. */
function allPlaces() {
  if (every) return every;
  const covered = new Set(PLACES.map((place) => place.zone));
  const zones = (Intl as unknown as { supportedValuesOf?: (key: "timeZone") => string[] }).supportedValuesOf?.("timeZone") ?? [];
  const rest = zones.filter((zone) => !covered.has(zone) && zone.includes("/")).map((zone): Place => ({ name: placeOfZone(zone), country: zone.split("/")[0], zone, also: "" }));
  every = [...PLACES.filter((place) => isZone(place.zone)), ...rest].map((place) => ({ place, name: plain(place.name), words: plain(`${place.also} ${place.country} ${place.zone}`) }));
  return every;
}

/** "Buenos Aires" for "America/Argentina/Buenos_Aires". */
export const placeOfZone = (zone: string) => (zone.split("/").pop() ?? zone).replace(/_/g, " ");

/** Places for what was typed, the best first: a short name like "JST", then the start of a name, then any word. */
export function findPlaces(query: string, limit = 7): Place[] {
  const wanted = plain(query);
  if (!wanted) return [];
  const rank = ({ name, words }: { name: string; words: string }) => {
    if (name === wanted) return 0;
    if (words.split(" ").includes(wanted) && wanted.length <= 4) return 1;
    if (name.startsWith(wanted)) return 2;
    if (` ${name}`.includes(` ${wanted}`)) return 3;
    if (` ${words}`.includes(` ${wanted}`)) return 4;
    return wanted.length > 2 && name.includes(wanted) ? 5 : 9;
  };
  return allPlaces().map((item, index) => ({ item, index, score: rank(item) })).filter((found) => found.score < 9).sort((a, b) => a.score - b.score || a.index - b.index).slice(0, limit).map((found) => found.item.place);
}

/** The computer's own zone, by the name the system uses. */
export const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** The clocks shown until the list is changed: this computer first, then the usual ones. */
export function firstClocks(own = localZone()): WorldClock[] {
  const usual: [string, string][] = [["Tokyo", "Asia/Tokyo"], ["Singapore", "Asia/Singapore"], ["London", "Europe/London"], ["Eastern Time", "America/New_York"], ["Central Time", "America/Chicago"], ["Mountain Time", "America/Denver"], ["Pacific Time", "America/Los_Angeles"]];
  const mine = usual.find(([, zone]) => zone === own);
  const list = [mine ?? ([PLACES.find((place) => place.zone === own)?.name ?? placeOfZone(own), own] as [string, string]), ...usual.filter(([, zone]) => zone !== own)];
  return list.map(([label, zone], index) => ({ id: `clock-${index + 1}`, zone, label }));
}

/** "JST", "CEST", or "GMT+7" for a zone without a well-known short name. */
export function shortZone(zone: string, at: number) {
  const known = SHORT[zone];
  if (known) return known[1] && zoneOffset(at, zone) > winterOffset(zone, at) ? known[1] : known[0];
  return new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "short" }).formatToParts(at).find((part) => part.type === "timeZoneName")?.value ?? "";
}

function winterOffset(zone: string, at: number) {
  const year = new Date(at).getUTCFullYear();
  return Math.min(zoneOffset(Date.UTC(year, 0, 1), zone), zoneOffset(Date.UTC(year, 6, 1), zone));
}

/** "UTC+5:30". */
export function offsetText(minutes: number) {
  if (!minutes) return "UTC";
  const size = Math.abs(minutes);
  return `UTC${minutes > 0 ? "+" : "−"}${Math.floor(size / 60)}${size % 60 ? `:${String(size % 60).padStart(2, "0")}` : ""}`;
}

/** "9 h behind", "30 min ahead", or "same time". */
export function differenceText(minutes: number) {
  if (!minutes) return "same time";
  const size = Math.abs(minutes);
  const text = [Math.floor(size / 60) ? `${Math.floor(size / 60)} h` : "", size % 60 ? `${size % 60} min` : ""].filter(Boolean).join(" ");
  return `${text} ${minutes > 0 ? "ahead" : "behind"}`;
}

export type HourKind = "night" | "day" | "work";
export const WORK = { from: 9 * 60, to: 17 * 60 };
const AWAKE = { from: 7 * 60, to: 22 * 60 };

/** What kind of hour this is for someone in a zone: at work, awake or asleep. */
export function hourKind(at: number, zone: string): HourKind {
  const { time, weekday } = wallClock(at, zone);
  const minute = minutesOf(time) ?? 0;
  if (minute < AWAKE.from || minute >= AWAKE.to) return "night";
  return weekday > 0 && weekday < 6 && minute >= WORK.from && minute < WORK.to ? "work" : "day";
}

export type BestTime = { from: number; to: number; works: number; total: number; /** The clocks it does not suit. */ outside: string[] };

const HOUR = 3_600_000;
const STEP = HOUR / 2;

/** The hour ahead that is working time in most places; among equals the one with most people awake, then the first. */
export function bestTime(clocks: WorldClock[], after: number, ahead = 72 * HOUR): BestTime | null {
  if (clocks.length < 2) return null;
  let best: { from: number; score: number; works: WorldClock[] } | null = null;
  for (let from = Math.ceil(after / STEP) * STEP; from < after + ahead; from += STEP) {
    let awake = 0;
    const works = clocks.filter((clock) => {
      const first = hourKind(from, clock.zone);
      // Half past four starts at work and ends after it.
      const last = hourKind(from + HOUR - 60_000, clock.zone);
      if (first !== "night" && last !== "night") awake += 1;
      return first === "work" && last === "work";
    });
    const score = works.length * 100 + awake;
    if (!best || score > best.score) best = { from, score, works };
    if (works.length === clocks.length) break;
  }
  if (!best || best.works.length < 2) return null;
  const { from, works } = best;
  return { from, to: from + HOUR, works: works.length, total: clocks.length, outside: clocks.filter((clock) => !works.includes(clock)).map((clock) => clock.label || placeOfZone(clock.zone)) };
}

/** The time shown on a clock, split so that AM and PM can be set smaller. */
export function clockText(at: number, zone: string, hours24: boolean) {
  const { time } = wallClock(at, zone);
  if (hours24) return { clock: time, half: "" };
  const hour = Number(time.slice(0, 2));
  return { clock: `${hour % 12 || 12}${time.slice(2)}`, half: hour < 12 ? "AM" : "PM" };
}

/** "Thu, Dec 24" for a yyyy-MM-dd day. */
export const dayText = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });

/** "3pm" or "9:30 in Tokyo": a time, and the place it is for when one was typed. Null for anything else. */
export function parsePlaceQuery(text: string): { time: string; place: string } | null {
  const match = /^(\d{1,2}(?:[:.]?\d{2})?\s*(?:[ap]m?)?)(?:\s+(?:in\s+)?(.+))?$/i.exec(text.trim());
  const time = match && parseTimeText(match[1]);
  return time ? { time, place: match[2]?.trim() ?? "" } : null;
}

/** "Today", "Tomorrow" or "Thu, Dec 24", seen from another day. */
export function dayName(date: string, today: string) {
  const days = Math.round((Date.parse(date) - Date.parse(today)) / 86_400_000);
  return days === 0 ? "Today" : days === 1 ? "Tomorrow" : days === -1 ? "Yesterday" : dayText(date);
}
