#!/usr/bin/env python3
"""Check the PDF preview in a real WebKitGTK window that composites its layers.

    xvfb-run -a -s "-screen 0 1000x1000x24" python3 scripts/webkitgtk-check.py

Needs gir1.2-webkit2-4.1 and python3-gi. Starts Vite for the harness pages, or
uses the server at --url.

The real-app Linux shards turn compositing off, and the browser harness runs in
Chromium, so neither can see a bug that needs WebKitGTK to put part of the page
on a layer. Two reached users that way:

- #655: a canvas lost a restore level when a frame was painted mid-figure, and
  the rest of the page came out tiny.
- #662: highlights and dark page colors covered the text, because WebKitGTK
  before 2.54 ignores mix-blend-mode between layers.

The highlights are read from the X root window, which shows what was composited.
WebKit's own snapshot can repaint the page without the layers.
"""

import argparse
import json
import os
import signal
import subprocess
import sys
import time
import urllib.error
import urllib.request
from collections import Counter
from pathlib import Path

# The point of this check. Dropped before WebKit loads, so a caller's setting
# can't turn it into one that always passes.
for name in ("WEBKIT_DISABLE_COMPOSITING_MODE", "WEBKIT_DISABLE_DMABUF_RENDERER"):
    os.environ.pop(name, None)

import gi  # noqa: E402

gi.require_version("Gdk", "3.0")
gi.require_version("Gtk", "3.0")
gi.require_version("WebKit2", "4.1")
from gi.repository import Gdk, GLib, Gtk, WebKit2  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
PORT = 1420
WINDOW = 920
# A mark that hides its text measures 0, a readable one over 100.
READABLE_CONTRAST = 80
# Lines of one mark have the same color. When their boxes added up they were 43 apart.
SAME_COLOR = 6
# The mark's rounded corners and its underline are not part of the fill.
INSET = 4
PAGE_SECONDS = 120
# The first frame after a cold start can be more than a second late.
PAINT_SECONDS = 30

MARKS = """JSON.stringify({
  error: document.body?.dataset.fixtureError ?? null,
  painted: !!document.querySelector("[data-page='1'] > canvas.pdf-canvas"),
  marks: Array.from(document.querySelectorAll(".pdf-mark"), (mark) => {
    const { left, top, width, height } = mark.getBoundingClientRect();
    return { id: mark.dataset.markId, left, top, width, height };
  }),
})"""
CANVAS = "JSON.stringify({ ...document.body?.dataset })"


class Browser:
    def __init__(self):
        self.view = WebKit2.WebView.new_with_context(WebKit2.WebContext.new_ephemeral())
        self.view.get_settings().set_enable_write_console_messages_to_stdout(True)
        # A popup needs no window manager, which xvfb doesn't have.
        window = Gtk.Window(type=Gtk.WindowType.POPUP)
        window.set_default_size(WINDOW, WINDOW)
        window.move(0, 0)
        window.add(self.view)
        window.show_all()

    def wait(self, seconds):
        loop = GLib.MainLoop()
        GLib.timeout_add(int(seconds * 1000), loop.quit)
        loop.run()

    def read(self, script):
        """The JSON the script returns, or None while the page can't run it."""
        loop = GLib.MainLoop()
        found = []

        def finished(view, result):
            try:
                found.append(json.loads(view.evaluate_javascript_finish(result).to_string()))
            except (GLib.Error, ValueError):
                pass
            loop.quit()

        self.view.evaluate_javascript(script, -1, None, None, None, finished)
        loop.run()
        return found[0] if found else None

    def open(self, url, script, ready):
        self.view.load_uri(url)
        deadline = time.monotonic() + PAGE_SECONDS
        while time.monotonic() < deadline:
            self.wait(0.25)
            state = self.read(script)
            if state and self.view.get_uri() == url and ready(state):
                return state
        raise SystemExit(f"{url} was not ready after {PAGE_SECONDS} s; last state: {state}")


def screen():
    return Gdk.pixbuf_get_from_window(Gdk.get_default_root_window(), 0, 0, WINDOW, WINDOW)


