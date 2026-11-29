# Neighborhood Data (Los Angeles County — Official Open Sources)

Verified live **2026-11-29**. Every dataset below is an official city, county, or state endpoint with **no API key, no sign-up, no paid service, and no scraped rental-site data**. Missing fields are returned as `unavailable` (never `0`), and counts carry their scope (`radiusM` or `zip`/`apn`) and retrieval timestamp.

## Usable Datasets (with `core/providers/` adapters)

| Question | Provider (`core/providers/`) | Endpoint | Licence / Terms | Update Frequency | Allows Use? | Coverage | Limits |
|---|---|---|---|---|---|---|---|
| 1a. Registered STRs nearby | `la-county-str.js` (`TTC Short-Term Rentals`) | `https://services.arcgis.com/RmCCgQtiZLDCtblq/arcgis/rest/services/TTC_Short-Term_Rental/FeatureServer/0/query` | [LA County eGIS Terms of Use](https://egis-lacounty.hub.arcgis.com/pages/terms-of-use) | Irregular (last edited 2026-04-01) | Yes (informational/commercial with attribution; as-is) | Unincorporated LA County only (211 records) | **Non-spatial table** (no coordinates or AIN): matches 5-digit ZIP only, not point-radius. Excludes City of LA and all other 87 incorporated cities. Some source dates are malformed (e.g. `9/31/2026`). |
| 1b. Solar permits at an address | `la-city-solar-permits.js` (LADBS Electrical Permits Issued 2020–Present, `ysqd-apz7`) | `https://data.lacity.org/resource/ysqd-apz7.json` | [City of LA Open Data Terms of Use](https://data.lacity.org/stories/s/Terms-of-Use/5w74-h9p6) | Weekly | Yes (official public data for informational use; as-is) | City of Los Angeles only (77,191 `solar='Y'` permits) | 2020–present only (2010–2019 is in companion `yaaf-cyfa`; Building Permits `pi9x-tg5x` has `solar='N'` on all rows). Excludes unincorporated LA County and the other 87 cities. |
| 1b. Solar permits at an address | `la-county-solar-permits.js` (EPIC-LA Case History) | `https://services.arcgis.com/RmCCgQtiZLDCtblq/arcgis/rest/services/EPIC-LA_Case_History_view/FeatureServer/0/query` | [LA County eGIS Terms](https://egis-lacounty.hub.arcgis.com/pages/terms-of-use) & [PW Terms](https://pw.lacounty.gov/general/privacy-and-terms-of-use.html) | Each business day | Yes (with attribution; as-is) | Unincorporated LA County only (45,165 `PermitManagement` solar/PV matches) | No dedicated solar boolean flag; filters `MODULENAME='PermitManagement'` by `SOLAR`/`PHOTOVOLTAIC` text in description/case/workclass. Excludes City of LA and other 87 cities. |
| 1c. Parking supply nearby | `la-city-metered-parking.js` (LADOT Metered Parking Inventory, `s49e-q6j2`) | `https://data.lacity.org/resource/s49e-q6j2.json` | Public Domain ([Terms](https://data.lacity.org/stories/s/Terms-of-Use/5w74-h9p6)) | Operational updates (verified 2026-11-29) | Yes | City of Los Angeles on-street metered spaces | Metered curb spaces only; excludes unmetered curb parking, preferential permit zones, off-street lots/garages, and other cities. |
| 1c. Parking supply nearby | `la-city-parking-lots.js` (LADOT City Owned Parking Lots) | `https://maps.lacity.org/lahub/rest/services/LADOT/MapServer/2/query` | Public City of LA GeoHub ([Terms](https://data.lacity.org/stories/s/Terms-of-Use/5w74-h9p6); `copyrightText` empty) | Infrequent (GeoHub item modified 2016-08-12) | Yes (informational) | City of Los Angeles municipal lots (110 facilities, 106 operational) | Municipal off-street lots only; excludes private/commercial lots and other cities. Non-numeric `Spaces` (`"--"`) are excluded/marked `unavailable`. |
| 1c. Parking supply nearby | `la-county-parking-lots.js` (Parking Lots 2014 from LARIAC) | `https://services.arcgis.com/RmCCgQtiZLDCtblq/arcgis/rest/services/Parking_Lots_(2014)_from_LARIAC/FeatureServer/0/query` | No limits; attribute County of LA ([eGIS Terms](https://egis-lacounty.hub.arcgis.com/pages/terms-of-use)) | Static (2014 imagery) | Yes (with attribution) | Countywide LA County (162,553 polygons) | Paved surface lots >= 5,000 sq ft as of 2014 only; polygons split by parcel AIN; `Shape__Area` is Web Mercator m² (cosine-corrected to ground sq ft). Excludes garages, rooftop/unpaved lots, lots < 5,000 sq ft, and post-2014 changes. |
| 1c. Parking supply nearby | `la-city-parking-businesses.js` (Active Businesses NAICS `812930`, `6rrh-rzua`) | `https://data.lacity.org/resource/6rrh-rzua.json` | CC0 1.0 Universal ([legalcode](http://creativecommons.org/publicdomain/zero/1.0/legalcode)) | Monthly | Yes | City of Los Angeles (2,112 active NAICS `812930` rows) | Counts active business tax registrations, not parking space capacity; excludes municipal lots and operators filed under real-estate or other NAICS codes. |
| 1c. Parking supply nearby | `caltrans-park-and-ride.js` (Caltrans Park and Ride) | `https://caltrans-gis.dot.ca.gov/arcgis/rest/services/CHhighway/Park_and_Ride/FeatureServer/0/query` | CC BY ([data.ca.gov](https://data.ca.gov/dataset/park-and-ride)) | Periodic state updates | Yes (with attribution) | Statewide CA (73 lots in LA County) | Commuter carpool/transit Park & Ride lots only; does not cover general commercial or residential parking supply. |

## Related Official Datasets Investigated (Not Packaged as Providers)

| Dataset | Endpoint | Licence | Coverage | Why Not Used as a Primary Provider |
|---|---|---|---|---|
| LADBS Electrical Permits Issued 2010–2019 (`yaaf-cyfa`) | `https://data.lacity.org/resource/yaaf-cyfa.json` | [City of LA Terms](https://data.lacity.org/stories/s/Terms-of-Use/5w74-h9p6) | City of LA (41,882 `solar='Y'` permits) | Historical 2010–2019 companion to `ysqd-apz7` (`la-city-solar-permits.js`). |
| LADBS Temporary Special Event (TSE) Permits (`8spw-3fhx`) | `https://data.lacity.org/resource/8spw-3fhx.json` | CC0 1.0 | City of LA (22,741 rows; 15,369 with `lat_lon`) | Counts temporary special event permits (fairs, tents, stages), i.e. event activity, **not** permanent rentable event-space supply. |

## Browser Cross-Origin (CORS) & Response Time

Tested live **2026-11-29** with `GET` requests carrying `Origin: https://milessilverman.github.io` (3 timed calls per endpoint; `maps.lacity.org` and `caltrans-gis.dot.ca.gov` also tested with `Origin: https://example.com` and dynamically reflected the request origin). All 8 provider endpoints use simple `GET` requests without custom headers (no CORS preflight required).

| Provider | Host | HTTP | `Access-Control-Allow-Origin` | `Vary` | Typical Response Time (3-run median / range) | Browser-Callable? |
|---|---|---|---|---|---|---|
| `la-county-str` | `services.arcgis.com` | 200 | `*` | `X-Esri-Authorization` | 24 ms (21–406 ms) | Yes |
| `la-city-solar-permits` | `data.lacity.org` | 200 | `*` | `Accept-Encoding` | 171 ms (159–510 ms) | Yes |
| `la-county-solar-permits` | `services.arcgis.com` | 200 | `*` | `X-Esri-Authorization` | 113 ms (87–147 ms) | Yes |
| `la-city-metered-parking` | `data.lacity.org` | 200 | `*` | `Accept-Encoding` | 165 ms (157–273 ms) | Yes |
| `la-city-parking-lots` | `maps.lacity.org` | 200 | `<request Origin>` (e.g. `https://milessilverman.github.io`) | `Origin` | 61 ms (58–129 ms) | Yes |
| `la-county-parking-lots` | `services.arcgis.com` | 200 | `*` | `X-Esri-Authorization` | 86 ms (82–169 ms) | Yes |
| `la-city-parking-businesses` | `data.lacity.org` | 200 | `*` | `Accept-Encoding` | 203 ms (194–246 ms) | Yes |
| `caltrans-park-and-ride` | `caltrans-gis.dot.ca.gov` | 200 | `<request Origin>` (e.g. `https://milessilverman.github.io`) | `Origin` | 508 ms (457–615 ms) | Yes |

### What Cannot Be Called From a Web Page

- **LA City Home-Sharing Records Portal** (`https://planning.lacity.gov/homesharing`): interactive web lookup UI with no public CORS JSON/GIS API.
- **CPUC California Distributed Generation Statistics** (`https://www.californiadgstats.ca.gov/`): bulk CSV/Excel downloads only, no browser-callable per-address JSON API.
- **US Census Geocoder** (`geocoding.geo.census.gov`, existing `census-address.js`): no CORS headers (server-side only; `nearYou` relies on coordinates/city/ZIP already resolved by the caller or `la-cams-address.js`).
- **Unauthenticated `data.lacity.org` rate limits**: Socrata allows cross-origin requests without an app token, but shared unauthenticated traffic from a single IP is subject to Socrata throttling.

## Questions With No Official Open Source

- **1a. Registered STRs in City of Los Angeles and the other 87 incorporated cities:** LA City Planning's Home-Sharing Records Portal (`https://planning.lacity.gov/homesharing`) is an interactive web lookup UI with no public JSON/GIS API or open dataset on `data.lacity.org` or `geohub.lacity.org`; Santa Monica, Pasadena, Long Beach, and West Hollywood open-data portals also publish no STR registry dataset. Even unincorporated LA County's `TTC_Short-Term_Rental` table lacks coordinates for a radius query.
- **1b. Solar permits in the 87 incorporated LA County cities outside City of LA (and statewide API):** No keyless per-address JSON API exists for cities such as Santa Monica, Pasadena, Long Beach, Glendale, or Burbank, and CPUC California DG Statistics (`californiadgstats.ca.gov`) is bulk CSV/Excel download only and excludes LADWP.
- **1c. Storage supply nearby:** No official city, county, state, or federal dataset publishes self-storage unit counts, capacities, or rentable storage supply. In `6rrh-rzua`, major self-storage operators are spread across `531100` (mixed with all real-estate lessors), `493100` (industrial warehousing), and `531130` (only 21 rows citywide), with no capacity fields; Assessor `UseCode 33xx` likewise mixes industrial distribution warehouses with self-storage.
- **1c. Event-space supply nearby:** No official public dataset inventories rentable private event spaces, banquet halls, or venue capacities (LADBS `8spw-3fhx` covers temporary event permits only; `6rrh-rzua` NAICS `711310` has only 70 registrations citywide and omits hotels/restaurants/studios/galleries).
