import asyncio
import time
from pythonosc import udp_client
from .utils import log

class OSCManager:
    """Manages OSC messages with rate limiting and keep-alive re-sending."""

    def __init__(self, ip, port, interval=1.5, client=None):
        self.client = client if client else udp_client.SimpleUDPClient(ip, port)
        self.interval = interval
        self.queue = asyncio.Queue()
        self.last_text = ""
        self.last_send_time = 0
        self.expected_next_time = 0
        self.last_keep_alive = True
        self.worker_task = None

    async def start(self):
        """Start the background worker."""
        if self.worker_task is None:
            self.worker_task = asyncio.create_task(self._worker())
            address = getattr(self.client, "_address", "unknown")
            port = getattr(self.client, "_port", "unknown")
            log(f"[OSC] Rate-limit worker started. Sending to {address}:{port}")

    async def stop(self):
        """Stop the background worker."""
        if self.worker_task:
            self.worker_task.cancel()
            try:
                await self.worker_task
            except asyncio.CancelledError:
                pass
            self.worker_task = None
            log("[OSC] Rate-limit worker stopped.")

    def send(self, text: str, duration: float = None, keep_alive: bool = True):
        """Queue a message to be sent.

        Args:
            text: The text to send.
            duration: Optional duration in seconds for which this message is expected to be valid.
                     Used to estimate when the next message might arrive.
            keep_alive: Whether to periodically re-send this message to keep it visible.
        """
        self.queue.put_nowait((text, duration, keep_alive))

    async def _worker(self):
        """Background worker that handles rate limiting and keep-alive re-sends."""
        last_update_time = time.time()
        
        while True:
            try:
                now = time.time()
                wait_time = self._calculate_wait_time(now, last_update_time)

                try:
                    # Wait for a new message or for the keep-alive timer to expire
                    text, duration, keep_alive = await asyncio.wait_for(self.queue.get(), timeout=max(0, wait_time))

                    # Drain queue — only the latest message matters (skip stale intermediate lines)
                    while not self.queue.empty():
                        try:
                            text, duration, keep_alive = self.queue.get_nowait()
                        except asyncio.QueueEmpty:
                            break

                    # New message received
                    last_update_time = time.time()
                    self._update_expected_next_time(last_update_time, duration)
                    self.last_keep_alive = keep_alive
                    is_keep_alive = False
                except asyncio.TimeoutError:
                    # Keep-alive timer expired, prepare to re-send last message
                    if not self.last_text or not self.last_keep_alive:
                        last_update_time = time.time()
                        continue

                    if self._should_skip_keep_alive(time.time()):
                        continue

                    text = self.last_text
                    is_keep_alive = True

                # Ensure we don't exceed VRChat's rate limit (1.5s per message)
                await self._throttle(is_keep_alive)
                self._send_now(text)

            except asyncio.CancelledError:
                break
            except Exception as e:
                log(f"[OSC] Worker error: {e}")
                await asyncio.sleep(1)

    def _calculate_wait_time(self, now: float, last_update_time: float) -> float:
        """Determines how long to wait before the next keep-alive re-send."""
        time_since_update = now - last_update_time

        # We want to re-send every `self.interval` seconds if no new message is received.
        # Calculate the next tick based on `last_update_time`.
        next_re_send_offset = (int(time_since_update / self.interval) + 1) * self.interval
        
        return next_re_send_offset - time_since_update

    def _update_expected_next_time(self, last_update_time: float, duration: float):
        """Estimates when the next real message will arrive based on current line duration."""
        if duration is not None:
            self.expected_next_time = last_update_time + duration
        else:
            self.expected_next_time = 0

    def _should_skip_keep_alive(self, now: float) -> bool:
        """Checks if a keep-alive re-send would interfere with the next expected message."""
        if self.expected_next_time <= 0:
            return False
            
        # If the expected time for the next message has already passed, 
        # we don't need to protect the rate limit for it anymore.
        if now >= self.expected_next_time:
            self.expected_next_time = 0
            return False

        # If sending now + waiting the rate-limit interval would land us PAST 
        # the expected arrival of the next real message, we skip.
        if (now + self.interval) > self.expected_next_time:
            return True
        return False

    async def _throttle(self, is_keep_alive: bool):
        """Enforces the minimum interval between any two OSC messages."""
        now = time.time()
        elapsed = now - self.last_send_time
        if elapsed < self.interval:
            wait = self.interval - elapsed
            if not is_keep_alive:
                log(f"[OSC] Warning: Throttling new message for {wait:.2f}s due to rate limit (likely from previous keep-alive)")
            await asyncio.sleep(wait)

    def _send_now(self, text: str):
        try:
            self.client.send_message("/chatbox/input", [text, True, False])
            self.last_text = text
            self.last_send_time = time.time()
            log(f"[OSC] Sent to VRChat chatbox: {text}")
        except Exception as e:
            log(f"[OSC] Failed to send message: {e}")
