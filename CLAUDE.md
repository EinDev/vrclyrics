# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

VRC Lyrics is a Python web app that displays synchronized song lyrics in VRChat via OSC chatbox integration. It supports multiple lyric sources (Genius search, LRCLIB synced lyrics, Spotify now-playing, Shazam recognition) and manual paste. Lyrics are advanced line-by-line (manually or auto-synced via Spotify) and sent to VRChat's chatbox over OSC.

## Running the Application

```bash
# Local (Windows) — activate venv, then run
.venv\Scripts\activate
python server.py

# Docker
docker compose up

# Docker with debugpy (attach on port 5678)
docker compose --profile debug up vrclyrics-debug
```

Server listens on `http://127.0.0.1:8080`. Comprehensive tests are available in the `tests/` directory.

## Testing

```bash
pip install -r requirements.txt
pytest
```

## Configuration

All config via `.env` file at project root (gitignored) or environment variables, loaded by `vrclyrics/config.py`:

| Variable | Default | Purpose |
|----------|---------|---------|
| `PORT` | 8080 | Web server port |
| `VRC_OSC_IP` | 127.0.0.1 | OSC target IP |
| `VRC_OSC_PORT` | 9000 | OSC target port |
| `GENIUS_API_TOKEN` | — | Enables Genius song search |
| `SPOTIFY_CLIENT_ID` | — | Enables Spotify sync |
| `SPOTIFY_CLIENT_SECRET` | — | Enables Spotify sync |
| `SPOTIFY_REDIRECT_URI` | http://127.0.0.1:8080/api/spotify/callback | OAuth callback |

Features degrade gracefully: without Genius token, search is disabled; without Spotify creds, sync is disabled; manual paste always works.

## Architecture

### Backend — `server.py` + `vrclyrics/`

`server.py` is a thin entry point (~30 lines) that wires together modules and launches the app.

**`vrclyrics/` modules:**

- **`app.py`** — aiohttp web server, defines all HTTP routes and the WebSocket endpoint. Central integration point.
- **`config.py`** — Loads `.env` and exposes config as a `Config` class.
- **`osc.py`** — Async OSC message manager with rate limiting (1.5s min interval per VRChat constraint), keep-alive re-sending, and duration-aware scheduling. Sends to `/chatbox/input`.
- **`providers.py`** — Four provider classes:
  - `GeniusProvider` — search + lyrics fetch, caches results, strips section headers
  - `LrcLibProvider` — fetches time-synced LRC lyrics by title+artist
  - `SpotifyProvider` — OAuth flow + current playback polling
  - `RecognitionManager` — Shazam recognition via WebSocket audio streaming (WebM→WAV→Shazam)
- **`cache.py`** — File-based JSON cache using MD5 key hashing, stored in `cache/` directory.
- **`utils.py`** — Timestamped logging helper.

**API endpoints:**

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/api/search?q=` | Search Genius |
| GET | `/api/lyrics?id=` | Fetch lyrics by Genius song ID |
| GET | `/api/lrclib?title=&artist=` | Fetch synced LRC lyrics |
| GET | `/api/spotify/status` | Current Spotify playback |
| GET | `/api/spotify/login` | Initiate Spotify OAuth |
| GET | `/api/spotify/callback` | OAuth callback |
| POST | `/osc/chatbox` | Send `{"text":"..."}` to VRChat |
| WS | `/ws/recognize` | Audio recognition stream |

### Frontend — `static/`

Single-page vanilla HTML/CSS/JS (no build step, no framework).

`app.js` manages all state in module-level variables (`lines[]`, `currentIndex`, `syncedLines[]`, `spotifySyncEnabled`). Key flows:

- **Manual mode:** User loads lyrics → clicks/presses Space to advance → each line POSTed to `/osc/chatbox`
- **Spotify sync mode:** Polls `/api/spotify/status` every 2s, interpolates locally at 50fps, auto-advances `currentIndex` based on LRC timestamps, sends lines with duration hints to OSC
- **Recognition:** Opens WebSocket, streams mic audio as WebM chunks, server runs Shazam, match auto-populates search

Keyboard controls in display mode: Space/Right/Down = advance, Left/Up = back, Home = reset.

## Key Dependencies

Defined in `requirements.txt` (Python 3.12):
- `aiohttp` — async web framework (replaced stdlib `http.server`)
- `lyricsgenius` — Genius API wrapper
- `python-osc` — OSC client (`pythonosc` package)
- `spotipy` — Spotify Web API wrapper
- `shazamio` — Shazam song recognition
- `pydub` — audio format conversion (requires ffmpeg at runtime)
- `beautifulsoup4`, `requests` — used by lyricsgenius

Docker image installs ffmpeg for audio recognition support.
