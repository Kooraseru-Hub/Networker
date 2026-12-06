# Competitor Benchmarks

Roblox 0.749.0.7491426 · mean ns/record over eight paired trials per cell · 21-byte f64 / Vector3 f32 / boolean payload. Lower is faster. Codec time only, not network throughput.

[Warp `fb28e9a3`](https://github.com/imezx/Warp/tree/fb28e9a3b6b714a06d2e9637d2cb813459e8bd55) · [Satset `41f6894f`](https://github.com/bookek/satset/tree/41f6894fa2f0ac2f5c5ff609808736a951179dcb)

<div align="center">
<table align="center">
<thead><tr><th>Competitor</th><th>Workload</th><th>Records</th><th>Encode: Networker / competitor</th><th>Decode: Networker / competitor</th></tr></thead>
<tbody>
<tr><td align="left">Warp</td><td align="left">repetitive</td><td align="right">256</td><td align="right">935.1 / 667.4</td><td align="right">713.3 / 472.9</td></tr>
<tr><td align="left">Warp</td><td align="left">repetitive</td><td align="right">2,048</td><td align="right">805.9 / 529.2</td><td align="right">629.8 / 452.3</td></tr>
<tr><td align="left">Warp</td><td align="left">repetitive</td><td align="right">8,192</td><td align="right">726.3 / 477.7</td><td align="right">594.7 / 384.9</td></tr>
<tr><td align="left">Warp</td><td align="left">mixed</td><td align="right">256</td><td align="right">930 / 569.6</td><td align="right">658.2 / 461.9</td></tr>
<tr><td align="left">Warp</td><td align="left">mixed</td><td align="right">2,048</td><td align="right">774 / 471.2</td><td align="right">589.7 / 343.3</td></tr>
<tr><td align="left">Warp</td><td align="left">mixed</td><td align="right">8,192</td><td align="right">707.4 / 437.6</td><td align="right">530.2 / 365.9</td></tr>
<tr><td align="left">Satset</td><td align="left">repetitive</td><td align="right">256</td><td align="right">599.2 / 340.7</td><td align="right">547.1 / 424.1</td></tr>
<tr><td align="left">Satset</td><td align="left">repetitive</td><td align="right">2,048</td><td align="right">549.9 / 299.9</td><td align="right">439.9 / 433.9</td></tr>
<tr><td align="left">Satset</td><td align="left">repetitive</td><td align="right">8,192</td><td align="right">583.6 / 292.6</td><td align="right">481.3 / 529.9</td></tr>
<tr><td align="left">Satset</td><td align="left">mixed</td><td align="right">256</td><td align="right">570 / 325</td><td align="right">422.2 / 397.2</td></tr>
<tr><td align="left">Satset</td><td align="left">mixed</td><td align="right">2,048</td><td align="right">535.8 / 319.3</td><td align="right">472.4 / 392.5</td></tr>
<tr><td align="left">Satset</td><td align="left">mixed</td><td align="right">8,192</td><td align="right">563.3 / 301.3</td><td align="right">455.6 / 401.9</td></tr>
</tbody>
</table>
</div>
