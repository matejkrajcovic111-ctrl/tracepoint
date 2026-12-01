// Reads the LAYER table of an ASCII DXF: name (2), colour (62, negative = off), true colour (420),
// linetype (6), lineweight (370). Everything else in the file is ignored.

export function readDxfLayers(text) {
  if (text.startsWith('AutoCAD Binary DXF')) throw new Error('This is a binary DXF. Save it as an ASCII DXF and try again.');
  const lines = text.split(/\r?\n/);
  const layers = [];
  let inLayerTable = false;
  let cur = null;
  const finish = () => {
    if (cur && cur.name !== undefined) {
      layers.push({
        name: cur.name, color: Math.abs(cur.color ?? 7) || 7, trueColor: cur.trueColor ?? null,
        linetype: cur.linetype || 'CONTINUOUS', lineweight: cur.lineweight ?? -3, off: (cur.color ?? 7) < 0,
      });
    }
    cur = null;
  };
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number(lines[i].trim());
    const value = lines[i + 1].trim();
    if (code === 0) {
      if (inLayerTable) finish();
      if (value === 'ENDTAB' || value === 'ENDSEC') { inLayerTable = false; continue; }
      if (value === 'TABLE') {
        // The table's name follows as group 2.
        if (Number(lines[i + 2]?.trim()) === 2 && lines[i + 3]?.trim() === 'LAYER') { inLayerTable = true; i += 2; }
        continue;
      }
      if (inLayerTable && value === 'LAYER') cur = {};
      continue;
    }
    if (!cur) continue;
    if (code === 2) cur.name = lines[i + 1].replace(/^\s+|\s+$/g, '');
    else if (code === 62) cur.color = Number(value);
    else if (code === 420) cur.trueColor = Number(value) & 0xffffff;
    else if (code === 6) cur.linetype = value;
    else if (code === 370) cur.lineweight = Number(value);
  }
  return layers;
}

/**
 * The text of an uploaded DXF. AutoCAD 2007 (AC1021) and later write UTF-8; older versions write the code page of
 * $DWGCODEPAGE (ANSI_1250 for Central Europe). A file that is valid UTF-8 is read as such either way.
 */
export function decodeDxf(buf) {
  const head = buf.subarray(0, 65536).toString('latin1');
  const ver = head.match(/\$ACADVER\s*\r?\n\s*1\s*\r?\n\s*AC(\d{4})/);
  if (ver && Number(ver[1]) >= 1021) return buf.toString('utf8');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch { /* not UTF-8: an older DXF in its code page */ }
  const cp = head.match(/\$DWGCODEPAGE\s*\r?\n\s*3\s*\r?\n\s*ANSI_(\d{3,4})/i);
  const label = cp && /^(125\d|874)$/.test(cp[1]) ? `windows-${cp[1]}` : 'windows-1250';
  try {
    return new TextDecoder(label).decode(buf);
  } catch {
    return new TextDecoder('windows-1250').decode(buf);
  }
}
