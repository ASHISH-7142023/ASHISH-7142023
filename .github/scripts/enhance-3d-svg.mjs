import fs from "node:fs";
import path from "node:path";

const SVG_PATH = path.resolve("profile-3d-contrib", "profile-night-green.svg");

if (!fs.existsSync(SVG_PATH)) {
  console.error(`SVG file not found: ${SVG_PATH}`);
  process.exit(1);
}

let svg = fs.readFileSync(SVG_PATH, "utf8");

if (svg.includes('data-enhanced="smooth-wave"')) {
  console.log("SVG already enhanced; skipping.");
  process.exit(0);
}

const CYCLE_DURATION = "10s";
const EASE_OUT_SPLINE = "0.16 1 0.3 1";
const EASE_IN_OUT_SPLINE = "0.4 0 0.2 1";
const LINEAR_SPLINE = "0 0 1 1";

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

// 1. Mark SVG root & refine radar styling
svg = svg.replace(
  "<svg ",
  '<svg data-enhanced="smooth-wave" '
);

svg = svg.replace(
  /\.radar\s*\{[^}]*\}/,
  `.radar {
stroke-width: 3px;
stroke: #4ade80;
stroke-linejoin: round;
fill: #22c55e;
fill-opacity: 0.35;
}`
);

// 2. Add ambient cyber glow & rounded border frame behind the 3D bars
svg = svg.replace(
  /<rect x="0" y="0" width="1280" height="850" class="fill-bg"><\/rect>/,
  `<defs>
  <radialGradient id="cyberGlow" cx="42%" cy="46%" r="55%">
    <stop offset="0%" stop-color="#22c55e" stop-opacity="0.09" />
    <stop offset="55%" stop-color="#0d1117" stop-opacity="0.02" />
    <stop offset="100%" stop-color="#0d1117" stop-opacity="0" />
  </radialGradient>
</defs>
<rect x="0" y="0" width="1280" height="850" rx="18" ry="18" class="fill-bg"></rect>
<rect x="0" y="0" width="1280" height="850" rx="18" ry="18" fill="url(#cyberGlow)"></rect>
<rect x="1" y="1" width="1278" height="848" rx="18" ry="18" fill="none" stroke="#22c55e" stroke-opacity="0.26" stroke-width="1.5"></rect>`
);

// 3. Upgrade each 3D bar's translate + height animations into a smooth left-to-right rising wave
const barGroupRegex =
  /<g transform="translate\(([0-9.]+) ([0-9.]+)\)"><animateTransform attributeName="transform" type="translate" values="([^;]+);([^"]+)" dur="[^"]+" repeatCount="[^"]+"><\/animateTransform>(.*?)<\/g>/g;

let barCount = 0;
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

// 4. Synchronize the radar polygon expansion with the 3D skyline wave
svg = svg.replace(
  /<animate attributeName="points" values="([^;]+);([^"]+)" dur="[^"]+" repeatCount="[^"]+"><\/animate>/,
  (_pMatch, pStart, pEnd) => {
    const pWave = buildWaveAttrs(pStart, pEnd, 640);
    return `<animate attributeName="points" values="${pWave.values}" keyTimes="${pWave.keyTimes}" calcMode="spline" keySplines="${pWave.keySplines}" dur="${CYCLE_DURATION}" repeatCount="indefinite"></animate>`;
  }
);

// 5. Keep language donut & legend visible after a quick initial fade-in
svg = svg.replace(
  /<animate attributeName="fill-opacity" values="([^"]+)" dur="[^"]+" repeatCount="1"><\/animate>/g,
  '<animate attributeName="fill-opacity" values="$1" dur="1.8s" repeatCount="1"></animate>'
);

fs.writeFileSync(SVG_PATH, svg, "utf8");
console.log(`Enhanced ${SVG_PATH}: ${barCount} animated 3D bars upgraded.`);
