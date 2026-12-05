# Obamdle

Daily guessing game: figure out which famous person was turned into Obama. You get three guesses, and every wrong one reveals more of the original photo.

Play it here: [https://humanbot000.github.io/obamadle](https://humanbot000.github.io/obamdle/)

The site is plain HTML/CSS/JS, hosted on GitHub Pages. Puzzles live in a Cloudflare R2 bucket (`puzzles/<id>/` with `image.png`, `source.png` and `metadata.json`), and a Python script run daily by GitHub Actions generates a new one. Progress and stats are stored in your browser's localStorage only.

## Running locally

Site: serve the folder over HTTP (`python -m http.server`), set `R2_PUBLIC_BASE_URL` in `app.js` and allow your origin in the bucket's CORS settings.

Generator: Python 3.11+, `pip install -r requirements.txt`, set `R2_BUCKET_NAME`, `R2_ENDPOINT_URL`, `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`, then run it from the repo root. It needs a `past_solutions.json` containing `[]` in the bucket and takes about 25-30 minutes.

## Credits

- [Obamify](https://github.com/Spu7Nix/obamify) by Spu7Nix
- [obamify-py](https://github.com/Shlok-Bhakta/obamify-py) by Shlok-Bhakta
- https://www.youtube.com/watch?v=9q1uC5FilOs
- Photos from Wikimedia Commons, each under its own license

Not affiliated with Barack Obama, The New York Times or Wordle.

## Contributing

Contributions are welcome. Open an issue or a pull request.
