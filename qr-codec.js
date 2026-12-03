/**
 * Pure-JS QR Code Encoder & Decoder (ISO/IEC 18004, Versions 1-10, Byte mode)
 * Zero external dependencies. Supports PNG/Canvas/SVG generation and
 * ImageData/Canvas/Video decoding (with native BarcodeDetector fast-path when available).
 */
(function (global) {
  'use strict';

  // --- GF(256) arithmetic with primitive polynomial 0x11D ---
  const GF_EXP = new Uint8Array(512);
  const GF_LOG = new Uint8Array(256);
  (function initGF() {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      GF_EXP[i] = x;
      GF_LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) {
      GF_EXP[i] = GF_EXP[i - 255];
    }
  })();

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  function gfDiv(a, b) {
    if (b === 0) throw new Error('GF divide by zero');
    if (a === 0) return 0;
    return GF_EXP[(GF_LOG[a] - GF_LOG[b] + 255) % 255];
  }

  function gfPolyMul(p, q) {
    const r = new Uint8Array(p.length + q.length - 1);
    for (let i = 0; i < p.length; i++) {
      for (let j = 0; j < q.length; j++) {
        r[i + j] ^= gfMul(p[i], q[j]);
      }
    }
    return r;
  }

  function rsGeneratorPoly(ecLen) {
    let g = new Uint8Array([1]);
    for (let i = 0; i < ecLen; i++) {
      g = gfPolyMul(g, new Uint8Array([1, GF_EXP[i]]));
    }
    return g;
  }

  function rsComputeEC(data, ecLen) {
    const gen = rsGeneratorPoly(ecLen);
    const res = new Uint8Array(data.length + ecLen);
    res.set(data, 0);
    for (let i = 0; i < data.length; i++) {
      const coef = res[i];
      if (coef !== 0) {
        for (let j = 0; j < gen.length; j++) {
          res[i + j] ^= gfMul(gen[j], coef);
        }
      }
    }
    return res.slice(data.length);
  }

  // Version tables (Versions 1..10, ECC Level M = index 0)
  // Format: [totalCodewords, ecPerBlock, [[numBlocks, dataCodewordsPerBlock], ...]]
  // Note: Level M provides 15% error recovery and compact module density.
  const VERSION_M_SPECS = {
    1:  [26,  10, [[1, 16]]],
    2:  [44,  16, [[1, 28]]],
    3:  [70,  26, [[1, 44]]],
    4:  [100, 18, [[2, 32]]],
    5:  [134, 24, [[2, 43]]],
    6:  [172, 16, [[4, 27]]],
    7:  [196, 18, [[4, 31]]],
    8:  [242, 22, [[2, 38], [2, 39]]],
    9:  [292, 22, [[3, 36], [2, 37]]],
    10: [346, 26, [[4, 43], [1, 44]]]
  };

  // Alignment pattern centers per version (ISO 18004 Table E.1)
  const ALIGNMENT_POS = {
    1: [],
    2: [6, 18],
    3: [6, 22],
    4: [6, 26],
    5: [6, 30],
    6: [6, 34],
    7: [6, 22, 38],
    8: [6, 24, 42],
    9: [6, 26, 46],
    10: [6, 28, 50]
  };

  // Precomputed 15-bit format info for ECC Level M (00) + mask 0..7
  // Format bits = (00 << 3) | mask, BCH(15,5) ^ 0x5412
  const FORMAT_M = [
    0x5412, 0x5125, 0x5e7c, 0x5b4b,
    0x45f9, 0x40ce, 0x4f97, 0x4aa0
  ];

  // 18-bit version info for versions 7..10
  const VERSION_BITS = {
    7: 0x07c94,
    8: 0x085bc,
    9: 0x09a99,
    10: 0x0a4d3
  };

  function getDataCapacityBytes(version) {
    const spec = VERSION_M_SPECS[version];
    if (!spec) return 0;
    const totalDataCodewords = spec[2].reduce((sum, g) => sum + g[0] * g[1], 0);
    // Byte mode header: 4 bits mode + (version <= 9 ? 8 : 16) bits length + 4 bits terminator
    const headerBits = 4 + (version <= 9 ? 8 : 16);
    return Math.floor((totalDataCodewords * 8 - headerBits) / 8);
  }

  function chooseVersion(byteLen) {
    for (let v = 1; v <= 10; v++) {
      if (byteLen <= getDataCapacityBytes(v)) return v;
    }
    throw new Error('Payload too long for QR Versions 1-10');
  }

  function buildCodewords(bytes, version) {
    const spec = VERSION_M_SPECS[version];
    const ecLen = spec[1];
    const groups = spec[2];
    const totalDataCodewords = groups.reduce((s, g) => s + g[0] * g[1], 0);

    const bits = [];
    const pushBits = (val, len) => {
      for (let i = len - 1; i >= 0; i--) {
        bits.push((val >>> i) & 1);
      }
    };

    // Byte mode indicator: 0100
    pushBits(0b0100, 4);
    pushBits(bytes.length, version <= 9 ? 8 : 16);
    for (let i = 0; i < bytes.length; i++) {
      pushBits(bytes[i], 8);
    }

    const maxBits = totalDataCodewords * 8;
    const termLen = Math.min(4, maxBits - bits.length);
    for (let i = 0; i < termLen; i++) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);

    const data = new Uint8Array(totalDataCodewords);
    let idx = 0;
    for (let i = 0; i < bits.length; i += 8) {
      let b = 0;
      for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
      data[idx++] = b;
    }
    const pads = [0xec, 0x11];
    let p = 0;
    while (idx < totalDataCodewords) {
      data[idx++] = pads[p % 2];
      p++;
    }

    // Split into blocks & compute RS EC
    const dataBlocks = [];
    const ecBlocks = [];
    let offset = 0;
    for (const [count, len] of groups) {
      for (let i = 0; i < count; i++) {
        const block = data.slice(offset, offset + len);
        offset += len;
        dataBlocks.push(block);
        ecBlocks.push(rsComputeEC(block, ecLen));
      }
    }

    // Interleave data then EC
    const result = [];
    const maxDataLen = Math.max(...dataBlocks.map(b => b.length));
    for (let i = 0; i < maxDataLen; i++) {
      for (const b of dataBlocks) {
        if (i < b.length) result.push(b[i]);
      }
    }
    for (let i = 0; i < ecLen; i++) {
      for (const ec of ecBlocks) {
        if (i < ec.length) result.push(ec[i]);
      }
    }
    return new Uint8Array(result);
  }

  function createMatrix(version) {
    const size = 17 + 4 * version;
    const modules = Array.from({ length: size }, () => new Int8Array(size).fill(-1));
    const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

    const setFunc = (r, c, val) => {
      if (r >= 0 && r < size && c >= 0 && c < size) {
        modules[r][c] = val ? 1 : 0;
        isFunc[r][c] = 1;
      }
    };

    const drawFinder = (r0, c0) => {
      for (let dr = -1; dr <= 7; dr++) {
        for (let dc = -1; dc <= 7; dc++) {
          const r = r0 + dr;
          const c = c0 + dc;
          if (r < 0 || r >= size || c < 0 || c >= size) continue;
          const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
          const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
          const inInner = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
          setFunc(r, c, inOuter && (onBorder || inInner));
        }
      }
    };

    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    // Timing patterns
    for (let i = 8; i < size - 8; i++) {
      if (!isFunc[6][i]) setFunc(6, i, i % 2 === 0);
      if (!isFunc[i][6]) setFunc(i, 6, i % 2 === 0);
    }

    // Alignment patterns
    const pos = ALIGNMENT_POS[version];
    for (const r0 of pos) {
      for (const c0 of pos) {
        if (isFunc[r0][c0]) continue;
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const dark = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
            setFunc(r0 + dr, c0 + dc, dark);
          }
        }
      }
    }

    // Dark module
    setFunc(size - 8, 8, true);

    // Reserve format info cells
    for (let i = 0; i < 9; i++) {
      if (i !== 6) {
        isFunc[8][i] = 1;
        isFunc[i][8] = 1;
      }
    }
    for (let i = 0; i < 8; i++) {
      isFunc[8][size - 1 - i] = 1;
      if (i < 7) isFunc[size - 1 - i][8] = 1;
    }

    // Version info for >= 7
    if (version >= 7) {
      const vbits = VERSION_BITS[version];
      for (let i = 0; i < 18; i++) {
        const bit = ((vbits >>> i) & 1) === 1;
        const a = Math.floor(i / 3);
        const b = size - 11 + (i % 3);
        setFunc(a, b, bit);
        setFunc(b, a, bit);
      }
    }

    return { size, modules, isFunc };
  }

  function applyMaskFn(maskId, r, c) {
    switch (maskId) {
      case 0: return (r + c) % 2 === 0;
      case 1: return r % 2 === 0;
      case 2: return c % 3 === 0;
      case 3: return (r + c) % 3 === 0;
      case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
      case 5: return ((r * c) % 2 + (r * c) % 3) === 0;
      case 6: return (((r * c) % 2 + (r * c) % 3) % 2) === 0;
      case 7: return (((r + c) % 2 + (r * c) % 3) % 2) === 0;
      default: return false;
    }
  }

  function writeFormatInfo(modules, size, maskId) {
    const bits = FORMAT_M[maskId];
    for (let i = 0; i < 15; i++) {
      const bit = ((bits >>> i) & 1) ? 1 : 0;
      // Vertical strip
      if (i < 6) modules[i][8] = bit;
      else if (i < 8) modules[i + 1][8] = bit;
      else modules[size - 15 + i][8] = bit;

      // Horizontal strip
      if (i < 8) modules[8][size - 1 - i] = bit;
      else if (i < 9) modules[8][7] = bit;
      else modules[8][14 - i] = bit;
    }
    modules[size - 8][8] = 1;
  }

  function placeData(modules, isFunc, size, codewords) {
    let bitIdx = 0;
    const totalBits = codewords.length * 8;
    let upward = true;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let i = 0; i < size; i++) {
        const r = upward ? size - 1 - i : i;
        for (let k = 0; k < 2; k++) {
          const c = right - k;
          if (!isFunc[r][c]) {
            let bit = 0;
            if (bitIdx < totalBits) {
              const byte = codewords[bitIdx >>> 3];
              bit = (byte >>> (7 - (bitIdx & 7))) & 1;
              bitIdx++;
            }
            modules[r][c] = bit;
          }
        }
      }
      upward = !upward;
    }
  }

  function penaltyScore(grid, size) {
    let score = 0;
    // N1: 5+ consecutive same color in row/col
    for (let r = 0; r < size; r++) {
      let run = 1;
      for (let c = 1; c < size; c++) {
        if (grid[r][c] === grid[r][c - 1]) {
          run++;
          if (run === 5) score += 3;
          else if (run > 5) score += 1;
        } else {
          run = 1;
        }
      }
    }
    for (let c = 0; c < size; c++) {
      let run = 1;
      for (let r = 1; r < size; r++) {
        if (grid[r][c] === grid[r - 1][c]) {
          run++;
          if (run === 5) score += 3;
          else if (run > 5) score += 1;
        } else {
          run = 1;
        }
      }
    }
    // N2: 2x2 blocks
    for (let r = 0; r < size - 1; r++) {
      for (let c = 0; c < size - 1; c++) {
        const v = grid[r][c];
        if (v === grid[r][c + 1] && v === grid[r + 1][c] && v === grid[r + 1][c + 1]) {
          score += 3;
        }
      }
    }
    // N3: finder-like patterns
    const pat1 = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
    const pat2 = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
    for (let r = 0; r < size; r++) {
      for (let c = 0; c <= size - 11; c++) {
        let m1 = true, m2 = true, m3 = true, m4 = true;
        for (let k = 0; k < 11; k++) {
          if (grid[r][c + k] !== pat1[k]) m1 = false;
          if (grid[r][c + k] !== pat2[k]) m2 = false;
          if (grid[c + k][r] !== pat1[k]) m3 = false;
          if (grid[c + k][r] !== pat2[k]) m4 = false;
        }
        if (m1 || m2) score += 40;
        if (m3 || m4) score += 40;
      }
    }
    // N4: dark ratio
    let dark = 0;
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (grid[r][c]) dark++;
      }
    }
    const pct = (dark * 100) / (size * size);
    const k = Math.abs(Math.floor(pct / 5) * 5 - 50) / 5;
    score += k * 10;
    return score;
  }

  /**
   * Encode UTF-8 string into QR boolean matrix.
   * @param {string} text
   * @returns {{ version: number, size: number, modules: number[][] }}
   */
  function encode(text) {
    const utf8 = typeof TextEncoder !== 'undefined'
      ? new TextEncoder().encode(text)
      : Uint8Array.from(Buffer.from(text, 'utf8'));
    const version = chooseVersion(utf8.length);
    const codewords = buildCodewords(utf8, version);
    const { size, modules, isFunc } = createMatrix(version);
    placeData(modules, isFunc, size, codewords);

    let bestMask = 0;
    let bestScore = Infinity;
    let bestGrid = null;

    for (let mask = 0; mask < 8; mask++) {
      const candidate = modules.map((row, r) =>
        row.map((val, c) => (isFunc[r][c] ? val : val ^ (applyMaskFn(mask, r, c) ? 1 : 0)))
      );
      writeFormatInfo(candidate, size, mask);
      const s = penaltyScore(candidate, size);
      if (s < bestScore) {
        bestScore = s;
        bestMask = mask;
        bestGrid = candidate;
      }
    }

    return {
      version,
      size,
      mask: bestMask,
      modules: bestGrid.map(row => Array.from(row))
    };
  }

  /**
   * Render QR code onto an HTMLCanvasElement.
   */
  function renderToCanvas(canvas, text, options = {}) {
    const qr = encode(text);
    const quiet = options.quietZone ?? 4;
    const scale = options.scale ?? 7;
    const fg = options.fg ?? '#18181B';
    const bg = options.bg ?? '#FFFFFF';
    const total = (qr.size + quiet * 2) * scale;

    canvas.width = total;
    canvas.height = total;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, total, total);
    ctx.fillStyle = fg;
    for (let r = 0; r < qr.size; r++) {
      for (let c = 0; c < qr.size; c++) {
        if (qr.modules[r][c]) {
          ctx.fillRect((c + quiet) * scale, (r + quiet) * scale, scale, scale);
        }
      }
    }
    return qr;
  }

  /**
   * Render QR code to an SVG string.
   */
  function renderToSVG(text, options = {}) {
    const qr = encode(text);
    const quiet = options.quietZone ?? 4;
    const total = qr.size + quiet * 2;
    const fg = options.fg ?? '#18181B';
    const bg = options.bg ?? '#FFFFFF';
    let path = '';
    for (let r = 0; r < qr.size; r++) {
      for (let c = 0; c < qr.size; c++) {
        if (qr.modules[r][c]) {
          path += `M${c + quiet},${r + quiet}h1v1h-1z`;
        }
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" role="img" aria-label="Reservation QR Code"><rect width="${total}" height="${total}" fill="${bg}"/><path d="${path}" fill="${fg}"/></svg>`;
  }

  // --- Pure-JS QR Decoder (Finder + Perspective/Affine Grid Sampler + RS Decode) ---

  // Decode 15-bit format string using nearest Hamming distance against valid Level M/L/Q/H patterns
  // Build full 32-entry table for all ECC levels (L=01, M=00, Q=11, H=10)
  const ALL_FORMAT_INFO = [];
  (function initFormatTable() {
    for (let ecc = 0; ecc < 4; ecc++) {
      for (let mask = 0; mask < 8; mask++) {
        const data = (ecc << 3) | mask;
        let rem = data << 10;
        const poly = 0x537;
        for (let i = 14; i >= 10; i--) {
          if ((rem >>> i) & 1) rem ^= poly << (i - 10);
        }
        const bits = ((data << 10) | rem) ^ 0x5412;
        ALL_FORMAT_INFO.push({ bits, ecc, mask });
      }
    }
  })();

  function popcount(x) {
    let c = 0;
    while (x) { x &= x - 1; c++; }
    return c;
  }

  function decodeFormatBits(rawBits) {
    let best = null;
    let bestDist = 16;
    for (const entry of ALL_FORMAT_INFO) {
      const d = popcount(rawBits ^ entry.bits);
      if (d < bestDist) {
        bestDist = d;
        best = entry;
      }
    }
    return bestDist <= 3 ? best : null;
  }

  // RS error correction (Berlekamp-Massey + Chien search + Forney)
  function rsDecode(received, ecLen) {
    const n = received.length;
    const synd = new Uint8Array(ecLen);
    let hasError = false;
    for (let i = 0; i < ecLen; i++) {
      let val = 0;
      const root = GF_EXP[i];
      for (let j = 0; j < n; j++) {
        val = gfMul(val, root) ^ received[j];
      }
      synd[i] = val;
      if (val !== 0) hasError = true;
    }
    if (!hasError) return received.slice(0, n - ecLen);

    // Berlekamp-Massey
    let C = [1];
    let B = [1];
    let L = 0;
    let m = 1;
    let b = 1;
    for (let k = 0; k < ecLen; k++) {
      let d = synd[k];
      for (let i = 1; i <= L; i++) {
        d ^= gfMul(C[i] || 0, synd[k - i]);
      }
      if (d === 0) {
        m++;
      } else {
        const T = C.slice();
        const coef = gfDiv(d, b);
        while (C.length < B.length + m) C.push(0);
        for (let i = 0; i < B.length; i++) {
          C[i + m] ^= gfMul(coef, B[i]);
        }
        if (2 * L <= k) {
          L = k + 1 - L;
          B = T;
          b = d;
          m = 1;
        } else {
          m++;
        }
      }
    }

    if (L > Math.floor(ecLen / 2)) return null;

    // Chien search for error positions
    const errPos = [];
    for (let i = 0; i < n; i++) {
      const xInv = GF_EXP[(255 - (n - 1 - i)) % 255];
      let evalC = 0;
      let pow = 1;
      for (let j = 0; j < C.length; j++) {
        evalC ^= gfMul(C[j], pow);
        pow = gfMul(pow, xInv);
      }
      if (evalC === 0) errPos.push(i);
    }
    if (errPos.length !== L) return null;

    // Error evaluator Omega(x) = S(x)*C(x) mod x^ecLen
    const omega = new Uint8Array(ecLen);
    for (let i = 0; i < ecLen; i++) {
      for (let j = 0; j < C.length && i + j < ecLen; j++) {
        omega[i + j] ^= gfMul(synd[i], C[j]);
      }
    }

    // Formal derivative C'(x)
    const cPrime = [];
    for (let i = 1; i < C.length; i += 2) {
      cPrime[i - 1] = C[i];
    }

    const corrected = received.slice();
    for (const pos of errPos) {
      const xInv = GF_EXP[(255 - (n - 1 - pos)) % 255];
      let num = 0;
      let pow = 1;
      for (let j = 0; j < omega.length; j++) {
        num ^= gfMul(omega[j], pow);
        pow = gfMul(pow, xInv);
      }
      let den = 0;
      let pow2 = 1;
      const xInv2 = gfMul(xInv, xInv);
      for (let j = 0; j < cPrime.length; j += 2) {
        den ^= gfMul(cPrime[j] || 0, pow2);
        pow2 = gfMul(pow2, xInv2);
      }
      if (den === 0) return null;
      const mag = gfDiv(num, den);
      corrected[pos] ^= mag;
    }

    return corrected.slice(0, n - ecLen);
  }

  function decodeMatrix(grid) {
    const size = grid.length;
    if (size < 21 || (size - 17) % 4 !== 0) return null;
    const version = (size - 17) / 4;
    if (version < 1 || version > 10) return null;

    // Read format bits (strip 1 & strip 2)
    let fmt1 = 0;
    for (let i = 0; i < 6; i++) fmt1 = (fmt1 << 1) | grid[i][8];
    fmt1 = (fmt1 << 1) | grid[7][8];
    fmt1 = (fmt1 << 1) | grid[8][8];
    fmt1 = (fmt1 << 1) | grid[8][7];
    for (let i = 5; i >= 0; i--) fmt1 = (fmt1 << 1) | grid[8][i];
    // Reverse bit order because MSB is bit 14 at (0,8)
    let fmt1Rev = 0;
    for (let i = 0; i < 15; i++) fmt1Rev = (fmt1Rev << 1) | ((fmt1 >>> i) & 1);

    let fmt = decodeFormatBits(fmt1Rev);
    if (!fmt) {
      let fmt2 = 0;
      for (let i = 0; i < 8; i++) fmt2 |= (grid[8][size - 1 - i] & 1) << i;
      for (let i = 0; i < 7; i++) fmt2 |= (grid[size - 7 + i][8] & 1) << (8 + i);
      fmt = decodeFormatBits(fmt2);
    }
    if (!fmt || fmt.ecc !== 0) {
      // Currently only Level M (ecc === 0) is encoded by our encoder, or support M if matched
      if (!fmt || !VERSION_M_SPECS[version] || fmt.ecc !== 0) return null;
    }

    const { isFunc } = createMatrix(version);
    const mask = fmt.mask;

    const totalCodewords = VERSION_M_SPECS[version][0];
    const ecLen = VERSION_M_SPECS[version][1];
    const groups = VERSION_M_SPECS[version][2];

    const bits = [];
    let upward = true;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let i = 0; i < size; i++) {
        const r = upward ? size - 1 - i : i;
        for (let k = 0; k < 2; k++) {
          const c = right - k;
          if (!isFunc[r][c]) {
            const unmasked = grid[r][c] ^ (applyMaskFn(mask, r, c) ? 1 : 0);
            bits.push(unmasked);
          }
        }
      }
      upward = !upward;
    }

    if (bits.length < totalCodewords * 8) return null;
    const rawCodewords = new Uint8Array(totalCodewords);
    for (let i = 0; i < totalCodewords; i++) {
      let b = 0;
      for (let j = 0; j < 8; j++) b = (b << 1) | bits[i * 8 + j];
      rawCodewords[i] = b;
    }

    // De-interleave
    const dataBlocks = [];
    const ecBlocks = [];
    for (const [count, len] of groups) {
      for (let i = 0; i < count; i++) {
        dataBlocks.push(new Uint8Array(len));
        ecBlocks.push(new Uint8Array(ecLen));
      }
    }

    let cwIdx = 0;
    const maxDataLen = Math.max(...dataBlocks.map(b => b.length));
    for (let i = 0; i < maxDataLen; i++) {
      for (const b of dataBlocks) {
        if (i < b.length) b[i] = rawCodewords[cwIdx++];
      }
    }
    for (let i = 0; i < ecLen; i++) {
      for (const ec of ecBlocks) {
        ec[i] = rawCodewords[cwIdx++];
      }
    }

    // RS decode each block
    const decodedBytes = [];
    for (let i = 0; i < dataBlocks.length; i++) {
      const full = new Uint8Array(dataBlocks[i].length + ecLen);
      full.set(dataBlocks[i], 0);
      full.set(ecBlocks[i], dataBlocks[i].length);
      const clean = rsDecode(full, ecLen);
      if (!clean) return null;
      for (const byte of clean) decodedBytes.push(byte);
    }

    // Read bit stream (mode + length + byte payload)
    let bitPos = 0;
    const readBits = (n) => {
      if (bitPos + n > decodedBytes.length * 8) return -1;
      let v = 0;
      for (let i = 0; i < n; i++) {
        const b = (decodedBytes[bitPos >>> 3] >>> (7 - (bitPos & 7))) & 1;
        v = (v << 1) | b;
        bitPos++;
      }
      return v;
    };

    const mode = readBits(4);
    if (mode !== 0b0100) return null;
    const lenBits = version <= 9 ? 8 : 16;
    const len = readBits(lenBits);
    if (len < 0 || bitPos + len * 8 > decodedBytes.length * 8) return null;

    const out = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      out[i] = readBits(8);
    }

    return typeof TextDecoder !== 'undefined'
      ? new TextDecoder().decode(out)
      : Buffer.from(out).toString('utf8');
  }

  function findFinderCenters(bin, width, height) {
    const candidates = [];

    const checkRatio = (counts) => {
      const total = counts[0] + counts[1] + counts[2] + counts[3] + counts[4];
      if (total < 7) return false;
      const mod = total / 7;
      const maxVar = mod * 0.65;
      return (
        Math.abs(counts[0] - mod) < maxVar &&
        Math.abs(counts[1] - mod) < maxVar &&
        Math.abs(counts[2] - 3 * mod) < 3 * maxVar &&
        Math.abs(counts[3] - mod) < maxVar &&
        Math.abs(counts[4] - mod) < maxVar
      );
    };

    const crossCheckVertical = (startR, centerC, maxCount, originalTotal) => {
      const c = Math.round(centerC);
      if (c < 0 || c >= width) return NaN;
      const counts = [0, 0, 0, 0, 0];
      let r = Math.round(startR);
      while (r >= 0 && bin[r * width + c]) { counts[2]++; r--; }
      if (r < 0) return NaN;
      while (r >= 0 && !bin[r * width + c] && counts[1] <= maxCount) { counts[1]++; r--; }
      if (r < 0 || counts[1] > maxCount) return NaN;
      while (r >= 0 && bin[r * width + c] && counts[0] <= maxCount) { counts[0]++; r--; }
      if (counts[0] > maxCount) return NaN;

      r = Math.round(startR) + 1;
      while (r < height && bin[r * width + c]) { counts[2]++; r++; }
      if (r >= height) return NaN;
      while (r < height && !bin[r * width + c] && counts[3] <= maxCount) { counts[3]++; r++; }
      if (r >= height || counts[3] > maxCount) return NaN;
      while (r < height && bin[r * width + c] && counts[4] <= maxCount) { counts[4]++; r++; }
      if (counts[4] > maxCount) return NaN;

      const total = counts[0] + counts[1] + counts[2] + counts[3] + counts[4];
      if (5 * Math.abs(total - originalTotal) >= 2 * originalTotal) return NaN;
      if (!checkRatio(counts)) return NaN;
      return r - counts[4] - counts[3] - counts[2] / 2;
    };

    const crossCheckHorizontal = (centerR, startC, maxCount, originalTotal) => {
      const r = Math.round(centerR);
      if (r < 0 || r >= height) return NaN;
      const counts = [0, 0, 0, 0, 0];
      let c = Math.round(startC);
      while (c >= 0 && bin[r * width + c]) { counts[2]++; c--; }
      if (c < 0) return NaN;
      while (c >= 0 && !bin[r * width + c] && counts[1] <= maxCount) { counts[1]++; c--; }
      if (c < 0 || counts[1] > maxCount) return NaN;
      while (c >= 0 && bin[r * width + c] && counts[0] <= maxCount) { counts[0]++; c--; }
      if (counts[0] > maxCount) return NaN;

      c = Math.round(startC) + 1;
      while (c < width && bin[r * width + c]) { counts[2]++; c++; }
      if (c >= width) return NaN;
      while (c < width && !bin[r * width + c] && counts[3] <= maxCount) { counts[3]++; c++; }
      if (c >= width || counts[3] > maxCount) return NaN;
      while (c < width && bin[r * width + c] && counts[4] <= maxCount) { counts[4]++; c++; }
      if (counts[4] > maxCount) return NaN;

      const total = counts[0] + counts[1] + counts[2] + counts[3] + counts[4];
      if (5 * Math.abs(total - originalTotal) >= originalTotal) return NaN;
      if (!checkRatio(counts)) return NaN;
      return c - counts[4] - counts[3] - counts[2] / 2;
    };

    const rowStep = Math.max(1, Math.floor(height / 160));
    for (let r = 0; r < height; r += rowStep) {
      let state = 0;
      const counts = [0, 0, 0, 0, 0];
      for (let c = 0; c < width; c++) {
        const dark = bin[r * width + c] === 1;
        if (dark) {
          if ((state & 1) === 1) state++;
          counts[state]++;
        } else {
          if ((state & 1) === 0) {
            if (state === 4) {
              if (checkRatio(counts)) {
                const total = counts[0] + counts[1] + counts[2] + counts[3] + counts[4];
                const estC = c - counts[4] - counts[3] - counts[2] / 2;
                const estR = crossCheckVertical(r, estC, counts[2], total);
                if (!Number.isNaN(estR)) {
                  const refC = crossCheckHorizontal(estR, estC, counts[2], total);
                  if (!Number.isNaN(refC)) {
                    const modSize = total / 7;
                    let merged = false;
                    for (const pt of candidates) {
                      if (Math.hypot(pt.x - refC, pt.y - estR) < 10) {
                        pt.x = (pt.x * pt.count + refC) / (pt.count + 1);
                        pt.y = (pt.y * pt.count + estR) / (pt.count + 1);
                        pt.mod = (pt.mod * pt.count + modSize) / (pt.count + 1);
                        pt.count++;
                        merged = true;
                        break;
                      }
                    }
                    if (!merged) {
                      candidates.push({ x: refC, y: estR, mod: modSize, count: 1 });
                    }
                  }
                }
              }
              counts[0] = counts[2];
              counts[1] = counts[3];
              counts[2] = counts[4];
              counts[3] = 1;
              counts[4] = 0;
              state = 3;
            } else {
              state++;
              counts[state]++;
            }
          } else {
            counts[state]++;
          }
        }
      }
    }

    candidates.sort((a, b) => b.count - a.count);
    return candidates;
  }

  /**
   * Decode QR code from raw RGBA pixel array.
   * @param {Uint8ClampedArray|Uint8Array} rgba
   * @param {number} width
   * @param {number} height
   * @returns {string|null}
   */
  function decodeImageData(rgba, width, height) {
    const lum = new Uint8Array(width * height);
    let minL = 255;
    let maxL = 0;
    for (let i = 0, p = 0; i < lum.length; i++, p += 4) {
      const l = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
      lum[i] = l;
      if (l < minL) minL = l;
      if (l > maxL) maxL = l;
    }
    if (maxL - minL < 20) return null;

    const thresh = (minL + maxL) >> 1;
    const bin = new Uint8Array(width * height);
    for (let i = 0; i < lum.length; i++) {
      bin[i] = lum[i] < thresh ? 1 : 0;
    }

    const finders = findFinderCenters(bin, width, height);
    if (finders.length < 3) return null;

    // Take top 3 finders and orient them as TL, TR, BL
    const pts = finders.slice(0, 3);
    const d01 = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    const d12 = Math.hypot(pts[1].x - pts[2].x, pts[1].y - pts[2].y);
    const d02 = Math.hypot(pts[0].x - pts[2].x, pts[0].y - pts[2].y);

    let tl, a, b;
    if (d12 >= d01 && d12 >= d02) { tl = pts[0]; a = pts[1]; b = pts[2]; }
    else if (d02 >= d01 && d02 >= d12) { tl = pts[1]; a = pts[0]; b = pts[2]; }
    else { tl = pts[2]; a = pts[0]; b = pts[1]; }

    // Cross product (a - tl) x (b - tl) > 0 means a is TR and b is BL in screen coords (y down)
    const cross = (a.x - tl.x) * (b.y - tl.y) - (a.y - tl.y) * (b.x - tl.x);
    const tr = cross > 0 ? a : b;
    const bl = cross > 0 ? b : a;

    const avgMod = (tl.mod + tr.mod + bl.mod) / 3;
    const distTop = Math.hypot(tr.x - tl.x, tr.y - tl.y);
    const distLeft = Math.hypot(bl.x - tl.x, bl.y - tl.y);
    const estSizeRaw = ((distTop + distLeft) / 2) / avgMod + 7;
    const estVersion = Math.max(1, Math.min(10, Math.round((estSizeRaw - 17) / 4)));

    // Try estimated version and +/-1 neighbor in case of slight scaling jitter
    for (const v of [estVersion, estVersion - 1, estVersion + 1]) {
      if (v < 1 || v > 10) continue;
      const size = 17 + 4 * v;
      const span = size - 7;
      // Affine mapping from module coordinates (c, r) to image pixels:
      // P(c, r) = tl + ((c - 3.5)/span) * (tr - tl) + ((r - 3.5)/span) * (bl - tl)
      const ux = (tr.x - tl.x) / span;
      const uy = (tr.y - tl.y) / span;
      const vx = (bl.x - tl.x) / span;
      const vy = (bl.y - tl.y) / span;

      const grid = Array.from({ length: size }, () => new Uint8Array(size));
      for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
          const dc = c - 3.5;
          const dr = r - 3.5;
          const px = Math.round(tl.x + dc * ux + dr * vx);
          const py = Math.round(tl.y + dc * uy + dr * vy);
          if (px >= 0 && px < width && py >= 0 && py < height) {
            grid[r][c] = bin[py * width + px];
          }
        }
      }

      const decoded = decodeMatrix(grid);
      if (decoded !== null) return decoded;
    }

    return null;
  }

  /**
   * Decode QR code from HTMLCanvasElement, ImageBitmap, or HTMLImageElement.
   */
  async function decodeSource(source) {
    if (typeof window !== 'undefined' && 'BarcodeDetector' in window) {
      try {
        const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
        const results = await detector.detect(source);
        if (results && results.length > 0 && results[0].rawValue) {
          return results[0].rawValue;
        }
      } catch (_) {
        // Fall back to pure-JS decoder
      }
    }

    if (typeof document === 'undefined') return null;
    const canvas = document.createElement('canvas');
    const w = source.videoWidth || source.naturalWidth || source.width;
    const h = source.videoHeight || source.naturalHeight || source.height;
    if (!w || !h) return null;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(source, 0, 0, w, h);
    const imgData = ctx.getImageData(0, 0, w, h);
    return decodeImageData(imgData.data, w, h);
  }

  const api = {
    encode,
    renderToCanvas,
    renderToSVG,
    decodeImageData,
    decodeMatrix,
    decodeSource
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    global.QRCodec = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
