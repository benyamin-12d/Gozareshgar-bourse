import sharp from 'sharp';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const outDir = join(process.cwd(), 'public', 'icons');
await mkdir(outDir, { recursive: true });

function buildSvg({ maskable = false } = {}) {
  const bgRadius = maskable ? 0 : 112;
  const content = `
    <g opacity="0.16" stroke="#ffffff" stroke-width="2">
      <path d="M56 148H456M56 220H456M56 292H456M56 364H456" />
      <path d="M132 56V456M220 56V456M308 56V456M396 56V456" />
    </g>
    <g>
      <rect x="118" y="278" width="36" height="88" rx="10" fill="#ffffff" opacity="0.92" />
      <path d="M136 248V276M136 368V390" stroke="#ffffff" stroke-width="10" stroke-linecap="round" opacity="0.92" />
      <rect x="218" y="224" width="36" height="102" rx="10" fill="#ff8c82" />
      <path d="M236 192V222M236 328V350" stroke="#ff8c82" stroke-width="10" stroke-linecap="round" />
      <rect x="318" y="162" width="36" height="112" rx="10" fill="#5fe0c2" />
      <path d="M336 128V160M336 276V298" stroke="#5fe0c2" stroke-width="10" stroke-linecap="round" />
      <path d="M84 356L176 282L258 312L410 160" fill="none" stroke="#ffffff" stroke-width="18" stroke-linecap="round" stroke-linejoin="round" />
      <path d="M352 152H418V218" fill="none" stroke="#ffffff" stroke-width="18" stroke-linecap="round" stroke-linejoin="round" />
    </g>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#166a63" />
        <stop offset="0.55" stop-color="#0d3b45" />
        <stop offset="1" stop-color="#08252d" />
      </linearGradient>
      <radialGradient id="glow" cx="0.25" cy="0.15" r="0.85">
        <stop offset="0" stop-color="#7ff5d8" stop-opacity="0.32" />
        <stop offset="1" stop-color="#7ff5d8" stop-opacity="0" />
      </radialGradient>
    </defs>
    <rect width="512" height="512" rx="${bgRadius}" fill="url(#bg)" />
    <rect width="512" height="512" rx="${bgRadius}" fill="url(#glow)" />
    ${maskable ? `<g transform="translate(76 76) scale(0.703125)">${content}</g>` : content}
  </svg>`;
}

const normalSvg = buildSvg();
const maskableSvg = buildSvg({ maskable: true });
await writeFile(join(process.cwd(), 'public', 'favicon.svg'), normalSvg, 'utf8');

const targets = [
  { name: 'icon-192.png', svg: normalSvg, size: 192 },
  { name: 'icon-512.png', svg: normalSvg, size: 512 },
  { name: 'icon-maskable-192.png', svg: maskableSvg, size: 192 },
  { name: 'icon-maskable-512.png', svg: maskableSvg, size: 512 },
  { name: 'apple-touch-icon.png', svg: normalSvg, size: 180 },
];

for (const target of targets) {
  await sharp(Buffer.from(target.svg))
    .resize(target.size, target.size)
    .png()
    .toFile(join(outDir, target.name));
  console.log(`generated icons/${target.name}`);
}
