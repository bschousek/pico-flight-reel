/** Where the reel's pictures of the planet come from. */

/** The planet from far off: NASA's Blue Marble, one cloudless picture of
 * the whole Earth with the sea floor shaded in. Esri's imagery
 * (pico/basemap.ts) is sharper close in, but from the height of a reel it
 * is a quilt: each zoom level of its ocean is a different blue, and a
 * view to the horizon shows several at once with their edges square. So
 * the reel draws this underneath and brings Esri's in over it only once
 * the camera is close enough to need the detail. */
export const MARBLE_URL = "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/"
  + "BlueMarble_ShadedRelief_Bathymetry/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpeg";

/** The Earth at night, as one picture: NASA's Black Marble, for the towns
 * on the dark side (sky.ts). NASA draws it to order and takes some twenty
 * seconds over it, far too long to ask of a page, so a copy is kept in
 * public/night-lights.jpg; this is where scripts/gen-lights.mjs gets it.
 * 4096 across is as wide as every phone's graphics card will take. */
export const LIGHTS_SOURCE = "https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS"
  + "&REQUEST=GetMap&VERSION=1.3.0&LAYERS=VIIRS_Black_Marble&STYLES=&FORMAT=image/jpeg"
  + "&CRS=EPSG:4326&BBOX=-90,-180,90,180&WIDTH=4096&HEIGHT=2048";

export const CREDIT = "Imagery: NASA Blue Marble & Black Marble · Esri, Maxar, Earthstar Geographics";
