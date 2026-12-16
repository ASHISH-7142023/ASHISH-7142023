import fs from "node:fs";
import path from "node:path";

const TARGETS = [
  { file: "profile-night-green.svg", glow: "#22c55e", stroke: "#4ade80" },
  { file: "profile-night-rainbow.svg", glow: "#f59e0b", stroke: "#fbbf24" },
  { file: "profile-night-view.svg", glow: "#0ea5e9", stroke: "#38bdf8" },
];

const CYCLE_DURATION = "10s";
const EASE_OUT_SPLINE = "0.16 1 0.3 1";
const EASE_IN_OUT_SPLINE = "0.4 0 0.2 1";
const LINEAR_SPLINE = "0 0 1 1";

// Official GitHub Linguist fallback colors for REST API responses
const LANG_COLORS = {
  TypeScript: "#3178c6",
  HTML: "#e34c26",
  JavaScript: "#f1e05a",
  Python: "#3572A5",
  Java: "#b07219",
  CSS: "#663399",
  "C++": "#f34b7d",
  C: "#555555",
  "Jupyter Notebook": "#DA5B0B",
  PowerShell: "#012456",
  Makefile: "#427819",
  Dockerfile: "#384d54",
  Shell: "#89e051",
  Go: "#00ADD8",
  Rust: "#dea584",
  "C#": "#178600",
  SCSS: "#c6538c",
  SQL: "#e38c00",
  Vue: "#41b883",
  Kotlin: "#A97BFF",
  Dart: "#00B4AB",
  Ruby: "#701516",
  PHP: "#4F5D95",
};

function getFallbackColor(name, index) {
  if (LANG_COLORS[name]) return LANG_COLORS[name];
  const hue = (index * 47 + 140) % 360;
  return `hsl(${hue}, 65%, 55%)`;
}

async function fetchAllLanguages(owner, token) {
  if (token) {
    const query = `
      query($login: String!) {
        user(login: $login) {
          repositories(first: 100, ownerAffiliations: OWNER, isFork: false) {
            nodes {
              languages(first: 20, orderBy: { field: SIZE, direction: DESC }) {
                edges {
                  size
                  node {
                    name
                    color
                  }
                }
              }
            }
          }
        }
      }
    `;
    const res = await fetch("https://api.github.com/graphql", {
      method: "POST",
      headers: {
        Authorization: `bearer ${token}`,
        "Content-Type": "application/json",
        "User-Agent": "github-profile-3d-enhancer",
      },
      body: JSON.stringify({ query, variables: { login: owner } }),
    });

    if (res.ok) {
      const json = await res.json();
      const repos = json?.data?.user?.repositories?.nodes;
      if (Array.isArray(repos)) {
        const totals = new Map();
        for (const repo of repos) {
          for (const edge of repo?.languages?.edges || []) {
            const name = edge?.node?.name;
            const size = edge?.size || 0;
            if (!name || size <= 0) continue;
            const prev = totals.get(name) || {
              name,
              size: 0,
              color: edge.node.color || null,
            };
            prev.size += size;
            if (!prev.color && edge.node.color) prev.color = edge.node.color;
            totals.set(name, prev);
          }
        }
        if (totals.size > 0) {
          return [...totals.values()]
            .sort((a, b) => b.size - a.size)
            .map((item, idx) => ({
              ...item,
              color: item.color || getFallbackColor(item.name, idx),
            }));
        }
      }
    }
  }

  // Public REST API fallback (for local runs without GITHUB_TOKEN)
  const headers = { "User-Agent": "github-profile-3d-enhancer" };
  if (token) headers.Authorization = `bearer ${token}`;

  const reposRes = await fetch(
    `https://api.github.com/users/${encodeURIComponent(owner)}/repos?per_page=100&type=owner`,
    { headers }
  );
  if (!reposRes.ok) {
    throw new Error(`GitHub REST repos request failed: ${reposRes.status}`);
  }
  const repos = await reposRes.json();
  const totals = new Map();

  for (const repo of repos) {
    if (repo.fork) continue;
    const langRes = await fetch(repo.languages_url, { headers });
    if (!langRes.ok) {
      throw new Error(`GitHub REST languages request failed: ${langRes.status}`);
    }
    const langs = await langRes.json();
    for (const [name, size] of Object.entries(langs)) {
      if (size <= 0) continue;
      totals.set(name, (totals.get(name) || 0) + size);
    }
  }

  if (totals.size === 0) {
    throw new Error("No languages returned from GitHub REST API");
  }

  return [...totals.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([name, size], idx) => ({
      name,
      size,
      color: getFallbackColor(name, idx),
    }));
}

