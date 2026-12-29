import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Loader2 } from "lucide-react";

interface ZipCodeMapSelectorProps {
  centerZip: string;
  serviceId?: number;
  serviceIds?: number[];
  radiusMiles?: number;
  selectedZipCodes: string[];
  onZipCodesChange: (zipCodes: string[]) => void;
}

interface ZipWithCapacity {
  zipCode: string;
  city: string;
  state: string;
  latitude: number;
  longitude: number;
  distance: number;
  currentCount: number;
  isFull: boolean;
  availableSlots: number;
  maxCount: number;
}

export function ZipCodeMapSelector({
  centerZip,
  serviceId,
  serviceIds,
  radiusMiles = 25,
  selectedZipCodes,
  onZipCodesChange,
}: ZipCodeMapSelectorProps) {
  const resolvedServiceIds = serviceIds?.length ? serviceIds : serviceId ? [serviceId] : [];
  const serviceKey = resolvedServiceIds.join(",");
  const mapRef = useRef<L.Map | null>(null);
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [zipData, setZipData] = useState<ZipWithCapacity[]>([]);
  const geoJsonLayerRef = useRef<L.GeoJSON | null>(null);
  const zipLayersRef = useRef<Map<string, L.Layer>>(new Map());

  // Fetch nearby zip codes with capacity
  useEffect(() => {
    if (!centerZip || !serviceKey) return;

    const fetchNearbyZips = async () => {
      try {
        setLoading(true);
        setError(null);

        const response = await fetch(
          `/api/nearby-zips?centerZip=${centerZip}&serviceIds=${serviceKey}&radiusMiles=${radiusMiles}`
        );

        if (!response.ok) {
          throw new Error("Failed to fetch nearby zip codes");
        }

        const data = await response.json();
        setZipData(data.zipCodes);
      } catch (err) {
        console.error("Error fetching nearby zips:", err);
        setError("Failed to load nearby zip codes");
      } finally {
        setLoading(false);
      }
    };

    fetchNearbyZips();
  }, [centerZip, serviceKey, radiusMiles]);

  // Initialize map
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    // Create map centered on US
    const map = L.map(mapContainerRef.current).setView([39.8283, -98.5795], 4);

    // Add OpenStreetMap tiles
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      maxZoom: 13,
      minZoom: 4,
    }).addTo(map);

    mapRef.current = map;

    // Prevent attribution links from navigating away from the page
    setTimeout(() => {
      const attributionLinks = mapContainerRef.current?.querySelectorAll('.leaflet-control-attribution a');
      attributionLinks?.forEach(link => {
        link.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
        });
      });
    }, 100);

    return () => {
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
    };
  }, []);

  // Load and display GeoJSON boundaries when center zip changes
  useEffect(() => {
    if (!mapRef.current || !centerZip || zipData.length === 0) return;

    const map = mapRef.current;

    // Get unique states from all zip codes in data (for multi-state coverage)
    const uniqueStates = Array.from(new Set(zipData.map(z => z.state?.toLowerCase()).filter(Boolean)));
    if (uniqueStates.length === 0) return;

    // State name mapping for GeoJSON files
    const stateNames: Record<string, string> = {
      il: "illinois",
      ca: "california",
      tx: "texas",
      fl: "florida",
      ny: "new_york",
      pa: "pennsylvania",
      oh: "ohio",
      mi: "michigan",
      ga: "georgia",
      nc: "north_carolina",
      nj: "new_jersey",
      va: "virginia",
      wa: "washington",
      az: "arizona",
      ma: "massachusetts",
      tn: "tennessee",
      in: "indiana",
      mo: "missouri",
      md: "maryland",
      wi: "wisconsin",
      co: "colorado",
      mn: "minnesota",
      sc: "south_carolina",
      al: "alabama",
      la: "louisiana",
      ky: "kentucky",
      or: "oregon",
      ok: "oklahoma",
      ct: "connecticut",
      ut: "utah",
      ia: "iowa",
      nv: "nevada",
      ar: "arkansas",
      ms: "mississippi",
      ks: "kansas",
      nm: "new_mexico",
      ne: "nebraska",
      wv: "west_virginia",
      id: "idaho",
      hi: "hawaii",
      nh: "new_hampshire",
      me: "maine",
      ri: "rhode_island",
      mt: "montana",
      de: "delaware",
      sd: "south_dakota",
      nd: "north_dakota",
      ak: "alaska",
      dc: "district_of_columbia",
      vt: "vermont",
      wy: "wyoming",
    };

    // Clear existing GeoJSON layer
    if (geoJsonLayerRef.current) {
      map.removeLayer(geoJsonLayerRef.current);
      geoJsonLayerRef.current = null;
    }
    zipLayersRef.current.clear();

    // Load GeoJSON for all required states
    const loadPromises = uniqueStates.map(stateAbbr => {
      const stateName = stateNames[stateAbbr as string];
      if (!stateName) {
        console.warn(`State name not found for: ${stateAbbr}`);
        return Promise.resolve(null);
      }
      
      const geoJsonUrl = `/api/geojson/${stateAbbr}_${stateName}_zip_codes_geo.min.json`;
      return fetch(geoJsonUrl)
        .then((res) => {
          if (!res.ok) {
            console.warn(`Failed to load GeoJSON for ${stateName}: ${res.statusText}`);
            return null;
          }
          return res.json();
        })
        .catch((err) => {
          console.warn(`Error loading GeoJSON for ${stateName}:`, err);
          return null;
        });
    });

    Promise.all(loadPromises)
      .then((geoJsons) => {
        // Combine all GeoJSON features from loaded states
        const allFeatures: any[] = [];
        geoJsons.forEach(geoJson => {
          if (geoJson && geoJson.features) {
            allFeatures.push(...geoJson.features);
          }
        });

        if (allFeatures.length === 0) {
          setError("Could not load map data for your area");
          return;
        }

        const combinedGeoJson = {
          type: "FeatureCollection" as const,
          features: allFeatures
        };
        // Create a map of zip codes from our data for quick lookup
        const zipCapacityMap = new Map<string, ZipWithCapacity>();
        zipData.forEach((zip) => {
          zipCapacityMap.set(zip.zipCode, zip);
        });

        // Filter GeoJSON to only include nearby zips
        const filteredFeatures = combinedGeoJson.features.filter((feature: any) => {
          const zipCode = feature.properties.ZCTA5CE10 || feature.properties.ZCTA5CE20;
          return zipCapacityMap.has(zipCode);
        });

        const filteredGeoJson = {
          ...combinedGeoJson,
          features: filteredFeatures,
        };

        // Add GeoJSON layer
        const geoJsonLayer = L.geoJSON(filteredGeoJson, {
          style: (feature) => {
            const zipCode = feature?.properties?.ZCTA5CE10 || feature?.properties?.ZCTA5CE20;
            const zipInfo = zipCapacityMap.get(zipCode);
            const isSelected = selectedZipCodes.includes(zipCode);

            let fillColor = "#cbd5e1"; // gray - unavailable/no data
            let fillOpacity = 0.3;

            if (zipInfo) {
              if (zipInfo.isFull) {
                fillColor = "#94a3b8"; // gray - full
                fillOpacity = 0.5;
              } else if (zipInfo.currentCount === 2) {
                fillColor = "#fbbf24"; // yellow - 2 providers
                fillOpacity = 0.6;
              } else {
                fillColor = "#10b981"; // green - available
                fillOpacity = 0.6;
              }
            }

            if (isSelected) {
              fillOpacity = 0.8;
            }

            return {
              fillColor,
              fillOpacity,
              color: isSelected ? "#2563eb" : "#fff",
              weight: isSelected ? 3 : 1,
              opacity: isSelected ? 1 : 0.5,
            };
          },
          onEachFeature: (feature, layer) => {
            const zipCode = feature.properties.ZCTA5CE10 || feature.properties.ZCTA5CE20;
            const zipInfo = zipCapacityMap.get(zipCode);

            // Store layer reference
            zipLayersRef.current.set(zipCode, layer);

            if (zipInfo) {
              // Add tooltip
              layer.bindTooltip(
                `<div>
                  <strong>ZIP: ${zipCode}</strong><br/>
                  ${zipInfo.city}, ${zipInfo.state}<br/>
                  ${zipInfo.isFull ? "Full (3/3)" : `Available (${zipInfo.currentCount}/3)`}
                </div>`,
                { sticky: true }
              );

              // Add click handler
              layer.on("click", () => {
                // Can't select full zip codes
                if (zipInfo.isFull && !selectedZipCodes.includes(zipCode)) {
                  return;
                }

                const isCurrentlySelected = selectedZipCodes.includes(zipCode);
                if (isCurrentlySelected) {
                  // Always allow deselection
                  onZipCodesChange(selectedZipCodes.filter((z) => z !== zipCode));
                } else {
                  // Check if we're at the 12 zip limit
                  if (selectedZipCodes.length >= 12) {
                    // Don't allow selection beyond 12
                    return;
                  }
                  // Select
                  onZipCodesChange([...selectedZipCodes, zipCode]);
                }
              });

              // Change cursor on hover if clickable
              layer.on("mouseover", () => {
                const canClick = selectedZipCodes.includes(zipCode) || 
                                (!zipInfo.isFull && selectedZipCodes.length < 12);
                (layer as any)._path.style.cursor = canClick ? "pointer" : "not-allowed";
              });
            }
          },
        });

        geoJsonLayer.addTo(map);
        geoJsonLayerRef.current = geoJsonLayer;

        // Fit bounds to show all zip codes
        if (filteredFeatures.length > 0) {
          const bounds = geoJsonLayer.getBounds();
          map.fitBounds(bounds, { padding: [50, 50] });
        }
      })
      .catch((err) => {
        console.error("Error loading GeoJSON:", err);
        setError(`Could not load map data for your area`);
      });
  }, [zipData, centerZip, selectedZipCodes, onZipCodesChange]);

  // Update layer styles when selection changes
  useEffect(() => {
    if (!geoJsonLayerRef.current) return;

    geoJsonLayerRef.current.eachLayer((layer: any) => {
      const zipCode = layer.feature?.properties?.ZCTA5CE10 || layer.feature?.properties?.ZCTA5CE20;
      const zipInfo = zipData.find((z) => z.zipCode === zipCode);
      const isSelected = selectedZipCodes.includes(zipCode);

      if (zipInfo) {
        let fillColor = "#cbd5e1";
        let fillOpacity = 0.3;

        if (zipInfo.isFull) {
          fillColor = "#94a3b8";
          fillOpacity = 0.5;
        } else if (zipInfo.currentCount === 2) {
          fillColor = "#fbbf24";
          fillOpacity = 0.6;
        } else {
          fillColor = "#10b981";
          fillOpacity = 0.6;
        }

        if (isSelected) {
          fillOpacity = 0.8;
        }

        layer.setStyle({
          fillColor,
          fillOpacity,
          color: isSelected ? "#2563eb" : "#fff",
          weight: isSelected ? 3 : 1,
          opacity: isSelected ? 1 : 0.5,
        });
      }
    });
  }, [selectedZipCodes, zipData]);

  return (
    <Card className="p-4">
      <div className="space-y-4">
        <div>
          <h3 className="text-lg font-semibold mb-2" data-testid="text-map-title">
            Select Service Area Zip Codes
          </h3>
          <p className="text-sm text-muted-foreground mb-4">
            Click on zip codes on the map to select your service coverage areas. Green areas are
            available, yellow have 2 providers, and grey are at capacity.
          </p>

          {/* Legend */}
          <div className="flex flex-wrap gap-4 mb-4" data-testid="container-map-legend">
            <div className="flex items-center gap-2">
              <div className="w-4 h-4 bg-emerald-500 rounded"></div>
              <span className="text-xs">Available (0-1 providers)</span>
            </div>
            <div className="flex items-center gap-2">
              <div className="w-4 h-4 bg-amber-400 rounded"></div>
              <span className="text-xs">Limited (2 providers)</span>
            </div>
            <div className="flex items-center gap-2">
              <div className="w-4 h-4 bg-slate-400 rounded"></div>
              <span className="text-xs">Full (3 providers)</span>
            </div>
          </div>
        </div>

        {/* Map Container */}
        <div className="relative">
          {loading && (
            <div className="absolute inset-0 bg-background/80 backdrop-blur-sm z-10 flex items-center justify-center rounded-md">
              <div className="flex items-center gap-2" data-testid="container-map-loading">
                <Loader2 className="w-5 h-5 animate-spin" />
                <span>Loading map data...</span>
              </div>
            </div>
          )}

          {error && (
            <div className="absolute inset-0 bg-destructive/10 z-10 flex items-center justify-center rounded-md">
              <div className="text-center" data-testid="text-map-error">
                <p className="text-destructive font-medium">{error}</p>
                <p className="text-sm text-muted-foreground mt-2">
                  Please check your primary zip code and try again.
                </p>
              </div>
            </div>
          )}

          <div
            ref={mapContainerRef}
            className="w-full h-[500px] rounded-md border"
            data-testid="container-map"
          />
        </div>

        {/* Selected Zips Display */}
        {selectedZipCodes.length > 0 && (
          <div data-testid="container-selected-zips">
            <p className="text-sm font-medium mb-2">
              Selected Zip Codes ({selectedZipCodes.length}):
            </p>
            <div className="flex flex-wrap gap-2">
              {selectedZipCodes.map((zip) => {
                const zipInfo = zipData.find((z) => z.zipCode === zip);
                return (
                  <Badge
                    key={zip}
                    variant="secondary"
                    className="hover-elevate active-elevate-2"
                    data-testid={`badge-selected-zip-${zip}`}
                    onClick={() => onZipCodesChange(selectedZipCodes.filter((z) => z !== zip))}
                  >
                    {zip}
                    {zipInfo && ` - ${zipInfo.city}, ${zipInfo.state}`}
                  </Badge>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}
