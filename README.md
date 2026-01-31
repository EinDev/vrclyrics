# VRC Lyrics v1.0.0

![VRC Lyrics](docs/images/lyrics.png)

A tool to sync song lyrics from Genius, Spotify, and LRCLIB to VRChat's chatbox via OSC. It also supports song recognition via Shazam.

## Features
- **Spotify Sync**: Automatically fetch and sync lyrics for the song currently playing on Spotify.
- **LRCLIB Integration**: Support for time-synced lyrics (.lrc) for automatic progression.
- **Genius Search**: Search for any song on Genius and load its lyrics.
- **Shazam Recognition**: Recognize songs playing through your audio input.
- **VRChat OSC**: Sends the current and next lyric lines to the VRChat chatbox.

## Prerequisites

### Recommended (Docker)
- [Docker](https://www.docker.com/) and [Docker Compose](https://docs.docker.com/compose/)

### Alternative (Manual)
- Python 3.8+
- [FFmpeg](https://ffmpeg.org/) (required for song recognition)
- A Spotify Developer account (for Spotify Sync)
- A Genius API token (for Song Search)

## Installation

### Method 1: Docker (Recommended)

The easiest way to run VRC Lyrics is using Docker and the pre-built image from the [GitHub Container Registry](https://github.com/EinDev/vrclyrics/pkgs/container/vrclyrics).

#### Option A: Docker Compose (Recommended)

1. **Download `docker-compose.yml`**:
   Download the `docker-compose.yml` file from the repository.

2. **Set up environment variables**:
   Create a `.env` file in the same directory (see [Environment Variables](#environment-variables)).

3. **Run with Docker Compose**:
   ```bash
   docker-compose up -d
   ```
   The application will be available at `http://127.0.0.1:8080`.

#### Option B: Docker Run

If you prefer to run the container directly:

```bash
docker run -d \
  --name vrclyrics \
  -p 8080:8080 \
  --env-file .env \
  ghcr.io/eindev/vrclyrics:latest
```

*Note: Ensure your `.env` file is in the current directory.*

### Method 2: Manual Installation (Development)

1. **Clone the repository**:
   ```bash
   git clone https://github.com/EinDev/vrclyrics.git
   cd vrclyrics
   ```

2. **Install dependencies**:
   ```bash
   pip install -r requirements.txt
   ```

3. **Set up environment variables**:
   Create a `.env` file in the root directory (see [Environment Variables](#environment-variables)).

4. **Run the server**:
   ```bash
   python server.py
   ```
   The application will be available at `http://127.0.0.1:8080`.

## Spotify Setup

To use the Spotify Sync feature, you need to create a Spotify Application:

1. Go to the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard).
2. Click **Create app**.
3. Set **App name** and **Description**.
4. **Redirect URI**: Add `http://127.0.0.1:8080/api/spotify/callback`. **This is critical.** (Spotify does not allow `localhost` as a redirect URI).
5. Save the app and copy the **Client ID** and **Client Secret**.
6. Add these to your `.env` file.

## Environment Variables

Create a `.env` file with the following content:

```env
# Genius API (Required for search)
GENIUS_API_TOKEN=your_genius_token_here

# Spotify Integration (Required for sync)
SPOTIFY_CLIENT_ID=your_spotify_client_id
SPOTIFY_CLIENT_SECRET=your_spotify_client_secret
SPOTIFY_REDIRECT_URI=http://127.0.0.1:8080/api/spotify/callback

# VRChat OSC (Optional, defaults shown)
VRC_OSC_IP=127.0.0.1
VRC_OSC_PORT=9000
```

## Usage

1. **Start the server** and open `http://127.0.0.1:8080` in your browser.
2. **Genius Search**: Type a song name in the search bar and click Search. Pick a song to load lyrics.
3. **Spotify Sync**:
   - Click **Login to Spotify**.
   - Once authenticated, enable the **Sync** toggle.
   - If the song has synced lyrics on LRCLIB, it will advance automatically.
4. **Manual Mode**: Paste lyrics into the textarea and click **Load Lyrics**. Use **Space**, **Right Arrow**, or **Down Arrow** to advance to the next line. Use **Left Arrow** or **Up Arrow** to go back.
5. **Shazam**: Select your audio input and click **Recognize Song**.