function escapeXml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildDonutAndLegend(languages) {
  const totalBytes = languages.reduce((sum, l) => sum + l.size, 0);
  if (totalBytes <= 0 || languages.length === 0) return null;

  const R = 117;
  const r = 65;
  const TWO_PI = Math.PI * 2;
  const MIN_SLICE_RAD = languages.length > 1 ? (2.0 * Math.PI) / 180 : TWO_PI;

  // Give tiny languages a minimum visual arc so every language is visible in the donut ring
  const rawAngles = languages.map((l) => (l.size / totalBytes) * TWO_PI);
  let smallTotal = 0;
  let largeTotal = 0;
  for (const a of rawAngles) {
    if (a < MIN_SLICE_RAD) smallTotal += MIN_SLICE_RAD;
    else largeTotal += a;
  }
  const remainingAngle = Math.max(0.01, TWO_PI - smallTotal);
  const angles = rawAngles.map((a) =>
    a < MIN_SLICE_RAD ? MIN_SLICE_RAD : (a / largeTotal) * remainingAngle
  );

  const slices = [];
  let currentAngle = -Math.PI / 2;

  for (let i = 0; i < languages.length; i++) {
    const lang = languages[i];
    const pct = (lang.size / totalBytes) * 100;
    const pctLabel = pct >= 0.1 ? `${pct.toFixed(1)}%` : `${pct.toFixed(2)}%`;
    const delaySteps = Math.min(6, Math.floor((i / languages.length) * 6));
    const opacityValues = [
      ...Array(delaySteps).fill("0"),
      "0.2",
      "0.5",
      "0.8",
      "1",
      ...Array(Math.max(1, 7 - delaySteps)).fill("1"),
    ]
      .slice(0, 11)
      .join(";");

    lang._pctLabel = pctLabel;
    lang._pctExact = pct.toFixed(2);
    lang._opacityValues = opacityValues;

    const delta = angles[i];
    if (languages.length === 1) {
      const d = [
        `M 0 ${-R} A ${R} ${R} 0 1 1 0 ${R} A ${R} ${R} 0 1 1 0 ${-R}`,
        `M 0 ${-r} A ${r} ${r} 0 1 0 0 ${r} A ${r} ${r} 0 1 0 0 ${-r} Z`,
      ].join(" ");
      slices.push(
        `<path d="${d}" style="fill: ${lang.color};" class="stroke-bg" stroke-width="1.5px"><title>${escapeXml(lang.name)} ${pct.toFixed(2)}%</title><animate attributeName="fill-opacity" values="${opacityValues}" dur="1.8s" repeatCount="1"></animate></path>`
      );
      break;
    }

    const endAngle = currentAngle + delta;
    const largeArc = delta > Math.PI ? 1 : 0;
    const ox1 = (R * Math.cos(currentAngle)).toFixed(3);
    const oy1 = (R * Math.sin(currentAngle)).toFixed(3);
    const ox2 = (R * Math.cos(endAngle)).toFixed(3);
    const oy2 = (R * Math.sin(endAngle)).toFixed(3);
    const ix2 = (r * Math.cos(endAngle)).toFixed(3);
    const iy2 = (r * Math.sin(endAngle)).toFixed(3);
    const ix1 = (r * Math.cos(currentAngle)).toFixed(3);
    const iy1 = (r * Math.sin(currentAngle)).toFixed(3);

    const strokeWidth = delta < 0.06 ? "0.9px" : "1.5px";
    const d = `M${ox1},${oy1}A${R},${R},0,${largeArc},1,${ox2},${oy2}L${ix2},${iy2}A${r},${r},0,${largeArc},0,${ix1},${iy1}Z`;

    slices.push(
      `<path d="${d}" style="fill: ${lang.color};" class="stroke-bg" stroke-width="${strokeWidth}"><title>${escapeXml(lang.name)} (${pct.toFixed(2)}%)</title><animate attributeName="fill-opacity" values="${opacityValues}" dur="1.8s" repeatCount="1"></animate></path>`
    );

    currentAngle = endAngle;
  }

  // Two-column legend layout placed in the open area next to the donut (x = 310..640, y = 550..760)
  const cols = languages.length > 6 ? 2 : 1;
  const rows = Math.ceil(languages.length / cols);
  const colWidth = 175;
  const rowHeight = Math.min(34, Math.floor(215 / Math.max(1, rows)));
  const swatchSize = rows > 6 ? 13 : 15;
  const fontSize = rows > 6 ? 13.5 : 14.5;

  const legendItems = languages.map((lang, i) => {
    const col = Math.floor(i / rows);
    const row = i % rows;
    const x = col * colWidth;
    const y = 46 + row * rowHeight;
    const labelY = y + swatchSize / 2;
    const textX = x + swatchSize + 8;

    return (
      `<rect x="${x}" y="${y}" width="${swatchSize}" height="${swatchSize}" rx="3" ry="3" fill="${lang.color}" class="stroke-bg" stroke-width="1px">` +
      `<title>${escapeXml(lang.name)} (${lang._pctExact}%)</title>` +
      `<animate attributeName="fill-opacity" values="${lang._opacityValues}" dur="1.8s" repeatCount="1"></animate>` +
      `</rect>` +
      `<text dominant-baseline="middle" x="${textX}" y="${labelY}" class="fill-fg" font-size="${fontSize}px">${escapeXml(lang.name)} <tspan class="fill-weak" font-size="${(fontSize - 1.5).toFixed(1)}px">${escapeXml(lang._pctLabel)}</tspan><title>${escapeXml(lang.name)} (${lang._pctExact}%)</title><animate attributeName="fill-opacity" values="${lang._opacityValues}" dur="1.8s" repeatCount="1"></animate></text>`
    );
  });

  const centerText =
    `<text x="0" y="-6" text-anchor="middle" dominant-baseline="middle" class="fill-strong" style="font-size: 30px; font-weight: bold;">${languages.length}</text>` +
    `<text x="0" y="20" text-anchor="middle" dominant-baseline="middle" class="fill-weak" style="font-size: 12px; letter-spacing: 0.8px;">LANGUAGES</text>`;

  const legendHeader = `<text x="0" y="20" class="fill-fg" style="font-size: 16px; font-weight: bold;">Languages Used</text>`;

  return (
    `<g id="lang-pie-chart" transform="translate(40, 520)">` +
    `<g transform="translate(270, 0)">${legendHeader}${legendItems.join("")}</g>` +
    `<g transform="translate(130, 130)">${slices.join("")}${centerText}</g>` +
    `</g>`
  );
}

