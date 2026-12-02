# Nexora Lead Manager local beta

Search Overture Maps Places by city or town, or by latitude and longitude. Filter by category, business name, radius, operating status, website availability and public phone. Save individual records or all displayed results, track stages and follow-up dates, attach evidence, and export saved leads.

**Business Search** and **Trends** open as separate pages. Trends can be used without running a business search. Its public search-interest form opens Google Trends for the selected topic, geography and period. Resident and client audience data appear in their own views with their sources.

## Run on a computer

Install Python 3.11 or newer. Open a terminal in the `lead-manager` folder and run:

```text
python -m pip install -r requirements.txt
python server.py
```

On Windows, use `py -3` in place of `python` if the latter is unavailable. Open http://127.0.0.1:8765. The server listens only on the computer where it runs. Internet access is required for business searches. The first city search downloads and caches the GeoNames city index. The browser keeps saved leads and imported reports locally. Export saved leads before clearing site data.

## Use the data

- The live search reads a published [Overture Maps Places](https://docs.overturemaps.org/guides/places/) release. The browser shows up to 100 results for a search radius up to 15 km. Source updates are distinct from opening dates and do not indicate that a business is new. Source website and phone fields may be missing or out of date. Open the listed website and attach evidence before marking a finding verified.
- The location index comes from [GeoNames](https://www.geonames.org/export/) under CC BY 4.0. Use the country filter or enter coordinates if the desired location does not appear in the city and town index.
- Resident age shares use the [ONS population-by-age-and-sex dataset](https://www.ons.gov.uk/explore-local-statistics/indicators/population-by-age-and-sex), under the Open Government Licence. In the included extract, five-year age bands for all residents are summed into six groups for mid-2021 and mid-2025 where both periods are available. Use the local authority name to find its figures.
- Client audience reports accept aggregate age, city or country rows. Download Nexora's CSV template and map figures from a report supplied by a client or from an account they authorize. Keep followers, reached audiences and engaged audiences labeled separately. For comparable non-overlapping periods of equal length, the app shows the change for the same account, audience, dimension, segment and unit. It does not derive an age-by-city breakdown from unrelated age and city totals.
