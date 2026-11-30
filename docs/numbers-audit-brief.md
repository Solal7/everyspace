# Audit brief: are the "Worth adding" numbers right?

Written 2026-11-30 by the agent that built them, for a different agent to check. **Do not trust this summary. Recompute from the raw file yourself** and report what you find, including anything that makes the figures wrong, misleading or too confident. Branch: `claude/compassionate-bardeen-fb9kdt` (commit `f60e161` and the ones before it).

## What the owner was told
- A hot tub on a 3-bedroom Los Angeles house "goes with about +9% on the nightly rate (range roughly 6% to 12%)", a private pool "about +19%". These came from `scripts/build-feature-values.mjs` run on Inside Airbnb's Los Angeles file.
- The owner asked: "are the numbers real or made up?" The answer given: real, computed from the data, but estimates with limits. Check that answer is fair.

## The data
- Inside Airbnb, Los Angeles, snapshot 2026-09-14, `listings.csv.gz` (26.8 MB, 43,781 rows, 130 MB unpacked). CC BY 4.0.
- Download (needs the host `data.insideairbnb.com` to be allowed by the environment's network policy): `https://data.insideairbnb.com/united-states/ca/los-angeles/2026-09-14/data/listings.csv.gz`
- Columns used: `id, property_type, room_type, bedrooms, bathrooms, bathrooms_text, accommodates, price, amenities, latitude, longitude, neighbourhood_cleansed, estimated_occupancy_l365d`. In this snapshot `bathrooms` is **blank for every row**; the count is only in `bathrooms_text` ("1.5 baths"). The first run silently dropped every listing because of that (fixed).
- The output committed in the repo is `core/data/feature-values-la.js` (derived figures only, no raw listings).

## Reproduce
```bash
node scripts/build-feature-values.mjs <path to listings.csv.gz> 2026-09-14   # prints the table; rewrites core/data/feature-values-la.js
node --test core/tests/airbnb-amenities.test.mjs core/tests/value-cards.test.mjs
```
Expected printout for houses (log-points x100, 95% range): hot_tub 9.3 [6.5, 12.2] n=2315/13874; private_pool 18.8 [15.5, 22.1] n=2540/13649; fireplace 6.4; fire_pit 7.2; air_conditioning 7.8. Listings used: 26,178 of 43,781 (houses 16,189, units 9,989).

## The method (`core/airbnb-amenities.js`)
1. `listingFromRow` keeps: entire homes only; price $20 to $2,000; bedrooms 0 to 8 and present; sleeps 1 to 30; coordinates present; bathrooms parsed from number or text.
2. `kindOf`: "house" if `property_type` starts with "Entire " and contains home/house/villa/bungalow/cottage/cabin/guesthouse/guest suite/townhouse/chalet/tiny; otherwise "unit".
3. `featuresOf`: 13 amenities from regexes over the lowercased amenity names (see `FEATURES`).
4. `adjustedEffects`: for each kind, regress `ln(price)` on the 13 amenity dummies plus bathrooms and `ln(sleeps)`, after subtracting the mean within each group of (kind, neighbourhood, bedrooms) (a fixed-effects "within" regression). Groups of one listing are zeroed. Columns with no within-group variation are dropped. Standard errors are clustered by neighbourhood (258 clusters), 95% interval = estimate +/- 1.96 x SE. Amenities with fewer than 30 listings with or 30 without get no estimate. The same is done for `estimated_occupancy_l365d` (in levels, listings with a modelled value above 0 only).
5. `core/value-cards.js`: perNight = max(0, share) x rate, where rate is the host's own or the median asking price of listings with that many bedrooms (neighbourhood if 10+, else all LA). perYear = perNight x nights (median modelled nights), plus modelled extra nights only when the nights range is entirely above 0.
6. The estimator (`estimate/app.js`, `fillWorthAdding`) shows the top 5 for Los Angeles County addresses (`S.path === 'county'`) whose lookup gives a house (`single_family`/`house`) or condo and a bedroom count.

## Weak spots I know about (start here)
1. **Log-points are used as percentages.** `price.estimate` is a regression coefficient on `ln(price)`. `value-cards.js` multiplies the rate by it directly instead of by `exp(b) - 1`. At 9% the gap is about half a point; at 19% it is about 2 points (exp(0.188)-1 = 20.7%). The chat answer also called 18.8 "19%". The direction is a small understatement. Please confirm and say how big it is for every amenity.
2. **The baseline rate is a median over all listings of that size**, not over listings without the amenity, and not the host's own rate (the estimator does not know it). So "about $X a night" is a share of a typical listing's rate. Is that the right base?
3. **The first version was badly wrong** (matched on bedrooms only: hot tub +$257, fireplace +$148). The fix is the fixed-effects regression above. A synthetic test recovers a planted +15%. **Nothing has checked the fix against real-world ground truth**, a holdout, or another dataset. Suggested checks: placebo amenities that should do nothing on real data (coffee maker, hair dryer); drop the neighbourhood effects and see the estimate move; use price levels not logs; trim prices to $50-$1,000; split the file by random half and compare; compare with published hot tub premiums.
4. **Amenity regexes may misclassify.** Unqualified "pool" is treated as private (6,316 listings). Unqualified "hot tub" is treated as the listing's own. `air_conditioning` matches any amenity containing "air conditioning" (so "portable air conditioning" counts as having it) or starting "ac - "; "window ac unit" does not match. `gym` excludes "shared", "nearby", "in building". Please sample real amenity strings and measure false positives and negatives.
5. **Selection:** only entire homes with a price in range and complete fields are used (26,178 of 43,781 rows). Listings with 0 modelled nights are dropped from the nights regression. Neither was tested for bias.
6. **Nights are Inside Airbnb's model** (from review counts), not bookings. The code counts extra nights in the middle figure only if the 95% range is above zero. The "high" and "low" yearly figures multiply the ends of two ranges, so they are **not** a true 95% interval for the yearly value. The card calls them "to" ranges without saying that.
7. **Clustering:** G = 258 neighbourhoods, scale factor `(G/(G-1)) * ((n-1)/(n-P))`, normal critical value 1.96. Please check the variance code is right (a hand-rolled matrix inverse and sandwich estimator, no library).
8. **Geography:** the table is the Los Angeles snapshot. The estimator shows it for any address the county lookup resolves. I did not check that Inside Airbnb's "Los Angeles" covers the whole county or that those neighbourhoods match the address.
9. **Units:** hot tub, private pool, sauna and gym are hidden for condos on purpose. The other unit figures (e.g. fire pit +8.0%) were not examined.
10. **Rounding and display:** dollars are rounded to whole numbers; the card shows `$a to $b`. Check the arithmetic on a few cards by hand.

## Other numbers in the project that are NOT from this work
- The estimator's earnings figures use "Everyspace planning defaults" with low stated confidence (`core/data/assumptions.js`, `docs/revenue-method.md`). Not audited here and not market-sourced.
- Everything in `platform/tests/*` and `core/tests/*` that uses numbers uses invented test data, by design.

## The agent (`platform/supabase/functions/optimizer/`)
Claims to check: figures on a proposal can only come from a tool result (`runTool`, `value_ref`); the model cannot name rows that are not the host's; hostile text in a place name cannot close the `<host_data>` block. It has only run against a mocked network. It has **never been run against the real API**, so request shape and the `anthropic-version` value (copied from the older assistant function) are unverified.

## What to report back
For each weak spot: confirmed / not confirmed, the size of any error, and a corrected figure where you can. Then one line: should the owner trust the hot tub and pool ranges as shown, trust them only with a changed label, or not show them yet.

## Resolution (2026-11-30)
The audit confirmed the arithmetic and found the presentation claimed more than the data supports. What changed (details in `docs/feature-values.md`):

| Audit finding | Change |
|---|---|
| Log points shown as percentages | Shares are exp(b) − 1 |
| One figure for all sizes used for a 3-bedroom house | One figure per kind and size band (0 to 2, 3, 4 to 8 bedrooms); a card uses its own band only |
| Ranges ignored hidden differences (placebo amenities showed "effects") | Ten placebo amenities run in the same regression; every range widened by their spread; a card only when the widened low end is above zero |
| County-wide median rate used for dollars | Dollars only from the host's own rate or the address's own neighbourhood when it has 10 or more such listings; otherwise a percentage only |
| Yearly dollars from modelled nights (108, median over listings with any) | Modelled nights removed everywhere; a yearly figure only from the host's own booked nights |
| Yearly "range" was two range ends multiplied | Per-night range times the host's nights |
| Units' "pool" is the building's; unit hot tub negative | No figure for hot tub, pool, sauna or gym in units |
| "Window AC unit" counted as no air conditioning | Counted as air conditioning |
| Optimizer `title` and `why` were free text | Text with money, a percentage or a rate is refused; an amenity with no clear difference cannot be proposed |
| Card wording ("Worth adding", "more a night … a year at that many bookings") | "What comparable listings ask": "ask about N% more a night (roughly L% to H%)", with a plain statement of what it is not |

Result: of 57 figures, 10 are clear. For a 3-bedroom house the card that was "hot tub: about $37 a night, $3,996 a year" is gone (no clear difference at that size); a private pool reads "about 24% more a night (roughly 16% to 33%)".