/**
 * Builds synchronized SMIL spline attributes for a smooth wave rise-hold-settle cycle.
 */
function buildWaveAttrs(startVal, endVal, xCoord) {
  const normalized = Math.max(0, Math.min(1, (xCoord - 20) / 1180));
  const delay = normalized * 0.14;

  if (delay < 0.004) {
    return {
      values: `${startVal};${endVal};${endVal};${startVal};${startVal}`,
      keyTimes: "0;0.24;0.76;0.90;1",
      keySplines: `${EASE_OUT_SPLINE};${LINEAR_SPLINE};${EASE_IN_OUT_SPLINE};${LINEAR_SPLINE}`,
    };
  }

  const t1 = delay.toFixed(4);
  const t2 = (delay + 0.22).toFixed(4);
  const t3 = "0.76";
  const t4 = (0.76 + delay * 0.4 + 0.12).toFixed(4);

  return {
    values: `${startVal};${startVal};${endVal};${endVal};${startVal};${startVal}`,
    keyTimes: `0;${t1};${t2};${t3};${t4};1`,
    keySplines: `${LINEAR_SPLINE};${EASE_OUT_SPLINE};${LINEAR_SPLINE};${EASE_IN_OUT_SPLINE};${LINEAR_SPLINE}`,
  };
}

