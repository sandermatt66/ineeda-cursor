import { readFileSync } from "fs";
import path from "path";
import { fileURLToPath } from "url";

export type LocalZip = {
  zip: string;
  city: string;
  state: string;
  lat: number;
  lng: number;
  area: boolean;
};

const SERVICE_TYPES = [
  { name: "Accountant", value: "accountant" },
  { name: "Architect", value: "architect" },
  { name: "Barber/Hair Stylist", value: "barber" },
  { name: "Carpenter", value: "carpenter" },
  { name: "Caterer", value: "caterer" },
  { name: "Chiropractor", value: "chiropractor" },
  { name: "Childcare Provider", value: "childcare" },
  { name: "Cleaning Service", value: "cleaning" },
  { name: "Contractor", value: "contractor" },
  { name: "Dentist", value: "dentist" },
  { name: "Doctor", value: "doctor" },
  { name: "Electrician", value: "electrician" },
  { name: "Event Planner", value: "event-planner" },
  { name: "Financial Advisor", value: "financial-advisor" },
  { name: "Florist", value: "florist" },
  { name: "Handyman", value: "handyman" },
  { name: "HVAC Technician", value: "hvac" },
  { name: "Insurance Agent", value: "insurance" },
  { name: "Interior Designer", value: "interior-designer" },
  { name: "Landscaper", value: "landscaper" },
  { name: "Lawyer", value: "lawyer" },
  { name: "Locksmith", value: "locksmith" },
  { name: "Massage Therapist", value: "massage-therapist" },
  { name: "Mechanic", value: "mechanic" },
  { name: "Moving Service", value: "mover" },
  { name: "Painter", value: "painter" },
  { name: "Pest Control", value: "pest-control" },
  { name: "Personal Trainer", value: "personal-trainer" },
  { name: "Photographer", value: "photographer" },
  { name: "Plumber", value: "plumber" },
  { name: "Real Estate Agent", value: "real-estate" },
  { name: "Roofer", value: "roofer" },
  { name: "Tax Preparer", value: "tax-preparer" },
  { name: "Tutor", value: "tutor" },
  { name: "Veterinarian", value: "veterinarian" },
  { name: "Videographer", value: "videographer" },
  { name: "Web Designer", value: "web-designer" },
  { name: "Window Cleaner", value: "window-cleaner" },
];

let zipIndex: Map<string, LocalZip> | null = null;
let areaZips: LocalZip[] | null = null;

function loadZips() {
  if (zipIndex && areaZips) return;
  const filePath = path.join(path.dirname(fileURLToPath(import.meta.url)), "data", "zips.json");
  const rows = JSON.parse(readFileSync(filePath, "utf8")) as LocalZip[];
  zipIndex = new Map(rows.map((row) => [row.zip, row]));
  areaZips = rows.filter((row) => row.area);
}

export function localServices() {
  return SERVICE_TYPES
    .map((service, index) => ({ id: index + 1, ...service }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function lookupLocalZip(zip: string) {
  loadZips();
  return zipIndex?.get(zip) ?? null;
}

function milesBetween(a: LocalZip, b: LocalZip) {
  const toRad = (value: number) => (value * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 3959 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

// One Atlanta ZIP is full in preview data so the signup list can show a closed slot.
function previewCount(zip: string) {
  return zip === "30313" ? 3 : 0;
}

export function nearbyLocalZips(centerZip: string, radiusMiles: number) {
  const center = lookupLocalZip(centerZip);
  if (!center) return null;
  loadZips();

  const zipCodes = (areaZips ?? [])
    .map((zip) => {
      const currentCount = previewCount(zip.zip);
      return {
        zipCode: zip.zip,
        city: zip.city,
        state: zip.state,
        latitude: zip.lat,
        longitude: zip.lng,
        distance: milesBetween(center, zip),
        currentCount,
        isFull: currentCount >= 3,
        availableSlots: Math.max(0, 3 - currentCount),
        maxCount: 3,
      };
    })
    .filter((zip) => zip.distance <= radiusMiles)
    .sort((a, b) => a.distance - b.distance);

  return {
    centerZip: {
      zipCode: center.zip,
      city: center.city,
      state: center.state,
      latitude: center.lat,
      longitude: center.lng,
    },
    radiusMiles,
    zipCodes,
  };
}
