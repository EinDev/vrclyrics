import asyncio
import aiohttp
import spotipy
from spotipy.oauth2 import SpotifyOAuth
import lyricsgenius
import requests.exceptions
from shazamio import Shazam
from pydub import AudioSegment
import os
import tempfile
import uuid
from .utils import log

class SpotifyProvider:
    def __init__(self, client_id, client_secret, redirect_uri, oauth_client=None):
        self.sp_oauth = oauth_client
        if self.sp_oauth:
            log("Spotify integration initialized (custom client).")
        elif client_id and client_secret:
            self.sp_oauth = SpotifyOAuth(
                client_id=client_id,
                client_secret=client_secret,
                redirect_uri=redirect_uri,
                scope="user-read-currently-playing user-read-playback-state"
            )
            log("Spotify integration initialized.")
        else:
            log("WARNING: Spotify credentials not fully set. Spotify sync will not work.")

    def get_auth_url(self):
        return self.sp_oauth.get_authorize_url() if self.sp_oauth else None

    def get_cached_token(self):
        return self.sp_oauth.get_cached_token() if self.sp_oauth else None

    def get_access_token(self, code):
        return self.sp_oauth.get_access_token(code) if self.sp_oauth else None

    async def get_current_playback(self):
        if not self.sp_oauth:
            return None
        token_info = self.get_cached_token()
        if not token_info:
            return None
        return await self._get_spotify_playback(token_info['access_token'])

    async def _get_spotify_playback(self, access_token):
        sp = spotipy.Spotify(auth=access_token)
        return await asyncio.to_thread(sp.current_playback)

class GeniusProvider:
    def __init__(self, api_token, cache_manager, genius_client=None):
        self.cache_manager = cache_manager
        self.genius = genius_client
        if self.genius:
            log("Genius API initialized (custom client).")
        elif api_token:
            self.genius = lyricsgenius.Genius(api_token, verbose=False, timeout=30, retries=3)
            self.genius.remove_section_headers = True
            self.genius.skip_non_songs = True
            log("Genius API initialized.")
        else:
            log("WARNING: GENIUS_API_TOKEN not set. Song search will not work.")

    async def search_songs(self, query):
        if self.genius is None:
            return 503, {"error": "Genius API token not configured."}

        try:
            response = await asyncio.to_thread(self.genius.search_songs, query)
        except requests.exceptions.Timeout as e:
            return 504, {"error": "Search timed out. Try again."}
        except requests.exceptions.RequestException as e:
            return 502, {"error": "Search request failed. Try again."}

        hits = response.get("hits", []) if response else []
        if not hits:
            return 404, {"error": "No songs found."}

        results = []
        for hit in hits:
            song = hit.get("result", {})
            results.append({
                "id": song.get("id"),
                "title": song.get("title", ""),
                "artist": song.get("primary_artist", {}).get("name", ""),
                "thumbnail": song.get("song_art_image_thumbnail_url", ""),
            })
        return 200, {"results": results}

    async def fetch_lyrics(self, song_id):
        cache_key = str(song_id)
        cached_data = self.cache_manager.get("genius_lyrics", cache_key)
        if cached_data:
            return 200, cached_data

        if self.genius is None:
            return 503, {"error": "Genius API token not configured."}

        try:
            song_info = await asyncio.to_thread(self.genius.song, song_id)
            if not song_info:
                return 404, {"error": "Song not found."}
            
            song_data = song_info.get("song", {})
            title = song_data.get("title", "Unknown Title")
            artist = song_data.get("primary_artist", {}).get("name", "Unknown Artist")

            song = await asyncio.to_thread(self.genius.search_song, song_id=song_id)
        except requests.exceptions.Timeout as e:
            return 504, {"error": "Fetch timed out. Try again."}
        except requests.exceptions.RequestException as e:
            return 502, {"error": "Fetch request failed. Try again."}

        if song is None:
            result = {"title": title, "artist": artist, "lyrics": "[Instrumental / No lyrics found]"}
        else:
            result = {"title": song.title, "artist": song.artist, "lyrics": song.lyrics}

        self.cache_manager.save("genius_lyrics", cache_key, result)
        return 200, result

class LrcLibProvider:
    def __init__(self, cache_manager):
        self.cache_manager = cache_manager
        self.session = None

    async def _get_session(self):
        if self.session is None or self.session.closed:
            self.session = aiohttp.ClientSession()
        return self.session

    async def close(self):
        if self.session and not self.session.closed:
            await self.session.close()
            self.session = None

    async def fetch_lyrics(self, title, artist):
        cache_key = f"{artist} - {title}"
        cached_data = self.cache_manager.get("lrclib", cache_key)
        if cached_data:
            log(f"[LRCLIB] (Cache) Found lyrics for {artist} - {title} [ID: {cached_data.get('id')}]")
            return 200, cached_data

        try:
            session = await self._get_session()
            async with session.get("https://lrclib.net/api/get", params={"artist_name": artist, "track_name": title}) as resp:
                if resp.status == 404:
                    return 404, {"error": "Lyrics not found"}

                content_type = resp.headers.get('Content-Type', '')
                if 'application/json' in content_type:
                    data = await resp.json()
                    log(f"[LRCLIB] (API) Found lyrics for {artist} - {title} [ID: {data.get('id')}]")
                    self.cache_manager.save("lrclib", cache_key, data)
                    return 200, data
                else:
                    text = await resp.text()
                    return resp.status, {"error": f"Unexpected response from LRCLIB: {text}"}
        except Exception as e:
            return 500, {"error": str(e)}

class RecognitionManager:
    def __init__(self, shazam_client=None):
        self.shazam = shazam_client if shazam_client else Shazam()

    async def recognize_from_buffer(self, audio_buffer, session_id, elapsed):
        with tempfile.TemporaryDirectory() as tmp_dir:
            webm_path = os.path.join(tmp_dir, f"{session_id}.webm")
            wav_path = os.path.join(tmp_dir, f"{session_id}.wav")
            
            with open(webm_path, "wb") as f:
                f.write(audio_buffer)
            
            try:
                audio = await asyncio.to_thread(AudioSegment.from_file, webm_path)
                await asyncio.to_thread(audio.export, wav_path, format="wav")
                
                log(f"[WS] Recognition attempt at {elapsed:.1f}s")
                out = await self.shazam.recognize(wav_path)
                if out.get("track"):
                    track = out["track"]
                    return {
                        "status": "match",
                        "title": track.get("title"),
                        "artist": track.get("subtitle"),
                    }
                else:
                    return {"status": "listening", "elapsed": elapsed}
            except Exception as e:
                log(f"[WS] Recognition error: {e}")
                return {"status": "error", "message": str(e)}
