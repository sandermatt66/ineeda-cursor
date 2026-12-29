import { db } from "./db";
import { zipCodes } from "@shared/schema";
import fs from "fs";
import { parse } from "csv-parse/sync";

async function seedZipCodes() {
  console.log("Loading zip code data...");
  
  try {
    // Load coordinate data
    const coordsData = fs.readFileSync('/tmp/us-zip-codes.csv', 'utf-8');
    const coords = parse(coordsData, { columns: true, skip_empty_lines: true }) as Array<{
      ZIP?: string;
      LAT?: string;
      LNG?: string;
    }>;
    
    // Load city/state data
    const locationData = fs.readFileSync('/tmp/us-zip-codes-full.csv', 'utf-8');
    const locations = parse(locationData, { columns: true, skip_empty_lines: true }) as Array<{
      zipcode?: string;
      city?: string;
      state_abbr?: string;
    }>;
    
    // Create lookup map for locations
    const locationMap = new Map<string, { city: string; state: string }>();
    for (const loc of locations) {
      if (loc.zipcode && loc.city && loc.state_abbr) {
        locationMap.set(loc.zipcode, {
          city: loc.city,
          state: loc.state_abbr
        });
      }
    }
    
    console.log(`Processing ${coords.length} zip codes...`);
    
    let inserted = 0;
    let skipped = 0;
    const batchSize = 500;
    const batch: Array<{
      zipCode: string;
      city: string;
      state: string;
      latitude: string;
      longitude: string;
    }> = [];
    
    for (const coord of coords) {
      const zipCode = coord.ZIP;
      const location = zipCode ? locationMap.get(zipCode) : undefined;
      
      if (zipCode && location && coord.LAT && coord.LNG) {
        batch.push({
          zipCode: zipCode,
          city: location.city,
          state: location.state,
          latitude: coord.LAT.trim(),
          longitude: coord.LNG.trim(),
        });
        
        if (batch.length >= batchSize) {
          await db.insert(zipCodes).values(batch).onConflictDoNothing();
          inserted += batch.length;
          batch.length = 0;
          console.log(`Inserted ${inserted} zip codes...`);
        }
      } else {
        skipped++;
      }
    }
    
    // Insert remaining batch
    if (batch.length > 0) {
      await db.insert(zipCodes).values(batch).onConflictDoNothing();
      inserted += batch.length;
    }
    
    console.log(`✓ Successfully inserted ${inserted} zip codes`);
    console.log(`  Skipped ${skipped} zip codes (missing data)`);
    process.exit(0);
  } catch (error) {
    console.error("Error seeding zip codes:", error);
    process.exit(1);
  }
}

seedZipCodes();
