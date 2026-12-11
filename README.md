# Chicago Cycle Atlas

An interactive visual analytics study of Chicago bike-share station flows in September 2024. The demo applies methods from Chapters 2–4 of *Visual Analytics for Data Scientists* to compare weekdays and weekends, inspect station-level evidence, and find similar hourly profiles.

![Scatterplot showing 17 weekday reversals and zero weekend reversals among 385 stations at a threshold of 7.5 bikes per day](assets/preview.png)

![Map of morning station flows in central Chicago alongside the weekday and weekend hourly profiles for Dearborn Street and Monroe Street](assets/station-detail.png)

## Run the demo

Clone or download the repository, then open `index.html` in a browser. The demo is in English and runs offline using the files in this repository.

1. Select **Explore the pattern**. The scatterplot puts each station's average daily morning net arrivals on the horizontal axis and its evening net arrivals on the vertical axis. A point in the lower right represents a station with more returns in the morning and more departures in the evening.
2. Move **Minimum reversal** from **0** to **1**. With the default classic-bike settings, the weekday count changes from **110 to 81** and the weekend count from **53 to 11**, out of the same **385 stations**. A threshold of 1 requires at least one net arrival per day in the morning and one net departure per day in the evening.
3. Select a station to inspect its location, hourly profile, and underlying counts. Under **Compare stations**, select **Similar rhythms** to overlay two 24-hour profiles ranked by cosine distance.

## Processed data

The [station-event JSON](data/processed/station-events-2024-09.json) contains aggregate counts for 1,381 identifiable stations. [The browser data file](assets/data.js) wraps the same JSON in a JavaScript assignment so the demo can also open from disk.

| Field | Contents |
|---|---|
| `meta` | Coverage by vehicle and trip endpoint, day counts, and week labels |
| `stations` | Station ID, name, coordinates, and event counts |
| `network` | Network-wide totals for identifiable station events |

Each station's `counts[vehicle][period][slot]` contains event counts. Vehicle order is classic bike, then electric bike. Period 0 covers the month and periods 1–4 cover the four complete Monday–Sunday weeks. The 96 hourly slots are arranged in four blocks of 24, beginning at local midnight.

| Slots | Events |
|---|---|
| 0–23 | Monday–Friday departures |
| 24–47 | Monday–Friday arrivals |
| 48–71 | Saturday–Sunday departures |
| 72–95 | Saturday–Sunday arrivals |

Departures and arrivals are assigned separately by event time and counted when that endpoint has a station ID. The September archive is the primary source. The October archive contributes 35 qualifying bicycle trips that began in September. The default comparison uses 07:00–10:00 and 16:00–19:00 and requires at least 10 departure or arrival events per day on average in each date group. Electric-bike station coverage is less complete, so classic bikes are the default. The results describe recorded station activity for the month.

## Repository contents

- `index.html` is the interactive page.
- `assets/` contains the JavaScript, CSS, browser data, basemap, and images.
- `data/processed/` contains the reusable JSON data. Download the original trips from their official archive.
- `scripts/prepare_data.py` reproduces the station aggregates and the simplified basemap.

## Rebuild the processed files

Save the September and October ZIP archives linked below in `data/raw/`. With Python 3.12 and an activated virtual environment, run these commands from the repository root.

```sh
python -m pip install -r requirements.txt
python scripts/prepare_data.py --rides-only
```

The script writes `data/processed/station-events-2024-09.json` and `assets/data.js` from the same aggregates. To regenerate the basemap as well, save the City of Chicago community areas export as `data/raw/chicago-areas.geojson` and the Natural Earth 1:10m lakes GeoJSON as `data/raw/ne_10m_lakes.geojson`, then run the script without `--rides-only`. Use `--raw-dir` to point to a different directory containing the inputs.

## Sources and credits

- Trip records and terms. [Divvy System Data](https://divvybikes.com/system-data) · [September archive](https://divvy-tripdata.s3.amazonaws.com/202409-divvy-tripdata.zip) · [October archive](https://divvy-tripdata.s3.amazonaws.com/202410-divvy-tripdata.zip) · [Data License Agreement](https://divvybikes.com/data-license-agreement)
- Map boundaries. [City of Chicago](https://data.cityofchicago.org/d/igwz-8jzy) · [Natural Earth](https://www.naturalearthdata.com/downloads/10m-physical-vectors/10m-lakes/)
- IBM Plex Sans is distributed under the included [SIL Open Font License](assets/IBM-Plex-OFL.txt).
