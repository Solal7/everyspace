# Yield engine: logic modules (P1)

Plain-JS modules in `core/`, pure and without I/O. Nothing here posts, publishes or books anything for a host.

## Feature-value providers (`core/feature-providers.js`)
What it does: one interface (`id, label, licence, needs, status(), coverage(area), featureValues({area, propertyType, bedrooms, features, nightlyRate})`) for "what do comparable listings ask for a feature in this area". `pickProvider(area, {keys, allowMock})` takes the first real provider that is available and covers the area, else the mock (flagged `demo`), else none.
- Real: `insideAirbnbLA` only reads the existing table (`core/data/feature-values-la.js`, Inside Airbnb, CC BY 4.0), the same way `core/value-cards.js` does. Maps hot tub, sauna, pool (private pool) and backyard. Extra bedroom, sofa bed, parking and storage are not in the data: `percent: null`, reason "not in the data". Units get no pool, hot tub or sauna figure. Figures are asking rates, an association, not earnings.
- Mocked: `mock` has made-up fixed numbers, `demo: true` on every row. Must be labelled "Demo data" in any page.
- Needs a key or partnership (declared, disabled, never return numbers): `airdna` (api_key), `pricelabs` (api_key), `mashvisor` (api_key), `platform_partner` for Airbnb, Vrbo and Booking.com (partnership). A key alone does not enable them: no connector exists.
