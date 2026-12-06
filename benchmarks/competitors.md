# Competitor Benchmarks

Roblox 0.749.0.7491426 · mean ns/record over eight paired trials per cell · 21-byte f64 / Vector3 f32 / boolean payload. Lower is faster. Codec time only, not network throughput.

[Warp `fb28e9a3`](https://github.com/imezx/Warp/tree/fb28e9a3b6b714a06d2e9637d2cb813459e8bd55) · [Satset `41f6894f`](https://github.com/bookek/satset/tree/41f6894fa2f0ac2f5c5ff609808736a951179dcb)

<div align="center">
<table align="center">
<thead><tr><th>Competitor</th><th>Workload</th><th>Records</th><th>Encode: Networker / competitor</th><th>Decode: Networker / competitor</th></tr></thead>
<tbody>
<tr><td align="left">Warp</td><td align="left">repetitive</td><td align="right">256</td><td align="right">500.6 / 350.1</td><td align="right">376.4 / 238</td></tr>
<tr><td align="left">Warp</td><td align="left">repetitive</td><td align="right">2,048</td><td align="right">438.4 / 289.7</td><td align="right">361.6 / 261.4</td></tr>
<tr><td align="left">Warp</td><td align="left">repetitive</td><td align="right">8,192</td><td align="right">454.7 / 262.6</td><td align="right">360.3 / 234.2</td></tr>
<tr><td align="left">Warp</td><td align="left">mixed</td><td align="right">256</td><td align="right">440.6 / 294.2</td><td align="right">319.2 / 201.8</td></tr>
<tr><td align="left">Warp</td><td align="left">mixed</td><td align="right">2,048</td><td align="right">415.5 / 233.3</td><td align="right">328 / 225.2</td></tr>
<tr><td align="left">Warp</td><td align="left">mixed</td><td align="right">8,192</td><td align="right">441.8 / 261.4</td><td align="right">374.1 / 230.5</td></tr>
<tr><td align="left">Satset</td><td align="left">repetitive</td><td align="right">256</td><td align="right">664.3 / 337.2</td><td align="right">466.7 / 429.5</td></tr>
<tr><td align="left">Satset</td><td align="left">repetitive</td><td align="right">2,048</td><td align="right">674.2 / 319.6</td><td align="right">457.8 / 441.1</td></tr>
<tr><td align="left">Satset</td><td align="left">repetitive</td><td align="right">8,192</td><td align="right">652.1 / 313.5</td><td align="right">477.6 / 429.3</td></tr>
<tr><td align="left">Satset</td><td align="left">mixed</td><td align="right">256</td><td align="right">691.5 / 356.7</td><td align="right">472.9 / 395.4</td></tr>
<tr><td align="left">Satset</td><td align="left">mixed</td><td align="right">2,048</td><td align="right">664.7 / 324.9</td><td align="right">468.5 / 393.4</td></tr>
<tr><td align="left">Satset</td><td align="left">mixed</td><td align="right">8,192</td><td align="right">654.4 / 311.9</td><td align="right">483.3 / 411.1</td></tr>
</tbody>
</table>
</div>
