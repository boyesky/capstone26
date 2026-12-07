// Vendored QR Code encoder (byte mode, error-correction levels L and M,
// versions 1-10). Application code treats this module as a black box:
//
//   import { createQrMatrix, drawQr } from './qr.js';
//   const { size, modules } = createQrMatrix('text to encode');
//   drawQrCode(canvas, 'text to encode');   // alias: drawQr
//
// `modules[y][x]` is true for a dark module. No outside packages.

const ECC_PER_BLOCK = {
  L: [7, 10, 15, 20, 26, 18, 20, 24, 30, 18],
  M: [10, 16, 26, 18, 24, 16, 18, 22, 22, 26],
};
const NUM_BLOCKS = {
  L: [1, 1, 1, 1, 1, 2, 2, 2, 2, 4],
  M: [1, 1, 1, 2, 2, 4, 4, 4, 5, 5],
};
const EC_FORMAT_BITS = { L: 0b01, M: 0b00 };
const ALIGNMENT_CENTERS = [
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
];

// --- Reed-Solomon over GF(256), primitive polynomial 0x11d ------------------

const GF_EXP = new Array(255);
const GF_LOG = new Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
}

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[(GF_LOG[a] + GF_LOG[b]) % 255];
}

// Generator polynomial with roots alpha^0 .. alpha^(degree-1), highest
// degree coefficient first.
function rsGenerator(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i += 1) {
    const root = GF_EXP[i];
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j]; // multiplied by x
      next[j + 1] ^= gfMul(poly[j], root); // multiplied by root
    }
    poly = next;
  }
  return poly;
}

function reedSolomonRemainder(data, degree) {
  const generator = rsGenerator(degree);
  const result = [...data, ...new Array(degree).fill(0)];
  for (let i = 0; i < data.length; i += 1) {
    const coefficient = result[i];
    if (coefficient !== 0) {
      for (let j = 1; j < generator.length; j += 1) {
        result[i + j] ^= gfMul(generator[j], coefficient);
      }
    }
  }
  return result.slice(data.length);
}

// --- Matrix template ---------------------------------------------------------

function getBit(bits, index) {
  return (bits >>> index) & 1;
}

function makeTemplate(version) {
  const size = version * 4 + 17;
  const modules = Array.from({ length: size }, () => new Array(size).fill(false));
  const isFunction = Array.from({ length: size }, () => new Array(size).fill(false));

  const setFunction = (x, y, value) => {
    if (x >= 0 && x < size && y >= 0 && y < size) {
      modules[y][x] = value;
      isFunction[y][x] = true;
    }
  };

  // Timing patterns (drawn first; finder/alignment patterns overwrite).
  for (let i = 0; i < size; i += 1) {
    setFunction(i, 6, i % 2 === 0);
    setFunction(6, i, i % 2 === 0);
  }

  // Finder patterns with separators, at the three corners.
  const drawFinder = (cx, cy) => {
    for (let dy = -4; dy <= 4; dy += 1) {
      for (let dx = -4; dx <= 4; dx += 1) {
        const distance = Math.max(Math.abs(dx), Math.abs(dy));
        setFunction(cx + dx, cy + dy, distance !== 2 && distance !== 4);
      }
    }
  };
  drawFinder(3, 3);
  drawFinder(size - 4, 3);
  drawFinder(3, size - 4);

  // Alignment patterns (skipping the three corners occupied by finders).
  const centers = ALIGNMENT_CENTERS[version - 1];
  for (const x of centers) {
    for (const y of centers) {
      const isCorner =
        (x === centers[0] && y === centers[0]) ||
        (x === centers[0] && y === centers[centers.length - 1]) ||
        (x === centers[centers.length - 1] && y === centers[0]);
      if (isCorner) continue;
      for (let dy = -2; dy <= 2; dy += 1) {
        for (let dx = -2; dx <= 2; dx += 1) {
          const distance = Math.max(Math.abs(dx), Math.abs(dy));
          setFunction(x + dx, y + dy, distance !== 1);
        }
      }
    }
  }

  // Reserve format-information modules (filled in once the mask is chosen).
  for (let i = 0; i <= 8; i += 1) {
    if (i !== 6) {
      setFunction(8, i, false);
      setFunction(i, 8, false);
    }
  }
  for (let i = 0; i < 8; i += 1) setFunction(size - 1 - i, 8, false);
  for (let i = 0; i < 7; i += 1) setFunction(8, size - 1 - i, false);
  setFunction(8, size - 8, true); // dark module

  // Reserve (and fill) version information for version 7 and up.
  if (version >= 7) {
    let rem = version;
    for (let i = 0; i < 12; i += 1) {
      rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    }
    const bits = ((version << 12) | rem) & 0x3ffff;
    for (let i = 0; i < 18; i += 1) {
      const bit = getBit(bits, i) === 1;
      setFunction(size - 11 + (i % 3), Math.floor(i / 3), bit);
      setFunction(Math.floor(i / 3), size - 11 + (i % 3), bit);
    }
  }

  return { modules, isFunction, size };
}

