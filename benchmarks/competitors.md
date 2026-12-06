# Competitor Benchmarks

Roblox 0.749.0.7491426 · mean ns/record over eight paired trials per cell · 21-byte f64 / Vector3 f32 / boolean payload. Lower is faster. Codec time only, not network throughput.

[Warp `fb28e9a3`](https://github.com/imezx/Warp/tree/fb28e9a3b6b714a06d2e9637d2cb813459e8bd55) · [Satset `41f6894f`](https://github.com/bookek/satset/tree/41f6894fa2f0ac2f5c5ff609808736a951179dcb)

<div align="center">
<table align="center">
<thead><tr><th>Competitor</th><th>Workload</th><th>Records</th><th>Encode: Networker / competitor</th><th>Decode: Networker / competitor</th></tr></thead>
<tbody>
<tr><td align="left">Warp</td><td align="left">repetitive</td><td align="right">256</td><td align="right">423.5 / 297</td><td align="right">319.3 / 228</td></tr>
<tr><td align="left">Warp</td><td align="left">repetitive</td><td align="right">2,048</td><td align="right">398.9 / 285</td><td align="right">378.2 / 213.8</td></tr>
<tr><td align="left">Warp</td><td align="left">repetitive</td><td align="right">8,192</td><td align="right">402.3 / 257.6</td><td align="right">331.9 / 214.9</td></tr>
<tr><td align="left">Warp</td><td align="left">mixed</td><td align="right">256</td><td align="right">423.7 / 284.3</td><td align="right">300.1 / 233.5</td></tr>
<tr><td align="left">Warp</td><td align="left">mixed</td><td align="right">2,048</td><td align="right">396.7 / 238.4</td><td align="right">317.7 / 212.9</td></tr>
<tr><td align="left">Warp</td><td align="left">mixed</td><td align="right">8,192</td><td align="right">431.2 / 254.3</td><td align="right">335 / 230.5</td></tr>
<tr><td align="left">Satset</td><td align="left">repetitive</td><td align="right">256</td><td align="right">459.8 / 246.7</td><td align="right">384.5 / 274.5</td></tr>
<tr><td align="left">Satset</td><td align="left">repetitive</td><td align="right">2,048</td><td align="right">419.7 / 217.7</td><td align="right">375.8 / 373.6</td></tr>
<tr><td align="left">Satset</td><td align="left">repetitive</td><td align="right">8,192</td><td align="right">424.2 / 215.7</td><td align="right">330.3 / 276.5</td></tr>
<tr><td align="left">Satset</td><td align="left">mixed</td><td align="right">256</td><td align="right">442.9 / 223.4</td><td align="right">300.5 / 251.8</td></tr>
<tr><td align="left">Satset</td><td align="left">mixed</td><td align="right">2,048</td><td align="right">414.5 / 213</td><td align="right">311.9 / 252.1</td></tr>
<tr><td align="left">Satset</td><td align="left">mixed</td><td align="right">8,192</td><td align="right">415.3 / 220</td><td align="right">331 / 278.8</td></tr>
</tbody>
</table>
</div>
