# Competitor Benchmarks

Roblox 0.749.0.7491426 · mean ns/record over eight paired trials per cell · 21-byte f64 / Vector3 f32 / boolean payload. Lower is faster. Codec time only, not network throughput.

[Warp `fb28e9a3`](https://github.com/imezx/Warp/tree/fb28e9a3b6b714a06d2e9637d2cb813459e8bd55) · [Satset `41f6894f`](https://github.com/bookek/satset/tree/41f6894fa2f0ac2f5c5ff609808736a951179dcb)

<div align="center">
<table align="center">
<thead><tr><th>Competitor</th><th>Workload</th><th>Records</th><th>Encode: Networker / competitor</th><th>Decode: Networker / competitor</th></tr></thead>
<tbody>
<tr><td align="left">Warp</td><td align="left">repetitive</td><td align="right">256</td><td align="right">974.8 / 659.7</td><td align="right">762.1 / 504.3</td></tr>
<tr><td align="left">Warp</td><td align="left">repetitive</td><td align="right">2,048</td><td align="right">805.2 / 511.3</td><td align="right">616.4 / 420.4</td></tr>
<tr><td align="left">Warp</td><td align="left">repetitive</td><td align="right">8,192</td><td align="right">727.1 / 467.4</td><td align="right">565.9 / 384.4</td></tr>
<tr><td align="left">Warp</td><td align="left">mixed</td><td align="right">256</td><td align="right">983.8 / 615.9</td><td align="right">676.6 / 453.6</td></tr>
<tr><td align="left">Warp</td><td align="left">mixed</td><td align="right">2,048</td><td align="right">797 / 450.6</td><td align="right">630.2 / 379.4</td></tr>
<tr><td align="left">Warp</td><td align="left">mixed</td><td align="right">8,192</td><td align="right">737.5 / 435.8</td><td align="right">565.6 / 369.7</td></tr>
<tr><td align="left">Satset</td><td align="left">repetitive</td><td align="right">256</td><td align="right">1,059 / 570.4</td><td align="right">785.7 / 659.3</td></tr>
<tr><td align="left">Satset</td><td align="left">repetitive</td><td align="right">2,048</td><td align="right">865.7 / 427.7</td><td align="right">541.1 / 562.4</td></tr>
<tr><td align="left">Satset</td><td align="left">repetitive</td><td align="right">8,192</td><td align="right">806 / 413.2</td><td align="right">587.8 / 506.7</td></tr>
<tr><td align="left">Satset</td><td align="left">mixed</td><td align="right">256</td><td align="right">1,327 / 658.7</td><td align="right">966.7 / 654.3</td></tr>
<tr><td align="left">Satset</td><td align="left">mixed</td><td align="right">2,048</td><td align="right">947 / 517.1</td><td align="right">621.7 / 566.3</td></tr>
<tr><td align="left">Satset</td><td align="left">mixed</td><td align="right">8,192</td><td align="right">814.7 / 411.2</td><td align="right">649.4 / 519.1</td></tr>
</tbody>
</table>
</div>