function rawDataModuleCount(isFunction) {
  let count = 0;
  for (const row of isFunction) {
    for (const cell of row) {
      if (!cell) count += 1;
    }
  }
  return count;
}

function numDataCodewords(version, ecl) {
  const { isFunction } = makeTemplate(version);
  const totalCodewords = Math.floor(rawDataModuleCount(isFunction) / 8);
  return totalCodewords - ECC_PER_BLOCK[ecl][version - 1] * NUM_BLOCKS[ecl][version - 1];
}

// --- Encoding ----------------------------------------------------------------

class BitBuffer {
  constructor() {
    this.bits = [];
  }

  push(value, length) {
    for (let i = length - 1; i >= 0; i -= 1) {
      this.bits.push((value >>> i) & 1);
    }
  }

  get length() {
    return this.bits.length;
  }
}

function buildDataCodewords(bytes, version, ecl) {
  const capacityBits = numDataCodewords(version, ecl) * 8;
  const buffer = new BitBuffer();
  buffer.push(0b0100, 4); // byte mode
  buffer.push(bytes.length, version >= 10 ? 16 : 8);
  for (const byte of bytes) buffer.push(byte, 8);
  if (buffer.length > capacityBits) return null;

  const terminator = Math.min(capacityBits - buffer.length, 4);
  buffer.push(0, terminator);
  while (buffer.bits.length % 8 !== 0) buffer.push(0, 1);
  for (let pad = 0xec; buffer.bits.length < capacityBits; pad ^= 0xec ^ 0x11) {
    buffer.push(pad, 8);
  }

  const codewords = [];
  for (let i = 0; i < buffer.bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j += 1) byte = (byte << 1) | buffer.bits[i + j];
    codewords.push(byte);
  }
  return codewords;
}

function addEccAndInterleave(dataCodewords, version, ecl) {
  const ecPerBlock = ECC_PER_BLOCK[ecl][version - 1];
  const numBlocks = NUM_BLOCKS[ecl][version - 1];
  const { isFunction } = makeTemplate(version);
  const totalCodewords = Math.floor(rawDataModuleCount(isFunction) / 8);
  const numLongBlocks = totalCodewords % numBlocks;
  const numShortBlocks = numBlocks - numLongBlocks;
  const shortBlockLength = Math.floor(totalCodewords / numBlocks);

  const blocks = [];
  let offset = 0;
  for (let i = 0; i < numBlocks; i += 1) {
    const dataLength = shortBlockLength - ecPerBlock + (i >= numShortBlocks ? 1 : 0);
    const data = dataCodewords.slice(offset, offset + dataLength);
    offset += dataLength;
    blocks.push({ data, ecc: reedSolomonRemainder(data, ecPerBlock) });
  }

  const result = [];
  const maxDataLength = Math.max(...blocks.map((b) => b.data.length));
  for (let i = 0; i < maxDataLength; i += 1) {
    for (const block of blocks) {
      if (i < block.data.length) result.push(block.data[i]);
    }
  }
  for (let i = 0; i < ecPerBlock; i += 1) {
    for (const block of blocks) result.push(block.ecc[i]);
  }
  return result;
}

function maskCondition(mask, x, y) {
  switch (mask) {
    case 0: return (y + x) % 2 === 0;
    case 1: return y % 2 === 0;
    case 2: return x % 3 === 0;
    case 3: return (y + x) % 3 === 0;
    case 4: return (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0;
    case 5: return (x * y) % 2 + (x * y) % 3 === 0;
    case 6: return ((x * y) % 2 + (x * y) % 3) % 2 === 0;
    case 7: return ((x + y) % 2 + (x * y) % 3) % 2 === 0;
    default: throw new Error(`Invalid mask ${mask}`);
  }
}

function placeDataModules(template, codewords, mask, ecl) {
  const { modules: baseModules, isFunction, size } = template;
  const modules = baseModules.map((row) => [...row]);

  const stream = [];
  for (const codeword of codewords) {
    for (let i = 7; i >= 0; i -= 1) stream.push((codeword >>> i) & 1);
  }
  let bitIndex = 0;

  const columnPairs = [];
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    columnPairs.push(right);
  }

  columnPairs.forEach((right, pairIndex) => {
    const upward = pairIndex % 2 === 0;
    for (let vert = 0; vert < size; vert += 1) {
      const y = upward ? size - 1 - vert : vert;
      for (let j = 0; j < 2; j += 1) {
        const x = right - j;
        if (!isFunction[y][x]) {
          let bit = bitIndex < stream.length ? stream[bitIndex] : 0;
          bitIndex += 1;
          if (maskCondition(mask, x, y)) bit ^= 1;
          modules[y][x] = bit === 1;
        }
      }
    }
  });

  drawFormatBits(modules, mask, ecl);
  return modules;
}

