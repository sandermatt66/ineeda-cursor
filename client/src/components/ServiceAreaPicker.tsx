import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

const ZipCodeMapSelector = lazy(() =>
  import("./ZipCodeMapSelector").then((module) => ({ default: module.ZipCodeMapSelector })),
);

const MIN_ZIPS = 3;
const MAX_ZIPS = 12;
const RADII = [5, 10, 15, 25] as const;

export type NearbyZip = {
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
};

type NearbyResponse = {
  radiusMiles: number;
  zipCodes: NearbyZip[];
  centerZip?: { city?: string; state?: string };
};

function asNumber(value: number | string) {
  return typeof value === "number" ? value : Number(value);
}

export function ServiceAreaPicker({
  centerZip,
  serviceIds,
  selectedZipCodes,
  onZipCodesChange,
  onBlockedChange,
}: {
  centerZip: string;
  serviceIds: number[];
  selectedZipCodes: string[];
  onZipCodesChange: (zipCodes: string[]) => void;
  onBlockedChange?: (blocked: boolean) => void;
}) {
  const [radius, setRadius] = useState<(typeof RADII)[number]>(25);
  const [query, setQuery] = useState("");
  const [view, setView] = useState<"list" | "map">("list");
  const [data, setData] = useState<NearbyResponse | null>(null);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const serviceKey = serviceIds.join(",");
  const requestKey = `${centerZip}|${radius}|${serviceKey}`;
  const loading = loadedKey !== requestKey;

  useEffect(() => {
    if (!centerZip || serviceIds.length === 0) return;
    const controller = new AbortController();
    const params = new URLSearchParams({
      centerZip,
      serviceIds: serviceKey,
      radiusMiles: String(radius),
    });

    fetch(`/api/nearby-zips?${params.toString()}`, { signal: controller.signal })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) {
          throw new Error(body.error || "Could not load nearby ZIP codes.");
        }
        const zipCodes = (body.zipCodes as NearbyZip[]).map((zip) => ({
          ...zip,
          latitude: asNumber(zip.latitude),
          longitude: asNumber(zip.longitude),
          distance: asNumber(zip.distance),
          currentCount: asNumber(zip.currentCount),
          availableSlots: asNumber(zip.availableSlots),
        }));
        setData({ ...body, zipCodes });
        setError(null);
        setLoadedKey(requestKey);
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(err instanceof Error ? err.message : "Could not load nearby ZIP codes.");
        setData(null);
        setLoadedKey(requestKey);
      });

    return () => controller.abort();
  }, [centerZip, radius, serviceIds.length, serviceKey, requestKey]);

  const byZip = useMemo(() => {
    const map = new Map<string, NearbyZip>();
    data?.zipCodes.forEach((zip) => map.set(zip.zipCode, zip));
    return map;
  }, [data]);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const rows = data?.zipCodes ?? [];
    if (!needle) return rows;
    return rows.filter(
      (row) =>
        row.zipCode.includes(needle) ||
        row.city.toLowerCase().includes(needle) ||
        row.state.toLowerCase().includes(needle),
    );
  }, [data, query]);

  const fullSelected = selectedZipCodes.filter((zip) => byZip.get(zip)?.isFull);
  const outsideRadius = selectedZipCodes.filter((zip) => data && !byZip.has(zip));
  const blocked = fullSelected.length > 0;

  useEffect(() => {
    onBlockedChange?.(blocked);
  }, [blocked, onBlockedChange]);

  function toggle(zip: NearbyZip) {
    setNotice(null);
    if (selectedZipCodes.includes(zip.zipCode)) {
      onZipCodesChange(selectedZipCodes.filter((value) => value !== zip.zipCode));
      return;
    }
    if (zip.isFull) {
      setNotice(`${zip.zipCode} already has 3 providers for one of your services.`);
      return;
    }
    if (selectedZipCodes.length >= MAX_ZIPS) {
      setNotice(`You can cover up to ${MAX_ZIPS} ZIP codes.`);
      return;
    }
    onZipCodesChange([...selectedZipCodes, zip.zipCode]);
  }

  function selectClosest(count: number) {
    const open = (data?.zipCodes ?? []).filter((zip) => !zip.isFull).slice(0, count);
    if (open.length < MIN_ZIPS) {
      setNotice("Widen the radius to find at least 3 open ZIP codes.");
      return;
    }
    setNotice(
      open.length < count
        ? `Only ${open.length} open ZIP codes are available within ${radius} miles.`
        : null,
    );
    onZipCodesChange(open.map((zip) => zip.zipCode));
  }

  function addFromSearch() {
    const needle = query.trim();
    if (!/^\d{5}$/.test(needle)) return;
    const match = byZip.get(needle);
    if (!match) {
      setNotice(`${needle} is outside the current ${radius}-mile radius. Widen the radius or pick from the list.`);
      return;
    }
    if (!selectedZipCodes.includes(match.zipCode)) toggle(match);
    setQuery("");
  }

  function applyMapSelection(zipCodes: string[]) {
    const allowed = zipCodes.filter((zip) => {
      const info = byZip.get(zip);
      return selectedZipCodes.includes(zip) || !info?.isFull;
    });
    if (allowed.length > MAX_ZIPS) {
      setNotice(`You can cover up to ${MAX_ZIPS} ZIP codes.`);
      return;
    }
    onZipCodesChange(allowed);
  }

  const openCount = data?.zipCodes.filter((zip) => !zip.isFull).length ?? 0;
  const searching = query.trim().length > 0;
  const centerLabel = data?.centerZip?.city
    ? `${data.centerZip.city}${data.centerZip.state ? `, ${data.centerZip.state}` : ""}`
    : centerZip;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h3 className="font-semibold text-lg">Coverage Area</h3>
          <p className="text-sm text-muted-foreground">
            Nearby ZIP codes load from your business ZIP, {centerZip}. Tap a row, or fill the closest open ZIPs in one step. Choose {MIN_ZIPS} to {MAX_ZIPS}. These ZIP codes apply to every selected service.
          </p>
        </div>
        <Badge
          variant={selectedZipCodes.length >= MIN_ZIPS && selectedZipCodes.length <= MAX_ZIPS ? "default" : "secondary"}
          data-testid="badge-zipcode-count"
        >
          {selectedZipCodes.length}/{MAX_ZIPS} zip codes
        </Badge>
      </div>

      <div className="flex flex-wrap gap-2">
        {RADII.map((value) => (
          <Button
            key={value}
            type="button"
            variant={radius === value ? "default" : "outline"}
            onClick={() => setRadius(value)}
            data-testid={`button-radius-${value}`}
          >
            {value} miles
          </Button>
        ))}
      </div>

      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" onClick={() => selectClosest(3)} data-testid="button-closest-3">
          Closest 3
        </Button>
        <Button type="button" variant="secondary" onClick={() => selectClosest(6)} data-testid="button-closest-6">
          Closest 6
        </Button>
        <Button type="button" variant="secondary" onClick={() => selectClosest(12)} data-testid="button-closest-12">
          Closest 12
        </Button>
        <Button
          type="button"
          variant="ghost"
          onClick={() => onZipCodesChange([])}
          disabled={selectedZipCodes.length === 0}
          data-testid="button-clear-all-zips"
        >
          Clear
        </Button>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              addFromSearch();
            }
          }}
          placeholder="Search ZIP or city"
          aria-label="Search ZIP or city"
          data-testid="input-zip-search"
        />
        <div className="flex gap-2">
          <Button
            type="button"
            variant={view === "list" ? "default" : "outline"}
            className="flex-1 sm:flex-none"
            onClick={() => setView("list")}
            data-testid="button-view-list"
          >
            List
          </Button>
          <Button
            type="button"
            variant={view === "map" ? "default" : "outline"}
            className="flex-1 sm:flex-none"
            onClick={() => setView("map")}
            data-testid="button-view-map"
          >
            Map
          </Button>
        </div>
      </div>

      {notice ? <p className="text-sm text-amber-700">{notice}</p> : null}
      {fullSelected.length > 0 ? (
        <p className="text-sm text-amber-700">
          Remove {fullSelected.join(", ")} before continuing. {fullSelected.length === 1 ? "That ZIP is" : "Those ZIP codes are"} full for one of your services.
        </p>
      ) : null}
      {outsideRadius.length > 0 ? (
        <p className="text-sm text-muted-foreground">
          {outsideRadius.length} selected ZIP {outsideRadius.length === 1 ? "code is" : "codes are"} outside this radius and still in your coverage: {outsideRadius.join(", ")}.
        </p>
      ) : null}
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      {loading ? <p className="text-sm text-muted-foreground">Loading ZIP codes within {radius} miles…</p> : null}

      {!loading && data ? (
        <p className="text-sm text-muted-foreground">
          {searching
            ? `${visible.length} matching ZIP ${visible.length === 1 ? "code" : "codes"} in this radius.`
            : `${data.zipCodes.length} ZIP codes within ${data.radiusMiles} miles of ${centerLabel}. ${openCount} still have an open slot.`}
        </p>
      ) : null}

      {view === "list" ? (
        <div className="max-h-[28rem] overflow-y-auto rounded-md border" data-testid="list-nearby-zips">
          {visible.length === 0 && !loading ? (
            <p className="p-4 text-sm text-muted-foreground">No ZIP codes match that search in this radius.</p>
          ) : (
            <ul>
              {visible.map((zip) => {
                const checked = selectedZipCodes.includes(zip.zipCode);
                return (
                  <li key={zip.zipCode} className="border-b last:border-b-0">
                    <button
                      type="button"
                      onClick={() => toggle(zip)}
                      disabled={zip.isFull && !checked}
                      aria-pressed={checked}
                      data-testid={`button-zip-${zip.zipCode}`}
                      className={cn(
                        "flex min-h-12 w-full items-center gap-3 px-3 py-3 text-left",
                        checked ? "bg-primary/10" : "hover:bg-muted/70",
                        zip.isFull && !checked ? "cursor-not-allowed opacity-60" : "",
                      )}
                    >
                      <span
                        className={cn(
                          "flex h-5 w-5 shrink-0 items-center justify-center rounded border text-xs",
                          checked ? "border-primary bg-primary text-primary-foreground" : "border-input bg-background",
                        )}
                        aria-hidden
                      >
                        {checked ? "✓" : ""}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="font-medium">{zip.zipCode}</span>
                        <span className="text-muted-foreground">
                          {" "}
                          · {zip.city}, {zip.state}
                        </span>
                      </span>
                      <span className="shrink-0 text-right text-xs text-muted-foreground">
                        <span className="block">{zip.distance.toFixed(1)} mi</span>
                        <span className={zip.isFull ? "text-destructive" : zip.currentCount === 2 ? "text-amber-700" : "text-emerald-700"}>
                          {zip.isFull ? "Full" : `${zip.availableSlots} open`}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : (
        <Suspense fallback={<p className="text-sm text-muted-foreground">Loading map…</p>}>
          <ZipCodeMapSelector
            centerZip={centerZip}
            serviceIds={serviceIds}
            radiusMiles={radius}
            selectedZipCodes={selectedZipCodes}
            onZipCodesChange={applyMapSelection}
          />
        </Suspense>
      )}

      {selectedZipCodes.length > 0 ? (
        <div className="flex flex-wrap gap-2" data-testid="selected-zips-list">
          {selectedZipCodes.map((zip) => (
            <button
              key={zip}
              type="button"
              onClick={() => onZipCodesChange(selectedZipCodes.filter((value) => value !== zip))}
              className="rounded-full bg-secondary px-3 py-2 text-sm"
              data-testid={`button-remove-zip-${zip}`}
            >
              {zip} ×
            </button>
          ))}
        </div>
      ) : null}

      {selectedZipCodes.length > 0 && selectedZipCodes.length < MIN_ZIPS ? (
        <p className="text-sm text-muted-foreground">Select at least {MIN_ZIPS} ZIP codes to continue.</p>
      ) : null}
    </div>
  );
}
