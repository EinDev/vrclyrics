import asyncio
import os
from vrclyrics.config import Config
from vrclyrics.cache import CacheManager
from vrclyrics.osc import OSCManager
from vrclyrics.providers import SpotifyProvider, GeniusProvider, LrcLibProvider, RecognitionManager
from vrclyrics.app import VRCLyricsApp

async def main():
    directory = os.path.dirname(os.path.abspath(__file__))
    config = Config(directory)
    cache = CacheManager(config.cache_dir)
    osc = OSCManager(config.vrc_osc_ip, config.vrc_osc_port)
    
    spotify = SpotifyProvider(
        config.spotify_client_id, 
        config.spotify_client_secret, 
        config.spotify_redirect_uri
    )
    genius = GeniusProvider(config.genius_api_token, cache)
    lrclib = LrcLibProvider(cache)
    recognition = RecognitionManager()

    vrc_app = VRCLyricsApp(config, cache, osc, spotify, genius, lrclib, recognition)
    await vrc_app.run()

if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
