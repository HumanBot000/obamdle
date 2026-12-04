import json
import re
import requests

initial_names = [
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
    "adolf hitler",
    "joseph stalin",
    "mao zedong",
    "pol pot",
    "heinrich himmler",
    "joseph goebbels",
    "adolf eichmann",
    "josef mengele",
    "reinhard heydrich",
    "hermann göring",
    "joachim von ribbentrop",
    "rudolf hess",
    "saddam hussein",
    "idi amin",
    "kim il-sung",
    "kim jong-il",
    "kim jong-un",
    "slobodan milošević",
    "radovan karadžić",
    "ratko mladić",
    "hideki tojo",
    "augusto pinochet",
    "nicolae ceaușescu",
    "enver hoxha",
    "jean-bedel bokassa",
    "mobutu sese seko",
    "leopold ii of belgium",
    "lavrentiy beria",
    "felix dzerzhinsky",
    "benito mussolini",
    "osama bin laden",
    "abu bakr al-baghdadi",
    "ayman al-zawahiri",
    "anders behring breivik",
    "ted kaczynski",
    "hasan nasrallah",
    "ismail haniyeh",
    "qasem soleimani",
    "jeffrey epstein",
    "ted bundy",
    "jack the ripper",
    "charles manson",
    "al capone",
    "pablo escobar",
    "bill cosby",
    "r. kelly",
    "mia khalifa",
    "marquis de sade",
    "hugh hefner",
    "jesus christ",
    "muhammad",
    "the buddha",
    "billie eillish",
    "miley",
    "lady jane greykjbh",
    "isadora duncana",
    "erick fromm",
    "christian dopplerr",
    "joao grimaldo",
    "percy liza",
}

URL = "https://qlever.cs.uni-freiburg.de/api/wikidata"

# Query humans (Q5), excluding occupations like criminal (Q2159907), serial killer (Q484188), terrorist (Q2285706), and adult film actor (Q488111)
SPARQL_QUERY = """
PREFIX wd: <http://www.wikidata.org/entity/>
PREFIX wdt: <http://www.wikidata.org/prop/direct/>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX wikibase: <http://wikiba.se/ontology#>

SELECT ?label WHERE {
  ?person wdt:P31 wd:Q5 .
  ?person wikibase:sitelinks ?sitelinks .
  ?person rdfs:label ?label .

  FILTER NOT EXISTS {
    VALUES ?banned_occ { wd:Q2159907 wd:Q484188 wd:Q2285706 wd:Q488111 }
    ?person wdt:P106 ?banned_occ .
  }

  FILTER(LANG(?label) = "en")
  FILTER(?sitelinks > 45)
}
ORDER BY DESC(?sitelinks)
LIMIT 4000
"""


def is_valid_name(name):
    # Skip single-word entries unless they are well-known mononyms in initial_names
    # and skip names with weird trailing gibberish or numbers
    if re.search(r"\d", name):
        return False
    return True


def build_famous_list(target_count=3000):
    print("Fetching and filtering famous people from Wikidata...")
    headers = {
        "Accept": "application/sparql-results+json",
        "User-Agent": "FamousPeopleListBuilder/1.0",
    }

    response = requests.get(
        URL, params={"query": SPARQL_QUERY}, headers=headers, timeout=60
    )
    response.raise_for_status()
    data = response.json()

    seen = set()
    final_list = []
    for name in initial_names:
        clean_name = name.strip()
        lower_name = clean_name.lower()
        if clean_name and lower_name not in seen and lower_name not in BLOCKLIST:
            seen.add(lower_name)
            final_list.append(clean_name)
    for row in data["results"]["bindings"]:
        if len(final_list) >= target_count:
            break

        name = row["label"]["value"].strip()
        lower_name = name.lower()

        if (
            lower_name not in seen
            and lower_name not in BLOCKLIST
            and is_valid_name(name)
        ):
            seen.add(lower_name)
            final_list.append(name)

    output_file = "famous_people.json"
    with open(output_file, "w", encoding="utf-8") as f:
        json.dump(final_list, f, indent=2, ensure_ascii=False)

    print(
        f"Done! Saved {len(final_list)} filtered, unique names to {output_file}."
    )


if __name__ == "__main__":
    build_famous_list(3000)