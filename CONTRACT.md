# better-ocr: technical contract
Product: you write a lowercase letter in a box. A small neural net reads it. If it reads the wrong letter, gradient descent THROUGH the net and THROUGH a differentiable ink renderer moves YOUR pen strokes by the smallest smooth bend that makes it readable. No server, no dependencies, works from file://.

## Geometry (python and JS must agree to 1e-4)
Input: strokes = list of strokes, each a list of [x,y], y DOWN, any units.
1. Drop consecutive duplicate points. Drop empty strokes.
2. Normalise: bbox over all points; s = 18 / max(width, height, 1e-6); px = (x - cx)*s + 12, py = (y - cy)*s + 12. (A drawing with zero size maps to 12,12.)
3. Stroke length in px. N = 64 points total. A stroke with length < 1 px, or one point, is a DOT: exactly 1 point (its mean), weight 2.0. Other strokes share the remaining M = 64 - dots points: each gets max(2, floor(M*len/total)) points, then while the sum is below M add 1 to the stroke with the largest len/count (first on ties), and while above M remove 1 from the stroke with the smallest len/count having count > 2 (first on ties). Resample uniformly by arc length, both endpoints included. Weight of each point = strokeLen/count.
   If only dots exist, there are fewer than 64 points; that is fine.
4. Render 24x24, value at row r, col c: S = sum_i w_i * exp(-((px_i-(c+0.5))^2 + (py_i-(r+0.5))^2) / (2*0.8^2)); v = 1 - exp(-S).

## Reader network
Input [1,24,24] -> conv 5x5, 16 ch, stride 2, pad 2, ReLU -> [16,12,12] -> conv 3x3, 32 ch, stride 2, pad 1, ReLU -> [32,6,6] -> flatten in C,H,W order (1152) -> dense 96 ReLU -> dense 26 -> softmax (a..z). Convolution is cross-correlation. Weights: conv [out,in,k,k], dense [out,in], float32 little-endian row-major.

## Weights file
JSON: {"version":1,"labels":"abcdefghijklmnopqrstuvwxyz","holdoutWriters":[...],"layers":{"conv1_w":{"shape":[16,1,5,5],"b64":"..."},"conv1_b":...,"conv2_w","conv2_b","fc1_w":[96,1152],"fc1_b","fc2_w":[26,96],"fc2_b"}}
`app/weights.js` is the same object as `globalThis.NEARLY_WEIGHTS = {...};`

## Repair (JS only; app/engine.js is the single source of truth, used by the app AND the evaluation)
Points of the normalised, resampled letter move; weights w_i stay fixed while optimising. Displacement of point j of a stroke with n points: d_j = sum_{k=0..K-1} a_k * cos(pi*k*(j+0.5)/n), K = min(6, n), or 2 for a stroke whose end-to-end distance is at least 0.95 of its length, separate a for x and y per stroke. Loss = max(0, margin - (z_target - max_other z)) + lambda * mean_j |d_j|^2 + mu * mean over coefficients of k^2 * a_k^2. Adam on a. Try lambda from strong to weak and keep the first result where, after FULL re-normalising, re-resampling and re-rendering the bent strokes, p(target) >= 0.9 and target is the top class. If none succeeds return ok:false with the best attempt. Never fake success.

## Version 2 (Dec 23)
- The reader has 27 outputs: a..z then index 26, "not a letter". fc2_w is [27,96], fc2_b [27]. The JSON keeps "labels" as the 26 letters and adds "reject": 26. The engine takes the output count from fc2_b and reports index 26 as letter "" (empty string).
- A repair succeeds only if, after the full re-read, the target is the top class with p >= okP no point moved more than maxMove of the letter's size, and no stroke gained more than maxWiggle = 25 degrees of total turning (measured on points about 1.5 grid pixels apart). All are chosen on held-out TRAINING writers, never on tst.
