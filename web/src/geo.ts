// Project coordinates (S-JTSK, EPSG:5514: negative east / north, metres) to latitude / longitude for Google Maps.
// The projection is Krovak on the Bessel ellipsoid; the datum shift to WGS84 uses the Slovak 7-parameter set
// (S-JTSK / JTSK03 → ETRS89, ÚGKK), good to about a metre: plenty for a map, not for surveying.
import proj4 from 'proj4';

const KROVAK = '+proj=krovak +lat_0=49.5 +lon_0=24.83333333333333 +alpha=30.28813972222222 +k=0.9999 +x_0=0 +y_0=0 +ellps=bessel +units=m +no_defs';
const TOWGS84 = '+towgs84=485.021,169.465,483.839,7.786342,4.397554,4.102655,0';
const BESSEL = '+proj=longlat +ellps=bessel +no_defs';
const WGS84 = '+proj=longlat +datum=WGS84 +no_defs';

const toBessel = proj4(KROVAK, BESSEL);
const toWgs84 = proj4(`${KROVAK} ${TOWGS84}`, WGS84);

/** EPSG:5514 east, north → [lat, lon] on the Bessel ellipsoid (the projection only, no datum shift). */
export function krovakToBessel(east: number, north: number): [number, number] {
  const [lon, lat] = toBessel.forward([east, north]);
  return [lat, lon];
}

/** EPSG:5514 east, north → WGS84 [lat, lon] (what Google Maps and GPS use). */
export function sjtskToWgs84(east: number, north: number): [number, number] {
  const [lon, lat] = toWgs84.forward([east, north]);
  return [lat, lon];
}

const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

/**
 * A direction in the project grid (degrees clockwise from grid north, +north) → the true bearing (degrees clockwise
 * from geographic north, 0..360). S-JTSK's north is turned several degrees from true north in Slovakia.
 */
export function gridBearingToTrue(east: number, north: number, gridDeg: number): number {
  const [lat1, lon1] = sjtskToWgs84(east, north);
  const [lat2, lon2] = sjtskToWgs84(east + 10 * Math.sin(rad(gridDeg)), north + 10 * Math.cos(rad(gridDeg)));
  const y = Math.sin(rad(lon2 - lon1)) * Math.cos(rad(lat2));
  const x = Math.cos(rad(lat1)) * Math.sin(rad(lat2)) - Math.sin(rad(lat1)) * Math.cos(rad(lat2)) * Math.cos(rad(lon2 - lon1));
  return (deg(Math.atan2(y, x)) + 360) % 360;
}

const ll = (lat: number, lon: number) => `${lat.toFixed(7)},${lon.toFixed(7)}`;

/** Google Maps at the spot: satellite, as close as it goes (Maps URLs, no API key). */
export function mapsUrl(lat: number, lon: number): string {
  return `https://www.google.com/maps/@?api=1&map_action=map&center=${ll(lat, lon)}&zoom=20&basemap=satellite`;
}

/** Street View at the spot, looking along the true bearing. */
export function streetViewUrl(lat: number, lon: number, heading: number): string {
  return `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${ll(lat, lon)}&heading=${Math.round(heading) % 360}`;
}

/** The satellite map for tracepoint's own map window (Google's embeddable map, no API key). */
export function mapsEmbedUrl(lat: number, lon: number): string {
  return `https://www.google.com/maps?ll=${ll(lat, lon)}&z=19&t=k&output=embed`;
}

/** Street View for tracepoint's own map window, looking along the true bearing. */
export function streetViewEmbedUrl(lat: number, lon: number, heading: number): string {
  return `https://www.google.com/maps?layer=c&cbll=${ll(lat, lon)}&cbp=11,${Math.round(heading) % 360},0,0,0&output=svembed`;
}
