(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.BRCodec = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const DEFAULT_SEED = "gwent-br-v1";

  function _tables(seed) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < seed.length; i++) {
      h ^= seed.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    const rnd = () => {
      h = (h + 0x6d2b79f5) >>> 0;
      let t = h;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const perm = new Uint16Array(16384);
    for (let i = 0; i < 16384; i++) perm[i] = i;
    for (let i = 16383; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      const t = perm[i];
      perm[i] = perm[j];
      perm[j] = t;
    }
    const inv = new Uint16Array(16384);
    for (let i = 0; i < 16384; i++) inv[perm[i]] = i;
    const ks = (n) => {
      const o = new Uint8Array(n);
      for (let i = 0; i < n; i++) o[i] = Math.floor(rnd() * 256);
      return o;
    };
    return { perm, inv, ks };
  }

  function decodeToBytes(str, seed) {
    str = String(str).replace(/\s+/g, "");
    if (str.length < 2) throw new Error("codec: too short");
    const pad = str.charCodeAt(0) - 0x3041;
    const sum0 = str.charCodeAt(1) - 0x30a1;
    if (pad < 0 || pad > 13 || sum0 < 0 || sum0 > 85) throw new Error("codec: bad header");
    const t = _tables(seed || DEFAULT_SEED);
    const totalBits = (str.length - 2) * 14 - pad;
    if (totalBits < 0 || totalBits % 8) throw new Error("codec: bad length");
    const n = totalBits / 8;
    const raw = new Uint8Array(n);
    let acc = 0, nbits = 0, oi = 0, sum = 0;
    for (let i = 2; i < str.length; i++) {
      const c = str.charCodeAt(i) - 0x4e00;
      if (c < 0 || c >= 16384) throw new Error("codec: bad symbol");
      acc = (acc << 14) | t.inv[c];
      nbits += 14;
      while (nbits >= 8 && oi < n) {
        nbits -= 8;
        const b = (acc >>> nbits) & 255;
        acc &= (1 << nbits) - 1;
        raw[oi++] = b;
        sum = (sum * 31 + b) % 86;
      }
    }
    if (sum !== sum0) throw new Error("codec: checksum mismatch");
    const ks = t.ks(n);
    for (let i = 0; i < n; i++) raw[i] ^= ks[i];
    return raw;
  }

  function encodeBytes(bytes, seed) {
    const t = _tables(seed || DEFAULT_SEED);
    const ks = t.ks(bytes.length);
    const out = [];
    let acc = 0, nbits = 0, sum = 0;
    for (let i = 0; i < bytes.length; i++) {
      const b = (bytes[i] ^ ks[i]) & 255;
      sum = (sum * 31 + b) % 86;
      acc = (acc << 8) | b;
      nbits += 8;
      while (nbits >= 14) {
        nbits -= 14;
        out.push(0x4e00 + t.perm[(acc >>> nbits) & 16383]);
        acc &= (1 << nbits) - 1;
      }
    }
    let pad = 0;
    if (nbits > 0) {
      pad = 14 - nbits;
      out.push(0x4e00 + t.perm[(acc << pad) & 16383]);
    }
    let s = String.fromCharCode(0x3041 + pad, 0x30a1 + sum);
    for (let i = 0; i < out.length; i += 8192)
      s += String.fromCharCode.apply(null, out.slice(i, i + 8192));
    return s;
  }

  const encodeText = (text, seed) => encodeBytes(new TextEncoder().encode(String(text)), seed);
  const decodeText = (str, seed) => new TextDecoder().decode(decodeToBytes(str, seed));

  const decoderSource = () =>
    "const DEFAULT_SEED=" + JSON.stringify(DEFAULT_SEED) + ";\n" + _tables + "\n" + decodeToBytes + "\n";

  const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  function randomBytes(n) {
    const a = new Uint8Array(n);
    if (typeof crypto !== "undefined" && crypto.getRandomValues) crypto.getRandomValues(a);
    else require("crypto").webcrypto.getRandomValues(a);
    return a;
  }
  const randomString = (n) => Array.from(randomBytes(n), (b) => CROCKFORD[b & 31]).join("");
  const newReportId = () => Array.from(randomBytes(6), (b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
  const newPassword = () => randomString(20).replace(/(.{4})(?=.)/g, "$1-");
  const prettyId = (id) => String(id).replace(/^(.{4})(.{4})(.{4})$/, "$1-$2-$3");
  const fmt = (s, ...args) => { let i = 0; return String(s).replace(/%s/g, () => (i < args.length ? args[i++] : "%s")); };

  return {
    DEFAULT_SEED, encodeBytes, decodeToBytes, encodeText, decodeText, decoderSource,
    newReportId, newPassword, prettyId, randomBytes, randomString, fmt,
  };
});
