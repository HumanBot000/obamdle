
import json
import re
import time
import requests

from urllib.parse import unquote, urlparse


INITIAL_NAMES = [
    "Taylor Swift",
    "Keanu Reeves",
    "Danny DeVito",
    "Beyoncé",
    "Dwayne Johnson",
    "Nicolas Cage",
    "Billie Eilish",
    "Pedro Pascal",
    "Zendaya",
    "Albert Einstein",
    "Leonardo DiCaprio",
    "Rihanna",
    "Morgan Freeman",
    "Emma Stone",
    "Jack Black",
    "Ariana Grande",
    "Ryan Gosling",
    "Lady Gaga",
    "Samuel L. Jackson",
]

BLOCKLIST = {
    "adolf hitler", "joseph stalin", "mao zedong", "pol pot",
    "heinrich himmler", "joseph goebbels", "adolf eichmann",
    "josef mengele", "reinhard heydrich", "hermann göring",
    "joachim von ribbentrop", "rudolf hess", "saddam hussein",
    "idi amin", "kim il-sung", "kim jong-il", "kim jong-un",
    "slobodan milošević", "radovan karadžić", "ratko mladić",
    "hideki tojo", "augusto pinochet", "nicolae ceaușescu",
    "enver hoxha", "jean-bedel bokassa", "mobutu sese seko",
    "leopold ii of belgium", "lavrentiy beria",
    "felix dzerzhinsky", "benito mussolini", "osama bin laden",
    "abu bakr al-baghdadi", "ayman al-zawahiri",
    "anders behring breivik", "ted kaczynski",
    "hasan nasrallah", "ismail haniyeh", "qasem soleimani",
    "jeffrey epstein", "ted bundy", "jack the ripper",
    "charles manson", "al capone", "pablo escobar",
    "bill cosby", "r. kelly", "mia khalifa", "marquis de sade",
    "hugh hefner", "jesus christ", "muhammad", "the buddha",
    "billie eillish", "miley", "lady jane greykjbh",
    "isadora duncana", "erick fromm", "christian dopplerr",
    "joao grimaldo", "percy liza",
}

WIKIDATA_API = "https://qlever.cs.uni-freiburg.de/api/wikidata"
COMMONS_API = "https://commons.wikimedia.org/w/api.php"

SPARQL_QUERY = """
PREFIX wd: <http://www.wikidata.org/entity/>
PREFIX wdt: <http://www.wikidata.org/prop/direct/>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX wikibase: <http://wikiba.se/ontology#>

SELECT ?person ?label ?sitelinks ?image WHERE {
    ?person wdt:P31 wd:Q5 .
    ?person wikibase:sitelinks ?sitelinks .
    ?person rdfs:label ?label .

    OPTIONAL {
        ?person wdt:P18 ?image .
    }

    FILTER(LANG(?label) = "en")
    FILTER(?sitelinks > 45)

    FILTER NOT EXISTS {
        VALUES ?banned_occ {
            wd:Q2159907
            wd:Q484188
            wd:Q2285706
            wd:Q488111
        }
        ?person wdt:P106 ?banned_occ .
    }
}
ORDER BY DESC(?sitelinks)
LIMIT 1000
"""


SESSION = requests.Session()
SESSION.headers.update({
    "User-Agent": "ObamifyQuiz/1.0",
})


def is_valid_name(name):
    if re.search(r"\d", name):
        return False

    if len(name) < 3 or len(name) > 80:
        return False

    if name.lower() in BLOCKLIST:
        return False

    return True


def extract_commons_filename(image_url):
    return unquote(
        urlparse(image_url).path.rsplit("/", 1)[-1]
    )


def validate_commons_image(filename):
    try:
        response = SESSION.get(
            COMMONS_API,
            params={
                "action": "query",
                "titles": f"File:{filename}",
                "prop": "imageinfo",
                "iiprop": "url|mime|size",
                "format": "json",
            },
            timeout=30,
        )

        response.raise_for_status()

        pages = response.json()["query"]["pages"]
        page = next(iter(pages.values()))

        if "missing" in page or "imageinfo" not in page:
            return False

        image = page["imageinfo"][0]

        return image["mime"].startswith("image/")

    except (requests.RequestException, ValueError, KeyError, StopIteration) as e:
        print(f"Image validation failed for {filename}: {e}")
        return False


def parse_person(row):
    person_uri = row["person"]["value"]
    wikidata_id = person_uri.rsplit("/", 1)[-1]

    image_filename = None

    if "image" in row:
        image_filename = extract_commons_filename(
            row["image"]["value"]
        )

    return {
        "wikidata_id": wikidata_id,
        "name": row["label"]["value"].strip(),
        "popularity": int(row["sitelinks"]["value"]),
        "wikidata_url": person_uri,
        "image_filename": image_filename,
    }


def fetch_people():
    print("Fetching people from Wikidata...")

    response = SESSION.get(
        WIKIDATA_API,
        params={"query": SPARQL_QUERY},
        headers={
            "Accept": "application/sparql-results+json",
        },
        timeout=180,
    )

    response.raise_for_status()

    return response.json()["results"]["bindings"]


def build_famous_list(target_count=1000):
    print("Fetching and filtering famous people...")

    try:
        rows = fetch_people()

    except requests.RequestException as e:
        print(f"Wikidata request failed: {e}")
        return

    people_by_id = {}

    for row in rows:
        person = parse_person(row)

        if not is_valid_name(person["name"]):
            continue

        existing = people_by_id.get(person["wikidata_id"])

        if not existing or person["popularity"] > existing["popularity"]:
            people_by_id[person["wikidata_id"]] = person

    candidates = sorted(
        people_by_id.values(),
        key=lambda person: (
            -person["popularity"],
            person["name"].lower(),
        ),
    )

    print(f"Found {len(candidates)} valid candidates.")
    print("Validating Commons images...")

    final_list = []
    missing_images = 0

    for index, person in enumerate(candidates, 1):
        if not person["image_filename"]:
            missing_images += 1
            continue

        if not validate_commons_image(person["image_filename"]):
            print(f"[{index}] Skipping {person['name']}: invalid image")
            missing_images += 1
            continue

        final_list.append(person)

        if len(final_list) >= target_count:
            break

        if index % 25 == 0:
            print(
                f"Progress: {index}/{len(candidates)} candidates, "
                f"{len(final_list)} accepted"
            )

        time.sleep(10)

    output_file = "famous_people.json"

    with open(output_file, "w", encoding="utf-8") as f:
        json.dump(
            final_list,
            f,
            indent=2,
            ensure_ascii=False,
        )

    print("\nGeneration completed.")
    print(f"Saved: {len(final_list)} people")
    print(f"Skipped: {missing_images} people")
    print(f"Output: {output_file}")

    print("\nTop 10:")

    for person in final_list[:10]:
        print(
            f"{person['name']}: "
            f"{person['popularity']} sitelinks"
        )


if __name__ == "__main__":
    build_famous_list(1000)
