import io
import json
import math
import os
import statistics
import urllib.request
import xml.etree.ElementTree as ET
from collections import deque
from pathlib import Path

from PIL import Image

COLS = 76
ROWS = 44
RAMP = ".:-=+*#%@"
PALETTE = ("#166534", "#15803d", "#22c55e", "#4ade80", "#86efac", "#dcfce7")
OUT_SVG = Path("coded-face.svg")


def escape_xml(text: str) -> str:
    return (
        text.replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace('"', "&quot;")
    )


def fetch_github_avatar(owner: str, token: str) -> Image.Image:
    headers = {"User-Agent": "coded-face-generator"}
    if token:
        headers["Authorization"] = f"Bearer {token}"

    req = urllib.request.Request(
        f"https://api.github.com/users/{owner}", headers=headers
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        user_data = json.loads(resp.read().decode("utf-8"))

    avatar_url = user_data.get("avatar_url") or f"https://github.com/{owner}.png"
    sep = "&" if "?" in avatar_url else "?"
    sized_url = f"{avatar_url}{sep}s=460"

    img_req = urllib.request.Request(sized_url, headers={"User-Agent": "coded-face-generator"})
    with urllib.request.urlopen(img_req, timeout=20) as resp:
        raw = resp.read()

    img = Image.open(io.BytesIO(raw))
    if img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
        rgba = img.convert("RGBA")
        bg = Image.new("RGBA", rgba.size, (255, 255, 255, 255))
        img = Image.alpha_composite(bg, rgba).convert("RGB")
    else:
        img = img.convert("RGB")
    return img


def color_dist(c1: tuple[int, int, int], c2: tuple[int, int, int]) -> float:
    return math.sqrt(
        (c1[0] - c2[0]) ** 2 + (c1[1] - c2[1]) ** 2 + (c1[2] - c2[2]) ** 2
    )


def compute_ascii_grid(img: Image.Image) -> tuple[list[list[float]], list[list[bool]]]:
    w, h = img.size
    crop_box = (
        int(w * 0.14),
        int(h * 0.02),
        int(w * 0.86),
        int(h * 0.80),
    )
    cropped = img.crop(crop_box).resize((COLS, ROWS), Image.Resampling.LANCZOS)
    pixels = cropped.load()

    rgb = [[pixels[x, y] for x in range(COLS)] for y in range(ROWS)]
    lum = [
        [0.299 * r + 0.587 * g + 0.114 * b for (r, g, b) in row] for row in rgb
    ]

    border = (
        [rgb[0][x] for x in range(COLS)]
        + [rgb[ROWS - 1][x] for x in range(COLS)]
        + [rgb[y][0] for y in range(ROWS)]
        + [rgb[y][COLS - 1] for y in range(ROWS)]
    )
    med_bg = (
        int(statistics.median(p[0] for p in border)),
        int(statistics.median(p[1] for p in border)),
        int(statistics.median(p[2] for p in border)),
    )
    uniform_ratio = sum(1 for p in border if color_dist(p, med_bg) < 52) / len(border)

    outer_bg = [[False] * COLS for _ in range(ROWS)]

    if uniform_ratio >= 0.55:
        visited = [[False] * COLS for _ in range(ROWS)]
        queue: deque[tuple[int, int]] = deque()

        def try_seed(sy: int, sx: int) -> None:
            if not visited[sy][sx] and color_dist(rgb[sy][sx], med_bg) < 58:
                visited[sy][sx] = True
                queue.append((sy, sx))

        for x in range(COLS):
            try_seed(0, x)
            try_seed(ROWS - 1, x)
        for y in range(ROWS):
            try_seed(y, 0)
            try_seed(y, COLS - 1)

        while queue:
            cy, cx = queue.popleft()
            outer_bg[cy][cx] = True
            for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                ny, nx = cy + dy, cx + dx
                if 0 <= ny < ROWS and 0 <= nx < COLS and not visited[ny][nx]:
                    if (
                        color_dist(rgb[ny][nx], med_bg) < 58
                        and color_dist(rgb[ny][nx], rgb[cy][cx]) < 36
                    ):
                        visited[ny][nx] = True
                        queue.append((ny, nx))
    else:
        # Complex/scenic background fallback: soft elliptical portrait crop
        for y in range(ROWS):
            for x in range(COLS):
                nx = (x / (COLS - 1) - 0.5) / 0.44
                ny = (y / (ROWS - 1) - 0.46) / 0.50
                if nx * nx + ny * ny > 1.0:
                    outer_bg[y][x] = True

    clean_lum = [row[:] for row in lum]
    bg_lum = 0.299 * med_bg[0] + 0.587 * med_bg[1] + 0.114 * med_bg[2]
    if uniform_ratio >= 0.55 and bg_lum > 180:
        for y in range(ROWS):
            for x in range(COLS):
                if outer_bg[y][x]:
                    continue
                touches_bg = False
                min_nb = lum[y][x]
                for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                    ny, nx = y + dy, x + dx
                    if 0 <= ny < ROWS and 0 <= nx < COLS:
                        if outer_bg[ny][nx]:
                            touches_bg = True
                        elif lum[ny][nx] < min_nb:
                            min_nb = lum[ny][nx]
                if touches_bg and lum[y][x] > 135:
                    clean_lum[y][x] = min_nb

    sharp = [row[:] for row in clean_lum]
    for y in range(1, ROWS - 1):
        for x in range(1, COLS - 1):
            if outer_bg[y][x]:
                continue
            vals = [
                clean_lum[y + dy][x + dx]
                for dy in (-1, 0, 1)
                for dx in (-1, 0, 1)
                if not outer_bg[y + dy][x + dx]
            ]
            if vals:
                avg = sum(vals) / len(vals)
                cur = clean_lum[y][x]
                sharp[y][x] = max(0.0, min(255.0, cur + 0.85 * (cur - avg)))

    return sharp, outer_bg


def build_svg(sharp: list[list[float]], outer_bg: list[list[bool]], owner: str) -> str:
    ascii_rows: list[str] = []
    for y in range(ROWS):
        y_pos = round(68 + y * 10.8, 1)
        delay = round(y * 0.025, 3)

        tspans: list[str] = []
        cur_color: str | None = None
        run_chars: list[str] = []

        for x in range(COLS):
            if outer_bg[y][x]:
                ch = " "
                col = PALETTE[0]
            else:
                v = max(0.0, min(1.0, (sharp[y][x] / 255.0 - 0.06) / 0.86))
                ch = RAMP[round(v * (len(RAMP) - 1))]
                col = PALETTE[min(len(PALETTE) - 1, int(v * len(PALETTE)))]

            if cur_color is None:
                cur_color = col
                run_chars.append(ch)
            elif col == cur_color or ch == " ":
                run_chars.append(ch)
            else:
                tspans.append(
                    f'<tspan fill="{cur_color}">{escape_xml("".join(run_chars))}</tspan>'
                )
                run_chars = [ch]
                cur_color = col

        if run_chars:
            tail = "".join(run_chars)
            if tail.strip():
                tspans.append(
                    f'<tspan fill="{cur_color}">{escape_xml(tail)}</tspan>'
                )

        if tspans:
            row_content = "".join(tspans)
            ascii_rows.append(
                f'    <text x="28" y="{y_pos}" opacity="0" xml:space="preserve">{row_content}<animate attributeName="opacity" from="0" to="1" begin="{delay}s" dur="0.28s" fill="freeze" /></text>'
            )

    name_art = [
        " ██████╗    ███████╗  ██╗   ██╗  ██████╗   ███████╗  ██╗   ██╗",
        "██╔═══██╗  ██╔═════╝   ██║   ██║  ╚═██╔═╝  ██╔═════╝   ██║   ██║",
        "██║   ██║  ╚██████╗    ██║   ██║    ██║    ╚██████╗    ██║   ██║",
        "████████║   ╚════██╗   ████████║    ██║     ╚════██╗   ████████║",
        "██╔═══██║  ██╗   ██║   ██╔═══██║    ██║    ██╗   ██║   ██╔═══██║",
        "██║   ██║  ╚██████╔╝   ██║   ██║  ██████╗  ╚██████╔╝   ██║   ██║",
        "╚═╝   ╚═╝   ╚═════╝    ╚═╝   ╚═╝  ╚═════╝   ╚═════╝    ╚═╝   ╚═╝",
    ]
    name_lines: list[str] = []
    for i, row_text in enumerate(name_art):
        yy = 170 + i * 17
        delay = round(0.05 + i * 0.04, 2)
        tspans_name: list[str] = []
        cur_kind: str | None = None
        run_buf: list[str] = []
        for ch in row_text:
            kind = "block" if ch == "█" else "shadow"
            if cur_kind is None:
                cur_kind = kind
                run_buf.append(ch)
            elif kind == cur_kind or ch == " ":
                run_buf.append(ch)
            else:
                fill = "url(#gradAshish)" if cur_kind == "block" else "url(#gradAshishShadow)"
                tspans_name.append(f'<tspan fill="{fill}">{"".join(run_buf)}</tspan>')
                run_buf = [ch]
                cur_kind = kind
        if run_buf:
            fill = "url(#gradAshish)" if cur_kind == "block" else "url(#gradAshishShadow)"
            tspans_name.append(f'<tspan fill="{fill}">{"".join(run_buf)}</tspan>')
        name_lines.append(
            f'      <text x="582" y="{yy}" font-size="14.5" font-weight="700" opacity="0" xml:space="preserve">{"".join(tspans_name)}<animate attributeName="opacity" from="0" to="1" begin="{delay}s" dur="0.3s" fill="freeze" /></text>'
        )

    ascii_block = "\n".join(ascii_rows)
    name_block = "\n".join(name_lines)

    return f"""<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="560" viewBox="0 0 1200 560" role="img" aria-label="Ashish Ranjan Singh ASCII Portrait and Terminal Profile">
  <defs>
    <radialGradient id="faceGlow" cx="24%" cy="52%" r="48%">
      <stop offset="0%" stop-color="#facc15" stop-opacity="0.11" />
      <stop offset="65%" stop-color="#0d1117" stop-opacity="0.02" />
      <stop offset="100%" stop-color="#0d1117" stop-opacity="0" />
    </radialGradient>
    <linearGradient id="headerBg" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#161b22" />
      <stop offset="100%" stop-color="#0d1117" />
    </linearGradient>
    <linearGradient id="gradAshish" gradientUnits="userSpaceOnUse" x1="770" y1="158" x2="930" y2="268">
      <stop offset="0%" stop-color="#FFF3E6" />
      <stop offset="22%" stop-color="#FFC9B9" />
      <stop offset="48%" stop-color="#E97DA6" />
      <stop offset="76%" stop-color="#B94273" />
      <stop offset="100%" stop-color="#6A1E3B" />
    </linearGradient>
    <linearGradient id="gradAshishShadow" gradientUnits="userSpaceOnUse" x1="582" y1="158" x2="1122" y2="275">
      <stop offset="0%" stop-color="#6A1E3B" />
      <stop offset="35%" stop-color="#B94273" />
      <stop offset="70%" stop-color="#6A1E3B" />
      <stop offset="100%" stop-color="#2D0A1E" />
    </linearGradient>
    <linearGradient id="gradAshishLine" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#2D0A1E" />
      <stop offset="16%" stop-color="#6A1E3B" />
      <stop offset="32%" stop-color="#B94273" />
      <stop offset="44%" stop-color="#E97DA6" />
      <stop offset="50%" stop-color="#FFF3E6" />
      <stop offset="56%" stop-color="#FFC9B9" />
      <stop offset="68%" stop-color="#B94273" />
      <stop offset="84%" stop-color="#6A1E3B" />
      <stop offset="100%" stop-color="#2D0A1E" />
    </linearGradient>
    <radialGradient id="nameGlow" cx="71%" cy="38%" r="28%">
      <stop offset="0%" stop-color="#B94273" stop-opacity="0.16" />
      <stop offset="45%" stop-color="#6A1E3B" stop-opacity="0.10" />
      <stop offset="78%" stop-color="#2D0A1E" stop-opacity="0.06" />
      <stop offset="100%" stop-color="#0d1117" stop-opacity="0" />
    </radialGradient>
    <clipPath id="cardClip">
      <rect x="0" y="0" width="1200" height="560" rx="16" ry="16" />
    </clipPath>
  </defs>

  <g clip-path="url(#cardClip)">
    <rect x="0" y="0" width="1200" height="560" fill="#0d1117" />
    <rect x="0" y="0" width="1200" height="560" fill="url(#faceGlow)" />
    <rect x="0" y="0" width="1200" height="560" fill="url(#nameGlow)" />

    <!-- Terminal Title Bar -->
    <rect x="0" y="0" width="1200" height="40" fill="url(#headerBg)" />
    <line x1="0" y1="40" x2="1200" y2="40" stroke="#30363d" stroke-width="1" />
    <circle cx="24" cy="20" r="6" fill="#ff5f56" />
    <circle cx="44" cy="20" r="6" fill="#ffbd2e" />
    <circle cx="64" cy="20" r="6" fill="#27c93f" />
    <text x="600" y="21" text-anchor="middle" dominant-baseline="middle" fill="#8b949e" font-family="'JetBrains Mono', 'Fira Code', Consolas, monospace" font-size="13">ashish@github: ~/whoami — neofetch</text>

    <!-- Coded Face ASCII Portrait -->
    <g font-family="'JetBrains Mono', 'Fira Code', 'Cascadia Code', Consolas, monospace" font-size="9.5" font-weight="600">
{ascii_block}
    </g>

    <!-- Divider & HUD Corner Brackets -->
    <line x1="518" y1="62" x2="518" y2="528" stroke="#30363d" stroke-width="1" stroke-dasharray="4 4" />
    <g>
      <path d="M538,70 L538,54 L554,54" fill="none" stroke="#38bdf8" stroke-width="2" />
      <path d="M1156,54 L1172,54 L1172,70" fill="none" stroke="#38bdf8" stroke-width="2" />
      <path d="M538,522 L538,538 L554,538" fill="none" stroke="#22c55e" stroke-width="2" />
      <path d="M1156,538 L1172,538 L1172,522" fill="none" stroke="#22c55e" stroke-width="2" />
    </g>

    <!-- Neofetch Hero Panel -->
    <g font-family="'JetBrains Mono', 'Fira Code', 'Cascadia Code', Consolas, monospace">
{name_block}
      <line x1="572" y1="296" x2="1138" y2="296" stroke="url(#gradAshishLine)" stroke-width="2" />

      <text x="855" y="334" text-anchor="middle" font-size="14" font-weight="700" opacity="0"><tspan fill="#4ade80">Full-Stack Developer</tspan><tspan fill="#8b949e">  ·  </tspan><tspan fill="#e6edf3">Software Developer</tspan><tspan fill="#8b949e">  ·  </tspan><tspan fill="#38bdf8">Systems Engineer</tspan><animate attributeName="opacity" from="0" to="1" begin="0.35s" dur="0.35s" fill="freeze" /></text>

      <!-- Tagline -->
      <text x="855" y="370" text-anchor="middle" font-size="13" fill="#8b949e" font-style="italic" opacity="0">// End-to-End Web Architecture · Scalable Backends · Production Systems<animate attributeName="opacity" from="0" to="1" begin="0.45s" dur="0.35s" fill="freeze" /></text>

      <!-- Blinking Prompt -->
      <text x="855" y="420" text-anchor="middle" font-size="14.5" font-weight="700" xml:space="preserve"><tspan fill="#4ade80">ashish@github</tspan><tspan fill="#8b949e">:</tspan><tspan fill="#38bdf8">~</tspan><tspan fill="#8b949e">$ </tspan><tspan fill="#e6edf3">ready --for-deployment </tspan><tspan fill="#4ade80">█<animate attributeName="opacity" values="1;1;0;0;1" dur="1.1s" repeatCount="indefinite" /></tspan></text>
    </g>
  </g>

  <!-- Outer Cyber Gold Frame -->
  <rect x="1" y="1" width="1198" height="558" rx="16" ry="16" fill="none" stroke="#facc15" stroke-opacity="0.32" stroke-width="1.5" />
</svg>
"""


def main() -> None:
    owner = (
        os.environ.get("GITHUB_OWNER")
        or os.environ.get("GITHUB_REPOSITORY_OWNER")
        or "ASHISH-7142023"
    )
    token = os.environ.get("GITHUB_TOKEN", "")
    img = fetch_github_avatar(owner, token)
    sharp, outer_bg = compute_ascii_grid(img)
    svg = build_svg(sharp, outer_bg, owner)
    ET.fromstring(svg)  # Validate XML before writing
    OUT_SVG.write_text(svg, encoding="utf-8")
    print(f"Generated {OUT_SVG} from live GitHub avatar of {owner}")


if __name__ == "__main__":
    main()
