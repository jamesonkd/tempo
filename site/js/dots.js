// Drifting halftone dots, modelled on the loading animation in Google's Gemini app. The light's
// path is a 5 second loop, kept as snapshots of a 10 x 10 grid (one digit each, 0 dark to 9
// bright) and smoothed between them.
const SIDE = 64;  // the 10 x 10 snapshots are smoothed up to this before drawing

// A smooth curve through four points; u runs from the second (0) to the third (1).
const curve = (a, b, c, d, u) =>
  b + 0.5 * u * (c - a + u * (2 * a - 5 * b + 4 * c - d + u * (3 * (b - c) + d - a)));

// For each of the SIDE output positions: the four snapshot cells around it and how far along.
const STEPS = Array.from({ length: SIDE }, (_, i) => {
  const at = ((i + 0.5) / SIDE) * 10 - 0.5, base = Math.floor(at);
  return [...[-1, 0, 1, 2].map((k) => Math.max(0, Math.min(9, base + k))), at - base];
});

export function dots(canvas, strength = 1) {
  const TIMES = [228,428,628,845,1061,1278,1478,1694,1895,2095,2295,2512,2728,2944,3146,3361,3562,3762,3978,4178,4395,4611,4812,5012];
  const LIGHT = "100001244300000013340000000134100000001310000000032000000001300000000131000000003210000000332100000151000000003000000000400000000051000000006100000000731000000074210000007642100000776421000068764210008421000000610000000071000000008310000000852100000086421000007864210000588642100047886421002689875310787510000084210000008521000000774210000068642100004886421000278864210015888642100368876421013689875338985100005863100000486421000038864210001788642100158886421003688864210146888643002468886500013689981578853112288742100017875310000588753211036888642201368886430023688865000246888700012468890000014689012488643605788531120368875312013688753400236887560012478878000124788900001246890000012469000000124600013666560123665424001356653500013566560000135667000001356700000013560000000135000000001300000000014444466555422234443421111233341000012334000000123300000001220000000011000000000000000000000000000000678889987698766642119753321000853211000053100000002100000000100000000000000000000000000000000000000024455579986888887422898876310098764310009753210000642100000041000000001000000000000000000000000000000111113576235677886646898874336888875212888764210198643110018421100000621000000031000000001000000000000000123201223358881245678878235788875645788864267888753214986542100296321100017421000000632100000000000000110000112477001123589900134589891235788879347888864858888653268887543113986432100197642210010000000000000000023400000124670000124788001234789801356788881468888758478888743778887652159998754214000000000000000000010000000012000000013300000123530001124564002235666502456666561456666546356777654600000000000000000000000000000000000000000000000010010000012112111112321332223333344444443324444444430000000000000000000011100000002210000000442100000056431100006764321000777654211087777642108787641110320000000033210000005542100000776311000088742110009887543100988887521086788864207457888530756887421086210000007753210000888642100098875320008888644200867887642074688886315236778751311356887242346875309964320000988753100088887531007578876310536888852032357887522113457873100123688400001147851001257873689875210065788742104346886421212578864110136788630001346885000011368700000024770000001368000002478623799863101135787532111247875400013578750001234786000001247800000002580000000138000000002800000023580024567532000124665400000246660000012466000000025700000001260000000015000000000400000000030000000125";
  const gl = canvas.getContext("webgl", { antialias: false });
  if (!gl) return null;
  const shader = (type, source) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, source);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  const program = gl.createProgram();
  gl.attachShader(program, shader(gl.VERTEX_SHADER, "attribute vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }"));
  gl.attachShader(program, shader(gl.FRAGMENT_SHADER, `precision highp float;
    uniform sampler2D light; uniform vec2 size; uniform float scale, strength;
    const vec2 A = vec2(10.09, -2.89), B = vec2(7.55, 7.29);  // the dot lattice, in CSS pixels
    float spot(vec2 p) {
      float det = A.x * B.y - A.y * B.x;
      vec2 c = floor(vec2(p.x * B.y - p.y * B.x, A.x * p.y - A.y * p.x) / det);
      float d = 100.0;
      for (int i = 0; i < 2; i++) for (int j = 0; j < 2; j++)
        d = min(d, distance(p, (c.x + float(i)) * A + (c.y + float(j)) * B));
      return smoothstep(3.5, 1.8, d);
    }
    void main() {
      vec2 px = vec2(gl_FragCoord.x, size.y - gl_FragCoord.y), p = px / scale;
      float v = texture2D(light, px / size).r * strength;
      vec3 d = vec3(spot(p - vec2(3.0, -2.7)), spot(p), spot(p - vec2(5.8, -4.7)));
      gl_FragColor = vec4(vec3(0.106) + v * (vec3(0.28) + 0.40 * d), 1.0);
    }`));
  gl.linkProgram(program);
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  for (const [k, v] of [["MIN_FILTER", "LINEAR"], ["MAG_FILTER", "LINEAR"],
                        ["WRAP_S", "CLAMP_TO_EDGE"], ["WRAP_T", "CLAMP_TO_EDGE"]])
    gl.texParameteri(gl.TEXTURE_2D, gl["TEXTURE_" + k], gl[v]);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  const uniform = (name) => gl.getUniformLocation(program, name);
  const snapshot = new Float32Array(100), rows = new Float32Array(10 * SIDE);
  const pixels = new Uint8Array(SIDE * SIDE), N = TIMES.length;
  const wrap = (n) => ((n % N) + N) % N;
  const at = (n) => TIMES[wrap(n)] + Math.floor(n / N) * 5000;
  const cell = (n, c) => +LIGHT[wrap(n) * 100 + c];
  return (ms, level = strength) => {
    const t = (((ms - TIMES[0]) % 5000) + 5000) % 5000 + TIMES[0];
    let n = 0;
    while (at(n + 1) <= t) n++;
    const u = (t - at(n)) / (at(n + 1) - at(n));
    for (let c = 0; c < 100; c++) {  // between the four nearest snapshots in time
      const [p, q, r, z] = [-1, 0, 1, 2].map((k) => cell(n + k, c));
      snapshot[c] = curve(p, q, r, z, u) / 9;
    }
    // Then between cells, across and down, so no grid shows.
    for (let y = 0; y < 10; y++) STEPS.forEach(([p, q, r, z, f], x) => {
      const o = y * 10;
      rows[o * SIDE / 10 + x] = curve(snapshot[o + p], snapshot[o + q], snapshot[o + r], snapshot[o + z], f);
    });
    STEPS.forEach(([p, q, r, z, f], y) => {
      for (let x = 0; x < SIDE; x++) {
        const v = curve(rows[p * SIDE + x], rows[q * SIDE + x], rows[r * SIDE + x], rows[z * SIDE + x], f);
        pixels[y * SIDE + x] = Math.max(0, Math.min(255, v * 255));
      }
    });
    const scale = Math.min(devicePixelRatio || 1, 2);
    const w = Math.round(canvas.clientWidth * scale), h = Math.round(canvas.clientHeight * scale);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    gl.viewport(0, 0, w, h);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, SIDE, SIDE, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, pixels);
    gl.uniform2f(uniform("size"), w, h);
    gl.uniform1f(uniform("scale"), scale);
    gl.uniform1f(uniform("strength"), level);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
}