function getFormatBits(mask, ecl) {
  const data = (EC_FORMAT_BITS[ecl] << 3) | mask;
  let remainder = data;
  for (let i = 0; i < 10; i += 1) {
    remainder = (remainder << 1) ^ ((remainder >>> 9) * 0x537);
  }
  return ((data << 10) | remainder) & 0x7fff ^ 0x5412;
}

function drawFormatBits(modules, mask, ecl) {
  const size = modules.length;
  const bits = getFormatBits(mask, ecl);
  const bit = (i) => getBit(bits, i) === 1;
  const set = (x, y, value) => {
    modules[y][x] = value;
  };

  for (let i = 0; i <= 5; i += 1) set(8, i, bit(i));
  set(8, 7, bit(6));
  set(8, 8, bit(7));
  set(7, 8, bit(8));
  for (let i = 9; i < 15; i += 1) set(14 - i, 8, bit(i));

  for (let i = 0; i < 8; i += 1) set(size - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i += 1) set(8, size - 15 + i, bit(i));
  set(8, size - 8, true); // dark module
}

// Penalty scoring (standard QR evaluation rules; used only to pick a mask).
function penaltyScore(modules) {
  const size = modules.length;
  let score = 0;

  const lines = [];
  for (let y = 0; y < size; y += 1) lines.push(modules[y]);
  for (let x = 0; x < size; x += 1) lines.push(modules.map((row) => row[x]));

  for (const line of lines) {
    let runLength = 1;
    for (let i = 1; i <= size; i += 1) {
      if (i < size && line[i] === line[i - 1]) {
        runLength += 1;
      } else {
        if (runLength >= 5) score += 3 + (runLength - 5);
        runLength = 1;
      }
    }
    const asString = line.map((cell) => (cell ? '1' : '0')).join('');
    if (asString.includes('10111010000') || asString.includes('00001011101')) {
      const occurrences = asString.split('10111010000').length - 1 + asString.split('00001011101').length - 1;
      score += occurrences * 40;
    }
  }

  for (let y = 0; y < size - 1; y += 1) {
    for (let x = 0; x < size - 1; x += 1) {
      const cell = modules[y][x];
      if (cell === modules[y][x + 1] && cell === modules[y + 1][x] && cell === modules[y + 1][x + 1]) {
        score += 3;
      }
    }
  }

  let dark = 0;
  for (const row of modules) for (const cell of row) if (cell) dark += 1;
  const ratio = (dark * 100) / (size * size);
  score += Math.floor(Math.abs(ratio - 50) / 5) * 10;
  return score;
}

// --- Public black-box API ----------------------------------------------------

export function createQrMatrix(text, { errorCorrectionLevel = 'M' } = {}) {
  if (typeof text !== 'string' || text.length === 0) {
    throw new TypeError('QR input must be a non-empty string');
  }
  const ecl = String(errorCorrectionLevel).toUpperCase();
  if (!ECC_PER_BLOCK[ecl]) throw new TypeError(`Unsupported QR error-correction level: ${errorCorrectionLevel}`);

  const bytes = new TextEncoder().encode(text);

  for (let version = 1; version <= 10; version += 1) {
    const dataCodewords = buildDataCodewords(bytes, version, ecl);
    if (!dataCodewords) continue;

    const interleaved = addEccAndInterleave(dataCodewords, version, ecl);
    const template = makeTemplate(version);
    let best = null;
    for (let mask = 0; mask < 8; mask += 1) {
      const modules = placeDataModules(template, interleaved, mask, ecl);
      const score = penaltyScore(modules);
      if (!best || score < best.score) best = { score, modules, mask };
    }
    return { version, size: template.size, modules: best.modules, mask: best.mask };
  }

  throw new TypeError('Text is too long to encode as a QR code (version 10 maximum)');
}

export const encodeQr = createQrMatrix;
export const createQrCode = createQrMatrix;

export function drawQr(canvas, text, { scale = 8, margin = 4, errorCorrectionLevel = 'M' } = {}) {
  const { size, modules } = createQrMatrix(text, { errorCorrectionLevel });
  const quiet = margin;
  const pixels = (size + quiet * 2) * scale;
  if (canvas) {
    canvas.width = pixels;
    canvas.height = pixels;
  }
  const context = canvas?.getContext?.('2d');
  if (!context) return { size, modules };

  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, pixels, pixels);
  context.fillStyle = '#000000';
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (modules[y][x]) {
        context.fillRect((x + quiet) * scale, (y + quiet) * scale, scale, scale);
      }
    }
  }
  return { size, modules };
}

export const drawQrCode = drawQr;
export const renderQr = drawQr;
