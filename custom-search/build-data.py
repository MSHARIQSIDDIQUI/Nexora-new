"""Convert a GeoNames cities15000.zip release to Nexora's compressed city index."""
import argparse
import gzip
import json
from io import TextIOWrapper
from pathlib import Path
from zipfile import ZipFile

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("geonames_zip", type=Path)
args = parser.parse_args()

with ZipFile(args.geonames_zip) as archive, TextIOWrapper(
    archive.open("cities15000.txt"), encoding="utf-8"
) as input_file:
    rows = []
    for line in input_file:
        _, name, ascii_name, _, lat, lon, _, _, country, _, region, *rest = line.rstrip("\n").split("\t")
        rows.append([name, ascii_name if ascii_name != name else "", country, region,
                     round(float(lat), 5), round(float(lon), 5), int(rest[3])])
    data = json.dumps(rows, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    Path(__file__).with_name("cities.json.gz").write_bytes(gzip.compress(data, mtime=0))
