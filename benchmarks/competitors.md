# Competitor Benchmarks

Roblox 0.749.0.7491426 · mean ns/record over eight paired trials per cell · 21-byte f64 / Vector3 f32 / boolean payload. Lower is faster. Codec time only, not network throughput.

[Warp `fb28e9a3`](https://github.com/imezx/Warp/tree/fb28e9a3b6b714a06d2e9637d2cb813459e8bd55) · [Satset `41f6894f`](https://github.com/bookek/satset/tree/41f6894fa2f0ac2f5c5ff609808736a951179dcb)

<div align="center">
<table align="center">
<thead><tr><th>Competitor</th><th>Workload</th><th>Records</th><th>Encode: Networker / competitor</th><th>Decode: Networker / competitor</th></tr></thead>
<tbody>
<tr><td align="left">Warp</td><td align="left">repetitive</td><td align="right">256</td><td align="right">445.5 / 343.9</td><td align="right">331.8 / 247.2</td></tr>
<tr><td align="left">Warp</td><td align="left">repetitive</td><td align="right">2,048</td><td align="right">446.2 / 289.6</td><td align="right">370.8 / 243.9</td></tr>
<tr><td align="left">Warp</td><td align="left">repetitive</td><td align="right">8,192</td><td align="right">460.6 / 266.6</td><td align="right">364.3 / 258.4</td></tr>
<tr><td align="left">Warp</td><td align="left">mixed</td><td align="right">256</td><td align="right">421.3 / 267.4</td><td align="right">318.4 / 220.3</td></tr>
<tr><td align="left">Warp</td><td align="left">mixed</td><td align="right">2,048</td><td align="right">453.6 / 269.3</td><td align="right">409.3 / 196.9</td></tr>
<tr><td align="left">Warp</td><td align="left">mixed</td><td align="right">8,192</td><td align="right">468.1 / 268.9</td><td align="right">426.6 / 245.8</td></tr>
<tr><td align="left">Satset</td><td align="left">repetitive</td><td align="right">256</td><td align="right">442.6 / 230.1</td><td align="right">372.9 / 298.8</td></tr>
<tr><td align="left">Satset</td><td align="left">repetitive</td><td align="right">2,048</td><td align="right">410 / 211.8</td><td align="right">317.4 / 284.2</td></tr>
<tr><td align="left">Satset</td><td align="left">repetitive</td><td align="right">8,192</td><td align="right">411.3 / 203.9</td><td align="right">315 / 269.6</td></tr>
<tr><td align="left">Satset</td><td align="left">mixed</td><td align="right">256</td><td align="right">421.8 / 219.4</td><td align="right">317.8 / 270.3</td></tr>
<tr><td align="left">Satset</td><td align="left">mixed</td><td align="right">2,048</td><td align="right">412.2 / 209</td><td align="right">306.2 / 246</td></tr>
<tr><td align="left">Satset</td><td align="left">mixed</td><td align="right">8,192</td><td align="right">407.6 / 215.3</td><td align="right">332.7 / 265.3</td></tr>
</tbody>
</table>
</div>
