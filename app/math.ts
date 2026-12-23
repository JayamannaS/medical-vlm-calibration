// Pure math helpers for the Probability for AI medical-image calibration project.
// All functions use only standard JavaScript Math (no external packages).

/** Clamp a probability away from 0 and 1 so log10 never becomes -Infinity. */
export function clampProb(p: number): number {
  return Math.min(0.9999, Math.max(0.0001, p));
}

/**
 * Binomial (repeated Bernoulli) log10 likelihood score, omitting the constant
 * binomial coefficient C(n, k) because it cancels out when comparing models
 * on the same dataset. Higher score is better.
 */
export function binomialScore(p: number, correct: number, wrong: number): number {
  const safeP = clampProb(p);
  return correct * Math.log10(safeP) + wrong * Math.log10(1 - safeP);
}

/** Logistic function (sigmoid) sigma(z) = 1 / (1 + exp(-z)). */
export function sigmoid(z: number): number {
  if (z >= 0) {
    const ez = Math.exp(-z);
    return 1 / (1 + ez);
  }
  const ez = Math.exp(z);
  return ez / (1 + ez);
}

/**
 * Classify calibration direction from signed gap = mean confidence - accuracy.
 * Within +/- 0.03 (3 percentage points) is labeled "Calibrated" for display.
 */
export function calibrationLabel(signedGap: number): 'Calibrated' | 'Overconfident' | 'Underconfident' {
  if (Math.abs(signedGap) <= 0.03) return 'Calibrated';
  return signedGap > 0 ? 'Overconfident' : 'Underconfident';
}

/** Format a 0..1 probability as a percentage string, e.g. 0.782 -> "78.2%". */
export function fmtPct(x: number, digits = 1): string {
  return `${(x * 100).toFixed(digits)}%`;
}

/** Format a signed percentage-point difference, e.g. 0.214 -> "+21.4 pp". */
export function fmtPP(x: number, digits = 1): string {
  const sign = x >= 0 ? '+' : '';
  return `${sign}${(x * 100).toFixed(digits)} pp`;
}