function enhanceSvg({ file, glow, stroke }, pieChartMarkup) {
  const svgPath = path.resolve("profile-3d-contrib", file);
  if (!fs.existsSync(svgPath)) {
    console.warn(`Skipping missing SVG: ${svgPath}`);
    return;
  }

  let svg = fs.readFileSync(svgPath, "utf8");
  let barCount = 0;

  if (!svg.includes('data-enhanced="smooth-wave"')) {
    svg = svg.replace("<svg ", '<svg data-enhanced="smooth-wave" ');

    svg = svg.replace(
      /\.radar\s*\{[^}]*\}/,
      `.radar {
stroke-width: 3px;
stroke: ${stroke};
stroke-linejoin: round;
fill: ${glow};
fill-opacity: 0.35;
}`
    );

    svg = svg.replace(
      /<rect x="0" y="0" width="1280" height="850" class="fill-bg"><\/rect>/,
      `<defs>
  <radialGradient id="cyberGlow" cx="42%" cy="46%" r="55%">
    <stop offset="0%" stop-color="${glow}" stop-opacity="0.09" />
    <stop offset="55%" stop-color="#0d1117" stop-opacity="0.02" />
    <stop offset="100%" stop-color="#0d1117" stop-opacity="0" />
  </radialGradient>
</defs>
<rect x="0" y="0" width="1280" height="850" rx="18" ry="18" class="fill-bg"></rect>
<rect x="0" y="0" width="1280" height="850" rx="18" ry="18" fill="url(#cyberGlow)"></rect>
<rect x="1" y="1" width="1278" height="848" rx="18" ry="18" fill="none" stroke="${glow}" stroke-opacity="0.26" stroke-width="1.5"></rect>`
    );

    const barGroupRegex =
      /<g transform="translate\(([0-9.]+) ([0-9.]+)\)"><animateTransform attributeName="transform" type="translate" values="([^;]+);([^"]+)" dur="[^"]+" repeatCount="[^"]+"><\/animateTransform>(.*?)<\/g>/g;

    svg = svg.replace(barGroupRegex, (_match, xStr, yStr, tStart, tEnd, inner) => {
      barCount += 1;
      const xCoord = Number.parseFloat(xStr);
      const tWave = buildWaveAttrs(tStart, tEnd, xCoord);

      const enhancedTransform = `<animateTransform attributeName="transform" type="translate" values="${tWave.values}" keyTimes="${tWave.keyTimes}" calcMode="spline" keySplines="${tWave.keySplines}" dur="${CYCLE_DURATION}" repeatCount="indefinite"></animateTransform>`;

      const enhancedInner = inner.replace(
        /<animate attributeName="height" values="([^;]+);([^"]+)" dur="[^"]+" repeatCount="[^"]+"><\/animate>/g,
        (_hMatch, hStart, hEnd) => {
          const hWave = buildWaveAttrs(hStart, hEnd, xCoord);
          return `<animate attributeName="height" values="${hWave.values}" keyTimes="${hWave.keyTimes}" calcMode="spline" keySplines="${hWave.keySplines}" dur="${CYCLE_DURATION}" repeatCount="indefinite"></animate>`;
        }
      );

      return `<g transform="translate(${xStr} ${yStr})">${enhancedTransform}${enhancedInner}</g>`;
    });

    svg = svg.replace(
      /<animate attributeName="points" values="([^;]+);([^"]+)" dur="[^"]+" repeatCount="[^"]+"><\/animate>/,
      (_pMatch, pStart, pEnd) => {
        const pWave = buildWaveAttrs(pStart, pEnd, 640);
        return `<animate attributeName="points" values="${pWave.values}" keyTimes="${pWave.keyTimes}" calcMode="spline" keySplines="${pWave.keySplines}" dur="${CYCLE_DURATION}" repeatCount="indefinite"></animate>`;
      }
    );

    svg = svg.replace(
      /<animate attributeName="fill-opacity" values="([^"]+)" dur="[^"]+" repeatCount="1"><\/animate>/g,
      '<animate attributeName="fill-opacity" values="$1" dur="1.8s" repeatCount="1"></animate>'
    );
  }

  let pieUpdated = false;
  if (pieChartMarkup) {
    const pieRegex =
      /<g(?: id="lang-pie-chart")? transform="translate\(40, 520\)">.*?<\/g>(?=<g><text style="font-size: 32px; font-weight: bold;" x="384" y="830")/s;
    if (pieRegex.test(svg)) {
      svg = svg.replace(pieRegex, pieChartMarkup);
      pieUpdated = true;
    }
  }

  fs.writeFileSync(svgPath, svg, "utf8");
  console.log(
    `Processed ${file}: bars=${barCount}, pieChartUpdated=${pieUpdated}`
  );
}

async function main() {
  const owner =
    process.env.GITHUB_OWNER ||
    process.env.GITHUB_REPOSITORY_OWNER ||
    "ASHISH-7142023";
  const token = process.env.GITHUB_TOKEN || "";

  let pieChartMarkup = null;
  try {
    const languages = await fetchAllLanguages(owner, token);
    console.log(
      `Fetched ${languages.length} languages for ${owner}:`,
      languages.map((l) => l.name).join(", ")
    );
    pieChartMarkup = buildDonutAndLegend(languages);
  } catch (err) {
    console.warn("Could not fetch all repo languages; keeping default pie chart:", err.message);
  }

  for (const target of TARGETS) {
    enhanceSvg(target, pieChartMarkup);
  }
}

main();
