// Matryoshka-trained vectors keep their meaning when cut short; a cut vector is re-normalised so cosine scores stay comparable.
export function fit(vector: number[], dimensions: number): Float32Array {
  if (vector.length < dimensions) throw new Error(`The model returned ${vector.length} numbers per vector; the service is set to ${dimensions}.`);
  const out = Float32Array.from(vector.slice(0, dimensions));
  if (vector.length === dimensions) return out;
  const norm = Math.sqrt(out.reduce((sum, v) => sum + v * v, 0));
  return norm > 0 ? out.map((v) => v / norm) : out;
}
