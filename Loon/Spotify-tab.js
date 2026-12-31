// Spotify: remove the bottom-bar Create button.
// The tab layout is driven by the remote-config assigned value
// ios-feature-navigation/tab_configuration (enum, e.g. "CreateRight").
// Clearing that enum reverts to the classic three-tab layout
// (Home / Search / Your Library). Only an existing entry is modified;
// nothing is injected when the server no longer sends the flag
// (newer clients control the button via Settings > Content and display).
(() => {
  const args = {};
  if (typeof $argument === "object" && $argument) {
    Object.assign(args, $argument);
  } else {
    for (const part of String(typeof $argument === "string" ? $argument : "").split("&")) {
      const at = part.indexOf("=");
      if (at < 1) continue;
      try { args[part.slice(0, at)] = decodeURIComponent(part.slice(at + 1)).replace(/^"|"$/g, ""); } catch (_) { /* Keep defaults. */ }
    }
  }
  const remove = args.RemoveCreateTab !== false && args.RemoveCreateTab !== "false" &&
    args.tab !== false && args.tab !== "false";
  if (!remove) { $done({}); return; }

  const path = String($request.url || "")
    .replace(/^https?:\/\/[^/]+/i, "")
    .split(/[?#]/)[0]
    .replace(/\/+$/, "");
  // Field-number path from the response root down to Configuration.
  const PATHS = {
    "/bootstrap/v1/bootstrap": [2, 1, 1, 1, 1, 1],
    "/user-customization-service/v1/customize": [1, 1, 1],
    "/remote-config-resolver/v3/configuration": [1],
  };
  const route = PATHS[path];
  if (!route) { $done({}); return; }

  function toBytes(value) {
    if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    throw new Error("unsupported body");
  }
  function join(parts) {
    const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
    let offset = 0;
    for (const part of parts) { out.set(part, offset); offset += part.length; }
    return out;
  }
  function varint(value) {
    const out = [];
    let v = value;
    do { const b = v % 128; v = Math.floor(v / 128); out.push(b | (v ? 128 : 0)); } while (v);
    return new Uint8Array(out);
  }
  const blob = (n, value) => join([varint(n * 8 + 2), varint(value.length), value]);

  // Split a protobuf message into raw fields, preserving untouched bytes.
  function fields(bytes) {
    const out = [];
    let offset = 0;
    const readVarint = () => {
      let result = 0, shift = 0;
      for (;;) {
        if (offset >= bytes.length) throw new Error("truncated varint");
        const b = bytes[offset++];
        result += (b & 127) * 2 ** shift;
        if (!(b & 128)) return result;
        shift += 7;
        if (shift > 63) throw new Error("varint too long");
      }
    };
    while (offset < bytes.length) {
      const start = offset;
      const tag = readVarint();
      const id = Math.floor(tag / 8), wire = tag % 8;
      let data = null;
      if (wire === 0) readVarint();
      else if (wire === 1) offset += 8;
      else if (wire === 5) offset += 4;
      else if (wire === 2) {
        const length = readVarint();
        if (offset + length > bytes.length) throw new Error("truncated field");
        data = bytes.subarray(offset, offset + length);
        offset += length;
      } else throw new Error("unsupported wire type " + wire);
      if (offset > bytes.length) throw new Error("truncated field");
      out.push({ id, wire, data, raw: bytes.subarray(start, offset) });
    }
    return out;
  }

  function text(bytes) {
    let out = "";
    for (const b of bytes) out += String.fromCharCode(b);
    return out;
  }

  // At the Configuration level: clear tab_configuration's enum value.
  let changed = false;
  function patchConfiguration(bytes) {
    return join(fields(bytes).map((field) => {
      if (field.id !== 3 || field.wire !== 2) return field.raw;
      const assigned = fields(field.data);
      const property = assigned.find((f) => f.id === 1 && f.wire === 2);
      if (!property) return field.raw;
      let scope = "", name = "";
      for (const f of fields(property.data)) {
        if (f.wire !== 2) continue;
        if (f.id === 1) scope = text(f.data);
        if (f.id === 2) name = text(f.data);
      }
      if (scope !== "ios-feature-navigation" || name !== "tab_configuration") return field.raw;
      changed = true;
      const kept = assigned.filter((f) => f.id < 3 || f.id > 5).map((f) => f.raw);
      // EnumValue { value: "" }
      return blob(3, join(kept.concat([blob(5, blob(1, new Uint8Array(0)))])));
    }));
  }

  function descend(bytes, depth) {
    if (depth === route.length) return patchConfiguration(bytes);
    return join(fields(bytes).map((field) =>
      field.id === route[depth] && field.wire === 2
        ? blob(field.id, descend(field.data, depth + 1))
        : field.raw));
  }

  try {
    const body = descend(toBytes($response.body), 0);
    if (!changed) {
      console.log("spotify-tab: tab_configuration absent, passthrough");
      $done({});
    } else {
      console.log("spotify-tab: bottom-bar Create button removed");
      $done({ body });
    }
  } catch (error) {
    console.log("spotify-tab: " + (error.message || error) + ", passthrough");
    $done({});
  }
})();
