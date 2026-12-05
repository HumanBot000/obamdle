
import base64
import datetime
import json
import os
import random
import shutil
from pathlib import Path

import boto3
import requests
from PIL import Image
from load_dotenv import load_dotenv
from botocore.config import Config
from tools.obamify import obamify


TEMP_DIR = Path("temp")
BUCKET = os.environ.get("R2_BUCKET_NAME")


def clear_temp():
    TEMP_DIR.mkdir(parents=True, exist_ok=True)

    for item in TEMP_DIR.iterdir():
        if item.is_dir():
            shutil.rmtree(item)
        else:
            item.unlink()


def choose_person(past_solutions, excluded=None):
    excluded = set(excluded or [])

    with open("data/celebrities.json", "r", encoding="utf-8") as f:
        celebrities = json.load(f)

    available = [
        person for person in celebrities
        if person["wikidata_id"] not in past_solutions
        and person["wikidata_id"] not in excluded
    ]

    if not available:
        raise ValueError("No available celebrities left.")

    return random.choice(available)


def get_past_solutions(r2):
    response = r2.get_object(
        Bucket=BUCKET,
        Key="past_solutions.json"
    )

    raw_content = response["Body"].read().decode("utf-8")
    return json.loads(raw_content)


def get_quiz_id(r2):
    paginator = r2.get_paginator("list_objects_v2")

    pages = paginator.paginate(
        Bucket=BUCKET,
        Prefix="puzzles/",
        Delimiter="/"
    )

    puzzle_numbers = []

    for page in pages:
        for prefix in page.get("CommonPrefixes", []):
            folder_name = (
                prefix["Prefix"]
                .removeprefix("puzzles/")
                .rstrip("/")
            )

            if folder_name.isdigit():
                puzzle_numbers.append(int(folder_name))

    return max(puzzle_numbers, default=0) + 1


def obamify_person(puzzle_id, person, grid=128):
    if grid not in [128, 256]:
        raise ValueError(f"Invalid grid size: {grid}")

    response = requests.get(
        person["commons_file_url"],
        headers={"User-Agent": "ObamifyQuiz/1.0"},
        timeout=30
    )

    response.raise_for_status()

    with open(TEMP_DIR / "source.png", "wb") as source:
        source.write(response.content)

    with Image.open(TEMP_DIR / "source.png") as source:
        src = obamify.resize_center(
            source.convert("RGB"),
            grid
        )

    with Image.open(
        "scripts/tools/obamify/assets/target256.png"
    ) as target:
        target_image = target.convert("RGB")
        tgt = obamify.resize_center(target_image, grid)
        wgt = obamify.resize_center(target_image, grid)

    img, generations = obamify.obamify(src, tgt, wgt)

    img.resize((512, 512)).save(TEMP_DIR / "obamified.png")

    json_data = {
        "id": puzzle_id,
        "generation_time": datetime.datetime.now(
            datetime.UTC
        ).isoformat(),
        "answer": base64.b64encode(
            person["name"].encode("utf-8")
        ).decode("ascii"),
        "wikidata": person["wikidata_url"],
        "difficulty": person["popularity"]
    }

    with open(TEMP_DIR / "metadata.json", "w", encoding="utf-8") as data:
        json.dump(json_data, data, indent=4)


def upload_puzzle(puzzle_id, r2):
    prefix = f"puzzles/{puzzle_id}/"

    files = [
        ("obamified.png", "image.png", "image/png"),
        ("metadata.json", "metadata.json", "application/json"),
        ("source.png", "source.png", "image/png"),
    ]

    for local_name, remote_name, content_type in files:
        file_path = TEMP_DIR / local_name

        if not file_path.is_file():
            raise FileNotFoundError(file_path)

        r2.upload_file(
            Filename=str(file_path),
            Bucket=BUCKET,
            Key=prefix + remote_name,
            ExtraArgs={"ContentType": content_type}
        )


def delete_puzzle(puzzle_id, r2):
    prefix = f"puzzles/{puzzle_id}/"

    paginator = r2.get_paginator("list_objects_v2")

    for page in paginator.paginate(
        Bucket=BUCKET,
        Prefix=prefix
    ):
        objects = [
            {"Key": obj["Key"]}
            for obj in page.get("Contents", [])
        ]

        if objects:
            r2.delete_objects(
                Bucket=BUCKET,
                Delete={"Objects": objects}
            )


def save_past_solutions(past_solutions, r2):
    r2.put_object(
        Bucket=BUCKET,
        Key="past_solutions.json",
        Body=json.dumps(
            past_solutions,
            indent=4
        ).encode("utf-8"),
        ContentType="application/json"
    )


def create_puzzle(r2, max_retries=2, grid=128):
    # Retry logic by AI, seems fine
    past_solutions = get_past_solutions(r2)
    puzzle_id = get_quiz_id(r2)

    attempted = set()

    for attempt in range(max_retries + 1):
        person = choose_person(past_solutions, attempted)
        attempted.add(person["wikidata_id"])

        print(
            f"Attempt {attempt + 1}/{max_retries + 1}: "
            f"{person['name']}"
        )

        try:
            clear_temp()

            obamify_person(puzzle_id, person, grid)
            upload_puzzle(puzzle_id, r2)

            if person["wikidata_id"] not in past_solutions:
                past_solutions.append(person["wikidata_id"])

            save_past_solutions(past_solutions, r2)

            print(f"Successfully created puzzle {puzzle_id}!")
            return puzzle_id

        except Exception as e:
            print(f"Attempt {attempt + 1} failed: {e}")

            try:
                delete_puzzle(puzzle_id, r2)
            except Exception as cleanup_error:
                raise RuntimeError(
                    f"Failed to clean up puzzle {puzzle_id}"
                ) from cleanup_error

            if attempt == max_retries:
                raise RuntimeError(
                    f"Failed to generate puzzle after "
                    f"{attempt + 1} attempts."
                ) from e

    raise RuntimeError("Puzzle generation failed")


if __name__ == "__main__":
    load_dotenv()
    BUCKET = os.environ["R2_BUCKET_NAME"]
    r2 = boto3.client(
        service_name="s3",
        endpoint_url=os.environ["R2_ENDPOINT_URL"],
        aws_access_key_id=os.environ["R2_ACCESS_KEY_ID"],
        aws_secret_access_key=os.environ["R2_SECRET_ACCESS_KEY"],
        region_name="auto",
        config=Config(signature_version="s3v4"),
    )

    create_puzzle(r2, max_retries=2, grid=128)
