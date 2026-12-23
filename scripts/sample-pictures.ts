/** Invented pictures and sounds for the sample library, so that its gallery looks like a real one. */
import { crc32, deflateSync } from 'node:zlib';

const svg = (width: number, height: number, inside: string): string => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" font-family="sans-serif">${inside}</svg>`;

export const tideChart = (hue: string, label: string): string => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 600"><rect width="960" height="600" fill="#10202b"/><g stroke="#23404f" stroke-width="2">${[120, 220, 320, 420, 520].map((y) => `<path d="M60 ${y}H900"/>`).join('')}</g><path d="M60 420C130 420 150 150 230 150S330 470 410 470 510 130 600 130 700 450 780 450 860 300 900 260V560H60Z" fill="${hue}" opacity=".22"/><path d="M60 420C130 420 150 150 230 150S330 470 410 470 510 130 600 130 700 450 780 450 860 300 900 260" fill="none" stroke="${hue}" stroke-width="7"/><circle cx="600" cy="130" r="13" fill="#fff"/><g fill="#d7e4ea" font-family="sans-serif"><text x="60" y="70" font-size="34" font-weight="700">${label}</text><text x="622" y="126" font-size="26">5.4 m at 13:52</text></g></svg>`;
export const clockFace = (ground: string, ink: string): string => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 600"><rect width="960" height="600" fill="${ground}"/><circle cx="480" cy="300" r="230" fill="none" stroke="${ink}" stroke-width="10"/>${Array.from({ length: 12 }, (_, i) => `<path d="M480 90v${i % 3 ? 22 : 44}" stroke="${ink}" stroke-width="${i % 3 ? 6 : 12}" transform="rotate(${i * 30} 480 300)"/>`).join('')}<path d="M480 300 380 190M480 300l130-70" stroke="${ink}" stroke-width="14" stroke-linecap="round"/><path d="M270 360q35-34 70 0t70 0 70 0 70 0 70 0 70 0" fill="none" stroke="#d97757" stroke-width="12"/></svg>`;

/** The hall display at one hour of the day: the water stands higher and lower, and the sky follows. */
export function hour(n: number): string {
  const level = 330 - Math.sin((n / 12.4) * 2 * Math.PI) * 150;
  const light = Math.max(0, Math.sin(((n - 6) / 12) * Math.PI));
  const mix = (dark: number, day: number): number => Math.round(dark + (day - dark) * light);
  return svg(640, 480, `<rect width="640" height="480" fill="rgb(${mix(14, 196)} ${mix(22, 222)} ${mix(38, 232)})"/><circle cx="${60 + n * 22}" cy="${200 - light * 130}" r="26" fill="${light ? '#ffd58a' : '#dfe6ee'}"/><path d="M0 ${level}q40-22 80 0t80 0 80 0 80 0 80 0 80 0 80 0 80 0V480H0Z" fill="rgb(${mix(20, 46)} ${mix(58, 128)} ${mix(86, 150)})"/><text x="36" y="444" font-size="64" font-weight="700" fill="#fff">${String(n).padStart(2, '0')}:00</text>`);
}

