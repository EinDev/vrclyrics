import os

class Config:
    def __init__(self, directory):
        self.directory = directory
        self.static_dir = os.path.join(directory, "static")
        self.cache_dir = os.path.join(directory, "cache")
        self._load_env(os.path.join(directory, ".env"))

        self.port = int(os.environ.get("PORT", "8080"))
        self.vrc_osc_ip = os.environ.get("VRC_OSC_IP", "127.0.0.1")
        self.vrc_osc_port = int(os.environ.get("VRC_OSC_PORT", "9000"))
        self.genius_api_token = os.environ.get("GENIUS_API_TOKEN", "")
        self.spotify_client_id = os.environ.get("SPOTIFY_CLIENT_ID")
        self.spotify_client_secret = os.environ.get("SPOTIFY_CLIENT_SECRET")
        self.spotify_redirect_uri = os.environ.get("SPOTIFY_REDIRECT_URI", f"http://127.0.0.1:{self.port}/api/spotify/callback")

    def _load_env(self, path):
        try:
            with open(path) as f:
                for line in f:
                    line = line.strip()
                    if line and not line.startswith("#") and "=" in line:
                        key, value = line.split("=", 1)
                        value = value.strip()
                        if len(value) >= 2 and value[0] == value[-1] and value[0] in ('"', "'"):
                            value = value[1:-1]
                        os.environ.setdefault(key.strip(), value)
        except FileNotFoundError:
            pass
