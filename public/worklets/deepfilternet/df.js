/**
 * df.js - ESM wasm-bindgen glue for DeepFilterNet3 (AudioWorklet-safe)
 * Includes minimal AudioWorkletGlobalScope shims for TextDecoder, TextEncoder, URL, and crypto.
 */

if (!("self" in globalThis)) {
  Object.defineProperty(globalThis, "self", { configurable: true, value: globalThis });
}
if (!("location" in globalThis)) {
  Object.defineProperty(globalThis, "location", {
    configurable: true,
    value: { href: "https://audio-worklet.local/audio-worklet-processor.js" },
  });
}
if (!("TextDecoder" in globalThis)) {
  class AudioWorkletTextDecoder {
    constructor(label = "utf-8") {
      this.encoding = String(label || "utf-8").toLowerCase();
    }
    decode(input) {
      const bytes = this.toBytes(input);
      if (this.encoding === "utf-16le" || this.encoding === "utf-16") {
        return this.decodeUtf16Le(bytes);
      }
      return this.decodeUtf8(bytes);
    }
    toBytes(input) {
      if (input === void 0) return new Uint8Array();
      if (ArrayBuffer.isView(input)) {
        return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
      }
      return new Uint8Array(input);
    }
    decodeUtf16Le(bytes) {
      const codeUnits = [];
      for (let i = 0; i + 1 < bytes.length; i += 2) {
        codeUnits.push(bytes[i] | (bytes[i + 1] << 8));
      }
      return String.fromCharCode(...codeUnits);
    }
    decodeUtf8(bytes) {
      const codePoints = [];
      for (let i = 0; i < bytes.length;) {
        const first = bytes[i++];
        if (first < 128) {
          codePoints.push(first);
          continue;
        }
        if ((first & 224) === 192 && i < bytes.length) {
          codePoints.push(((first & 31) << 6) | (bytes[i++] & 63));
          continue;
        }
        if ((first & 240) === 224 && i + 1 < bytes.length) {
          codePoints.push(((first & 15) << 12) | ((bytes[i++] & 63) << 6) | (bytes[i++] & 63));
          continue;
        }
        if ((first & 248) === 240 && i + 2 < bytes.length) {
          codePoints.push(
            ((first & 7) << 18) |
              ((bytes[i++] & 63) << 12) |
              ((bytes[i++] & 63) << 6) |
              (bytes[i++] & 63),
          );
          continue;
        }
        codePoints.push(65533);
      }
      return String.fromCodePoint(...codePoints);
    }
  }
  Object.defineProperty(globalThis, "TextDecoder", {
    configurable: true,
    value: AudioWorkletTextDecoder,
  });
}
if (!("TextEncoder" in globalThis)) {
  class AudioWorkletTextEncoder {
    constructor() {
      this.encoding = "utf-8";
    }
    encode(input = "") {
      const bytes = [];
      for (const char of input) {
        const code = char.codePointAt(0) ?? 0;
        if (code < 128) bytes.push(code);
        else if (code < 2048) bytes.push(192 | (code >> 6), 128 | (code & 63));
        else if (code < 65536) {
          bytes.push(224 | (code >> 12), 128 | ((code >> 6) & 63), 128 | (code & 63));
        } else {
          bytes.push(
            240 | (code >> 18),
            128 | ((code >> 12) & 63),
            128 | ((code >> 6) & 63),
            128 | (code & 63),
          );
        }
      }
      return Uint8Array.from(bytes);
    }
    encodeInto(str, dst) {
      const enc = this.encode(str);
      dst.set(enc);
      return { read: str.length, written: enc.length };
    }
  }
  Object.defineProperty(globalThis, "TextEncoder", {
    configurable: true,
    value: AudioWorkletTextEncoder,
  });
}
if (!("URL" in globalThis)) {
  class AudioWorkletURL {
    constructor(url, base) {
      if (base !== void 0 && url === ".") {
        const lastSlash = base.lastIndexOf("/");
        this.href = lastSlash >= 0 ? base.slice(0, lastSlash + 1) : base;
        return;
      }
      this.href = url;
    }
    toString() {
      return this.href;
    }
  }
  Object.defineProperty(globalThis, "URL", {
    configurable: true,
    value: AudioWorkletURL,
  });
}
if (!("crypto" in globalThis)) {
  Object.defineProperty(globalThis, "crypto", {
    configurable: true,
    value: {
      getRandomValues(array) {
        if (array) {
          const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
          for (let i = 0; i < bytes.length; i++) {
            bytes[i] = Math.floor(Math.random() * 256);
          }
        }
        return array;
      },
    },
  });
}

let wasm;
let cachedFloat32ArrayMemory0 = null;
let cachedUint8ArrayMemory0 = null;
let WASM_VECTOR_LEN = 0;

function getFloat32ArrayMemory0() {
  if (cachedFloat32ArrayMemory0 === null || cachedFloat32ArrayMemory0.byteLength === 0) {
    cachedFloat32ArrayMemory0 = new Float32Array(wasm.memory.buffer);
  }
  return cachedFloat32ArrayMemory0;
}