/** Two pages as a phone and a wide screen show them. */
export const phone = svg(390, 844, `<rect width="390" height="844" fill="#f6f2ea"/><rect width="390" height="96" fill="#1d3b4a"/><text x="24" y="66" font-size="26" font-weight="700" fill="#fff">Tides today</text>${[['High', '05:12', '5.1 m'], ['Low', '11:31', '0.9 m'], ['High', '17:38', '5.4 m'], ['Low', '23:52', '0.7 m']].map(([what, at, much], i) => `<g transform="translate(24 ${128 + i * 104})"><rect width="342" height="88" rx="14" fill="#fff"/><text x="20" y="36" font-size="18" fill="#58707c">${what}</text><text x="20" y="70" font-size="30" font-weight="700" fill="#1d3b4a">${at}</text><text x="322" y="56" font-size="24" fill="#c0603f" text-anchor="end">${much}</text></g>`).join('')}<path d="M0 640q32-60 65 0t65 0 65 0 65 0 65 0 65 0V844H0Z" fill="#7fb4c2"/>`);
export const hall = svg(1600, 640, `<rect width="1600" height="640" fill="#0c151c"/><text x="80" y="210" font-size="60" fill="#8fb1bf">Next high tide</text><text x="80" y="470" font-size="280" font-weight="700" fill="#fff">13:58</text><g transform="translate(980 120)"><rect width="540" height="400" rx="24" fill="#13232d"/><path d="M30 290C90 290 110 90 180 90S270 320 330 320 420 70 510 70" fill="none" stroke="#5fb3c8" stroke-width="12"/></g>`);
export const chartOf = (water: string, land: string, marks: number): string => svg(1000, 760, `<rect width="1000" height="760" fill="${water}"/><path d="M0 0H620C560 90 640 150 520 230S420 330 300 360 180 520 0 560Z" fill="${land}"/><path d="M1000 760H640C700 690 660 610 780 560S900 470 1000 440Z" fill="${land}"/><g fill="none" stroke="#fff" stroke-opacity=".35" stroke-width="2">${[40, 80, 120, 160].map((d) => `<path d="M${620 + d} 0C${560 + d} ${90 + d / 2} ${640 + d} ${150 + d} ${520 + d} ${230 + d}S${420 + d} ${330 + d} ${300 + d} ${360 + d} ${180 + d} ${520 + d} ${d} ${560 + d}"/>`).join('')}</g>${Array.from({ length: marks }, (_, i) => `<circle cx="${430 + ((i * 97) % 420)}" cy="${300 + ((i * 61) % 340)}" r="10" fill="#d97757" stroke="#fff" stroke-width="3"/>`).join('')}`);

const drawn = new Map<string, Buffer>();
/** How far off the clock was, by day and hour, as a real PNG. Drawn once: some tests make a thousand libraries. */
export function drift(width = 1280, height = 720): Buffer {
  const key = `${width} ${height}`;
  const picture = drawn.get(key) ?? drawDrift(width, height);
  drawn.set(key, picture);
  return picture;
}
function drawDrift(width: number, height: number): Buffer {
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [day, time] = [Math.floor(x / 40), Math.floor(y / 30)];
      const off = Math.abs(Math.sin(day / 4.7) * Math.cos((time - day * 0.8) / 3.9));
      const edge = x % 40 < 2 || y % 30 < 2 ? 0.72 : 1;
      rows.set([22 + 210 * off ** 1.4, 38 + 90 * off, 52 + 40 * (1 - off)].map((one) => Math.round(one * edge)), y * (width * 3 + 1) + 1 + x * 3);
    }
  }
  const chunk = (type: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const frame = Buffer.alloc(8);
    frame.writeUInt32BE(data.length, 0);
    frame.writeUInt32BE(crc32(body), 4);
    return Buffer.concat([frame.subarray(0, 4), body, frame.subarray(4)]);
  };
  const header = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 8, 2, 0, 0, 0]);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

/** The bell at high water: two seconds of a fading tone. */
export function bell(rate = 11_025, seconds = 2): Buffer {
  const samples = rate * seconds;
  const wav = Buffer.alloc(44 + samples * 2);
  wav.write('RIFF', 0).toString();
  wav.writeUInt32LE(36 + samples * 2, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  for (const [at, value] of [[20, 1], [22, 1], [32, 2], [34, 16]] as const) wav.writeUInt16LE(value, at);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.write('data', 36);
  wav.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) wav.writeInt16LE(Math.round(9000 * Math.exp((-3 * i) / rate) * (Math.sin((i / rate) * 2 * Math.PI * 523) + 0.4 * Math.sin((i / rate) * 2 * Math.PI * 1318))), 44 + i * 2);
  return wav;
}

/** What the hall display printed while it was being watched. */
export function displayLog(lines: number, from: number): string {
  const [dim, red, amber, off] = ['\u001b[2m', '\u001b[31m', '\u001b[33m', '\u001b[0m'];
  return Array.from({ length: lines }, (_, i) => {
    const time = new Date(from + i * 7000).toISOString().replace('T', ' ').slice(0, 19);
    if (i % 97 === 60) return `${dim}${time}${off} ${red}ERROR${off} display: no answer from the harbour office after 5000 ms, trying again`;
    if (i % 31 === 12) return `${dim}${time}${off} ${amber}WARN${off}  import: tables are ${10 + (i % 40)} minutes old`;
    return `${dim}${time}${off} INFO  display: level ${(3 + 2.4 * Math.sin(i / 90)).toFixed(2)} m, high tide 13:58, drawn in ${4 + (i % 9)} ms`;
  }).join('\n') + '\n';
}
