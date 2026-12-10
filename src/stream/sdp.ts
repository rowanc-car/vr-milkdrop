/**
 * SDP munging for "Stream from PC".
 *
 * Browsers send video with the first codec listed on the m=video line. Putting H264 first lets the
 * PC's graphics card encode the screen (VP8/VP9 are usually encoded in software, which struggles
 * with 1080p60), and the Quest decodes H264 in hardware too.
 */

/**
 * Moves the named codec's payload types to the front of every m=video line, each followed by its
 * retransmission (rtx) payloads, keeping everything else in its original order. An unknown codec
 * or an SDP without video comes back unchanged.
 */
export function preferCodec(sdp: string, codec: string): string {
  const eol = sdp.includes('\r\n') ? '\r\n' : '\n';
  const lines = sdp.split(eol);
  const want = codec.toLowerCase();

  // Each media section runs from its m= line to the next one.
  const starts = lines.flatMap((line, i) => (line.startsWith('m=') ? [i] : []));
  for (let s = 0; s < starts.length; s++) {
    const mIndex = starts[s];
    if (!lines[mIndex].startsWith('m=video ')) continue;
    const section = lines.slice(mIndex + 1, starts[s + 1] ?? lines.length);
    lines[mIndex] = reorderMLine(lines[mIndex], section, want);
  }
  return lines.join(eol);
}

function reorderMLine(mLine: string, section: string[], want: string): string {
  // m=video <port> <proto> <pt> <pt> ...
  const parts = mLine.split(' ');
  if (parts.length < 4) return mLine;
  const head = parts.slice(0, 3);
  const payloads = parts.slice(3);

  const names = new Map<string, string>(); // pt -> codec name, lower case
  const rtxFor = new Map<string, string>(); // rtx pt -> pt it repairs
  for (const line of section) {
    const rtpmap = /^a=rtpmap:(\d+) ([^/\s]+)\//.exec(line);
    if (rtpmap) names.set(rtpmap[1], rtpmap[2].toLowerCase());
    const apt = /^a=fmtp:(\d+) .*\bapt=(\d+)/.exec(line);
    if (apt) rtxFor.set(apt[1], apt[2]);
  }

  const preferred = payloads.filter((pt) => names.get(pt) === want);
  if (preferred.length === 0) return mLine;

  const front: string[] = [];
  for (const pt of preferred) {
    front.push(pt);
    for (const other of payloads) {
      if (names.get(other) === 'rtx' && rtxFor.get(other) === pt) front.push(other);
    }
  }
  const rest = payloads.filter((pt) => !front.includes(pt));
  return [...head, ...front, ...rest].join(' ');
}