function getUint8ArrayMemory0() {
  if (cachedUint8ArrayMemory0 === null || cachedUint8ArrayMemory0.byteLength === 0) {
    cachedUint8ArrayMemory0 = new Uint8Array(wasm.memory.buffer);
  }
  return cachedUint8ArrayMemory0;
}

function getArrayF32FromWasm0(ptr, len) {
  ptr = ptr >>> 0;
  return getFloat32ArrayMemory0().subarray(ptr / 4, ptr / 4 + len);
}

function getArrayU8FromWasm0(ptr, len) {
  ptr = ptr >>> 0;
  return getUint8ArrayMemory0().subarray(ptr / 1, ptr / 1 + len);
}

let cachedTextDecoder = new TextDecoder("utf-8", { ignoreBOM: true, fatal: true });
cachedTextDecoder.decode();
const MAX_SAFARI_DECODE_BYTES = 2146435072;
let numBytesDecoded = 0;

function decodeText(ptr, len) {
  numBytesDecoded += len;
  if (numBytesDecoded >= MAX_SAFARI_DECODE_BYTES) {
    cachedTextDecoder = new TextDecoder("utf-8", { ignoreBOM: true, fatal: true });
    cachedTextDecoder.decode();
    numBytesDecoded = len;
  }
  return cachedTextDecoder.decode(getUint8ArrayMemory0().subarray(ptr, ptr + len));
}

function getStringFromWasm0(ptr, len) {
  ptr = ptr >>> 0;
  return decodeText(ptr, len);
}

function addToExternrefTable0(obj) {
  const idx = wasm.__externref_table_alloc_command_export();
  wasm.__wbindgen_externrefs.set(idx, obj);
  return idx;
}

function handleError(f, args) {
  try {
    return f.apply(this, args);
  } catch (e) {
    const idx = addToExternrefTable0(e);
    wasm.__wbindgen_exn_store_command_export(idx);
  }
}

function passArray8ToWasm0(arg, malloc) {
  const ptr = malloc(arg.length * 1, 1) >>> 0;
  getUint8ArrayMemory0().set(arg, ptr / 1);
  WASM_VECTOR_LEN = arg.length;
  return ptr;
}

function passArrayF32ToWasm0(arg, malloc) {
  const ptr = malloc(arg.length * 4, 4) >>> 0;
  getFloat32ArrayMemory0().set(arg, ptr / 4);
  WASM_VECTOR_LEN = arg.length;
  return ptr;
}

function __wbg_get_imports() {
  return {
    __proto__: null,
    "./df_bg.js": {
      __proto__: null,
      __wbg___wbindgen_throw_6b64449b9b9ed33c: function (arg0, arg1) {
        throw new Error(getStringFromWasm0(arg0, arg1));
      },
      __wbg_getRandomValues_cc7f052a444bb2ce: function () {
        return handleError(function (arg0, arg1) {
          globalThis.crypto.getRandomValues(getArrayU8FromWasm0(arg0, arg1));
        }, arguments);
      },
      __wbg_new_from_slice_b6858b485924da4e: function (arg0, arg1) {
        return new Float32Array(getArrayF32FromWasm0(arg0, arg1));
      },
      __wbindgen_init_externref_table: function () {
        const table = wasm.__wbindgen_externrefs;
        const offset = table.grow(4);
        table.set(0, void 0);
        table.set(offset + 0, void 0);
        table.set(offset + 1, null);
        table.set(offset + 2, true);
        table.set(offset + 3, false);
      },
    },
  };
}

function __wbg_finalize_init(instance) {
  wasm = instance.exports;
  cachedFloat32ArrayMemory0 = null;
  cachedUint8ArrayMemory0 = null;
  wasm.__wbindgen_start();
  return wasm;
}

export function initSync(module) {
  if (wasm !== void 0) return wasm;
  if (module !== void 0 && Object.getPrototypeOf(module) === Object.prototype) {
    ({ module } = module);
  }
  const imports = __wbg_get_imports();
  if (!(module instanceof WebAssembly.Module)) {
    module = new WebAssembly.Module(module);
  }
  return __wbg_finalize_init(new WebAssembly.Instance(module, imports));
}

export function df_create(modelBytes, attenLim) {
  const ptr0 = passArray8ToWasm0(modelBytes, wasm.__wbindgen_malloc_command_export);
  const len0 = WASM_VECTOR_LEN;
  return wasm.df_create(ptr0, len0, attenLim) >>> 0;
}

export function df_get_frame_length(st) {
  return wasm.df_get_frame_length(st) >>> 0;
}

export function df_process_frame(st, input) {
  const ptr0 = passArrayF32ToWasm0(input, wasm.__wbindgen_malloc_command_export);
  const len0 = WASM_VECTOR_LEN;
  return wasm.df_process_frame(st, ptr0, len0);
}

export function df_set_atten_lim(st, limDb) {
  if (typeof wasm?.df_set_atten_lim === "function") {
    wasm.df_set_atten_lim(st, limDb);
  }
}

export function df_free(st) {
  if (st && typeof wasm?.__wbg_dfstate_free === "function") {
    try {
      wasm.__wbg_dfstate_free(st >>> 0, 0);
    } catch {}
  }
}
