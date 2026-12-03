# Custom Business Search

This static page uses the current Overture Maps Places release. Reads use the Overture STAC index, file statistics and HTTP byte ranges. The app searches a circle around the selected city or coordinates and displays up to 100 source records. Availability and data coverage depend on the source. A listed website is a source field and can be checked manually.

Neighborhood lookup uses Overture Maps Divisions to find named area centers within 18 km of the selected city. Business searches use the radius shown in the form. The saved-lead shortlist and its verification notes stay in the browser and can be exported to CSV.

The city index contains the names, country and region codes, coordinates, and population of GeoNames cities15000 entries. Rebuild it with `python build-data.py cities15000.zip` using the [GeoNames extract](https://download.geonames.org/export/dump/cities15000.zip) (CC BY 4.0). For smaller places, enter coordinates.

`provider.js` is the editable source of `places.js`. To rebuild, use esbuild 0.28.2 with hyparquet 1.34.0 and hyparquet-compressors 1.1.3 installed, and run `esbuild provider.js --bundle --format=esm --platform=browser --target=es2022 --minify --legal-comments=none --outfile=places.js`. Dependency license texts are in `third-party-notices.txt`.
