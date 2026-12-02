#!/usr/bin/env python3
"""Build Nexora's public data snapshots from FSA XML and a Geofabrik OSM PBF."""
import argparse
import json
from pathlib import Path
from urllib.parse import urlsplit
from xml.etree import ElementTree

AREAS = {"506": "Camden", "507": "Croydon", "508": "City of London Corporation", "533": "Westminster"}
FSA = "https://ratings.food.gov.uk/api/open-data-files/"
OSM = "https://download.geofabrik.de/europe/united-kingdom/england/greater-london/index.html"


def write_json(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")


def point(lat, lon):
    try:
        lat, lon = float(lat), float(lon)
        if -90 <= lat <= 90 and -180 <= lon <= 180 and (lat or lon):
            return round(lat, 6), round(lon, 6)
    except (ValueError, TypeError):
        pass
    return None


def fsa_snapshot(path, code, authority):
    root = ElementTree.parse(path).getroot()
    entries = root.findall("EstablishmentCollection/EstablishmentDetail")
    if (root.tag != "FHRSEstablishment" or root.findtext("Header/ReturnCode") != "Success"
            or len(entries) != int(root.findtext("Header/ItemCount", "-1"))):
        raise ValueError(f"{path} is an incomplete FSA export")
    records = {}
    for row in entries:
        if row.findtext("LocalAuthorityName") != authority or row.findtext("LocalAuthorityCode") != code:
            raise ValueError(f"{path} does not match {authority}")
        name = row.findtext("BusinessName", "").strip()
        if not name or row.findtext("BusinessTypeID") != "1":
            continue
        address = ", ".join(filter(None, (row.findtext(field, "").strip() for field in
            ("AddressLine1", "AddressLine2", "AddressLine3", "AddressLine4", "PostCode"))))
        location = point(row.findtext("Geocode/Latitude"), row.findtext("Geocode/Longitude"))
        records.setdefault(int(row.findtext("FHRSID")), [name, address, *(location or (None, None))])
    rows = [[id_, *value] for id_, value in records.items()]
    if not rows:
        raise ValueError(f"{path} contains no usable FSA records")
    return {"authority": authority, "source": f"{FSA}FHRS{code}en-GB.xml",
            "extractDate": root.findtext("Header/ExtractDate"), "records": rows}


def osm_snapshot(path):
    import osmium

    rows = []
    amenities = {"restaurant", "cafe", "canteen", "fast_food", "bar", "pub", "food_court", "ice_cream",
                 "theatre", "nightclub", "cinema"}
    shops = {"bakery", "coffee", "deli", "confectionery", "pastry"}
    with osmium.io.Reader(str(path)) as reader:
        date = reader.header().get("osmosis_replication_timestamp")
    if not date:
        raise ValueError("OSM extract has no replication timestamp")

    def selected(tags):
        return (tags.get("name") and (tags.get("website") or tags.get("contact:website"))
                and (tags.get("fhrs:id") or tags.get("amenity") in amenities or tags.get("shop") in shops
                     or tags.get("tourism") in {"hotel", "guest_house"}))

    def add(tags, id_, location):
        website = (tags.get("website") or tags.get("contact:website")).strip()
        try:
            url = urlsplit(website)
            if url.scheme not in {"http", "https"} or not url.hostname or url.username or url.password:
                return
        except ValueError:
            return
        fhrs = tags.get("fhrs:id", "")
        rows.append([id_, tags["name"], *location, website, int(fhrs) if fhrs.isascii() and fhrs.isdigit() else None])

    class Websites(osmium.SimpleHandler):
        def node(self, node):
            if selected(node.tags) and node.location.valid():
                add(node.tags, f"node/{node.id}", point(node.location.lat, node.location.lon))

        def way(self, way):
            if not selected(way.tags):
                return
            locations = [n.location for n in way.nodes if n.location.valid()]
            if locations:
                # Use the bounds centre of the mapped building footprint.
                lat = (min(n.lat for n in locations) + max(n.lat for n in locations)) / 2
                lon = (min(n.lon for n in locations) + max(n.lon for n in locations)) / 2
                add(way.tags, f"way/{way.id}", point(lat, lon))

    Websites().apply_file(str(path), locations=True)
    if not rows:
        raise ValueError("OSM extract contains no qualifying entries with websites")
    return {"source": OSM, "extractDate": date[:10], "records": rows}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--fsa-dir", type=Path, required=True, help="Directory containing FHRS<code>en-GB.xml")
    parser.add_argument("--osm-pbf", type=Path, required=True)
    args = parser.parse_args()
    output = Path(__file__).resolve().parents[1] / "data"
    output.mkdir(exist_ok=True)
    for code, authority in AREAS.items():
        data = fsa_snapshot(args.fsa_dir / f"FHRS{code}en-GB.xml", code, authority)
        write_json(output / f"fsa-{code}.json", data)
        print(authority, data["extractDate"], len(data["records"]))
    data = osm_snapshot(args.osm_pbf)
    write_json(output / "osm-london-websites.json", data)
    print("OpenStreetMap", data["extractDate"], len(data["records"]))


if __name__ == "__main__":
    main()
