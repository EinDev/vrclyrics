import asyncio
import os
import uuid
import json
import aiohttp
from aiohttp import web
from . import __version__
from .utils import log
from .compression import parse_lrc, compress_synced_lyrics

class VRCLyricsApp:
    def __init__(self, config, cache, osc, spotify, genius, lrclib, recognition):
        self.config = config
        self.cache = cache
        self.osc = osc
        self.spotify = spotify
        self.genius = genius
        self.lrclib = lrclib
        self.recognition = recognition
        self.app = web.Application()
        self._setup_routes()

    def _setup_routes(self):
        self.app.add_routes([
            web.get("/", self.handle_index),
            web.get("/favicon.ico", self.handle_favicon),
            web.get("/api/search", self.handle_search),
            web.get("/api/lyrics", self.handle_lyrics),
            web.get("/api/lrclib", self.handle_lrclib),
            web.get("/api/spotify/status", self.handle_spotify_status),
            web.get("/api/spotify/login", self.handle_spotify_login),
            web.get("/api/spotify/callback", self.handle_spotify_callback),
            web.post("/osc/chatbox", self.handle_osc_chatbox),
            web.get("/ws/recognize", self.handle_recognize),
            web.static("/static", self.config.static_dir),
        ])

    async def handle_index(self, request):
        return web.FileResponse(os.path.join(self.config.static_dir, "index.html"))

    async def handle_favicon(self, request):
        return web.Response(status=204)

    async def handle_search(self, request):
        query = request.query.get("q", "")
        if not query:
            return web.json_response({"error": "Missing query parameter 'q'."}, status=400)
        log(f"[Search] Looking up: {query}")
        status, result = await self.genius.search_songs(query)
        return web.json_response(result, status=status)

    async def handle_lyrics(self, request):
        song_id = request.query.get("id", "")
        if not song_id:
            return web.json_response({"error": "Missing query parameter 'id'."}, status=400)
        try:
            song_id = int(song_id)
        except ValueError:
            return web.json_response({"error": "Parameter 'id' must be an integer."}, status=400)
        log(f"[Fetch] Getting lyrics for song ID: {song_id}")
        status, result = await self.genius.fetch_lyrics(song_id)
        return web.json_response(result, status=status)

    async def handle_lrclib(self, request):
        title = request.query.get('title')
        artist = request.query.get('artist')
        if not title or not artist:
            return web.json_response({"error": "Missing title or artist"}, status=400)
        status, result = await self.lrclib.fetch_lyrics(title, artist)

        if status == 200 and result.get('syncedLyrics'):
            cache_key = f"{artist} - {title}"
            compressed = self.cache.get("lrclib_compressed", cache_key)
            if not compressed:
                parsed = parse_lrc(result['syncedLyrics'])
                compressed = compress_synced_lyrics(parsed)
                self.cache.save("lrclib_compressed", cache_key, compressed)
            
            # Shallow-copy result before adding field to avoid mutating raw cache if it's reused
            result = result.copy()
            result['compressedSyncedLyrics'] = compressed

        return web.json_response(result, status=status)

    async def handle_spotify_status(self, request):
        if not self.spotify.sp_oauth:
            return web.json_response({"error": "Spotify not configured"}, status=503)

        token_info = self.spotify.get_cached_token()
        if not token_info:
            return web.json_response({"error": "Not authenticated with Spotify", "login_url": self.spotify.get_auth_url()}, status=401)

        try:
            playback = await self.spotify.get_current_playback()
            if not playback:
                return web.json_response({"is_playing": False})

            track = playback.get('item')
            if not track:
                return web.json_response({"is_playing": False})

            return web.json_response({
                "is_playing": playback.get('is_playing'),
                "progress_ms": playback.get('progress_ms'),
                "duration_ms": track.get('duration_ms'),
                "title": track.get('name'),
                "artist": track.get('artists')[0].get('name') if track.get('artists') else "Unknown",
                "track_id": track.get('id')
            })
        except Exception as e:
            return web.json_response({"error": str(e)}, status=500)

    async def handle_spotify_login(self, request):
        auth_url = self.spotify.get_auth_url()
        if not auth_url:
            return web.Response(text="Spotify not configured", status=503)
        return web.HTTPFound(auth_url)

    async def handle_spotify_callback(self, request):
        code = request.query.get('code')
        if not code:
            return web.Response(text="Missing code", status=400)
        try:
            await asyncio.to_thread(self.spotify.get_access_token, code)
            return web.HTTPFound('/')
        except Exception as e:
            return web.Response(text=f"Authentication failed: {e}", status=500)

    async def handle_osc_chatbox(self, request):
        try:
            data = await request.json()
        except json.JSONDecodeError as e:
            return web.json_response({"error": f"Invalid JSON: {e}"}, status=400)
        text = data.get("text", "")
        duration = data.get("duration")
        keep_alive = data.get("keep_alive", True)
        try:
            self.osc.send(text, duration, keep_alive)
            return web.json_response({"ok": True})
        except Exception as e:
            return web.json_response({"error": f"OSC send failed: {e}"}, status=500)

    async def handle_recognize(self, request):
        ws = web.WebSocketResponse()
        await ws.prepare(request)
        session_id = str(uuid.uuid4())
        log(f"[WS] New recognition session: {session_id}")
        audio_buffer = bytearray()
        recognition_done = False
        start_time = asyncio.get_event_loop().time()
        
        async for msg in ws:
            if msg.type == aiohttp.WSMsgType.BINARY:
                audio_buffer.extend(msg.data)
                elapsed = asyncio.get_event_loop().time() - start_time
                if not recognition_done:
                    should_try = False
                    if 3.0 <= elapsed < 3.5: should_try = True
                    elif 5.0 <= elapsed < 5.5: should_try = True
                    elif 8.0 <= elapsed < 8.5: should_try = True
                    elif elapsed >= 12.0:
                        await ws.send_json({"status": "no_match", "error": "Timeout"})
                        recognition_done = True
                        continue

                    if should_try:
                        await ws.send_json({"status": "recognizing"})
                        result = await self.recognition.recognize_from_buffer(audio_buffer, session_id, elapsed)
                        await ws.send_json(result)
                        if result.get("status") == "match":
                            recognition_done = True
            elif msg.type == aiohttp.WSMsgType.ERROR:
                log(f"[WS] Connection closed with error {ws.exception()}")
        log(f"[WS] Session {session_id} ended")
        return ws

    async def run(self):
        await self.osc.start()
        runner = web.AppRunner(self.app)
        await runner.setup()
        site = web.TCPSite(runner, '0.0.0.0', self.config.port)
        log(f"Serving VRC Lyrics v{__version__} at http://127.0.0.1:{self.config.port}")
        await site.start()
        try:
            while True:
                await asyncio.sleep(3600)
        except (KeyboardInterrupt, asyncio.CancelledError):
            pass
        finally:
            await self.lrclib.close()
            await self.osc.stop()
            await runner.cleanup()