def measure(shot, mark):
    """How far the lightest and darkest pixels in the mark are apart, and the color around its text."""
    pixels, stride, channels = shot.get_pixels(), shot.get_rowstride(), shot.get_n_channels()
    colors = Counter()
    for y in range(round(mark["top"]) + INSET, round(mark["top"] + mark["height"]) - INSET):
        row = y * stride
        for x in range(round(mark["left"]) + INSET, round(mark["left"] + mark["width"]) - INSET):
            colors[tuple(pixels[row + x * channels : row + x * channels + 3])] += 1
    lights = [0.2126 * red + 0.7152 * green + 0.0722 * blue for red, green, blue in colors]
    return round(max(lights) - min(lights)), colors.most_common(1)[0][0]


def spread(papers):
    """How far the colors are apart, in the channel where they differ most."""
    return max(max(channel) - min(channel) for channel in zip(*papers))


def check_canvas(browser, base):
    state = browser.open(f"{base}/e2e/webkitgtk-canvas-harness.html", CANVAS, lambda state: "pageCanvas" in state)
    print(f"  page canvas: {state['pageCanvas']}, default canvas: {state['defaultCanvas']}")
    return state["pageCanvas"] == "in place"


def check_marks(browser, base, query, screenshots):
    url = f"{base}/e2e/pdf-marks-harness.html{query}"
    state = browser.open(url, MARKS, lambda state: state["error"] or (state["painted"] and state["marks"]))
    if state["error"]:
        raise SystemExit(f"{url} failed: {state['error']}")
    deadline = time.monotonic() + PAINT_SECONDS
    while True:
        browser.wait(0.5)
        shot = screen()
        contrasts, papers = {}, {}
        for mark in browser.read(MARKS)["marks"]:
            contrast, paper = measure(shot, mark)
            contrasts[mark["id"]] = min(contrast, contrasts.get(mark["id"], contrast))
            papers.setdefault(mark["id"], []).append(paper)
        readable = min(contrasts.values()) > READABLE_CONTRAST
        uneven = {name: colors for name, colors in papers.items() if spread(colors) > SAME_COLOR}
        if (readable and not uneven) or time.monotonic() > deadline:
            break
    print(f"  contrast in each mark: {contrasts}")
    print(f"  marks with lines of different colors: {uneven or 'none'}")
    screenshots.mkdir(parents=True, exist_ok=True)
    shot.savev(str(screenshots / f"marks{query.replace('?', '-').replace('=', '-')}.png"), "png", [], [])
    return readable and not uneven


def serve():
    """Vite, serving the harness pages, once it answers."""
    server = subprocess.Popen(
        ["pnpm", "exec", "vite", "--port", str(PORT), "--strictPort"],
        cwd=ROOT,
        stdout=sys.stderr,
        start_new_session=True,
    )
    for _ in range(120):
        if server.poll() is not None:
            raise SystemExit(f"Vite exited with {server.returncode}")
        try:
            urllib.request.urlopen(f"http://localhost:{PORT}/e2e/pdf-marks-harness.html", timeout=5).close()
            return server
        except (urllib.error.URLError, TimeoutError):
            time.sleep(1)
    os.killpg(server.pid, signal.SIGTERM)
    raise SystemExit("Vite never served the harness pages")


def main():
    options = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    options.add_argument("--url", help="a server that already serves the harness pages")
    options.add_argument("--screenshots", type=Path, default=ROOT / "test-results" / "webkitgtk")
    options = options.parse_args()

    version = (WebKit2.get_major_version(), WebKit2.get_minor_version(), WebKit2.get_micro_version())
    print(f"WebKitGTK {'.'.join(map(str, version))}")
    if version >= (2, 54):
        print("  blends work between layers from 2.54, so this run can't catch #662 coming back")

    server = None if options.url else serve()
    base = (options.url or f"http://localhost:{PORT}").rstrip("/")
    try:
        browser = Browser()
        checks = {
            "a figure painted across frames leaves the page canvas in place (#655)": lambda: check_canvas(browser, base),
            "text stays readable under every highlight, and lines match (#662)": lambda: check_marks(browser, base, "", options.screenshots),
            "text stays readable on dark pages, and lines match (#662)": lambda: check_marks(
                browser, base, "?colors=dark", options.screenshots
            ),
        }
        failed = 0
        for name, check in checks.items():
            passed = check()
            failed += not passed
            print(f"{'ok' if passed else 'FAILED'}: {name}", flush=True)
    finally:
        if server:
            os.killpg(server.pid, signal.SIGTERM)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
