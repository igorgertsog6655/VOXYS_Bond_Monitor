# MOEX Voksis Bond Monitor

Static dashboard for monitoring Voksis bonds using MOEX ISS data.

## Run locally

Open `index.html` in a browser, or serve the folder with any static web server.

## GitHub Pages

Publish this folder to a GitHub repository and enable GitHub Pages from the repository root.

## Shared MOEX data

The `Update MOEX shared cache` GitHub Actions workflow collects quotes, up to three years of trading history, coupon schedules, issue terms, and key-rate history once an hour. It commits the generated `data/shared-cache.json` file only when it changes. The dashboard loads this shared snapshot first, then attempts a live MOEX refresh; if the browser cannot reach MOEX, the cached GitHub data remains available.

The workflow also supports a manual run from the repository's **Actions** tab. If GitHub blocks the cache commit, open **Settings → Actions → General → Workflow permissions** and enable read/write access for repository contents.

